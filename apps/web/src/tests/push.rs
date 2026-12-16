use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use p256::{
    PublicKey, SecretKey,
    elliptic_curve::{Generate, sec1::ToSec1Point},
};

const CONFIG: &str = "/api/push/config";
const SETTINGS: &str = "/api/push/settings";
const SUBSCRIBE: &str = "/api/push/subscribe";
const UNSUBSCRIBE: &str = "/api/push/unsubscribe";

fn settings(repeated: bool) -> Value {
    json!({"language":"ja","waiting":true,"done":false,"repeatedOutput":repeated})
}

fn subscription(key: &SecretKey) -> Value {
    json!({"settings":settings(true),"subscription":{
        "endpoint":"https://push.example/first?token=x",
        "keys":{
            "p256dh":URL_SAFE_NO_PAD.encode(key.public_key().to_sec1_point(false).as_bytes()),
            "auth":URL_SAFE_NO_PAD.encode([7;16]),
        },
    }})
}

async fn push(app: &App, path: &str, cookie: &str, data: Option<Value>) -> Value {
    let response = app.send(request(path, cookie, data)).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[CACHE_CONTROL], "no-store");
    body(response).await
}

#[tokio::test]
async fn push_endpoints_require_session_origin_and_csrf_header() {
    let app = App::start().await;
    let cookie = app.register("phone").await;
    for path in [CONFIG, SUBSCRIBE, SETTINGS, UNSUBSCRIBE] {
        let req = |cookie: &str| request(path, cookie, (path != CONFIG).then(|| json!({})));
        assert_eq!(app.send(req("")).await.status(), StatusCode::UNAUTHORIZED);
        for (header, value) in [
            (HOST, "elsewhere.example"),
            (ORIGIN, "https://elsewhere.example"),
            ("sec-fetch-site".parse().unwrap(), "cross-site"),
        ] {
            let mut request = req(&cookie);
            request.headers_mut().insert(header, value.parse().unwrap());
            assert_eq!(app.send(request).await.status(), StatusCode::FORBIDDEN);
        }
        if path != CONFIG {
            for header in ["origin", "x-iori-request"] {
                let mut request = req(&cookie);
                request.headers_mut().remove(header);
                assert_eq!(app.send(request).await.status(), StatusCode::FORBIDDEN);
            }
        }
    }
}

