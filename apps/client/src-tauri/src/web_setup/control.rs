use super::{Paths, paths::regular};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{fs, net::Ipv4Addr, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
};

const MAX_REPLY: u64 = 1024 * 1024;

#[derive(Deserialize)]
struct Control {
    port: u16,
    token: String,
}

#[expect(
    clippy::disallowed_methods,
    reason = "The local control protocol bounds connect, write and read, including pairing a Host"
)]
pub(super) async fn request(paths: &Paths, command: Value) -> Result<Value, String> {
    if !paths.running()? {
        return Err("not_running".into());
    }
    let path = paths.data.join("control.json");
    if !regular(&path)? {
        return Err("control".into());
    }
    let control: Control = serde_json::from_slice(&fs::read(path).map_err(|_| "control")?)
        .map_err(|_| "control_not_ready")?;
    let timeout = Duration::from_secs(if command.get("PairHost").is_some() {
        20
    } else {
        5
    });
    let exchange = async {
        let mut socket = TcpStream::connect((Ipv4Addr::LOCALHOST, control.port)).await?;
        let bytes = serde_json::to_vec(&json!({"token":control.token,"command":command}))?;
        socket.write_all(&bytes).await?;
        socket.shutdown().await?;
        let mut reply = Vec::new();
        socket.take(MAX_REPLY + 1).read_to_end(&mut reply).await?;
        Ok::<_, std::io::Error>(reply)
    };
    let bytes = tokio::time::timeout(timeout, exchange)
        .await
        .map_err(|_| "control_timeout")?
        .map_err(|error| match error.kind() {
            // After a crash, server.lock can already be held by the next
            // process while control.json still points at the old port.
            std::io::ErrorKind::ConnectionRefused => "control_not_ready",
            _ => "control",
        })?;
    if bytes.len() as u64 > MAX_REPLY {
        return Err("control".into());
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "control")?;
    if let Some(error) = value.get("error") {
        let code = match value["code"].as_str() {
            Some(
                code @ ("invalid_invite" | "invite_rejected" | "connect_failed" | "pair_failed"
                | "not_found"),
            ) => code,
            None if error == 404 => "not_found",
            _ => "request_failed",
        };
        return Err(code.into());
    }
    Ok(value)
}

pub(super) async fn local(method: &'static str) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || crate::host_setup::local_request(method))
        .await
        .map_err(|_| "local")?
}

pub(super) async fn pair(paths: &Paths, device_name: Option<String>) -> Result<Value, String> {
    if !paths.running()? {
        return Err("not_running".into());
    }
    let invite = local("invite.create").await?;
    let text = invite
        .get("invite")
        .filter(|v| v.is_object())
        .ok_or("local")?
        .to_string();
    let name = device_name.unwrap_or_else(|| "iori-web".into());
    let reply = request(
        paths,
        json!({"PairHost": {
            "invite_text": text,
            "device_name": name,
        }}),
    )
    .await?;
    Ok(json!({
        "alreadyRegistered": reply["alreadyRegistered"],
        "host": {
            "publicKey": reply["host"]["publicKey"],
            "hostName": reply["host"]["hostName"],
        }
    }))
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

pub(super) async fn verify(paths: &Paths) -> Result<&'static str, String> {
    let status = request(paths, json!("Status")).await?;
    let (url, port, boot) = endpoint(&status)?;
    if super::tailscale::check_target(port, url).await?["funnelOnTarget"] == true {
        return Ok("funnel_blocked");
    }
    verify_public_url(url, Some(boot)).await
}

pub(super) fn endpoint(status: &Value) -> Result<(&str, u16, &str), String> {
    let url = status["publicUrl"].as_str().ok_or("url")?;
    let (_, port) = status["listen"]
        .as_str()
        .and_then(super::ListenScope::parse)
        .ok_or("port")?;
    let boot = status["bootId"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or("control")?;
    Ok((url, port, boot))
}

pub(super) fn public_url(value: &str) -> Result<url::Url, String> {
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

pub(super) async fn verify_public_url(
    value: &str,
    boot: Option<&str>,
) -> Result<&'static str, String> {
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
