use crate::http::Web;
use axum::http::StatusCode;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use iori_client_core::{HostInfo, RelaySettings, new_upload_session_id, parse_public_key};
use regex::Regex;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{net::SocketAddr, sync::LazyLock};
use url::Url;

type Failure = (StatusCode, &'static str);
const INVALID: Failure = (StatusCode::BAD_REQUEST, "invalid_invite");
const FAILED: Failure = (StatusCode::BAD_GATEWAY, "pair_failed");
const STORAGE: Failure = (StatusCode::INTERNAL_SERVER_ERROR, "pair_failed");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Invite {
    version: u8,
    host_key: String,
    host_name: String,
    addresses: Vec<String>,
    relay_url: Option<String>,
    secret: String,
    expires_at: u64,
}

// Match the Host protocol's displayName, socketAddress and relayUrl fields.
fn display_name(name: &str) -> bool {
    static INVALID: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[\s\p{Cf}]*$|[\p{Cc}\p{Bidi_Control}]").unwrap());
    name.trim().chars().count() <= 63 && !INVALID.is_match(name.trim())
}

fn addresses_valid(addresses: &[String]) -> bool {
    addresses.iter().all(|value| {
        !value.contains('%')
            && value
                .parse::<SocketAddr>()
                .is_ok_and(|addr| addr.port() != 0)
    })
}

fn relay_valid(value: &str) -> bool {
    Url::parse(value).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.has_host()
            && url.username().is_empty()
            && url.password().is_none()
    })
}

impl Invite {
    fn parse(text: &str) -> Result<Self, Failure> {
        let mut invite: Self = serde_json::from_str(text).map_err(|_| INVALID)?;
        invite.host_key.make_ascii_lowercase();
        if invite.version != 1
            || parse_public_key(&invite.host_key).is_err()
            || !display_name(&invite.host_name)
            || !addresses_valid(&invite.addresses)
            || invite
                .relay_url
                .as_deref()
                .is_some_and(|url| !relay_valid(url))
            || invite.expires_at > (1 << 53) - 1
            || !URL_SAFE_NO_PAD
                .decode(&invite.secret)
                .is_ok_and(|bytes| bytes.len() == 32)
        {
            return Err(INVALID);
        }
        Ok(invite)
    }
}

pub(super) fn summary(host: &HostInfo) -> Value {
    json!({"publicKey":host.metadata.public_key, "hostName":host.metadata.host_name})
}

pub(super) async fn pair(web: &Web, text: &str, device_name: &str) -> Result<Value, Failure> {
    let invite = Invite::parse(text)?;
    // Only the Host knows whether it has revoked this WebUI since the last pairing.
    let relay = invite
        .relay_url
        .map(|url| RelaySettings { url, token: None });
    let lease = web
        .hub
        .pair_connection(
            &web.core,
            invite.host_key.clone(),
            invite.addresses.clone(),
            relay,
        )
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "connect_failed"))?;
    // The Host is authoritative for expiry. Never forward transport or RPC
    // diagnostics, which can contain the invitation or a Relay token.
    let request = json!({
        "kind":"request", "method":"pair", "operationId":new_upload_session_id(),
        "params":{"secret":invite.secret,"deviceName":device_name}
    });
    let reply = web
        .core
        .request(lease.raw.clone(), request.to_string(), None)
        .await
        .map_err(|_| FAILED)?;
    let mut reply: Value = serde_json::from_str(&reply).map_err(|_| FAILED)?;
    if reply["ok"] != true {
        return Err(if reply["error"]["code"] == "invite_rejected" {
            (StatusCode::FORBIDDEN, "invite_rejected")
        } else {
            FAILED
        });
    }
    if reply["result"]["device"]["publicKey"] != web.core.public_key() {
        return Err(FAILED);
    }
    let mut host: HostInfo =
        serde_json::from_value(reply["result"]["host"].take()).map_err(|_| FAILED)?;
    if !host
        .metadata
        .public_key
        .eq_ignore_ascii_case(&invite.host_key)
        || !display_name(&host.metadata.host_name)
        || !addresses_valid(&host.metadata.addresses)
        || host.relay.as_ref().is_some_and(|r| !relay_valid(&r.url))
    {
        return Err(FAILED);
    }
    host.metadata.public_key = invite.host_key;
    host.metadata.ssh_destination = None;
    let mut addresses = invite.addresses;
    for address in host.metadata.addresses {
        if !addresses.contains(&address) {
            addresses.push(address);
        }
    }
    host.metadata.addresses = addresses;
    let result = summary(&host);
    let key = host.metadata.public_key.clone();
    web.core
        .save_host(host, false, &web.store)
        .await
        .map_err(|_| STORAGE)?;
    web.push.revoked(&web.auth, &key, false);
    Ok(json!({"alreadyRegistered":false,"host":result}))
}
