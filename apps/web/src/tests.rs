mod browser_management;
mod push;
mod updates;

use super::{
    auth::{self, Auth},
    http::{self, Site, Web},
};
use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header::*},
    response::Response,
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    sync::{Arc, Barrier},
    thread,
};
use tempfile::TempDir;
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::{
    WebSocketStream, client_async,
    tungstenite::{Message, client::IntoClientRequest},
};
use tower::ServiceExt;

const SITE_URL: &str = "https://web.example:9443";
const AUTHORITY: &str = "web.example:9443";

#[test]
fn invitation_expires_at_ten_minutes_and_has_only_one_consumer() {
    let dir = tempfile::tempdir().unwrap();
    let auth = Auth::open(dir.path()).unwrap();
    let now = auth::now();
    let expired = auth.invite(SITE_URL, "cli:", now).unwrap();
    assert!(matches!(
        auth.accept(&expired.code, "late", now + 600_000),
        Err(StatusCode::UNAUTHORIZED)
    ));
    let invitation = auth.invite(SITE_URL, "cli:", now).unwrap();
    let barrier = Barrier::new(2);
    let accept = || {
        barrier.wait();
        auth.accept(&invitation.code, "phone", now + 599_999)
    };
    let results = thread::scope(|scope| {
        let first = scope.spawn(accept);
        let second = scope.spawn(accept);
        [first.join().unwrap(), second.join().unwrap()]
    });
    assert_eq!(results.into_iter().filter(Result::is_ok).count(), 1);
    assert_eq!(auth.list("").unwrap().len(), 1);
    assert!(matches!(
        auth.accept(&invitation.code, "again", now + 599_999),
        Err(StatusCode::UNAUTHORIZED)
    ));
}

struct App {
    web: Arc<Web>,
    _dir: TempDir,
}
type Socket = WebSocketStream<TcpStream>;

