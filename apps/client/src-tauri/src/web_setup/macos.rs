use super::{
    Paths, command,
    paths::{io_error, regular, remove_file},
};
use std::{fs, path::Path};

const LABEL: &str = "io.github.ioriapp.iori.web";
async fn domain() -> Result<String, String> {
    let output = command("/usr/bin/id")
        .arg("-u")
        .output()
        .await
        .map_err(io_error)?;
    let uid = String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<u32>()
        .map_err(|_| "uid")?;
    Ok(format!("gui/{uid}"))
}
fn xml(path: &Path) -> Result<String, String> {
    Ok(path
        .to_str()
        .ok_or("path")?
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;"))
}
pub(super) async fn start(paths: &Paths) -> Result<(), String> {
    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>{LABEL}</string>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>Crashed</key><true/></dict>
<key>ProgramArguments</key><array>
<string>{}</string><string>serve</string><string>--data-dir</string><string>{}</string>
</array></dict></plist>"#,
        xml(&paths.bin)?,
        xml(&paths.data)?
    );
    fs::create_dir_all(paths.service.parent().ok_or("home")?).map_err(io_error)?;
    regular(&paths.service)?;
    fs::write(&paths.service, plist).map_err(io_error)?;
    let domain = domain().await?;
    let service = format!("{domain}/{LABEL}");
    let mut ctl = command("/bin/launchctl");
    if command("/bin/launchctl")
        .args(["print", &service])
        .output()
        .await
        .map_err(io_error)?
        .status
        .success()
    {
        ctl.args(["kickstart", &service]);
    } else {
        ctl.args(["bootstrap", &domain]).arg(&paths.service);
    }
    if !ctl.output().await.map_err(io_error)?.status.success() {
        return Err("launchctl".into());
    }
    Ok(())
}

pub(super) async fn starting() -> Result<bool, String> {
    let out = command("/bin/launchctl")
        .args(["print", &format!("{}/{LABEL}", domain().await?)])
        .output()
        .await
        .map_err(io_error)?;
    let job = String::from_utf8_lossy(&out.stdout);
    let exited = job.lines().any(|line| {
        let line = line.trim();
        line.strip_prefix("last exit code = ")
            .is_some_and(|v| v.parse::<i32>().is_ok())
            || line.starts_with("last terminating signal = ")
    });
    Ok(out.status.success()
        && (job.lines().any(|line| line.trim().starts_with("pid = ")) || !exited))
}

pub(super) async fn stop(paths: &Paths, _uninstall: bool) -> Result<(), String> {
    let service = format!("{}/{LABEL}", domain().await?);
    let out = command("/bin/launchctl")
        .args(["bootout", &service])
        .output()
        .await
        .map_err(io_error)?;
    if !out.status.success() && out.status.code() != Some(3) && out.status.code() != Some(113) {
        return Err("launchctl".into());
    }
    // A plist left here would start the agent at the next sign-in.
    remove_file(&paths.service)
}
