mod control;
mod paths;
mod release;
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
use std::{ffi::OsStr, fs, process::Stdio, time::Duration};
use tauri::{AppHandle, Emitter};
use tokio::{process::Command, sync::Mutex};

static MANAGEMENT: Mutex<()> = Mutex::const_new(());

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
pub async fn native_web_setup_tailscale_status(local_port: Option<u16>) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    tailscale::status(&Paths::new()?, local_port).await
}

async fn configure(paths: &Paths, url: &str, port: u16) -> Result<(), String> {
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
            &format!("127.0.0.1:{port}"),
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
    if let Some(port) = paths.config()?.and_then(|c| c.port()) {
        check_port(port)?;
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

fn check_port(port: u16) -> Result<(), String> {
    if port == 0 {
        return Err("port".into());
    }
    std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port))
        .map(drop)
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AddrInUse => "port_in_use".into(),
            _ => io_error(e),
        })
}

fn install_port(paths: &Paths, local_port: u16) -> Result<u16, String> {
    let configured = paths.config()?.and_then(|c| c.port());
    // Honor the selected forwarding target even if the old port is free again.
    if let Some(port) = configured
        && paths.pending_port()? != Some(local_port)
        && check_port(port).is_ok()
    {
        return Ok(port);
    }
    check_port(local_port)?;
    Ok(local_port)
}

#[tauri::command]
pub async fn native_web_setup_install(
    app: AppHandle,
    public_url: String,
    local_port: u16,
) -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    let paths = Paths::new()?;
    if paths.bin.is_file() || paths.running()? {
        return Err("installed".into());
    }
    let port = install_port(&paths, local_port)?;
    release::download(&app, &paths).await?.install(&paths.bin)?;
    stage(&app, "configure");
    if let Err(e) = configure(&paths, &public_url, port).await {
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
pub async fn native_web_setup_change_url(public_url: String) -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    let paths = Paths::new()?;
    let port = paths.config()?.and_then(|c| c.port()).ok_or("config")?;
    let running = paths.running()?;
    if running {
        stop(&paths, false).await?;
    }
    let result = configure(&paths, &public_url, port).await;
    if running {
        start(&paths).await?;
    }
    result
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
            start(&paths).await.map_err(|_| "rollback")?;
            return Err(e);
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
        && let Some(port) = config.port()
        && let Ok(status) = tailscale::status(&paths, Some(port)).await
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

#[tauri::command]
pub async fn native_web_setup_verify_url() -> Result<&'static str, String> {
    control::verify(&Paths::new()?).await
}

#[tauri::command]
pub async fn native_web_setup_invite_create(name: Option<String>) -> Result<Value, String> {
    request(
        &Paths::new()?,
        json!({"Invite":{"name":name.unwrap_or_default()}}),
    )
    .await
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