async fn body(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

fn request(path: &str, cookie: &str, data: Option<Value>) -> Request<Body> {
    let mut builder = Request::builder().uri(path).header(HOST, AUTHORITY);
    if !cookie.is_empty() {
        builder = builder.header(COOKIE, cookie);
    }
    if let Some(data) = data {
        builder
            .method("POST")
            .header(ORIGIN, SITE_URL)
            .header("x-iori-request", "1")
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(data.to_string()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    }
}

impl App {
    async fn start() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let web = Web::open(
            dir.path(),
            Site::parse(SITE_URL).unwrap(),
            Default::default(),
        )
        .await
        .unwrap();
        Self { web, _dir: dir }
    }

    async fn managed() -> (Self, tokio::task::JoinHandle<std::io::Result<()>>) {
        let dir = tempfile::tempdir().unwrap();
        let config = json!({"public_url":SITE_URL,"listen":"127.0.0.1:0"});
        std::fs::write(dir.path().join("config.json"), config.to_string()).unwrap();
        std::fs::write(dir.path().join("index.html"), "test").unwrap();
        let server = crate::cli::Server::bind(dir.path(), Some(dir.path()))
            .await
            .unwrap();
        let app = Self {
            web: server.web.clone(),
            _dir: dir,
        };
        (app, tokio::spawn(server.serve()))
    }

    async fn control(&self, command: Value) -> Value {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let bytes = std::fs::read(self._dir.path().join("control.json")).unwrap();
        let control: Value = serde_json::from_slice(&bytes).unwrap();
        let mut socket =
            TcpStream::connect(("127.0.0.1", control["port"].as_u64().unwrap() as u16))
                .await
                .unwrap();
        let request = json!({"token":control["token"],"command":command});
        socket
            .write_all(request.to_string().as_bytes())
            .await
            .unwrap();
        socket.shutdown().await.unwrap();
        let mut bytes = Vec::new();
        socket.read_to_end(&mut bytes).await.unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }

    async fn send(&self, request: Request<Body>) -> Response {
        http::router(self.web.clone())
            .oneshot(request)
            .await
            .unwrap()
    }

    async fn register(&self, name: &str) -> String {
        let invite = self.web.auth.invite(SITE_URL, "cli:", auth::now()).unwrap();
        let response = self
            .send(request(
                "/api/invites/accept",
                "",
                Some(json!({"code":invite.code,"deviceName":name})),
            ))
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let cookie = response.headers()[SET_COOKIE].to_str().unwrap();
        assert!(cookie.starts_with("__Host-iori_session="));
        assert!(cookie.contains("; Path=/; HttpOnly; Secure; SameSite=Strict"));
        cookie.split(';').next().unwrap().to_owned()
    }

    async fn socket(&self, cookie: &str) -> Socket {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let router = http::router(self.web.clone());
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let mut upgrade = format!("ws://{AUTHORITY}/ws")
            .into_client_request()
            .unwrap();
        upgrade
            .headers_mut()
            .insert(ORIGIN, SITE_URL.parse().unwrap());
        upgrade
            .headers_mut()
            .insert(COOKIE, cookie.parse().unwrap());
        let (mut socket, _) = client_async(upgrade, TcpStream::connect(addr).await.unwrap())
            .await
            .unwrap();
        let hello = receive(&mut socket).await;
        assert_eq!(hello["type"], "hello");
        socket
    }
}

async fn receive(socket: &mut Socket) -> Value {
    loop {
        let message = socket.next().await.unwrap().unwrap();
        if message.is_ping() || message.is_pong() {
            continue;
        }
        return serde_json::from_str(message.to_text().unwrap()).unwrap();
    }
}

async fn invoke(socket: &mut Socket, command: &str, args: Value) -> Value {
    let request = json!({"id":1,"command":command,"args":args});
    socket
        .send(Message::Text(request.to_string().into()))
        .await
        .unwrap();
    let mut reply = receive(socket).await;
    while reply["event"] == "native://connection-route" {
        reply = receive(socket).await;
    }
    assert_eq!(reply["id"], 1);
    assert!(reply.get("error").is_none());
    reply["result"].clone()
}

#[tokio::test]
async fn revocation_closes_the_socket_and_invalidates_the_cookie_and_unused_invites() {
    let app = App::start().await;
    let cookie = app.register("phone").await;
    let session = body(app.send(request("/api/session", &cookie, None)).await).await;
    assert_eq!(session["authenticated"], true);
    assert_eq!(session["browserName"], "phone");
    let invitation = body(
        app.send(request("/api/invites", &cookie, Some(json!({}))))
            .await,
    )
    .await;
    let mut ws = app.socket(&cookie).await;
    let path = format!(
        "/api/browsers/{}/revoke",
        session["browserId"].as_str().unwrap()
    );
    let response = app.send(request(&path, &cookie, Some(json!({})))).await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert!(matches!(
        ws.next().await,
        None | Some(Err(_)) | Some(Ok(Message::Close(_)))
    ));
    assert_eq!(
        app.send(request("/api/browsers", &cookie, None))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let data = json!({"code":invitation["code"],"deviceName":"another"});
    assert_eq!(
        app.send(request("/api/invites/accept", "", Some(data)))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn control_identifies_the_public_session_and_replies_before_shutdown() {
    let (app, server) = App::managed().await;
    let status = app.control(json!("Status")).await;
    let session = body(app.send(request("/api/session", "", None)).await).await;
    assert_eq!(session["authenticated"], false);
    assert_eq!(status["version"], session["version"]);
    assert_eq!(status["publicUrl"], SITE_URL);
    assert!(status["listen"].as_str().unwrap().starts_with("127.0.0.1:"));
    assert_eq!(status["hosts"], json!([]));
    assert_eq!(status["webPublicKey"], app.web.core.public_key());
    assert_eq!(status["bootId"], session["bootId"]);
    let id = status["bootId"].as_str().unwrap();
    assert_eq!(id.len(), 32);
    assert!(
        id.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    );
    assert_eq!(app.control(json!("Shutdown")).await, json!({"ok":true}));
    server.await.unwrap().unwrap();
    assert!(!app._dir.path().join("control.json").exists());
}

#[tokio::test]
async fn control_tracks_browser_registration_cancellation_and_expiry() {
    let (app, server) = App::managed().await;
    let issue = || app.control(json!({"Invite":{"name":"phone"}}));
    let status = |id: &Value| app.control(json!({"InviteStatus":{"id":id}}));
    let cancel = |id: &Value| app.control(json!({"CancelInvite":{"id":id}}));
    let accept = |invite: &Value| {
        app.send(request(
            "/api/invites/accept",
            "",
            Some(json!({"code":invite["code"],"deviceName":"tablet"})),
        ))
    };
    let invite = issue().await;
    let id = &invite["id"];
    assert_eq!(status(id).await, json!({"status":"pending"}));
    let session = body(accept(&invite).await).await;
    let registered = status(id).await;
    assert_eq!(registered["status"], "registered");
    let browser = &registered["browser"];
    assert_eq!(browser["id"], session["browserId"]);
    assert_eq!(browser["name"], "tablet");
    assert!(browser["lastUsedAt"].as_i64().unwrap() >= browser["createdAt"].as_i64().unwrap());
    let list = app.control(json!("List")).await;
    assert_eq!(list[0]["lastUsedAt"], browser["lastUsedAt"]);
    assert_eq!(list[0]["lastUsedAt"], list[0]["lastSeenAt"]);
    assert_eq!(cancel(id).await, json!({"cancelled":false}));

    let other = issue().await;
    assert_ne!(*id, other["id"]);
    assert_eq!(cancel(&other["id"]).await, json!({"cancelled":true}));
    assert_eq!(accept(&other).await.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(status(&other["id"]).await, json!({"status":"cancelled"}));
    assert_eq!(cancel(&other["id"]).await, json!({"cancelled":false}));

    let expired = app
        .web
        .auth
        .invite(SITE_URL, "cli:", auth::now() - 600_000)
        .unwrap();
    let id = json!(expired.id);
    assert_eq!(status(&id).await, json!({"status":"expired"}));
    assert_eq!(cancel(&id).await, json!({"cancelled":false}));
    assert_eq!(status(&json!("unknown")).await, json!({"error":404}));
    assert_eq!(cancel(&json!("unknown")).await, json!({"error":404}));
    app.control(json!("Shutdown")).await;
    server.await.unwrap().unwrap();
}

#[tokio::test]
async fn funnel_requests_are_forbidden_before_authentication() {
    let app = App::start().await;
    let session = || request("/api/session", "", None);
    assert_eq!(app.send(session()).await.status(), StatusCode::OK);
    for mut req in [session(), request("/", "", None), request("/ws", "", None)] {
        req.headers_mut().insert(ORIGIN, SITE_URL.parse().unwrap());
        req.headers_mut().insert(
            HeaderName::from_bytes(b"Tailscale-Funnel-Request").unwrap(),
            HeaderValue::from_static(""),
        );
        let response = app.send(req).await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(response.headers()["x-iori-blocked"], "funnel");
    }
    let mut wrong = session();
    wrong
        .headers_mut()
        .insert(HOST, "wrong.example".parse().unwrap());
    let response = app.send(wrong).await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert!(!response.headers().contains_key("x-iori-blocked"));
}

#[tokio::test]
async fn validates_authority_and_origin_before_http_and_socket_authentication() {
    let app = App::start().await;
    let post = || {
        request(
            "/api/invites/accept",
            "",
            Some(json!({"code":"invalid","deviceName":"test"})),
        )
    };
    let mut missing = post();
    missing.headers_mut().remove("x-iori-request");
    assert_eq!(app.send(missing).await.status(), StatusCode::FORBIDDEN);
    for mut req in [
        post(),
        request("/ws", "", None),
        request("/api/session", "", None),
    ] {
        let mut wrong = if req.method() == "POST" {
            post()
        } else {
            request(req.uri().path(), "", None)
        };
        wrong
            .headers_mut()
            .insert(ORIGIN, SITE_URL.parse().unwrap());
        wrong
            .headers_mut()
            .insert(HOST, "wrong.example".parse().unwrap());
        wrong
            .headers_mut()
            .insert("x-forwarded-host", AUTHORITY.parse().unwrap());
        assert_eq!(app.send(wrong).await.status(), StatusCode::FORBIDDEN);
        req.headers_mut()
            .insert(ORIGIN, "https://wrong.example".parse().unwrap());
        assert_eq!(app.send(req).await.status(), StatusCode::FORBIDDEN);
    }
    for mut req in [post(), request("/ws", "", None)] {
        req.headers_mut().remove(ORIGIN);
        assert_eq!(app.send(req).await.status(), StatusCode::FORBIDDEN);
    }
}

#[tokio::test]
async fn session_response_prevents_embedding_script_injection_and_caching() {
    let app = App::start().await;
    let response = app.send(request("/api/session", "", None)).await;
    assert_eq!(response.status(), StatusCode::OK);
    let headers = response.headers();
    let csp = headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
    for expected in [
        "frame-ancestors 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
    ] {
        assert!(csp.split("; ").any(|directive| directive == expected));
    }
    assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers[CACHE_CONTROL], "no-store");
}

#[tokio::test]
async fn browsers_share_hosts_but_keep_their_own_selection_layout_preferences_and_drafts() {
    let app = App::start().await;
    let mut pc = app.socket(&app.register("pc").await).await;
    let mut phone = app.socket(&app.register("phone").await).await;
    for (socket, name) in [(&mut pc, "desktop"), (&mut phone, "mobile")] {
        invoke(
            socket,
            "native_save_view",
            json!({"scope":"editor","value":name}),
        )
        .await;
        invoke(
            socket,
            "native_save_client_preferences",
            json!({"preferences":{"theme":name}}),
        )
        .await;
        invoke(
            socket,
            "native_save_workspace_layout",
            json!({"scopeKey":"project","layout":[name]}),
        )
        .await;
        invoke(
            socket,
            "native_save_host",
            json!({"host":{"publicKey":name,"hostName":name,"addresses":[]},"select":true}),
        )
        .await;
    }
    for (socket, name) in [(&mut pc, "desktop"), (&mut phone, "mobile")] {
        assert_eq!(
            invoke(socket, "native_load_view", json!({"scope":"editor"})).await,
            name
        );
        assert_eq!(
            invoke(socket, "native_load_client_preferences", json!({})).await["theme"],
            name
        );
        assert_eq!(
            invoke(
                socket,
                "native_load_workspace_layout",
                json!({"scopeKey":"project"})
            )
            .await,
            json!([name])
        );
        let initial = invoke(socket, "native_initial_state", json!({})).await;
        assert_eq!(initial["activeHostKey"], name);
        assert_eq!(initial["hosts"].as_array().unwrap().len(), 2);
    }
}

#[tokio::test]
async fn tabs_merge_preferences_and_remove_only_the_selected_team_draft() {
    let app = App::start().await;
    let browser = app.register("phone").await;
    let mut first = app.socket(&browser).await;
    let mut second = app.socket(&browser).await;
    let save = "native_save_client_preferences";
    invoke(&mut first, save, json!({"preferences":{"theme":"dark"}})).await;
    tokio::join!(
        invoke(
            &mut first,
            save,
            json!({"preferences":{"changes":[{"path":["terminalInput","terminals","host","one","draft"],"value":"text"}]}})
        ),
        invoke(
            &mut second,
            save,
            json!({"preferences":{"changes":[{"path":["lastWorkspaceTarget"],"value":{"workspacePath":"b"}}]}})
        ),
    );
    let saved = invoke(&mut second, "native_load_client_preferences", json!({})).await;
    assert_eq!(saved["theme"], "dark");
    assert_eq!(
        saved["terminalInput"]["terminals"]["host"]["one"]["draft"],
        "text"
    );
    assert_eq!(saved["lastWorkspaceTarget"]["workspacePath"], "b");
    let scope = "teams:host:drafts";
    invoke(
        &mut first,
        "native_save_view",
        json!({"scope":scope,"value":{"one":{"name":"old"},"two":{"name":"keep"}}}),
    )
    .await;
    invoke(
        &mut second,
        "native_save_view",
        json!({"scope":scope,"value":{"changes":[{"path":["one"]}]}}),
    )
    .await;
    assert_eq!(
        invoke(&mut first, "native_load_view", json!({"scope":scope})).await,
        json!({"two":{"name":"keep"}})
    );
}

#[tokio::test]
async fn another_browser_cannot_take_a_download_reference() {
    let app = App::start().await;
    let first = app.register("pc").await;
    let other = app.register("phone").await;
    let data = json!({"hostKey":"test","root":"/project","path":"README.md"});
    let download = body(
        app.send(request("/api/downloads", &first, Some(data)))
            .await,
    )
    .await;
    let path = format!("/api/downloads/{}", download["id"].as_str().unwrap());
    assert_eq!(
        app.send(request(&path, &other, None)).await.status(),
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn static_scripts_and_styles_negotiate_precompressed_gzip() {
    use std::{fs, io::Read};

    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("index.html"), "index").unwrap();
    fs::create_dir(dir.path().join("assets")).unwrap();
    let source = "/* static content */".repeat(256);
    let names = ["assets/app.js", "assets/app.css"];
    for name in names {
        fs::write(dir.path().join(name), &source).unwrap();
    }
    let assets = http::assets(Some(dir.path())).unwrap();
    let web = Web::open(dir.path(), Site::parse(SITE_URL).unwrap(), assets)
        .await
        .unwrap();
    let app = App { web, _dir: dir };
    for name in names {
        for (encoding, gzip) in [
            ("gzip", true),
            ("br, GZip; q=0.4", true),
            ("gzip;q=0, *;q=1", false),
            ("br", false),
            ("gzip;q=0.5, identity;q=1", false),
            ("*", true),
            ("", false),
        ] {
            let mut req = request(&format!("/{name}"), "", None);
            if !encoding.is_empty() {
                req.headers_mut()
                    .insert(ACCEPT_ENCODING, encoding.parse().unwrap());
            }
            let response = app.send(req).await;
            let headers = response.headers();
            assert_eq!(headers[VARY], "Accept-Encoding");
            assert_eq!(
                headers[CACHE_CONTROL],
                "public, max-age=31536000, immutable"
            );
            let length = headers[CONTENT_LENGTH]
                .to_str()
                .unwrap()
                .parse::<usize>()
                .unwrap();
            assert_eq!(
                headers.get(CONTENT_ENCODING).map(|v| v.to_str().unwrap()),
                gzip.then_some("gzip")
            );
            let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
            assert_eq!(bytes.len(), length);
            if gzip {
                let mut text = String::new();
                flate2::read::GzDecoder::new(&bytes[..])
                    .read_to_string(&mut text)
                    .unwrap();
                assert_eq!(source, text);
            } else {
                assert_eq!(bytes, source);
            }
        }
    }
}

mod host_streams {
    use super::*;
    use iori_client_core::{encode_hex, read_frame, write_frame};
    use iroh::endpoint::{Builder, Connection, SendStream, presets};
    use tokio::time::{self, Duration};

    async fn elapse(seconds: u64) {
        time::pause();
        time::advance(Duration::from_secs(seconds)).await;
        time::resume();
    }

    struct Host {
        endpoint: iroh::Endpoint,
        key: String,
    }

    struct Tab {
        ws: Socket,
        connection: Value,
    }

    impl Host {
        async fn new() -> Self {
            let endpoint = Builder::new(presets::Minimal)
                .clear_ip_transports()
                .bind_addr((std::net::Ipv4Addr::LOCALHOST, 0))
                .unwrap()
                .alpns(vec![b"iori".to_vec()])
                .bind()
                .await
                .unwrap();
            let key = encode_hex(endpoint.id().as_bytes());
            Self { endpoint, key }
        }

        async fn tab(&self, app: &App, cookie: &str) -> Tab {
            let mut ws = app.socket(cookie).await;
            let args = json!({"publicKey":self.key,"addresses":[self.endpoint.bound_sockets()[0].to_string()]});
            let connection = invoke(&mut ws, "native_connect", args).await["connectionId"].clone();
            Tab { ws, connection }
        }

        async fn connect(&self, app: &App, cookie: &str) -> (Tab, Connection) {
            tokio::join!(self.tab(app, cookie), async {
                self.endpoint.accept().await.unwrap().await.unwrap()
            })
        }

        async fn prepare(&self, app: &App, cookie: &str, id: &str) -> Response {
            let data = json!({"hostKey":self.key,"archiveId":id});
            app.send(request("/api/downloads", cookie, Some(data)))
                .await
        }

        async fn reference(&self, app: &App, cookie: &str, id: &str) -> String {
            let response = self.prepare(app, cookie, id).await;
            assert_eq!(response.status(), StatusCode::OK);
            let download = body(response).await;
            assert_eq!(download["filename"], "weekly.zip");
            format!("/api/downloads/{}", download["id"].as_str().unwrap())
        }
    }

    #[tokio::test]
    async fn control_pairs_again_after_host_revocation_and_exposes_only_public_host_details() {
        let (app, server) = App::managed().await;
        let host = Host::new().await;
        let pair = |text: &str| {
            app.control(json!({"PairHost":{"invite_text":text,"device_name":"iori-web"}}))
        };
        let secret = auth::secret().unwrap();
        let address = host.endpoint.bound_sockets()[0].to_string();
        let mut invite = json!({
            "version":1, "hostKey":host.key, "hostName":"test", "secret":secret,
            "addresses":[address],"expiresAt":auth::now()+600_000
        });
        invite["secret"] = json!("sensitive-invalid-secret");
        assert_eq!(
            pair(&invite.to_string()).await,
            json!({"error":400,"code":"invalid_invite"})
        );

        let exchange = async |secret: &str, response: Value| {
            let mut valid = invite.clone();
            valid["secret"] = json!(secret);
            let request = pair(&valid.to_string());
            tokio::pin!(request);
            let peer = tokio::select! {
                incoming = host.endpoint.accept() => incoming.unwrap().await.unwrap(),
                _ = &mut request => panic!("pair finished before connecting to the Host"),
            };
            let (mut send, call) = read(&peer).await;
            assert_eq!(call["method"], "pair");
            assert_eq!(call["params"]["deviceName"], "iori-web");
            assert!(call["params"]["secret"] == secret);
            assert!(call["operationId"].is_string());
            write_frame(&mut send, response.to_string().as_bytes())
                .await
                .unwrap();
            send.finish().unwrap();
            request.await
        };
        let error = json!({"ok":false,"error":{"code":"invite_rejected","message":secret}});
        assert_eq!(
            exchange(&secret, error).await,
            json!({"error":403,"code":"invite_rejected"})
        );

        let public = json!({"publicKey":host.key,"hostName":"registered"});
        let result = json!({
            "host":{"publicKey":host.key,"hostName":"registered","addresses":[]},
            "device":{"publicKey":app.web.core.public_key(),"name":"iori-web","registeredAt":auth::now()}
        });
        let reply = exchange(&secret, json!({"ok":true, "result":result})).await;
        assert_eq!(reply, json!({"alreadyRegistered":false,"host":public}));
        assert_eq!(app.control(json!("Status")).await["hosts"], json!([public]));
        assert_eq!(
            app.web.core.hosts().await.unwrap()[0].metadata.addresses,
            vec![address]
        );
        // A Host revocation stops push monitoring but leaves the saved Host intact.
        app.web.push.revoked(&app.web.auth, &host.key, true);
        assert!(
            app.web
                .auth
                .revoked_push_hosts()
                .unwrap()
                .contains(&host.key)
        );
        let mut updated = result;
        updated["host"]["hostName"] = json!("reconnected");
        let fresh = auth::secret().unwrap();
        let reply = exchange(&fresh, json!({"ok":true,"result":updated})).await;
        let public = json!({"publicKey":host.key,"hostName":"reconnected"});
        assert_eq!(reply, json!({"alreadyRegistered":false,"host":public}));
        assert_eq!(app.control(json!("Status")).await["hosts"], json!([public]));
        assert!(
            !app.web
                .auth
                .revoked_push_hosts()
                .unwrap()
                .contains(&host.key)
        );
        app.control(json!("Shutdown")).await;
        server.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn closing_a_tab_stops_its_preview_on_a_shared_host_connection() {
        let app = App::start().await;
        let cookie = app.register("browser").await;
        let host = Host::new().await;
        let (mut first, peer) = host.connect(&app, &cookie).await;
        let _other = host.tab(&app, &cookie).await;
        let request = json!({"kind":"browser-preview","worktreePath":"/repo","viewport":{"width":640,"height":480,"mobile":false,"deviceScaleFactor":1},"colorScheme":"light"});
        let args = json!({"connectionId":first.connection,"streamId":42,"request":request});
        let response = json!({"ok":true,"sessionId":"s","pageId":"p","title":"","url":"","canGoBack":false,"canGoForward":false,"reattached":false});
        let (reply, (mut output, mut input)) =
            tokio::join!(invoke(&mut first.ws, "browserPreviewOpen", args), async {
                let (mut output, mut input) = peer.accept_bi().await.unwrap();
                let open = read_frame(&mut input).await.unwrap().unwrap();
                assert_eq!(serde_json::from_str::<Value>(&open).unwrap(), request);
                write_frame(&mut output, response.to_string().as_bytes())
                    .await
                    .unwrap();
                (output, input)
            });
        assert_eq!(reply, response);
        let jpeg = [2, 0, 0, 0, 1, 0, 1, 0, 1, 0, 100, 0xff, 0xd8];
        write_frame(&mut output, &jpeg).await.unwrap();
        let Message::Binary(bytes) = first.ws.next().await.unwrap().unwrap() else {
            panic!("expected JPEG");
        };
        assert_eq!(&bytes[..4], &42_u32.to_be_bytes());
        assert_eq!(&bytes[4..], &jpeg[1..]);
        first.close().await;
        assert_eq!(read_frame(&mut input).await.unwrap(), None);
        assert!(output.stopped().await.unwrap().is_some());
        assert!(peer.close_reason().is_none());
    }

    #[tokio::test]
    async fn second_tab_adds_a_reachable_address_to_the_pending_connection() {
        let app = App::start().await;
        let cookie = app.register("phone").await;
        let host = Host::new().await;
        let offline = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let mut first = app.socket(&cookie).await;
        let args =
            json!({"publicKey":host.key,"addresses":[offline.local_addr().unwrap().to_string()]});
        let pending = invoke(&mut first, "native_connect", args);
        let next = async {
            offline.recv(&mut [0; 1]).await.unwrap();
            host.connect(&app, &cookie).await
        };
        tokio::select! {
            result = async { tokio::join!(pending, next) } => {
                let (reply, (second, peer)) = result;
                assert_ne!(reply["connectionId"], second.connection);
                assert!(peer.close_reason().is_none());
            },
            _ = time::sleep(Duration::from_secs(2)) => panic!("the first tab blocked the second"),
        }
    }

    async fn read(peer: &Connection) -> (SendStream, Value) {
        let (send, mut recv) = peer.accept_bi().await.unwrap();
        let text = read_frame(&mut recv).await.unwrap().unwrap();
        (send, serde_json::from_str(&text).unwrap())
    }

    async fn respond(mut send: SendStream, result: Value) {
        let response = json!({"ok":true,"result":result});
        write_frame(&mut send, response.to_string().as_bytes())
            .await
            .unwrap();
        send.finish().unwrap();
    }

    async fn expect(peer: &Connection, method: &str, result: Value) -> Value {
        let (send, call) = read(peer).await;
        assert_eq!(call["method"], method);
        respond(send, result).await;
        call["params"]["archiveId"].clone()
    }

    #[tokio::test]
    async fn download_interrupts_when_the_file_changes_between_chunks() {
        let app = App::start().await;
        let cookie = app.register("browser").await;
        let host = Host::new().await;
        let (_tab, peer) = host.connect(&app, &cookie).await;
        for (revision, size) in [("changed", 2), ("original", 3)] {
            let data = json!({"hostKey":host.key,"root":"/project","path":"notes.txt"});
            let download = body(
                app.send(request("/api/downloads", &cookie, Some(data)))
                    .await,
            )
            .await;
            let path = format!("/api/downloads/{}", download["id"].as_str().unwrap());
            let (response, _) = tokio::join!(
                app.send(request(&path, &cookie, None)),
                expect(
                    &peer,
                    "files.read",
                    json!({"bytesBase64":"YQ==","sizeBytes":2,"revision":"original","eof":false})
                )
            );
            assert_eq!(response.status(), StatusCode::OK);
            let (result, _) = tokio::join!(
                to_bytes(response.into_body(), usize::MAX),
                expect(
                    &peer,
                    "files.read",
                    json!({"bytesBase64":"Yg==","sizeBytes":size,"revision":revision,"eof":true})
                )
            );
            assert!(result.is_err());
        }
    }

    impl Tab {
        async fn call(&mut self, method: &str, id: &str) {
            let mut params = json!({});
            if method.starts_with("files.zip.") {
                params["archiveId"] = json!(id);
            }
            if method == "files.zip.begin" {
                params["root"] = json!("/project");
                params["path"] = json!("reports/weekly");
            }
            let input = json!({"kind":"request","method":method,"params":params});
            let args = json!({"connectionId":self.connection,"json":input.to_string()});
            invoke(&mut self.ws, "native_request", args).await;
        }

        async fn begin(&mut self, peer: &Connection, id: &str) -> Value {
            let (_, remote) = tokio::join!(
                self.call("files.zip.begin", id),
                expect(peer, "files.zip.begin", json!({"name":"weekly"}))
            );
            remote
        }

        async fn status(&mut self, peer: &Connection, id: &str, state: &str) -> Value {
            let (_, remote) = tokio::join!(
                self.call("files.zip.status", id),
                expect(peer, "files.zip.status", json!({"state":state}))
            );
            remote
        }

        async fn close(mut self) {
            self.ws.close(None).await.unwrap();
            while let Some(Ok(message)) = self.ws.next().await {
                if message.is_close() {
                    break;
                }
            }
        }
    }

    #[tokio::test]
    async fn closing_the_last_tab_cancels_creating_and_ready_archives_without_references() {
        let app = App::start().await;
        let cookie = app.register("browser").await;
        let host = Host::new().await;
        let (mut tab, peer) = host.connect(&app, &cookie).await;
        let mut pending = Vec::new();
        for state in ["creating", "ready"] {
            let remote = tab.begin(&peer, state).await;
            assert_eq!(tab.status(&peer, state, state).await, remote);
            pending.push(remote);
        }
        tab.close().await;
        elapse(60).await;
        // Brief mobile backgrounding (e.g. 60s) must not cancel archive creation.
        elapse(240).await;
        for _ in 0..pending.len() {
            let id = expect(&peer, "files.zip.cancel", json!({})).await;
            pending.swap_remove(pending.iter().position(|remote| remote == &id).unwrap());
        }
        peer.closed().await;
    }

    #[tokio::test]
    async fn a_reconnected_tab_resumes_the_same_zip_when_begin_lost_its_reply() {
        let app = App::start().await;
        let cookie = app.register("browser").await;
        let host = Host::new().await;
        let (mut tab, peer) = host.connect(&app, &cookie).await;
        let (_reply, begin) = tokio::select! {
            call = read(&peer) => call,
            _ = tab.call("files.zip.begin", "job") => panic!("unexpected reply"),
        };
        assert_eq!(begin["method"], "files.zip.begin");
        let remote = &begin["params"]["archiveId"];
        tab.close().await;
        let mut resumed = host.tab(&app, &cookie).await;
        assert_eq!(&resumed.status(&peer, "job", "creating").await, remote);
        elapse(300).await;
        assert_eq!(&resumed.status(&peer, "job", "ready").await, remote);
        host.reference(&app, &cookie, "job").await;
    }

    #[tokio::test]
    async fn a_previous_tabs_deadline_does_not_cancel_the_next_tabs_transfer() {
        let app = App::start().await;
        let cookie = app.register("browser").await;
        let host = Host::new().await;
        let (mut first, peer) = host.connect(&app, &cookie).await;
        let mut second = host.tab(&app, &cookie).await;
        let remote = first.begin(&peer, "job").await;
        first.close().await;
        elapse(200).await;
        assert_eq!(second.status(&peer, "job", "creating").await, remote);
        second.close().await;
        elapse(100).await;
        let mut third = host.tab(&app, &cookie).await;
        assert_eq!(third.status(&peer, "job", "ready").await, remote);
    }

    #[tokio::test]
    async fn issued_zips_survive_socket_loss_until_get_finishes_or_is_dropped() {
        let app = App::start().await;
        let cookie = app.register("browser").await;
        let host = Host::new().await;
        let (mut tab, peer) = host.connect(&app, &cookie).await;
        let complete = tab.begin(&peer, "complete").await;
        let interrupted = tab.begin(&peer, "interrupted").await;
        let path = host.reference(&app, &cookie, "complete").await;
        assert_eq!(
            host.prepare(&app, &cookie, "complete").await.status(),
            StatusCode::NOT_FOUND
        );
        let first = json!({"data":"YQ==","size":2,"eof":false});
        let (response, remote) = tokio::join!(
            app.send(request(&path, &cookie, None)),
            expect(&peer, "files.zip.chunk", first.clone())
        );
        assert_eq!(remote, complete);
        tab.close().await;
        let path = host.reference(&app, &cookie, "interrupted").await;
        elapse(300).await;
        let _new_tab = host.tab(&app, &cookie).await;
        let (bytes, remote) = tokio::join!(
            to_bytes(response.into_body(), usize::MAX),
            expect(
                &peer,
                "files.zip.chunk",
                json!({"data":"Yg==","size":2,"eof":true})
            )
        );
        assert_eq!(bytes.unwrap(), "ab");
        assert_eq!(remote, complete);
        assert_eq!(expect(&peer, "files.zip.finish", json!({})).await, complete);
        let (response, remote) = tokio::join!(
            app.send(request(&path, &cookie, None)),
            expect(&peer, "files.zip.chunk", first)
        );
        assert_eq!(remote, interrupted);
        drop(response);
        assert_eq!(
            expect(&peer, "files.zip.cancel", json!({})).await,
            interrupted
        );
    }

    #[tokio::test]
    async fn host_reconnect_cancels_expired_zips_and_revoked_browsers_zips() {
        let app = App::start().await;
        let cookie = app.register("browser").await;
        let other = app.register("other").await;
        let host = Host::new().await;
        let (mut tab, peer) = host.connect(&app, &cookie).await;
        let mut revoked = host.tab(&app, &other).await;
        let mut pending = vec![
            tab.begin(&peer, "creating").await,
            tab.begin(&peer, "unused").await,
            revoked.begin(&peer, "revoked").await,
        ];
        host.reference(&app, &cookie, "unused").await;
        peer.close(0u32.into(), b"offline");
        while receive(&mut tab.ws).await["event"] != "native://disconnected" {}
        tab.close().await;
        let session = body(app.send(request("/api/session", &other, None)).await).await;
        let path = format!(
            "/api/browsers/{}/revoke",
            session["browserId"].as_str().unwrap()
        );
        assert_eq!(
            app.send(request(&path, &cookie, Some(json!({}))))
                .await
                .status(),
            StatusCode::NO_CONTENT
        );
        elapse(600).await;

        let (mut next, peer) = host.connect(&app, &cookie).await;
        tokio::join!(
            async {
                next.call("files.put.session", "").await;
                next.close().await;
            },
            async {
                for _ in 0..=pending.len() {
                    let (send, call) = read(&peer).await;
                    assert_eq!(call["params"]["sessionId"], app.web.session_id);
                    if call["method"] != "files.put.session" {
                        assert_eq!(call["method"], "files.zip.cancel");
                        let id = &call["params"]["archiveId"];
                        pending
                            .swap_remove(pending.iter().position(|remote| remote == id).unwrap());
                    }
                    respond(send, json!({})).await;
                }
                assert!(pending.is_empty());
            }
        );
    }
}
