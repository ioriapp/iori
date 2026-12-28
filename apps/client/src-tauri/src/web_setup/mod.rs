mod control;
mod ipv4;
mod paths;
mod release;
pub(crate) mod remote;
#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod service;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod service;
#[cfg(windows)]
#[path = "windows.rs"]
mod service;
mod tailscale;

use control::request;
use paths::{Paths, io_error, regular, remove_file};
use serde_json::{Value, json};
use std::{
    ffi::OsStr,
    fs,
    net::{Ipv4Addr, SocketAddrV4},
    process::Stdio,
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use tokio::{process::Command, sync::Mutex};

static MANAGEMENT: Mutex<()> = Mutex::const_new(());

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ListenScope {
    #[default]
    Loopback,
    Any,
}

impl ListenScope {
    fn address(self, port: u16) -> SocketAddrV4 {
        let host = match self {
            Self::Loopback => Ipv4Addr::LOCALHOST,
            Self::Any => Ipv4Addr::UNSPECIFIED,
        };
        SocketAddrV4::new(host, port)
    }

    fn parse(listen: &str) -> Option<(Self, u16)> {
        let addr = listen.parse::<SocketAddrV4>().ok()?;
        let scope = match *addr.ip() {
            Ipv4Addr::LOCALHOST => Self::Loopback,
            Ipv4Addr::UNSPECIFIED => Self::Any,
            _ => return None,
        };
        Some((scope, addr.port()))
    }

    fn for_url(self, serve: &Value, url: &str) -> Self {
        if serve["matchedRule"]["publicUrl"] == url {
            Self::Loopback
        } else {
            self
        }
    }
}

fn command(exe: impl AsRef<OsStr>) -> Command {
    let mut cmd = Command::new(exe);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.stdin(Stdio::null());
    cmd
}

fn stage(app: &AppHandle, name: &str) {
    let _ = app.emit("native://web-setup-stage", name);
}

#[tauri::command]
pub async fn native_web_setup_status(app: AppHandle) -> Result<Value, String> {
    let mut result = managed_status(&Paths::new()?, &app.package_info().version).await?;
    if let Ok(info) = control::local("host.info").await {
        result["localHost"] = json!({"publicKey":info["publicKey"],"hostName":info["hostName"]});
        if let Some(scope) = info.get("connectionScope") {
            result["localHost"]["connectionScope"] = scope.clone();
        }
    }
    Ok(result)
}

async fn managed_status(paths: &Paths, client_version: &semver::Version) -> Result<Value, String> {
    let installed = paths.bin.is_file();
    let running = paths.running()?;
    let mut result = json!({
        "supported": true,
        "installed": installed,
        "running": running,
        "clientVersion": client_version,
        "updateAvailable": false,
        "hosts": [],
        "manualInstallDetected": paths.manual.join("config.json").exists()
            || paths.manual.join("server.lock").exists()
    });
    if running && let Ok(status) = request(paths, json!("Status")).await {
        for key in [
            "version",
            "publicUrl",
            "listen",
            "bootId",
            "hosts",
            "webPublicKey",
        ] {
            if let Some(value) = status.get(key) {
                result[key] = value.clone();
            }
        }
    } else {
        let config = if running {
            result["controlError"] = json!(true);
            paths.config().ok().flatten()
        } else {
            paths.config()?
        };
        if let Some(config) = config {
            result["publicUrl"] = json!(config.public_url);
            result["listen"] = json!(config.listen);
        }
        if installed && let Ok(version) = fs::read_to_string(paths.bin.with_extension("version")) {
            result["version"] = json!(version);
        }
    }
    if let Some(version) = result["version"]
        .as_str()
        .and_then(|v| v.parse::<semver::Version>().ok())
    {
        result["updateAvailable"] = json!(installed && version < *client_version);
    }
    Ok(result)
}

#[tauri::command]
pub async fn native_web_setup_tailscale_status(
    local_port: Option<u16>,
    listen_scope: Option<ListenScope>,
) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    tailscale::status(&Paths::new()?, local_port, listen_scope).await
}

async fn configure(paths: &Paths, url: &str, scope: ListenScope, port: u16) -> Result<(), String> {
    if port == 0 {
        return Err("port".into());
    }
    let out = command(&paths.bin)
        .args([
            "config",
            "set",
            "--public-url",
            url,
            "--listen",
            &scope.address(port).to_string(),
            "--data-dir",
        ])
        .arg(&paths.data)
        .output()
        .await
        .map_err(io_error)?;
    if !out.status.success() {
        return Err("configure".into());
    }
    Ok(())
}

