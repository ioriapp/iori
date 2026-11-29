use serde_json::{Value, json};
use std::{path::PathBuf, process::Stdio};
use tauri::Emitter;
use tokio::process::Command;

pub(super) use super::posix::invite;
use super::posix::{failure, home, local_request, run};

const START_EXISTING: &str = r#"uid=$(id -u); launchctl kickstart "gui/$uid/io.github.ioriapp.iori.host" >/dev/null 2>&1 || launchctl bootstrap "gui/$uid" "$HOME/Library/LaunchAgents/io.github.ioriapp.iori.host.plist""#;

fn data_root() -> Result<PathBuf, String> {
    super::posix::data_root("Library/Application Support")
}
pub async fn status() -> Result<Value, String> {
    let bundle = home()?.join(".local/lib/iori-host");
    let host = local_request("host.info").await.ok();
    let plist = home()?.join("Library/LaunchAgents/io.github.ioriapp.iori.host.plist");
    let installed = host.is_some() || (bundle.join("iori-host").is_file() && plist.is_file());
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
    let name = Command::new("/usr/sbin/scutil")
        .args(["--get", "ComputerName"])
        .stdin(Stdio::null())
        .output()
        .await
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty());
    Ok(json!({
        "installed": installed, "host": host, "canAllowConnections": false, "user": user,
        "version": version.and_then(|value| value["version"].as_str().map(String::from)),
        "name": name
    }))
}

pub async fn install(app: tauri::AppHandle) -> Result<bool, String> {
    let current = status().await?;
    if current["installed"] != true {
        let _ = app.emit("native://host-setup-stage", "verification");
        let script = super::linux_install::macos_installer(&app)
            .await
            .map_err(|error| failure("verification", error))?;
        run(&app, &script).await?;
    } else if current["host"].is_null() {
        let _ = app.emit("native://host-setup-stage", "start");
        run(&app, START_EXISTING).await?;
        loop {
            if local_request("host.info").await.is_ok() {
                break;
            }
            let output = Command::new("sh")
                .args([
                    "-c",
                    "launchctl print gui/$(id -u)/io.github.ioriapp.iori.host",
                ])
                .stdin(Stdio::null())
                .output()
                .await
                .map_err(|error| failure("start", error))?;
            if !output.status.success() {
                return Err(failure("start", String::from_utf8_lossy(&output.stderr)));
            }
            let job = String::from_utf8_lossy(&output.stdout);
            let has_pid = job.lines().any(|line| {
                line.trim()
                    .strip_prefix("pid = ")
                    .is_some_and(|pid| pid.parse::<u32>().is_ok_and(|value| value != 0))
            });
            let exited = job.lines().any(|line| {
                let line = line.trim();
                ["last exit code = ", "last terminating signal = "]
                    .iter()
                    .filter_map(|prefix| line.strip_prefix(prefix))
                    .any(|value| {
                        value.parse::<i32>().is_ok()
                            || value.starts_with(|c: char| c.is_ascii_uppercase())
                    })
            });
            if !has_pid && exited {
                return Err(failure("start", "Host exited before becoming ready"));
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
    }
    // This return value is the Windows firewall result; macOS has no such setting.
    Ok(false)
}
pub fn uninstall_result(host_key: &str, operation_id: &str, remove: bool) -> Result<Value, String> {
    super::posix::uninstall_result(data_root()?, host_key, operation_id, remove)
}
