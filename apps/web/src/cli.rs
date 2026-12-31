pub(crate) mod manage_json;
mod pairing;

use crate::{
    auth,
    diagnostics::{Failure, io_stage},
    http::{self, Site, Web},
    storage,
};
use axum::serve::ListenerExt;
use qrcode::{QrCode, render::unicode::Dense1x2};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    sync::Arc,
};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

const USAGE: &str =
    "usage: iori-web config set --public-url URL [--listen HOST:PORT] [--data-dir DIR]
       iori-web serve [--static-dir DIR] [--data-dir DIR]
       iori-web invite [--name LABEL] [--data-dir DIR]
       iori-web browsers list [--data-dir DIR]
       iori-web browsers revoke BROWSER_ID [--data-dir DIR]
       iori-web manage-json --data-dir DIR";
const NOT_RUNNING: &str =
    "cannot contact iori-web; start 'iori-web serve' with the same data directory";
const CONFIGURE: &str = "configure iori-web with 'iori-web config set --public-url URL' first";

#[derive(Serialize, Deserialize)]
struct Config {
    public_url: String,
    listen: String,
}

#[derive(Serialize, Deserialize)]
struct Control {
    port: u16,
    token: String,
}

#[derive(Serialize, Deserialize)]
enum Command {
    Invite {
        name: String,
    },
    List,
    Revoke {
        id: String,
    },
    Status,
    InviteStatus {
        id: String,
    },
    CancelInvite {
        id: String,
    },
    PairHost {
        invite_text: String,
        device_name: String,
    },
    Shutdown,
}

#[derive(Serialize, Deserialize)]
struct Request {
    token: String,
    command: Command,
}

fn default_dir(name: &str) -> io::Result<PathBuf> {
    #[cfg(windows)]
    let root = env::var_os("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(not(windows))]
    let root = env::var_os("XDG_DATA_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            env::var_os("HOME").map(|s| {
                PathBuf::from(s).join(if cfg!(target_os = "macos") {
                    "Library/Application Support"
                } else {
                    ".local/share"
                })
            })
        });
    root.map(|p| p.join(name))
        .ok_or_else(|| Failure::new("config", "missing_directory").advice("specify --data-dir DIR"))
}

fn read_config(dir: &Path) -> io::Result<Config> {
    let bytes = storage::read(&dir.join("config.json")).map_err(|e| {
        if e.kind() == io::ErrorKind::NotFound {
            Failure::new("config", "missing_config").advice(CONFIGURE)
        } else {
            io_stage("read_config")(e)
        }
    })?;
    serde_json::from_slice(&bytes)
        .map_err(|_| Failure::new("config", "invalid_config").advice(CONFIGURE))
}

fn set_config(dir: &Path, url: &str, listen: &str) -> io::Result<()> {
    let site = Site::parse(url)?;
    if !listen.rsplit_once(':').is_some_and(|(host, port)| {
        !host.is_empty() && url::Host::parse(host).is_ok() && port.parse::<u16>().is_ok()
    }) {
        return Err(Failure::new("config", "invalid_listen").advice("expected --listen HOST:PORT"));
    }
    storage::prepare(dir).map_err(io_stage("data_directory"))?;
    let _lock = storage::lock(dir).map_err(io_stage("lock"))?;
    let config = Config {
        public_url: site.origin,
        listen: listen.to_owned(),
    };
    storage::write(
        &dir.join("config.json"),
        &serde_json::to_vec_pretty(&config)?,
    )
    .map_err(io_stage("write_config"))
}