#[tokio::test]
async fn push_rejects_invalid_endpoints_keys_settings_and_oversized_json() {
    let app = App::start().await;
    let cookie = app.register("phone").await;
    let input = subscription(&SecretKey::generate());
    for endpoint in [
        "http://push.example/token",
        "https://u:p@push.example/path",
        "https://push.example:0/",
        "https://push.example/path\n",
        "https://localhost/path",
        "https://[::1]/",
        "https://10.0.0.1/",
        &format!("https://push.example/{}", "a".repeat(2048)),
    ] {
        let mut invalid = input.clone();
        invalid["subscription"]["endpoint"] = json!(endpoint);
        assert_eq!(
            app.send(request(SUBSCRIBE, &cookie, Some(invalid)))
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
    let mut point = [0u8; 65];
    point[0] = 4;
    for (name, value) in [
        ("p256dh", URL_SAFE_NO_PAD.encode(point)),
        ("p256dh", URL_SAFE_NO_PAD.encode([1; 33])),
        ("auth", URL_SAFE_NO_PAD.encode([1; 15])),
        ("auth", "a".repeat(22)),
    ] {
        let mut invalid = input.clone();
        invalid["subscription"]["keys"][name] = json!(value);
        assert_eq!(
            app.send(request(SUBSCRIBE, &cookie, Some(invalid)))
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
    let mut invalid = input;
    invalid["settings"]["language"] = json!("fr");
    for (path, value) in [
        (SETTINGS, invalid["settings"].clone()),
        (SUBSCRIBE, invalid),
    ] {
        assert!(
            app.send(request(path, &cookie, Some(value)))
                .await
                .status()
                .is_client_error()
        );
    }
    let oversized = json!({"text":"x".repeat(8192)});
    assert_eq!(
        app.send(request(SUBSCRIBE, &cookie, Some(oversized)))
            .await
            .status(),
        StatusCode::PAYLOAD_TOO_LARGE
    );
    assert_eq!(push(&app, CONFIG, &cookie, None).await["enabled"], false);
}

#[tokio::test]
async fn subscription_settings_and_revocation_are_scoped_to_the_browser() {
    let app = App::start().await;
    let phone = app.register("phone").await;
    let other = app.register("desktop").await;
    let initial = push(&app, CONFIG, &phone, None).await;
    let public = initial["vapidPublicKey"].as_str().unwrap();
    let point = URL_SAFE_NO_PAD.decode(public).unwrap();
    assert_eq!(point.len(), 65);
    assert_eq!(point[0], 4);
    PublicKey::from_sec1_bytes(&point).unwrap();
    assert_eq!(
        initial,
        json!({
            "enabled":false,"endpointHash":null,"vapidPublicKey":public,
            "settings":{"language":"en","waiting":true,"done":true,"repeatedOutput":false},
        })
    );
    let save = push(&app, SETTINGS, &phone, Some(settings(false))).await;
    assert_eq!(save["settings"], settings(false));
    assert_eq!(save["enabled"], false);
    let sub = subscription(&SecretKey::generate());
    let enabled = push(&app, SUBSCRIBE, &phone, Some(sub.clone())).await;
    assert_eq!(
        enabled,
        json!({
            "enabled":true,"endpointHash":"71bb686edb8f7448b1b64526da7b2af371ab59084054d6f8c74c77f28a5307cd",
            "settings":settings(true),"vapidPublicKey":public,
        })
    );
    assert_eq!(push(&app, CONFIG, &other, None).await, initial);
    let dir = app._dir;
    drop(app.web);
    let web = Web::open(
        dir.path(),
        Site::parse(SITE_URL).unwrap(),
        Default::default(),
    )
    .await
    .unwrap();
    let app = App { web, _dir: dir };
    assert_eq!(push(&app, CONFIG, &phone, None).await, enabled);
    let disabled = push(&app, UNSUBSCRIBE, &phone, Some(json!({}))).await;
    assert_eq!(disabled["settings"], settings(true));
    assert_eq!(disabled["enabled"], false);
    assert!(disabled["endpointHash"].is_null());
    assert!(app.web.auth.subscribers().unwrap().is_empty());
    push(&app, SUBSCRIBE, &phone, Some(sub)).await;
    let id = app.web.auth.subscribers().unwrap()[0].browser.clone();
    let path = format!("/api/browsers/{id}/revoke");
    assert_eq!(
        app.send(request(&path, &other, Some(json!({}))))
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    assert!(app.web.auth.subscribers().unwrap().is_empty());
    assert_eq!(
        app.send(request(CONFIG, &phone, None)).await.status(),
        StatusCode::UNAUTHORIZED
    );
}

use aes_gcm::{Aes128Gcm, KeyInit, Nonce, aead::Aead};
use axum::{Router, body::Bytes, http::HeaderMap, routing::post};
use hkdf::Hkdf;
use iori_client_core::{encode_hex, read_frame, write_frame};
use iroh::endpoint::{Builder, Connection, SendStream, presets};
use sha2::Sha256;
use tokio::sync::mpsc;

fn decrypt(bytes: &[u8], key: &SecretKey) -> Value {
    let (salt, record) = bytes.split_at(16);
    assert_eq!(record[4], 65);
    let (sender, ciphertext) = record[5..].split_at(65);
    let public = PublicKey::from_sec1_bytes(sender).unwrap();
    let shared = p256::ecdh::diffie_hellman(key.to_nonzero_scalar(), public.as_affine());
    let ua = key.public_key().to_sec1_point(false);
    let info = [b"WebPush: info\0".as_slice(), ua.as_bytes(), sender].concat();
    let mut ikm = [0; 32];
    Hkdf::<Sha256>::new(Some(&[7; 16]), shared.raw_secret_bytes())
        .expand(&info, &mut ikm)
        .unwrap();
    let prk = Hkdf::<Sha256>::new(Some(salt), &ikm);
    let mut cek = [0; 16];
    let mut nonce = [0; 12];
    prk.expand(b"Content-Encoding: aes128gcm\0", &mut cek)
        .unwrap();
    prk.expand(b"Content-Encoding: nonce\0", &mut nonce)
        .unwrap();
    let mut text = Aes128Gcm::new_from_slice(&cek)
        .unwrap()
        .decrypt(&Nonce::from(nonce), ciphertext)
        .unwrap();
    assert_eq!(text.pop(), Some(2));
    serde_json::from_slice(&text).unwrap()
}

async fn host_request(peer: &Connection) -> (SendStream, Value) {
    let (send, mut recv) = peer.accept_bi().await.unwrap();
    let request = read_frame(&mut recv).await.unwrap().unwrap();
    (send, serde_json::from_str(&request).unwrap())
}

async fn respond(mut send: SendStream, result: Value) {
    write_frame(
        &mut send,
        json!({"ok":true,"result":result}).to_string().as_bytes(),
    )
    .await
    .unwrap();
    send.finish().unwrap();
}

async fn expect_sync(peer: &Connection, repeated: bool) {
    let (send, request) = host_request(peer).await;
    assert_eq!(request["method"], "notifications.push.set");
    assert_eq!(
        request["params"],
        json!({"language":"en","waiting":false,"done":false,"repeatedOutput":repeated})
    );
    respond(send, json!({})).await;
}

async fn mock_push(app: &App) -> mpsc::UnboundedReceiver<(HeaderMap, Bytes)> {
    let (tx, messages) = mpsc::unbounded_channel();
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    app.web.push.mock_endpoint(listener.local_addr().unwrap());
    tokio::spawn(async move {
        let handler = move |headers: HeaderMap, body: Bytes| async move {
            tx.send((headers, body)).unwrap();
            StatusCode::CREATED
        };
        axum::serve(listener, Router::new().route("/", post(handler)))
            .await
            .unwrap();
    });

    messages
}

async fn mock_host() -> iroh::Endpoint {
    Builder::new(presets::Minimal)
        .clear_ip_transports()
        .bind_addr((std::net::Ipv4Addr::LOCALHOST, 0))
        .unwrap()
        .alpns(vec![b"iori".to_vec()])
        .bind()
        .await
        .unwrap()
}

async fn initial_lists(host: &iroh::Endpoint, terminals: Value) -> (Connection, SendStream) {
    let peer = host.accept().await.unwrap().await.unwrap();
    let (mut events, subscribe) = host_request(&peer).await;
    assert_eq!(subscribe["method"], "events");
    write_frame(&mut events, br#"{"type":"snapshot"}"#)
        .await
        .unwrap();
    let mut methods = std::collections::HashSet::from([
        "notifications.push.set",
        "terminal.list",
        "folders.history",
        "teams.children",
    ]);
    while !methods.is_empty() {
        let (send, request) = host_request(&peer).await;
        let method = request["method"].as_str().unwrap();
        assert!(methods.remove(method));
        let result = match method {
            "notifications.push.set" => {
                assert_eq!(request["params"]["repeatedOutput"], false);
                assert!(request["params"].get("subscription").is_none());
                json!({})
            }
            "terminal.list" => json!({"terminals":terminals}),
            "folders.history" => {
                json!({"folders":[{"kind":"git","workspacePath":"/source/repo","path":"/source/topic"}]})
            }
            "teams.children" => json!({"children":[]}),
            _ => unreachable!(),
        };
        respond(send, result).await;
    }
    (peer, events)
}

#[tokio::test]
async fn reconnect_notifies_only_a_new_unresolved_wait_from_the_list() {
    let app = App::start().await;
    let phone = app.register("phone").await;
    let key = SecretKey::generate();
    let mut messages = mock_push(&app).await;
    let host = mock_host().await;
    let mut sub = subscription(&key);
    sub["settings"] = settings(false);
    sub["settings"]["done"] = json!(true);
    push(&app, SUBSCRIBE, &phone, Some(sub)).await;
    let mut socket = app.socket(&phone).await;
    invoke(
        &mut socket,
        "native_save_host",
        json!({"host":{
            "publicKey":encode_hex(host.id().as_bytes()), "hostName":"test",
            "addresses":[host.bound_sockets()[0].to_string()]
        }}),
    )
    .await;
    socket.close(None).await.unwrap();

    let wait = |id: &str, since: i64, summary: &str| {
        json!({
            "id":id,"cwd":"/project","cli":{"name":"CLI"},
            "cliStatus":{"state":"waiting","since":since,"waitingSince":since,
                "attention":{"kind":"approval","summary":summary}}
        })
    };
    let existing = wait("existing", 1, "before subscription");
    let (peer, mut events) = initial_lists(&host, json!([existing])).await;
    let same = wait("unchanged", 2, "unchanged");
    for (terminal, expected) in [(same.clone(), "unchanged"), (wait("t", 3, "A"), "A")] {
        let event = json!({"type":"terminal.updated","terminal":terminal});
        write_frame(&mut events, event.to_string().as_bytes())
            .await
            .unwrap();
        assert_eq!(
            decrypt(&messages.recv().await.unwrap().1, &key)["body"],
            expected
        );
    }
    peer.close(0u32.into(), b"offline");

    // No events for these terminals after reconnect. Only the new wait B merits a push.
    let done = json!({"id":"done","cwd":"/project","cli":{"name":"CLI"},
        "cliStatus":{"state":"done","since":4,"response":"completed offline"}});
    let (_peer, mut events) =
        initial_lists(&host, json!([existing, same, done, wait("t", 5, "B")])).await;
    let next = json!({"type":"terminal.updated","terminal":wait("next",6,"next event")});
    write_frame(&mut events, next.to_string().as_bytes())
        .await
        .unwrap();
    for expected in ["B", "next event"] {
        assert_eq!(
            decrypt(&messages.recv().await.unwrap().1, &key)["body"],
            expected
        );
    }
}

#[tokio::test]
async fn background_events_are_encrypted_and_only_the_monitor_controls_shared_host_settings() {
    let app = App::start().await;
    let phone = app.register("phone").await;
    let pc = app.register("pc").await;
    let key = SecretKey::generate();
    let mut messages = mock_push(&app).await;
    let host = mock_host().await;
    let host_key = encode_hex(host.id().as_bytes());
    let addresses = vec![host.bound_sockets()[0].to_string()];
    let mut mobile = app.socket(&phone).await;
    let mut desktop = app.socket(&pc).await;
    invoke(
        &mut mobile,
        "native_web_presence",
        json!({"visible":true,"hostKey":host_key,"terminalId":"t"}),
    )
    .await;
    mobile.close(None).await.unwrap();
    invoke(
        &mut desktop,
        "native_save_view",
        json!({"scope":"forgotten-hosts","value":[host_key]}),
    )
    .await;
    let mut sub = subscription(&key);
    sub["settings"] = settings(false);
    push(&app, SUBSCRIBE, &phone, Some(sub)).await;
    let mut other = subscription(&SecretKey::generate());
    other["subscription"]["endpoint"] = json!("https://push.example/pc");
    push(&app, SUBSCRIBE, &pc, Some(other)).await;
    invoke(
        &mut desktop,
        "native_save_host",
        json!({"host":{
            "publicKey":host_key,"hostName":"test","addresses":addresses
        }}),
    )
    .await;
    desktop.close(None).await.unwrap();

    let (peer, mut events) = initial_lists(&host, json!([])).await;
    let update = json!({"type":"terminal.updated","terminal":{
        "id":"t","cwd":"/source/topic","cli":{"name":"Codex"},
        "cliStatus":{"state":"waiting","since":7,"waitingSince":7,
            "attention":{"kind":"question","summary":"Next? token=protected"}}
    }});
    write_frame(&mut events, update.to_string().as_bytes())
        .await
        .unwrap();
    let (headers, body) = messages.recv().await.unwrap();
    assert_eq!(headers["ttl"], "86400");
    assert_eq!(headers[CONTENT_ENCODING], "aes128gcm");
    assert!(
        headers[AUTHORIZATION]
            .to_str()
            .unwrap()
            .starts_with("vapid t=")
    );
    let notice = decrypt(&body, &key);
    assert!(notice["id"].is_string());
    assert_eq!(
        notice,
        json!({
            "v":1,"id":notice["id"],"kind":"waiting","title":"repo / topic - Codex 入力待ち",
            "body":"Next? token=[redacted]","target":{"hostKey":host_key,"terminalId":"t"}
        })
    );

    let mut desktop = app.socket(&pc).await;
    invoke(
        &mut desktop,
        "native_save_view",
        json!({"scope":"forgotten-hosts","value":[]}),
    )
    .await;
    expect_sync(&peer, true).await;
    let browser = app
        .web
        .auth
        .authenticate(pc.split_once('=').unwrap().1)
        .unwrap();
    let lease = app.web.hub.lease(&app.web, None, &host_key).unwrap();
    let link = crate::socket::Link {
        host: host_key,
        raw: lease.raw.clone(),
    };
    let direct =
        json!({"kind":"request","method":"notifications.push.set","params":settings(false)})
            .to_string();
    tokio::select! {
        result=crate::transfer::request(&app.web,&browser,1,link,&direct,None)=>assert!(result.is_err()),
        _=peer.accept_bi()=>panic!("a browser bypassed the aggregate"),
    }
    drop(lease);
    push(&app, SETTINGS, &pc, Some(settings(false))).await;
    expect_sync(&peer, false).await;
    push(&app, SETTINGS, &phone, Some(settings(true))).await;
    expect_sync(&peer, true).await;
    push(&app, UNSUBSCRIBE, &pc, Some(json!({}))).await;
    push(&app, UNSUBSCRIBE, &phone, Some(json!({}))).await;
    expect_sync(&peer, false).await;
    peer.closed().await;
}
