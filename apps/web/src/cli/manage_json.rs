use super::{Command, Control, Site, default_dir, exchange, read_config, running};
use crate::{
    auth, http, storage,
    updates::{self, Action, Channel},
};
use iori_client_core::{
    DATABASE_FILE, MAX_FRAME_BYTES, encode_frame, encode_hex, new_upload_session_id,
};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
};

type Result<T> = std::result::Result<T, &'static str>;
const IDENTITY: &str = "invalid_identity";
const HOST: &str = "host_unavailable";
const CONTROL: &str = "control";

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
enum Operation {
    Status,
    InviteCreate,
    InviteStatus { id: String },
    InviteCancel { id: String },
    BrowsersList,
    BrowserRevoke { id: String },
    PairLocalHost { expected_public_key: String },
    Shutdown,
    UpdatesStatus,
    UpdatesCheck,
    UpdatesChannel { channel: Channel },
    UpdatesApply { version: String },
}

// Only these fields can cross the SSH boundary. In particular, host.info can
// include Relay credentials and management replies can contain extra fields.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Host {
    public_key: String,
    host_name: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalHost {
    #[serde(flatten)]
    host: Host,
    #[serde(skip_serializing_if = "Option::is_none")]
    connection_scope: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct WebStatus {
    version: String,
    public_url: String,
    listen: String,
    boot_id: String,
    web_public_key: String,
    hosts: Vec<Host>,
}

pub(super) async fn run(dir: &Path) -> io::Result<()> {
    let reply = respond(dir, io::stdin().lock()).await;
    writeln!(io::stdout().lock(), "{reply}")
}

pub(crate) async fn respond(dir: &Path, input: impl Read) -> Value {
    let result = match read_operation(input) {
        Ok(op) => execute(dir, op).await,
        Err(code) => Err(code),
    };
    match result {
        Ok(data) => json!({"ok":true, "data":data}),
        Err(code) => json!({"ok":false, "error":code}),
    }
}

fn read_operation(input: impl Read) -> Result<Operation> {
    const LIMIT: usize = 16 * 1024;
    let mut bytes = Vec::new();
    input
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "invalid_request")?;
    // Serde can also decode tagged enums from arrays. Accept only an object.
    if bytes.len() > LIMIT || !bytes.trim_ascii_start().starts_with(b"{") {
        return Err("invalid_request");
    }
    serde_json::from_slice(&bytes).map_err(|_| "invalid_request")
}

async fn execute(dir: &Path, op: Operation) -> Result<Value> {
    let active = running(dir).map_err(|_| CONTROL)?;
    match op {
        Operation::UpdatesStatus => updates::execute(dir, updates::docker(), Action::Status).await,
        Operation::UpdatesCheck => {
            updates::execute(
                dir,
                updates::docker(),
                Action::Check {
                    include_prerelease: false,
                },
            )
            .await
        }
        Operation::UpdatesChannel { channel } => {
            updates::execute(dir, updates::docker(), Action::Channel(channel)).await
        }
        Operation::UpdatesApply { version } => {
            updates::execute(dir, updates::docker(), Action::Apply(version)).await
        }
        _ if !active && !matches!(op, Operation::Status) => Err("not_running"),
        Operation::Status => {
            let mut data = status(dir, active).await?;
            if let Some(control) = host_control()
                && let Some(host) = host_request::<LocalHost>(&control, "host.info").await
            {
                data["localHost"] = json!(host);
            }
            Ok(data)
        }
        Operation::InviteCreate => {
            let invite: auth::Invitation = request(
                dir,
                Command::Invite {
                    name: String::new(),
                },
            )
            .await?;
            Ok(json!(invite))
        }
        Operation::InviteStatus { id } => {
            let status: auth::InviteStatus = request(dir, Command::InviteStatus { id }).await?;
            Ok(json!(status))
        }
        Operation::BrowsersList => {
            let browsers: Vec<auth::InvitedBrowser> = request(dir, Command::List).await?;
            Ok(json!({"browsers":browsers}))
        }
        Operation::PairLocalHost {
            expected_public_key,
        } => {
            #[derive(Deserialize)]
            struct Paired {
                host: Host,
            }
            let command = pair_command(&expected_public_key).await?;
            let Paired { host } = request(dir, command).await?;
            Ok(json!({"host":host}))
        }
        Operation::InviteCancel { id } => empty_reply(dir, Command::CancelInvite { id }).await,
        Operation::BrowserRevoke { id } => empty_reply(dir, Command::Revoke { id }).await,
        Operation::Shutdown => empty_reply(dir, Command::Shutdown).await,
    }
}

async fn empty_reply(dir: &Path, command: Command) -> Result<Value> {
    request::<serde::de::IgnoredAny>(dir, command).await?;
    Ok(json!({}))
}

