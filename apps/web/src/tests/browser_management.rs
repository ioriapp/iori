use super::{App, SITE_URL, auth, body, request};
use crate::cli::manage_json;
use serde_json::{Value, json};

#[tokio::test]
async fn manage_json_reports_browser_details_without_invitation_secrets() {
    let (app, server) = App::managed().await;
    let send = async |op: Value| {
        let input = op.to_string();
        let mut reply = manage_json::respond(app._dir.path(), input.as_bytes()).await;
        assert_eq!(reply["ok"], true);
        reply["data"].take()
    };
    let create = || send(json!({"op":"invite_create"}));
    let status = |id: &Value| send(json!({"op":"invite_status","id":id}));
    let list = || send(json!({"op":"browsers_list"}));

    let cancelled = create().await;
    let id = &cancelled["id"];
    assert_eq!(status(id).await, json!({"status":"pending"}));
    assert_eq!(send(json!({"op":"invite_cancel","id":id})).await, json!({}));
    assert_eq!(status(id).await, json!({"status":"cancelled"}));
    let expired = app
        .web
        .auth
        .invite(SITE_URL, "cli:", auth::now() - 600_000)
        .unwrap();
    assert_eq!(
        status(&json!(expired.id)).await,
        json!({"status":"expired"})
    );

    let invite = create().await;
    let code = invite["code"].as_str().unwrap();
    assert!(invite["inviteUrl"] == format!("{SITE_URL}/#invite={code}"));
    assert!(invite["expiresAt"].as_i64().unwrap() > auth::now());
    let session = body(
        app.send(request(
            "/api/invites/accept",
            "",
            Some(json!({
                "code":code, "deviceName":"phone"
            })),
        ))
        .await,
    )
    .await;
    let registered = status(&invite["id"]).await;
    let browser = &registered["browser"];
    let expected = json!({
        "id":session["browserId"], "name":"phone",
        "createdAt":browser["createdAt"].as_i64().unwrap(),
        "lastUsedAt":browser["lastUsedAt"].as_i64().unwrap()
    });
    assert_eq!(
        registered,
        json!({"status":"registered","browser":expected})
    );
    assert_eq!(list().await, json!({"browsers":[expected]}));
    assert_eq!(
        send(json!({"op":"browser_revoke","id":browser["id"]})).await,
        json!({})
    );
    assert_eq!(list().await, json!({"browsers":[]}));
    assert_eq!(send(json!({"op":"shutdown"})).await, json!({}));
    server.await.unwrap().unwrap();
}
