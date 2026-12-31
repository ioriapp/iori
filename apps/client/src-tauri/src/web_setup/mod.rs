use serde_json::Value;
use std::time::Duration;
const MAX_REPLY: u64 = 1024 * 1024;
#[tauri::command]
pub async fn native_web_setup_verify_public_url(
    public_url: String,
    expected_boot_id: Option<String>,
) -> Result<&'static str, String> {
    verify_public_url(&public_url, expected_boot_id.as_deref()).await
}

fn transport_error(error: reqwest::Error) -> &'static str {
    use std::error::Error;
    if !error.is_timeout() {
        let mut source = error.source();
        while let Some(cause) = source {
            if cause
                .downcast_ref::<std::io::Error>()
                .is_some_and(|e| e.kind() == std::io::ErrorKind::InvalidData)
                || ["certificate", "tls", "ssl"]
                    .iter()
                    .any(|term| cause.to_string().to_ascii_lowercase().contains(term))
            {
                return "tls_error";
            }
            source = cause.source();
        }
    }
    "unreachable"
}

fn public_url(value: &str) -> Result<url::Url, String> {
    let url = url::Url::parse(value).map_err(|_| "url")?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("url".into());
    }
    Ok(url)
}

async fn verify_public_url(value: &str, boot: Option<&str>) -> Result<&'static str, String> {
    let mut url = public_url(value)?;
    url.set_path("/api/session");
    let Ok(client) = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
    else {
        return Ok("tls_error");
    };
    let response = match client.get(url).send().await {
        Ok(r) => r,
        Err(e) => return Ok(transport_error(e)),
    };
    verify_response(response, boot).await
}

async fn verify_response(
    response: reqwest::Response,
    boot: Option<&str>,
) -> Result<&'static str, String> {
    if response.status().is_redirection() {
        return Ok("redirect");
    }
    if response.status() == reqwest::StatusCode::FORBIDDEN
        && response
            .headers()
            .get("x-iori-blocked")
            .is_some_and(|v| v == "funnel")
    {
        return Ok("funnel_blocked");
    }
    if !response.status().is_success() {
        return Ok("different_service");
    }
    let mut response = response;
    let mut bytes = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if bytes.len() + chunk.len() <= MAX_REPLY as usize => {
                bytes.extend_from_slice(&chunk)
            }
            Ok(Some(_)) => return Ok("different_service"),
            Ok(None) => break,
            Err(e) => return Ok(transport_error(e)),
        }
    }
    Ok(
        if serde_json::from_slice::<Value>(&bytes).is_ok_and(|body| {
            body["bootId"]
                .as_str()
                .is_some_and(|id| !id.is_empty() && boot.is_none_or(|expected| id == expected))
                && (boot.is_some()
                    || (body["authenticated"].is_boolean()
                        && body["protocolVersion"].is_u64()
                        && body["version"].is_string()))
        }) {
            "ok"
        } else {
            "different_service"
        },
    )
}

#[tokio::test]
async fn only_marked_forbidden_responses_identify_funnel() {
    for (header, expected) in [
        (None, "different_service"),
        (Some("other"), "different_service"),
        (Some("funnel"), "funnel_blocked"),
    ] {
        let mut response = tauri::http::Response::builder().status(403);
        if let Some(value) = header {
            response = response.header("x-iori-blocked", value);
        }
        assert_eq!(
            verify_response(response.body("").unwrap().into(), Some("boot"))
                .await
                .unwrap(),
            expected
        );
    }
}