async fn request<T: DeserializeOwned>(dir: &Path, command: Command) -> Result<T> {
    let reply = exchange(dir, command).await.map_err(|_| CONTROL)?;
    if let Some(error) = reply.get("error") {
        return Err(match reply["code"].as_str() {
            Some("invite_rejected") => "invite_rejected",
            Some("connect_failed") => "connect_failed",
            Some("invalid_invite") => "invalid_invite",
            Some("pair_failed") => "pair_failed",
            _ if error == 404 => "not_found",
            _ => "request_failed",
        });
    }
    serde_json::from_value(reply).map_err(|_| CONTROL)
}

async fn status(dir: &Path, active: bool) -> Result<Value> {
    if active && let Ok(status) = request::<WebStatus>(dir, Command::Status).await {
        let mut data = json!(status);
        data["running"] = json!(true);
        data["controlError"] = json!(false);
        return Ok(data);
    }
    let mut data = json!({"running":active,"controlError":active,"hosts":[]});
    if storage::existing(&dir.join("config.json")).map_err(|_| "invalid_config")? {
        let config = read_config(dir).map_err(|_| "invalid_config")?;
        data["publicUrl"] = json!(
            Site::parse(&config.public_url)
                .map_err(|_| "invalid_config")?
                .origin
        );
        data["listen"] = json!(config.listen);
        data["version"] = json!(*http::VERSION);
    }
    if let Some((public, hosts)) = saved_identity(dir)? {
        data["webPublicKey"] = json!(public);
        data["hosts"] = json!(hosts);
    }
    Ok(data)
}

// Never use Web::open here. Startup can initialize a new device and database.
fn saved_identity(dir: &Path) -> Result<Option<(String, Vec<Host>)>> {
    let path = dir.join(DATABASE_FILE);
    let registered = storage::existing(&path).map_err(|_| IDENTITY)?;
    let Some(key) = storage::saved_key(dir).map_err(|_| IDENTITY)? else {
        return if registered
            || dir
                .join(storage::AUTH_FILE)
                .try_exists()
                .map_err(|_| IDENTITY)?
        {
            Err(IDENTITY)
        } else {
            Ok(None)
        };
    };
    let public = encode_hex(key.public().as_bytes());
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| IDENTITY)?;
    let saved: Vec<u8> = db
        .query_row(
            "SELECT ciphertext FROM client_views WHERE scope='device-public-key'",
            [],
            |row| row.get(0),
        )
        .map_err(|_| IDENTITY)?;
    if serde_json::from_slice::<String>(&saved).map_err(|_| IDENTITY)? != public {
        return Err(IDENTITY);
    }
    let mut statement = db
        .prepare("SELECT public_key, host_name FROM hosts ORDER BY rowid")
        .map_err(|_| CONTROL)?;
    let hosts = statement
        .query_map([], |row| {
            Ok(Host {
                public_key: row.get(0)?,
                host_name: row.get(1)?,
            })
        })
        .map_err(|_| CONTROL)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|_| CONTROL)?;
    Ok(Some((public, hosts)))
}

fn host_control() -> Option<Control> {
    let dir = env::var_os("IORI_HOST_DATA_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| default_dir("iori-host").ok())?;
    let path = dir.join("control.json");
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

async fn host_request<T: DeserializeOwned>(control: &Control, method: &str) -> Option<T> {
    #[derive(Deserialize)]
    struct Response<T> {
        ok: bool,
        result: T,
    }
    let mut socket = TcpStream::connect(("127.0.0.1", control.port)).await.ok()?;
    let request = json!({
        "token":control.token, "operationId":new_upload_session_id(), "method":method, "params":{}
    });
    socket
        .write_all(&encode_frame(request.to_string().as_bytes()).ok()?)
        .await
        .ok()?;
    // Host waits for EOF before processing, then keeps the invitation socket
    // open for a later registration event. Only the first frame is the reply.
    socket.shutdown().await.ok()?;
    let length = socket.read_u32().await.ok()? as usize;
    if length > MAX_FRAME_BYTES {
        return None;
    }
    let mut bytes = vec![0; length];
    socket.read_exact(&mut bytes).await.ok()?;
    let response: Response<T> = serde_json::from_slice(&bytes).ok()?;
    response.ok.then_some(response.result)
}

async fn pair_command(expected: &str) -> Result<Command> {
    #[derive(Deserialize)]
    struct Created {
        invite: Value,
    }
    let control = host_control().ok_or(HOST)?;
    let host: Host = host_request(&control, "host.info").await.ok_or(HOST)?;
    if host.public_key != expected {
        return Err("host_mismatch");
    }
    let Created { invite } = host_request(&control, "invite.create").await.ok_or(HOST)?;
    if invite["hostKey"] != expected {
        return Err("host_mismatch");
    }
    Ok(Command::PairHost {
        invite_text: invite.to_string(),
        device_name: "iori-web".into(),
    })
}
