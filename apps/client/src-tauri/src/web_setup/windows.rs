use super::{Paths, command, paths::io_error};
use base64::Engine;
use std::path::PathBuf;

async fn run(action: &str) -> Result<String, String> {
    let executable = PathBuf::from(std::env::var_os("SystemRoot").ok_or("home")?)
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let script: Vec<u8> = include_str!("windows.ps1")
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    let out = command(executable)
        .args(["-NoProfile", "-NonInteractive", "-EncodedCommand"])
        .arg(base64::engine::general_purpose::STANDARD.encode(script))
        .env_remove("PSModulePath")
        .env("IORI_WEB_ACTION", action)
        .output()
        .await
        .map_err(io_error)?;
    if !out.status.success() {
        return Err(format!("web_service_{action}"));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().into())
}

pub(super) async fn prepare(_paths: &Paths) -> Result<(), String> {
    run("prepare").await.map(drop)
}
pub(super) async fn start(_paths: &Paths) -> Result<(), String> {
    run("start").await.map(drop)
}
pub(super) async fn starting() -> Result<bool, String> {
    Ok(run("starting").await? == "True")
}
pub(super) async fn stop(_paths: &Paths, uninstall: bool) -> Result<(), String> {
    run(if uninstall { "uninstall" } else { "stop" })
        .await
        .map(drop)
}