pub async fn run() -> io::Result<()> {
    let usage = || Failure::new("arguments", "invalid_arguments").advice(USAGE);
    let mut args = env::args_os()
        .skip(1)
        .map(|arg| arg.into_string().map_err(|_| usage()));
    let mut positional = Vec::new();
    let mut data_dir = None;
    let mut url = None;
    let mut listen = None;
    let mut static_dir = None;
    let mut name = None;
    while let Some(arg) = args.next().transpose()? {
        let slot = match arg.as_str() {
            "--data-dir" => &mut data_dir,
            "--public-url" => &mut url,
            "--listen" => &mut listen,
            "--static-dir" => &mut static_dir,
            "--name" => &mut name,
            _ if arg.starts_with('-') => return Err(usage()),
            _ => {
                positional.push(arg);
                continue;
            }
        };
        if slot
            .replace(args.next().transpose()?.ok_or_else(usage)?)
            .is_some()
        {
            return Err(usage());
        }
    }
    let positional = positional.iter().map(String::as_str).collect::<Vec<_>>();
    if let ["update-helper", operation] = positional.as_slice()
        && url.is_none()
        && listen.is_none()
        && static_dir.is_none()
        && name.is_none()
    {
        let dir = data_dir.ok_or_else(usage)?;
        return crate::updates::helper(Path::new(&dir), operation).await;
    }
    if positional == ["manage-json"] {
        if url.is_some() || listen.is_some() || static_dir.is_some() || name.is_some() {
            return Err(usage());
        }
        let dir = data_dir.ok_or_else(usage)?;
        return manage_json::run(Path::new(&dir)).await;
    }
    let dir = data_dir.map_or_else(|| default_dir("iori-web"), |s| Ok(PathBuf::from(s)))?;
    if positional == ["config", "set"] && name.is_none() && static_dir.is_none() {
        return set_config(
            &dir,
            url.as_deref().ok_or_else(usage)?,
            listen.as_deref().unwrap_or("127.0.0.1:8787"),
        );
    }
    if url.is_some() || listen.is_some() {
        return Err(usage());
    }
    if positional == ["serve"] && name.is_none() {
        return Server::bind(&dir, static_dir.as_deref().map(Path::new))
            .await?
            .serve()
            .await;
    }
    if static_dir.is_some() {
        return Err(usage());
    }
    let command = match positional.as_slice() {
        ["invite"] => Command::Invite {
            name: name.unwrap_or_default(),
        },
        ["browsers", "list"] if name.is_none() => Command::List,
        ["browsers", "revoke", id] if name.is_none() => Command::Revoke { id: id.to_string() },
        _ => return Err(usage()),
    };
    read_config(&dir)?;
    manage(&dir, command).await.map_err(io_stage("management"))
}

pub(crate) struct Server {
    _lock: fs::File,
    pub(crate) web: Arc<Web>,
    public: TcpListener,
    listen: std::net::SocketAddr,
    local: TcpListener,
    path: PathBuf,
    token: String,
}

impl Server {
    pub(crate) async fn bind(dir: &Path, static_dir: Option<&Path>) -> io::Result<Self> {
        storage::prepare(dir).map_err(io_stage("data_directory"))?;
        let _lock = storage::lock(dir).map_err(io_stage("lock"))?;
        let config = read_config(dir)?;
        let site = Site::parse(&config.public_url)?;
        let web = Web::open(dir, site, http::assets(static_dir)?).await?;
        let public = TcpListener::bind(config.listen)
            .await
            .map_err(io_stage("listen"))?;
        let listen = public.local_addr().map_err(io_stage("listen"))?;
        let local = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(io_stage("control_listen"))?;
        let control = Control {
            port: local
                .local_addr()
                .map_err(io_stage("control_listen"))?
                .port(),
            token: auth::secret().map_err(|_| {
                Failure::new("control_token", "crypto").advice("cannot create control token")
            })?,
        };
        let path = dir.join("control.json");
        storage::write(&path, &serde_json::to_vec(&control)?).map_err(io_stage("write_control"))?;
        Ok(Self {
            _lock,
            web,
            public,
            listen,
            local,
            path,
            token: control.token,
        })
    }

    pub(crate) async fn serve(self) -> io::Result<()> {
        let Self {
            _lock,
            web,
            public,
            listen,
            local,
            path,
            token,
        } = self;
        let public = public.tap_io(|socket| {
            let _ = socket.set_nodelay(true);
        });
        let result = tokio::select! {
            result = axum::serve(public, http::router(web.clone())) => result.map_err(io_stage("serve")),
            result = control_loop(local, web, token, listen) => result.map_err(io_stage("control")),
            result = shutdown_signal() => result.map_err(io_stage("shutdown")),
        };
        if let Err(error) = fs::remove_file(path)
            && error.kind() != io::ErrorKind::NotFound
        {
            Failure::new("remove_control", "io_error").log("cli-failed");
        }
        result
    }
}

