#[cfg(target_os = "linux")]
mod linux;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod linux_install;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(desktop)]
pub mod ssh;
#[cfg(windows)]
mod windows;

#[tauri::command]
pub async fn native_host_setup_status() -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(windows::status)
        .await
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    return linux::status().await;
    #[cfg(target_os = "macos")]
    return macos::status().await;
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    Ok(serde_json::Value::Null)
}
#[tauri::command]
pub async fn native_host_setup_install(
    app: tauri::AppHandle,
    allow_connections: bool,
) -> Result<bool, String> {
    #[cfg(windows)]
    return windows::install(app, allow_connections).await;
    #[cfg(target_os = "linux")]
    {
        let _ = allow_connections;
        linux::install(app).await
    }
    #[cfg(target_os = "macos")]
    {
        let _ = allow_connections;
        macos::install(app).await
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = (app, allow_connections);
        Err("unsupported".into())
    }
}
#[tauri::command]
pub async fn native_host_setup_invite() -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(|| windows::local_request("invite.create"))
        .await
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    return linux::invite().await;
    #[cfg(target_os = "macos")]
    return macos::invite().await;
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    Err("unsupported".into())
}
#[tauri::command]
pub async fn native_host_firewall(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || windows::firewall(&app))
        .await
        .map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("unsupported".into())
    }
}

#[tauri::command]
pub async fn native_host_firewall_status() -> Result<Option<bool>, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(windows::firewall_status)
        .await
        .map_err(|e| e.to_string())?
        .map(Some);
    #[cfg(not(windows))]
    Ok(None)
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
fn receipt_name(host_key: &str, operation_id: &str) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let bytes = serde_json::to_vec(&[host_key, operation_id]).map_err(|e| e.to_string())?;
    let digest = Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    Ok(format!("{digest}.json"))
}
#[tauri::command]
pub async fn native_host_uninstall_result(
    host_key: String,
    operation_id: String,
    remove: bool,
) -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || {
        windows::uninstall_result(&host_key, &operation_id, remove)
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    return tauri::async_runtime::spawn_blocking(move || {
        linux::uninstall_result(&host_key, &operation_id, remove)
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || {
        macos::uninstall_result(&host_key, &operation_id, remove)
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = (host_key, operation_id, remove);
        Ok(serde_json::Value::Null)
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
mod posix {
    use serde_json::Value;
    use std::{path::PathBuf, process::Stdio};
    use tauri::Emitter;
    use tokio::{io::AsyncBufReadExt, io::BufReader, process::Command};

    pub(super) fn home() -> Result<PathBuf, String> {
        super::ssh::platform::home()
    }
    pub(super) fn data_root(default: &str) -> Result<PathBuf, String> {
        match std::env::var_os("XDG_DATA_HOME").filter(|value| !value.is_empty()) {
            Some(value) => Ok(PathBuf::from(value)),
            None => Ok(home()?.join(default)),
        }
    }
    pub(super) async fn local_request(method: &str) -> Result<Value, String> {
        // Use the same bundled helper and user-only control endpoint as SSH setup.
        let output = Command::new(home()?.join(".local/lib/iori-host/runtime/node"))
            .args([
                "--input-type=module",
                "-e",
                include_str!("ssh/control.mjs"),
                method,
            ])
            .stdin(Stdio::null())
            .output()
            .await
            .map_err(|error| error.to_string())?;
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            if let Some(value) = super::ssh::output::parse_line(line)?
                && value["type"] == "control"
            {
                if value["ok"] == true {
                    return Ok(value["result"].clone());
                }
                return Err(value["error"]["message"]
                    .as_str()
                    .unwrap_or("Host did not respond")
                    .into());
            }
        }
        Err("Host did not respond".into())
    }

    pub(super) fn failure(stage: &str, message: impl std::fmt::Display) -> String {
        format!("LOCAL_SETUP_FAILED:{stage}\n{message}")
    }
    pub(super) async fn run(app: &tauri::AppHandle, script: &str) -> Result<(), String> {
        let mut child = Command::new("sh")
            .args(["-c", script])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| failure("install", error))?;
        let stderr = child.stderr.take().ok_or("install")?;
        let errors = tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            let mut last = String::new();
            while let Ok(Some(line)) = lines.next_line().await {
                if !line.trim().is_empty() {
                    last = line;
                }
            }
            last
        });
        let mut lines = BufReader::new(child.stdout.take().ok_or("install")?).lines();
        let mut stage = "install".to_string();
        let mut detail = String::new();
        while let Some(line) = lines
            .next_line()
            .await
            .map_err(|error| failure(&stage, error))?
        {
            if let Some(value) = super::ssh::output::parse_line(&line)? {
                if value["type"] == "stage" {
                    if let Some(next) = value["stage"].as_str() {
                        stage = next.to_string();
                        let _ = app.emit("native://host-setup-stage", next);
                    }
                } else if value["type"] == "linger" && value["enabled"] == false {
                    let _ = app.emit("native://host-setup-linger", ());
                }
            } else if !line.trim().is_empty() {
                detail = line;
            }
        }
        let status = child.wait().await.map_err(|error| failure(&stage, error))?;
        let stderr = errors.await.map_err(|error| failure(&stage, error))?;
        if !status.success() {
            return Err(failure(
                &stage,
                if stderr.is_empty() { detail } else { stderr },
            ));
        }
        Ok(())
    }

    pub(super) async fn invite() -> Result<Value, String> {
        local_request("invite.create")
            .await
            .map_err(|error| failure("local", error))
    }
    pub(super) fn uninstall_result(
        data_root: PathBuf,
        host_key: &str,
        operation_id: &str,
        remove: bool,
    ) -> Result<Value, String> {
        let path = data_root
            .join("iori-host-uninstall")
            .join(super::receipt_name(host_key, operation_id)?);
        let bytes = match std::fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Value::Null),
            Err(error) => return Err(error.to_string()),
        };
        let value: Value = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
        if remove {
            std::fs::remove_file(path).map_err(|error| error.to_string())?;
        }
        Ok(value["status"].clone())
    }
}