async fn start(paths: &Paths) -> Result<(), String> {
    if paths.running()? {
        return request(paths, json!("Status")).await.map(drop);
    }
    if !paths.bin.is_file() {
        return Err("not_installed".into());
    }
    if let Some((scope, port)) = paths.config()?.and_then(|c| c.listener()) {
        check_port(scope, port)?;
    }
    service::start(paths).await?;
    loop {
        if paths.running()? && regular(&paths.data.join("control.json"))? {
            match request(paths, json!("Status")).await {
                Ok(_) => return Ok(()),
                Err(e) if e == "control_not_ready" => (),
                Err(e) => return Err(e),
            }
        }
        if !service::starting().await? {
            return Err("start".into());
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

async fn stop(paths: &Paths, uninstall: bool) -> Result<(), String> {
    // The service manager must still stop the process if control.json is stale.
    let _ = request(paths, json!("Shutdown")).await;
    stop_service(paths, uninstall).await
}

// A new binary that failed before Status may not have a working control endpoint.
async fn stop_service(paths: &Paths, uninstall: bool) -> Result<(), String> {
    service::stop(paths, uninstall).await?;
    if paths.running()? {
        return Err("stop".into());
    }
    Ok(())
}

fn check_port(scope: ListenScope, port: u16) -> Result<(), String> {
    if port == 0 {
        return Err("port".into());
    }
    std::net::TcpListener::bind(scope.address(port))
        .map(drop)
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AddrInUse => "port_in_use".into(),
            _ => io_error(e),
        })
}

fn install_port(paths: &Paths, scope: ListenScope, local_port: u16) -> Result<u16, String> {
    let configured = paths.config()?.and_then(|c| c.listener());
    // Honor the selected forwarding target even if the old port is free again.
    if let Some((_, port)) = configured
        && paths.pending_port()? != Some(local_port)
        && check_port(scope, port).is_ok()
    {
        return Ok(port);
    }
    check_port(scope, local_port)?;
    Ok(local_port)
}

#[tauri::command]
pub async fn native_web_setup_install(
    app: AppHandle,
    public_url: String,
    local_port: u16,
    listen_scope: Option<ListenScope>,
) -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    let paths = Paths::new()?;
    if paths.bin.is_file() || paths.running()? {
        return Err("installed".into());
    }
    let scope = listen_scope.unwrap_or_default();
    let port = install_port(&paths, scope, local_port)?;
    let scope = allow_url(&public_url, port, scope).await?;
    release::download(&app, &paths).await?.install(&paths.bin)?;
    stage(&app, "configure");
    if let Err(e) = configure(&paths, &public_url, scope, port).await {
        remove_file(&paths.bin)?;
        return Err(e);
    }
    release::save_version(&paths.bin, &app.package_info().version.to_string())?;
    stage(&app, "start");
    if let Err(e) = start(&paths).await {
        stop_service(&paths, false).await?;
        return Err(e);
    }
    paths.clear_pending_port()
}

#[tauri::command]
pub async fn native_web_setup_start() -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    start(&Paths::new()?).await
}

#[tauri::command]
pub async fn native_web_setup_stop() -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    stop(&Paths::new()?, false).await
}

#[tauri::command]
pub async fn native_web_setup_restart() -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    let paths = Paths::new()?;
    stop(&paths, false).await?;
    start(&paths).await
}

#[tauri::command]
pub async fn native_web_setup_change_url(
    public_url: String,
    listen_scope: Option<ListenScope>,
) -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    let paths = Paths::new()?;
    let (current, port) = paths.config()?.and_then(|c| c.listener()).ok_or("config")?;
    let scope = allow_url(&public_url, port, listen_scope.unwrap_or(current)).await?;
    change_config(&paths, &public_url, scope, port, || start(&paths)).await
}

async fn change_config<F: Future<Output = Result<(), String>>>(
    paths: &Paths,
    url: &str,
    scope: ListenScope,
    port: u16,
    start_service: impl Fn() -> F,
) -> Result<(), String> {
    let running = paths.running()?;
    // config set truncates the existing file in place, so keep a separate copy.
    let config = paths.data.join("config.json");
    let backup = paths
        .data
        .join(format!("config-{}.bak", iori_client_core::random_uuid()));
    fs::copy(&config, &backup).map_err(|_| "configure")?;
    if running && let Err(error) = stop(paths, false).await {
        remove_file(&backup)?;
        return Err(error);
    }
    let (error, stopped) = match configure(paths, url, scope, port).await {
        Ok(()) if running => {
            let Err(error) = start_service().await else {
                return remove_file(&backup);
            };
            (error, stop_service(paths, false).await.is_ok())
        }
        Ok(()) => return remove_file(&backup),
        Err(_) => ("configure".into(), true),
    };
    fs::rename(backup, config).map_err(|_| "start")?;
    if !stopped {
        return Err("start".into());
    }
    if running {
        start_service().await.map_err(|_| "start")?;
    }
    Err(if error == "port_in_use" {
        error
    } else {
        "configure".into()
    })
}

