use serde_json::{Value, json};
use std::{path::PathBuf, process::Stdio};
use tauri::Emitter;
use tokio::process::Command;

pub(super) use super::posix::invite;
use super::posix::{failure, home, local_request, run};

fn data_root() -> Result<PathBuf, String> {
    super::posix::data_root(".local/share")
}
pub async fn status() -> Result<Value, String> {
    let bundle = home()?.join(".local/lib/iori-host");
    let host = local_request("host.info").await.ok();
    let installed = host.is_some()
        || (bundle.join("iori-host").is_file()
            && Command::new("systemctl")
                .args(["--user", "is-enabled", "--quiet", "iori-host.service"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .await
                .map(|status| status.success())
                .unwrap_or(false));
    let version = std::fs::read(bundle.join("release-version.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
    let user = Command::new("id")
        .arg("-un")
        .stdin(Stdio::null())
        .output()
        .await
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|user| user.trim().to_string());
    Ok(json!({
        "installed": installed, "host": host, "canAllowConnections": false, "user": user,
        "version": version.and_then(|value| value["version"].as_str().map(String::from)),
        "name": std::fs::read_to_string("/etc/hostname").ok().map(|name| name.trim().to_string())
    }))
}

pub async fn install(app: tauri::AppHandle) -> Result<bool, String> {
    let current = status().await?;
    if current["installed"] != true {
        let _ = app.emit("native://host-setup-stage", "verification");
        let script = super::linux_install::installer(&app)
            .await
            .map_err(|error| failure("verification", error))?;
        run(&app, &script).await?;
    } else if current["host"].is_null() {
        let _ = app.emit("native://host-setup-stage", "start");
        run(&app, super::linux_install::START_EXISTING).await?;
    }
    // This return value is the Windows firewall result; Linux has no such setting.
    Ok(false)
}
pub fn uninstall_result(host_key: &str, operation_id: &str, remove: bool) -> Result<Value, String> {
    super::posix::uninstall_result(data_root()?, host_key, operation_id, remove)
}
