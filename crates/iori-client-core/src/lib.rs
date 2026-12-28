//! Client-side Host connections, Terminal streams and encrypted view storage.

mod browser_preview;
mod storage;
mod terminal;
mod transport;

use iroh::SecretKey;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex as StdMutex, Weak,
        atomic::{AtomicU64, Ordering},
    },
};
use tokio::sync::Mutex;

pub use browser_preview::{BrowserPreviewOutput, BrowserPreviewStream};
pub use storage::{ClientDatabase, DATABASE_FILE, ViewCipher, WebSetupHost, WebSetupTarget};
pub use transport::{
    ConnectionResponse, FrameReadError, MAX_FRAME_BYTES, SubscriptionResponse,
    connection_close_reason, encode_frame, parse_public_key, read_frame, resolve_addresses,
    write_frame,
};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInfo {
    #[serde(flatten)]
    pub metadata: HostMetadata,
    pub relay: Option<RelaySettings>,
}

// Only these registration fields may be written to the plaintext SQLite tables.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostMetadata {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub connection_scope: Option<String>,
    pub public_key: String,
    pub host_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ssh_destination: Option<String>,
    pub addresses: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RelaySettings {
    pub url: String,
    pub token: Option<String>,
}

pub trait EventSink: Clone + Send + Sync + 'static {
    fn emit<T: Serialize + Clone>(&self, name: &'static str, payload: T) -> Result<(), String>;
}

/// Stop Host-specific resources on explicit disconnect or revoked registration.
pub trait HostCleanup: Send + Sync + 'static {
    fn stop_host(&self, key: &str) -> impl Future<Output = ()> + Send;
}

pub struct ClientCore {
    secret_key: SecretKey,
    database: ClientDatabase,
    endpoint: Mutex<transport::RelayEndpoint>,
    bind_endpoint: Mutex<()>,
    save_registration: Mutex<()>,
    connections: Mutex<transport::ConnectionTable>,
    connect_gates: StdMutex<HashMap<String, Weak<transport::ConnectGate>>>,
    stream_stops: Arc<Mutex<transport::StreamStops>>,
    terminals: Mutex<HashMap<String, Arc<terminal::TerminalStream>>>,
}

impl ClientCore {
    pub async fn new(
        secret_key: SecretKey,
        database: ClientDatabase,
        cipher: &impl ViewCipher,
    ) -> Self {
        let mut core = Self {
            secret_key,
            database,
            endpoint: Default::default(),
            bind_endpoint: Default::default(),
            save_registration: Default::default(),
            connections: Default::default(),
            connect_gates: Default::default(),
            stream_stops: Default::default(),
            terminals: Default::default(),
        };
        // A missing or unreadable Relay configuration must not hide registrations.
        if let Ok(Some(hosts)) = core.load_view("host-relays", cipher).await {
            core.endpoint.get_mut().hosts = hosts;
        }
        core
    }

    pub fn public_key(&self) -> String {
        encode_hex(self.secret_key.public().as_bytes())
    }
}

pub fn next_native_sequence() -> u64 {
    static NEXT_NATIVE_ID: AtomicU64 = AtomicU64::new(1);
    NEXT_NATIVE_ID.fetch_add(1, Ordering::Relaxed)
}

pub fn next_native_id(kind: &str) -> String {
    format!("{kind}-{}", next_native_sequence())
}

pub use random_uuid as new_upload_session_id;

/// A random UUID (RFC 4122 version 4) in its hyphenated form.
pub fn random_uuid() -> String {
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&SecretKey::generate().to_bytes()[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex = encode_hex(bytes);
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

pub fn decode_hex(input: &str) -> Result<Vec<u8>, String> {
    if !input.len().is_multiple_of(2) {
        return Err("hex value has an odd number of characters".to_owned());
    }
    input
        .as_bytes()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| {
            let high = hex_nibble(pair[0])?;
            let low = hex_nibble(pair[1])?;
            Ok((high << 4) | low)
        })
        .collect()
}

pub fn hex_nibble(value: u8) -> Result<u8, String> {
    match value {
        b'0'..=b'9' => Ok(value - b'0'),
        b'a'..=b'f' => Ok(value - b'a' + 10),
        b'A'..=b'F' => Ok(value - b'A' + 10),
        _ => Err("hex value contains a non-hexadecimal character".to_owned()),
    }
}

pub fn encode_hex(bytes: impl AsRef<[u8]>) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut encoded = String::with_capacity(bytes.as_ref().len() * 2);
    for byte in bytes.as_ref() {
        encoded.push(char::from(HEX[usize::from(byte >> 4)]));
        encoded.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    encoded
}

#[cfg(test)]
mod tests;
