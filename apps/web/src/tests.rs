mod push;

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
    let message = socket.next().await.unwrap().unwrap();
    serde_json::from_str(message.to_text().unwrap()).unwrap()
}

async fn invoke(socket: &mut Socket, command: &str, args: Value) -> Value {
    let request = json!({"id":1,"command":command,"args":args});
    socket
        .send(Message::Text(request.to_string().into()))
        .await
        .unwrap();
    let reply = receive(socket).await;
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