#[tauri::command]
pub async fn native_web_setup_update(app: AppHandle) -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    let paths = Paths::new()?;
    if !paths.bin.is_file() {
        return Err("not_installed".into());
    }
    let staged = release::download(&app, &paths).await?;
    let running = paths.running()?;
    if running {
        stop(&paths, false).await?;
    }
    stage(&app, "configure");
    if let Err(e) = release::replace(&paths.bin, staged) {
        if running {
            start(&paths).await?;
        }
        return Err(e);
    }
    if running {
        stage(&app, "start");
        if let Err(e) = start(&paths).await {
            stop_service(&paths, false).await?;
            release::rollback(&paths.bin)?;
            start(&paths).await.map_err(|_| "start")?;
            return Err(if e == "port_in_use" {
                e
            } else {
                "update".into()
            });
        }
    }
    release::save_version(&paths.bin, &app.package_info().version.to_string())?;
    remove_file(&paths.bin.with_extension("bak"))
}

#[tauri::command]
pub async fn native_web_setup_uninstall(delete_data: bool) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    let paths = Paths::new()?;
    let mut result = json!({});
    if let Ok(Some(config)) = paths.config()
        && let Some((scope, port)) = config.listener()
        && let Ok(status) = tailscale::status(&paths, Some(port), Some(scope)).await
        && let Some(cmd) = status.get("removeCommand")
    {
        result["removeCommand"] = cmd.clone();
    }
    stop(&paths, true).await?;
    for suffix in ["bak", "version", "new"] {
        remove_file(&paths.bin.with_extension(suffix))?;
    }
    remove_file(&paths.bin)?;
    paths.clear_pending_port()?;
    if delete_data && paths.data.try_exists().map_err(io_error)? {
        fs::remove_dir_all(&paths.data).map_err(io_error)?;
    }
    Ok(result)
}

async fn allow_url(url: &str, port: u16, scope: ListenScope) -> Result<ListenScope, String> {
    let url = control::public_url(url)?.origin().ascii_serialization();
    let serve = tailscale::check_target(port, &url).await?;
    if serve["funnelOnTarget"] == true {
        return Err("funnel_blocked".into());
    }
    Ok(scope.for_url(&serve, &url))
}

#[tauri::command]
pub async fn native_web_setup_verify_public_url(
    public_url: String,
    expected_boot_id: Option<String>,
) -> Result<&'static str, String> {
    control::verify_public_url(&public_url, expected_boot_id.as_deref()).await
}

#[tauri::command]
pub async fn native_web_setup_verify_url() -> Result<&'static str, String> {
    control::verify(&Paths::new()?).await
}

#[tauri::command]
pub async fn native_web_setup_invite_create(name: Option<String>) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    let paths = Paths::new()?;
    let status = request(&paths, json!("Status")).await?;
    let (url, port, _) = control::endpoint(&status)?;
    allow_url(url, port, ListenScope::Loopback).await?;
    request(&paths, json!({"Invite":{"name":name.unwrap_or_default()}})).await
}

#[tauri::command]
pub async fn native_web_setup_invite_status(id: String) -> Result<Value, String> {
    request(&Paths::new()?, json!({"InviteStatus":{"id":id}})).await
}

#[tauri::command]
pub async fn native_web_setup_invite_cancel(id: String) -> Result<Value, String> {
    request(&Paths::new()?, json!({"CancelInvite":{"id":id}})).await
}

#[tauri::command]
pub async fn native_web_setup_browsers_list() -> Result<Value, String> {
    request(&Paths::new()?, json!("List")).await
}

#[tauri::command]
pub async fn native_web_setup_browsers_revoke(id: String) -> Result<Value, String> {
    request(&Paths::new()?, json!({"Revoke":{"id":id}})).await
}

#[tauri::command]
pub async fn native_web_setup_add_local_host(device_name: Option<String>) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    control::pair(&Paths::new()?, device_name).await
}

#[cfg(all(test, target_os = "linux"))]
mod tests;
