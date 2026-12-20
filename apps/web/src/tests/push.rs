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
        (SETTINGS, json!({})),
        (SETTINGS, json!({"waiting":true,"done":null})),
        (SETTINGS, json!({"waiting":null})),
        (SETTINGS, json!({"repeatedOutput":null})),
        (SETTINGS, json!({"language":null})),
        (SETTINGS, json!({"done":false,"repeated":true})),
    ] {
        assert_eq!(
            app.send(request(path, &cookie, Some(value))).await.status(),
            StatusCode::BAD_REQUEST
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

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tabs_merge_settings_and_resubscribe_with_only_the_explicit_changes() {
    let app = Arc::new(App::start().await);
    let cookie = app.register("phone").await;
    let mut sub = subscription(&SecretKey::generate());
    sub.as_object_mut().unwrap().remove("settings");
    let defaults = push(&app, SUBSCRIBE, &cookie, Some(sub.clone())).await;
    assert_eq!(
        defaults["settings"],
        json!({"language":"en","waiting":true,"done":true,"repeatedOutput":false})
    );
    let start = Arc::new(tokio::sync::Barrier::new(2));
    let change = |patch| {
        let (app, cookie, start) = (app.clone(), cookie.clone(), start.clone());
        tokio::spawn(async move {
            start.wait().await;
            push(&app, SETTINGS, &cookie, Some(patch)).await
        })
    };
    let first = change(json!({"waiting":false}));
    let second = change(json!({"done":false}));
    for result in [first.await.unwrap(), second.await.unwrap()] {
        assert_eq!(result["settings"]["language"], "en");
        assert_eq!(result["settings"]["repeatedOutput"], false);
        assert!(result["settings"]["waiting"].is_boolean());
        assert!(result["settings"]["done"].is_boolean());
    }
    let saved = push(
        &app,
        SETTINGS,
        &cookie,
        Some(json!({"repeatedOutput":true})),
    )
    .await;
    let mut expected = json!({"language":"en","waiting":false,"done":false,"repeatedOutput":true});
    assert_eq!(saved["settings"], expected);
    push(&app, UNSUBSCRIBE, &cookie, Some(json!({}))).await;
    sub["settings"] = json!({"language":"ja"});
    expected["language"] = json!("ja");
    assert_eq!(
        push(&app, SUBSCRIBE, &cookie, Some(sub.clone())).await["settings"],
        expected
    );
    sub.as_object_mut().unwrap().remove("settings");
    assert_eq!(
        push(&app, SUBSCRIBE, &cookie, Some(sub)).await["settings"],
        expected
    );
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

type Messages = mpsc::UnboundedReceiver<(HeaderMap, Bytes)>;

async fn subscribed_phone() -> (App, String, SecretKey) {
    let app = App::start().await;
    let phone = app.register("phone").await;
    let key = SecretKey::generate();
    let mut sub = subscription(&key);
    sub["settings"] = settings(false);
    push(&app, SUBSCRIBE, &phone, Some(sub)).await;
    (app, phone, key)
}

async fn mock_push(app: &App) -> Messages {
    mock_responses(app, || async { StatusCode::CREATED }).await
}

async fn mock_responses<R: axum::response::IntoResponse, F: Future<Output = R> + Send + 'static>(
    app: &App,
    reply: impl Fn() -> F + Clone + Send + Sync + 'static,
) -> Messages {
    let (tx, messages) = mpsc::unbounded_channel();
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    app.web.push.mock_endpoint(listener.local_addr().unwrap());
    tokio::spawn(async move {
        let handler = move |headers: HeaderMap, body: Bytes| async move {
            tx.send((headers, body)).unwrap();
            reply().await
        };
        axum::serve(listener, Router::new().route("/", post(handler)))
            .await
            .unwrap();
    });

    messages
}

async fn mock_retry_after<const N: usize>(
    app: &App,
    replies: [(u16, &'static str); N],
) -> Messages {
    let replies = Arc::new(std::sync::Mutex::new(replies.into_iter()));
    mock_responses(app, move || {
        let (code, wait) = replies.lock().unwrap().next().unwrap();
        async move { (StatusCode::from_u16(code).unwrap(), [(RETRY_AFTER, wait)]) }
    })
    .await
}

async fn block_first_push(app: &App) -> (tokio::sync::oneshot::Sender<()>, Messages) {
    let (release, blocked) = tokio::sync::oneshot::channel();
    let first = Arc::new(std::sync::Mutex::new(Some(blocked)));
    let messages = mock_responses(app, move || {
        let blocked = first.lock().unwrap().take();
        async move {
            if let Some(blocked) = blocked {
                blocked.await.unwrap();
            }
            StatusCode::CREATED
        }
    })
    .await;
    (release, messages)
}

async fn watch_host(app: &App, cookie: &str) -> (iroh::Endpoint, Connection, SendStream) {
    let host = mock_host().await;
    let mut socket = app.socket(cookie).await;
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
    let (peer, events) = initial_lists(&host, json!([])).await;
    (host, peer, events)
}

async fn send_wait(events: &mut SendStream, id: &str, since: i64) {
    let event = json!({"type":"terminal.updated","terminal":{
        "id":id,"cwd":"/source/topic","cli":{"name":"CLI"},
        "cliStatus":{"state":"waiting","since":since,"waitingSince":since}
    }});
    write_frame(events, event.to_string().as_bytes())
        .await
        .unwrap();
}

#[tokio::test]
async fn retry_limit_keeps_the_subscription_delay_for_the_next_host() {
    let (app, phone, key) = subscribed_phone().await;
    let mut messages = mock_retry_after(
        &app,
        [
            (429, "1"),
            (503, "Wed, 21 Oct 2015 07:28:00 GMT"),
            (429, "1"),
            (201, "0"),
        ],
    )
    .await;
    let (_one, _peer, mut first) = watch_host(&app, &phone).await;
    let (_two, _other_peer, mut second) = watch_host(&app, &phone).await;
    let start = tokio::time::Instant::now();
    send_wait(&mut first, "a", 1).await;
    let (initial, body) = messages.recv().await.unwrap();
    assert_eq!(decrypt(&body, &key)["target"]["terminalId"], "a");
    let db = rusqlite::Connection::open(app._dir.path().join(crate::storage::AUTH_FILE)).unwrap();
    db.execute(
        "UPDATE vapid_tokens SET expires=?1",
        [auth::now() / 1000 + 120],
    )
    .unwrap();
    send_wait(&mut second, "b", 2).await;
    for _ in 0..2 {
        let (headers, body) = messages.recv().await.unwrap();
        assert_eq!(decrypt(&body, &key)["target"]["terminalId"], "a");
        assert_eq!(headers["topic"], initial["topic"]);
        assert!(headers[AUTHORIZATION] != initial[AUTHORIZATION]);
        assert!(start.elapsed() >= std::time::Duration::from_secs(1));
    }
    let (_, body) = messages.recv().await.unwrap();
    assert_eq!(decrypt(&body, &key)["target"]["terminalId"], "b");
    assert!(start.elapsed() >= std::time::Duration::from_secs(2));
}

#[tokio::test]
async fn blocked_request_serializes_hosts_only_for_its_own_subscription() {
    let (app, phone, phone_key) = subscribed_phone().await;
    let pc = app.register("desktop").await;
    let pc_key = SecretKey::generate();
    let (release, mut messages) = block_first_push(&app).await;
    let (_one, first_peer, mut first) = watch_host(&app, &phone).await;
    let (_two, second_peer, mut second) = watch_host(&app, &phone).await;
    send_wait(&mut first, "a", 1).await;
    let (_, body) = messages.recv().await.unwrap();
    assert_eq!(decrypt(&body, &phone_key)["target"]["terminalId"], "a");
    let mut desktop = subscription(&pc_key);
    desktop["subscription"]["endpoint"] = json!("https://push.example/pc");
    push(&app, SUBSCRIBE, &pc, Some(desktop)).await;
    expect_sync(&first_peer, true).await;
    expect_sync(&second_peer, true).await;
    send_wait(&mut second, "b", 2).await;
    let (pc_headers, body) = messages.recv().await.unwrap();
    let notice = decrypt(&body, &pc_key);
    assert_eq!(notice["target"]["terminalId"], "b");
    release.send(()).unwrap();
    let (phone_headers, body) = messages.recv().await.unwrap();
    assert_eq!(decrypt(&body, &phone_key), notice);
    assert_ne!(phone_headers["topic"], pc_headers["topic"]);
}

#[tokio::test]
async fn a_full_delivery_queue_preserves_waits_and_evicts_old_completions() {
    let (app, phone, key) = subscribed_phone().await;
    push(&app, SETTINGS, &phone, Some(json!({"done":true}))).await;
    let (release, mut messages) = block_first_push(&app).await;
    let (_host, peer, mut events) = watch_host(&app, &phone).await;
    send_wait(&mut events, "first", 1).await;
    messages.recv().await.unwrap();
    send_wait(&mut events, "urgent", 1).await;
    for id in 0..64 {
        let event = json!({"type":"terminal.updated","terminal":{
            "id":id.to_string(),"cwd":"/dir","cli":{"name":"CLI"},
            "cliStatus":{"state":"done","since":1}
        }});
        write_frame(&mut events, event.to_string().as_bytes())
            .await
            .unwrap();
    }
    // A later Host request confirms the monitor kept consuming events.
    write_frame(&mut events, br#"{"type":"folders.changed"}"#)
        .await
        .unwrap();
    let (send, request) = host_request(&peer).await;
    assert_eq!(request["method"], "folders.history");
    respond(send, json!({"folders":[]})).await;
    release.send(()).unwrap();
    for expected in ["urgent", "2"] {
        let (_, body) = messages.recv().await.unwrap();
        assert_eq!(decrypt(&body, &key)["target"]["terminalId"], expected);
    }
}

#[tokio::test]
async fn overflowing_host_events_abandon_a_blocked_request_and_resync_from_lists() {
    let (app, phone, key) = subscribed_phone().await;
    let mut messages = mock_push(&app).await;
    let (host, peer, mut events) = watch_host(&app, &phone).await;
    write_frame(&mut events, br#"{"type":"folders.changed"}"#)
        .await
        .unwrap();
    let (_unanswered, request) = host_request(&peer).await;
    assert_eq!(request["method"], "folders.history");
    for _ in 0..=128 {
        write_frame(
            &mut events,
            br#"{"type":"terminal.closed","terminalId":"t"}"#,
        )
        .await
        .unwrap();
    }
    peer.closed().await;
    let waiting = json!({"id":"t","cwd":"/dir","cli":{"name":"CLI"},
        "cliStatus":{"state":"waiting","since":2,"waitingSince":2}});
    let (_peer, _events) = initial_lists(&host, json!([waiting])).await;
    let (_, body) = messages.recv().await.unwrap();
    assert_eq!(decrypt(&body, &key)["target"]["terminalId"], "t");
}

#[tokio::test]
async fn unsubscribe_and_new_registration_discard_retries_for_the_old_subscription() {
    for unsubscribe in [true, false] {
        let (app, phone, key) = subscribed_phone().await;
        let pc = app.register("pc").await;
        // Keep the same Host monitor alive through removal of the phone.
        let mut desktop = subscription(&key);
        desktop["subscription"]["endpoint"] = json!("https://push.example/pc");
        desktop["settings"] = json!({"waiting":false});
        push(&app, SUBSCRIBE, &pc, Some(desktop)).await;
        let mut messages = mock_retry_after(&app, [(503, "1"), (503, "2"), (201, "0")]).await;
        let (_host, peer, mut events) = watch_host(&app, &phone).await;
        send_wait(&mut events, "old", 1).await;
        let (_, body) = messages.recv().await.unwrap();
        assert_eq!(decrypt(&body, &key)["target"]["terminalId"], "old");
        if unsubscribe {
            push(&app, UNSUBSCRIBE, &phone, Some(json!({}))).await;
            push(&app, SETTINGS, &pc, Some(settings(true))).await;
        } else {
            push(&app, SUBSCRIBE, &phone, Some(subscription(&key))).await;
        }
        expect_sync(&peer, true).await;
        send_wait(&mut events, "new", 2).await;
        // The new subscription retries later than the previous one's deadline.
        for _ in 0..2 {
            let (_, body) = messages.recv().await.unwrap();
            assert_eq!(decrypt(&body, &key)["target"]["terminalId"], "new");
        }
    }
}

#[tokio::test]
async fn resolved_candidates_and_failed_history_writes_invalidate_waiting_retries() {
    let (app, phone, key) = subscribed_phone().await;
    let mut messages = mock_responses(&app, || async {
        (StatusCode::SERVICE_UNAVAILABLE, [(RETRY_AFTER, "1")])
    })
    .await;
    let (_host, peer, mut events) = watch_host(&app, &phone).await;
    for (state, waiting) in [("waiting", "capacity"), ("running", "candidates")] {
        let mut event = json!({"type":"teams.child.updated", "child":{
            "id":state,"title":"Build","teamId":state,"notified":true,
            "state":"waiting","waiting":"candidates"
        }});
        write_frame(&mut events, event.to_string().as_bytes())
            .await
            .unwrap();
        let (_, body) = messages.recv().await.unwrap();
        assert_eq!(decrypt(&body, &key)["target"]["terminalId"], state);
        event["child"]["state"] = json!(state);
        event["child"]["waiting"] = json!(waiting);
        write_frame(&mut events, event.to_string().as_bytes())
            .await
            .unwrap();
    }
    send_wait(&mut events, "old", 1).await;
    let (_, body) = messages.recv().await.unwrap();
    assert_eq!(decrypt(&body, &key)["target"]["terminalId"], "old");
    let db = rusqlite::Connection::open(app._dir.path().join(crate::storage::AUTH_FILE)).unwrap();
    db.execute_batch(
        "CREATE TRIGGER fail_seen BEFORE INSERT ON push_seen
         BEGIN SELECT RAISE(ABORT,'unavailable'); END;",
    )
    .unwrap();
    write_frame(
        &mut events,
        br#"{"type":"terminal.closed","terminalId":"old"}"#,
    )
    .await
    .unwrap();
    write_frame(&mut events, br#"{"type":"folders.changed"}"#)
        .await
        .unwrap();
    let (send, request) = host_request(&peer).await;
    assert_eq!(request["method"], "folders.history");
    db.execute_batch("DROP TRIGGER fail_seen").unwrap();
    respond(send, json!({"folders":[]})).await;
    send_wait(&mut events, "new", 2).await;
    let (_, body) = messages.recv().await.unwrap();
    assert_eq!(decrypt(&body, &key)["target"]["terminalId"], "new");
}

#[tokio::test]
async fn retry_skips_resolved_closed_visible_disabled_and_replaced_waits() {
    let (app, phone, key) = subscribed_phone().await;
    let (times, mut sent) = mpsc::unbounded_channel();
    let mut messages = mock_responses(&app, move || {
        times.send(tokio::time::Instant::now()).unwrap();
        async { (StatusCode::TOO_MANY_REQUESTS, [(RETRY_AFTER, "1")]) }
    })
    .await;
    let (host, peer, mut events) = watch_host(&app, &phone).await;
    let mut socket = app.socket(&phone).await;
    let host_key = encode_hex(host.id().as_bytes());
    for id in ["resolved", "closed", "seen", "disabled", "replaced"] {
        send_wait(&mut events, id, 1).await;
        let (_, body) = messages.recv().await.unwrap();
        let start = sent.recv().await.unwrap();
        assert_eq!(decrypt(&body, &key)["target"]["terminalId"], id);
        match id {
            "resolved" => {
                let event = json!({"type":"terminal.updated","terminal":{
                    "id":id,"cli":{"name":"CLI"},"cliStatus":{"state":"active","since":2}
                }});
                write_frame(&mut events, event.to_string().as_bytes())
                    .await
                    .unwrap();
            }
            "closed" => {
                let event = json!({"type":"terminal.closed","terminalId":id});
                write_frame(&mut events, event.to_string().as_bytes())
                    .await
                    .unwrap();
            }
            "seen" => {
                for visible in [true, false] {
                    invoke(
                        &mut socket,
                        "native_web_presence",
                        json!({
                            "visible":visible,"hostKey":host_key,"terminalId":id
                        }),
                    )
                    .await;
                }
            }
            "disabled" => {
                for waiting in [false, true] {
                    push(
                        &app,
                        SETTINGS,
                        &phone,
                        Some(json!({
                            "waiting":waiting,"repeatedOutput":!waiting
                        })),
                    )
                    .await;
                    expect_sync(&peer, !waiting).await;
                }
            }
            _ => {
                let event = json!({"type":"terminal.updated","terminal":{
                    "id":id,"cwd":"/dir","cli":{"name":"CLI"},"title":"new wait",
                    "cliStatus":{"state":"waiting","since":2,"waitingSince":2}
                }});
                write_frame(&mut events, event.to_string().as_bytes())
                    .await
                    .unwrap();
                let (_, body) = messages.recv().await.unwrap();
                assert_eq!(decrypt(&body, &key)["body"], "new wait");
                assert!(start.elapsed() >= std::time::Duration::from_secs(1));
            }
        }
    }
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
