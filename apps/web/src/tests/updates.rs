use super::*;
use crate::{cli::manage_json, storage, updates};

const STATUS: &str = "/api/updates/status";
const CHECK: &str = "/api/updates/check";
const APPLY: &str = "/api/updates/apply";
const CHANNEL: &str = "/api/updates/channel";

fn status(cookie: &str) -> Request<Body> {
    request(STATUS, cookie, None)
}

#[tokio::test]
async fn updates_require_browser_authentication_and_request_headers() {
    let app = App::start().await;
    let cookie = app.register("phone").await;
    assert_eq!(
        app.send(status("")).await.status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(app.send(status(&cookie)).await.status(), StatusCode::OK);
    for (header, value) in [
        (HOST, "other.example"),
        (ORIGIN, "https://other.example"),
        (HeaderName::from_static("sec-fetch-site"), "cross-site"),
    ] {
        let mut req = status(&cookie);
        req.headers_mut().insert(header, value.parse().unwrap());
        assert_eq!(app.send(req).await.status(), StatusCode::FORBIDDEN);
    }
    for path in [CHECK, APPLY, CHANNEL] {
        let req = |cookie: &str| request(path, cookie, Some(json!({})));
        assert_eq!(app.send(req("")).await.status(), StatusCode::UNAUTHORIZED);
        for key in ["origin", "x-iori-request"] {
            let mut missing = req(&cookie);
            missing.headers_mut().remove(key);
            assert_eq!(app.send(missing).await.status(), StatusCode::FORBIDDEN);
        }
    }
    let routes = updates::routes(true).with_state(app.web);
    let response = routes.clone().oneshot(status(&cookie)).await.unwrap();
    let docker = body(response).await;
    assert_eq!(docker["installMode"], "docker");
    assert_eq!(docker["canSelfUpdate"], false);
    let req = request(APPLY, &cookie, Some(json!({"version":"1.0.0"})));
    let denied = routes.oneshot(req).await.unwrap();
    assert_eq!(denied.status(), StatusCode::CONFLICT);
    assert_eq!(body(denied).await["error"], "external_management");
}

#[tokio::test]
async fn external_http_can_read_but_cannot_change_or_apply_updates() {
    let dir = tempfile::tempdir().unwrap();
    let origin = "http://web.example:8787";
    let web = Web::open(dir.path(), Site::parse(origin).unwrap(), Default::default())
        .await
        .unwrap();
    let invite = web.auth.invite(origin, "cli:", auth::now()).unwrap();
    let token = web
        .auth
        .accept(&invite.code, "browser", auth::now())
        .unwrap();
    let cookie = format!("iori_session={token}");
    let app = App { web, _dir: dir };
    for path in [STATUS, CHANNEL, APPLY] {
        let mut req = match path {
            STATUS => status(&cookie),
            CHANNEL => request(path, &cookie, Some(json!({"channel":"prerelease"}))),
            _ => request(path, &cookie, Some(json!({"version":"1.0.0"}))),
        };
        req.headers_mut()
            .insert(HOST, "web.example:8787".parse().unwrap());
        req.headers_mut().insert(ORIGIN, origin.parse().unwrap());
        let expected = if path == STATUS {
            StatusCode::OK
        } else {
            StatusCode::FORBIDDEN
        };
        assert_eq!(app.send(req).await.status(), expected);
    }
}

#[tokio::test]
async fn browser_and_manage_json_share_channel_and_update_lock() {
    let app = App::start().await;
    let cookie = app.register("phone").await;
    let dir = app._dir.path();
    let manage = async |op: Value| manage_json::respond(dir, op.to_string().as_bytes()).await;
    let read = async || body(app.send(status(&cookie)).await).await;
    let set = || request(CHANNEL, &cookie, Some(json!({"channel":"stable"})));
    let initial = read().await;
    assert_eq!(initial["channel"], "stable");
    assert!(initial["channels"].is_object());
    assert!(
        initial["webPublicKey"]
            .as_str()
            .is_some_and(|k| k.len() == 64)
    );
    let change = json!({"op":"updates_channel","channel":"prerelease"});
    let changed = manage(change.clone()).await;
    assert_eq!(changed["data"]["channel"], "prerelease");
    assert_eq!(read().await, changed["data"]);
    let lock = storage::private_file(&dir.join("updates.lock")).unwrap();
    lock.try_lock().unwrap();
    assert_eq!(app.send(set()).await.status(), StatusCode::CONFLICT);
    assert_eq!(
        app.send(request(CHECK, &cookie, Some(json!({}))))
            .await
            .status(),
        StatusCode::CONFLICT
    );
    for action in [
        change,
        json!({"op":"updates_check"}),
        json!({"op":"updates_apply","version":"1.0.0"}),
    ] {
        assert_eq!(manage(action).await["error"], "update_in_progress");
    }
    assert_eq!(read().await, changed["data"]);
    drop(lock);
    let updated = body(app.send(set()).await).await;
    assert_eq!(updated["channel"], "stable");
    assert_eq!(
        manage(json!({"op":"updates_status"})).await["data"],
        updated
    );
}
