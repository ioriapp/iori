use super::{
    Paths, command,
    paths::{io_error, regular, remove_file},
};
use std::{fs, path::Path};

const UNIT: &str = "iori-web-managed.service";

async fn systemctl(args: &[&str]) -> Result<String, String> {
    let out = command("systemctl")
        .arg("--user")
        .args(args)
        .output()
        .await
        .map_err(io_error)?;
    if !out.status.success() {
        return Err("systemctl".into());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().into())
}

fn quote(path: &Path) -> Result<String, String> {
    let value = path
        .to_str()
        .ok_or("path")?
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
        .replace('%', "%%")
        .replace('$', "$$");
    Ok(format!("\"{value}\""))
}

pub(super) async fn start(paths: &Paths) -> Result<(), String> {
    let unit = format!(
        "[Unit]\nDescription=iori WebUI\n[Service]\nExecStart={} serve --data-dir {}\nRestart=on-failure\n[Install]\nWantedBy=default.target\n",
        quote(&paths.bin)?,
        quote(&paths.data)?
    );
    fs::create_dir_all(paths.service.parent().ok_or("home")?).map_err(io_error)?;
    regular(&paths.service)?;
    fs::write(&paths.service, unit).map_err(io_error)?;
    systemctl(&["daemon-reload"]).await?;
    systemctl(&["enable", "--now", UNIT]).await?;
    Ok(())
}

pub(super) async fn starting() -> Result<bool, String> {
    let state = systemctl(&["show", "--property=SubState", "--value", UNIT]).await?;
    Ok(matches!(state.as_str(), "running" | "start" | "start-pre"))
}

pub(super) async fn stop(paths: &Paths, uninstall: bool) -> Result<(), String> {
    if regular(&paths.service)? {
        systemctl(&["disable", "--now", UNIT]).await?;
        if uninstall {
            remove_file(&paths.service)?;
            systemctl(&["daemon-reload"]).await?;
        }
    }
    Ok(())
}
