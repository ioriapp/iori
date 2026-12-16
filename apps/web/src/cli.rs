use crate::{
    auth,
    http::{self, Site, Web},
    storage,
};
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
       iori-web browsers revoke BROWSER_ID [--data-dir DIR]";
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
    Invite { name: String },
    List,
    Revoke { id: String },
}

#[derive(Serialize, Deserialize)]
struct Request {
    token: String,
    command: Command,
}

fn default_dir() -> io::Result<PathBuf> {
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
    root.map(|p| p.join("iori-web"))
        .ok_or_else(|| io::Error::other("specify --data-dir DIR"))
}

fn read_config(dir: &Path) -> io::Result<Config> {
    let bytes = storage::read(&dir.join("config.json")).map_err(|e| {
        if e.kind() == io::ErrorKind::NotFound {
            io::Error::other(CONFIGURE)
        } else {
            e
        }
    })?;
    serde_json::from_slice(&bytes).map_err(|_| io::Error::other(CONFIGURE))
}

fn set_config(dir: &Path, url: &str, listen: &str) -> io::Result<()> {
    let site = Site::parse(url)?;
    if !listen.rsplit_once(':').is_some_and(|(host, port)| {
        !host.is_empty() && url::Host::parse(host).is_ok() && port.parse::<u16>().is_ok()
    }) {
        return Err(io::Error::other("expected --listen HOST:PORT"));
    }
    storage::prepare(dir)?;
    let _lock = storage::lock(dir)?;
    let config = Config {
        public_url: site.origin,
        listen: listen.to_owned(),
    };
    storage::write(
        &dir.join("config.json"),
        &serde_json::to_vec_pretty(&config)?,
    )
}

pub async fn run() -> io::Result<()> {
    let mut args = env::args().skip(1);
    let mut positional = Vec::new();
    let mut data_dir = None;
    let mut url = None;
    let mut listen = None;
    let mut static_dir = None;
    let mut name = None;
    let usage = || io::Error::other(USAGE);
    while let Some(arg) = args.next() {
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
        if slot.replace(args.next().ok_or_else(usage)?).is_some() {
            return Err(usage());
        }
    }
    let dir = data_dir.map_or_else(default_dir, |s| Ok(PathBuf::from(s)))?;
    let positional = positional.iter().map(String::as_str).collect::<Vec<_>>();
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
        return serve(&dir, static_dir.as_deref().map(Path::new)).await;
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
    manage(&dir, command).await
}

async fn serve(dir: &Path, static_dir: Option<&Path>) -> io::Result<()> {
    storage::prepare(dir)?;
    let _lock = storage::lock(dir)?;
    let config = read_config(dir)?;
    let site = Site::parse(&config.public_url)?;
    let web = Web::open(dir, site, http::assets(static_dir)?).await?;
    let public = TcpListener::bind(config.listen).await?;
    let local = TcpListener::bind(("127.0.0.1", 0)).await?;
    let control = Control {
        port: local.local_addr()?.port(),
        token: auth::secret().map_err(|_| io::Error::other("cannot create control token"))?,
    };
    let path = dir.join("control.json");
    storage::write(&path, &serde_json::to_vec(&control)?)?;
    let result = tokio::select! {
        result = axum::serve(public, http::router(web.clone())) => result,
        result = control_loop(local, web, control.token) => result,
        result = shutdown_signal() => result,
    };
    let _ = fs::remove_file(path);
    result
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

async fn control_loop(local: TcpListener, web: Arc<Web>, token: String) -> io::Result<()> {
    loop {
        let (mut socket, _) = local.accept().await?;
        let token = token.clone();
        let web = web.clone();
        tokio::spawn(async move {
            let mut bytes = Vec::new();
            if (&mut socket)
                .take(4097)
                .read_to_end(&mut bytes)
                .await
                .is_err()
                || bytes.len() > 4096
            {
                return;
            }
            let Ok(request) = serde_json::from_slice::<Request>(&bytes) else {
                return;
            };
            if !bool::from(token.as_bytes().ct_eq(request.token.as_bytes())) {
                return;
            }
            let result = match request.command {
                Command::Invite { name } => web
                    .auth
                    .invite(&web.site.origin, &format!("cli:{name}"), auth::now())
                    .map(|v| json!(v)),
                Command::List => web.auth.list("").map(|v| json!(v)),
                Command::Revoke { id } => web.revoke(&id).map(|_| json!(true)),
            };
            let reply = result.unwrap_or_else(|status| json!({"error":status.as_u16()}));
            let _ = socket.write_all(reply.to_string().as_bytes()).await;
        });
    }
}

async fn manage(dir: &Path, command: Command) -> io::Result<()> {
    let unavailable = || io::Error::other(NOT_RUNNING);
    let lock = storage::private_file(&dir.join("server.lock"))?;
    if !matches!(lock.try_lock(), Err(fs::TryLockError::WouldBlock)) {
        return Err(unavailable());
    }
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
    let reply: Value = serde_json::from_slice(&bytes).map_err(|_| unavailable())?;
    if let Some(code) = reply.get("error") {
        return Err(io::Error::other(if code == 404 {
            "browser not found"
        } else {
            "management request failed"
        }));
    }
    if let (Some(code), Some(url)) = (reply["code"].as_str(), reply["inviteUrl"].as_str()) {
        write_invitation(io::stdout().lock(), code, url)?;
    } else if let Some(browsers) = reply.as_array() {
        for browser in browsers {
            println!(
                "{}\t{}",
                browser["id"].as_str().unwrap_or_default(),
                browser["name"].as_str().unwrap_or_default()
            );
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