async fn shutdown_signal() -> io::Result<()> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut terminate = signal(SignalKind::terminate())?;
        tokio::select! {
            result = tokio::signal::ctrl_c() => result,
            _ = terminate.recv() => Ok(()),
        }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await
}

fn control_error(stage: &'static str, error: io::Error) {
    use io::ErrorKind;
    if !matches!(
        error.kind(),
        ErrorKind::BrokenPipe
            | ErrorKind::ConnectionReset
            | ErrorKind::ConnectionAborted
            | ErrorKind::NotConnected
    ) {
        Failure::new(stage, "io_error").log("control-failed");
    }
}

async fn control_loop(
    local: TcpListener,
    web: Arc<Web>,
    token: String,
    listen: std::net::SocketAddr,
) -> io::Result<()> {
    const LIMIT: usize = 16384;
    let shutdown = Arc::new(tokio::sync::Notify::new());
    let pairing = Arc::new(tokio::sync::Mutex::new(()));
    loop {
        let (mut socket, _) = tokio::select! {
            _ = shutdown.notified() => return Ok(()),
            incoming = local.accept() => incoming?,
        };
        let token = token.clone();
        let web = web.clone();
        let shutdown = shutdown.clone();
        let pairing = pairing.clone();
        tokio::spawn(async move {
            let mut bytes = Vec::new();
            if let Err(error) = (&mut socket)
                .take((LIMIT + 1) as u64)
                .read_to_end(&mut bytes)
                .await
            {
                control_error("read", error);
                return;
            }
            if bytes.len() > LIMIT {
                return;
            }
            let Ok(request) = serde_json::from_slice::<Request>(&bytes) else {
                return;
            };
            if !bool::from(token.as_bytes().ct_eq(request.token.as_bytes())) {
                return;
            }
            let stop = matches!(request.command, Command::Shutdown);
            let result = match request.command {
                Command::Invite { name } => web
                    .auth
                    .invite(&web.site.origin, &format!("cli:{name}"), auth::now())
                    .map(|v| json!(v)),
                Command::List => web.auth.list("").map(|browsers| {
                    Value::Array(
                        browsers
                            .into_iter()
                            .map(|browser| {
                                let mut item = json!(browser);
                                item["lastUsedAt"] = item["lastSeenAt"].clone();
                                item
                            })
                            .collect(),
                    )
                }),
                Command::Revoke { id } => web.revoke(&id).map(|_| json!(true)),
                Command::Status => web
                    .core
                    .hosts()
                    .await
                    .map(|hosts| {
                        json!({
                            "version": *http::VERSION,
                            "publicUrl": web.site.origin,
                            "listen": listen,
                            "bootId": web.boot_id,
                            "webPublicKey": web.core.public_key(),
                            "hosts": hosts.iter().map(pairing::summary).collect::<Vec<_>>()
                        })
                    })
                    .map_err(|_| axum::http::StatusCode::INTERNAL_SERVER_ERROR),
                Command::InviteStatus { id } => {
                    web.auth.invite_status(&id, auth::now()).map(|v| json!(v))
                }
                Command::CancelInvite { id } => web
                    .auth
                    .cancel_invite(&id, auth::now())
                    .map(|cancelled| json!({"cancelled":cancelled})),
                Command::PairHost {
                    invite_text,
                    device_name,
                } => {
                    // Serialize pairing and saving across management clients.
                    let _guard = pairing.lock().await;
                    Ok(pairing::pair(&web, &invite_text, &device_name)
                        .await
                        .unwrap_or_else(
                            |(status, code)| json!({"error": status.as_u16(), "code":code}),
                        ))
                }
                Command::Shutdown => Ok(json!({"ok":true})),
            };
            let reply = result.unwrap_or_else(|status| json!({"error":status.as_u16()}));
            if let Err(error) = socket.write_all(reply.to_string().as_bytes()).await {
                control_error("write", error);
            } else if let Err(error) = socket.flush().await {
                control_error("flush", error);
            } else if stop {
                shutdown.notify_one();
            }
        });
    }
}

pub(crate) fn running(dir: &Path) -> io::Result<bool> {
    let path = dir.join("server.lock");
    if !storage::existing(&path)? {
        return Ok(false);
    }
    let lock = fs::OpenOptions::new().read(true).write(true).open(path)?;
    match lock.try_lock() {
        Err(fs::TryLockError::WouldBlock) => Ok(true),
        Err(fs::TryLockError::Error(_)) => {
            Err(Failure::new("management", "lock").advice(NOT_RUNNING))
        }
        Ok(()) => Ok(false),
    }
}

pub(crate) async fn live_version(dir: &Path) -> Option<String> {
    let reply = exchange(dir, Command::Status).await.ok()?;
    reply["bootId"].as_str()?;
    Some(reply["version"].as_str()?.to_owned())
}

#[cfg(windows)]
pub(crate) async fn shutdown(dir: &Path) -> io::Result<()> {
    exchange(dir, Command::Shutdown).await.map(drop)
}

async fn exchange(dir: &Path, command: Command) -> io::Result<Value> {
    let unavailable = || Failure::new("management", "unavailable").advice(NOT_RUNNING);
    let control: Control = serde_json::from_slice(
        &storage::read(&dir.join("control.json")).map_err(|_| unavailable())?,
    )
    .map_err(|_| unavailable())?;
    let mut socket = TcpStream::connect(("127.0.0.1", control.port))
        .await
        .map_err(|_| unavailable())?;
    socket
        .write_all(&serde_json::to_vec(&Request {
            token: control.token,
            command,
        })?)
        .await?;
    socket.shutdown().await?;
    let mut bytes = Vec::new();
    socket.read_to_end(&mut bytes).await?;
    serde_json::from_slice(&bytes).map_err(|_| unavailable())
}

async fn manage(dir: &Path, command: Command) -> io::Result<()> {
    if !running(dir)? {
        return Err(Failure::new("management", "unavailable").advice(NOT_RUNNING));
    }
    let reply = exchange(dir, command).await?;
    if let Some(code) = reply.get("error") {
        return Err(if code == 404 {
            Failure::new("management", "not_found").advice("browser not found")
        } else {
            Failure::new("management", "request_failed").advice("management request failed")
        });
    }
    if let (Some(code), Some(url)) = (reply["code"].as_str(), reply["inviteUrl"].as_str()) {
        write_invitation(io::stdout().lock(), code, url)?;
    } else if let Some(browsers) = reply.as_array() {
        use std::io::Write;
        let mut out = io::stdout().lock();
        for browser in browsers {
            writeln!(
                out,
                "{}\t{}",
                browser["id"].as_str().unwrap_or_default(),
                browser["name"].as_str().unwrap_or_default()
            )?;
        }
    }
    Ok(())
}

fn write_invitation(mut out: impl io::Write, code: &str, url: &str) -> io::Result<()> {
    writeln!(out, "{code}\n{url}")?;
    if let Ok(qr) = QrCode::new(url) {
        writeln!(out)?;
        // Keep the blocks black and the quiet zone white on either terminal theme.
        for row in qr.render::<Dense1x2>().build().lines() {
            writeln!(out, "\x1b[30;107m{row}\x1b[0m")?;
        }
    } else {
        Failure::new("invite", "qr_encoding").log("cli-failed");
    }
    Ok(())
}

#[test]
fn invitation_prints_code_and_url_then_a_qr_code_for_the_url() {
    use qrcode::EcLevel;

    let code = "browser-invitation";
    let url = format!("https://web.example/#invite={code}");
    let mut output = Vec::new();
    write_invitation(&mut output, code, &url).unwrap();
    let text = String::from_utf8(output).unwrap();
    let mut lines = text.lines();
    assert_eq!(lines.next(), Some(code));
    assert_eq!(lines.next(), Some(url.as_str()));
    assert_eq!(lines.next(), Some(""));

    let qr = QrCode::with_error_correction_level(&url, EcLevel::M).unwrap();
    for row in qr.render::<Dense1x2>().quiet_zone(true).build().lines() {
        assert_eq!(lines.next().unwrap(), format!("\x1b[30;107m{row}\x1b[0m"));
    }
    assert_eq!(lines.next(), None);
}
