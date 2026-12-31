use super::{Result, Service};
use crate::cli;
use std::{
    path::Path,
    process::{Command, Stdio},
    time::Duration,
};

pub(super) trait Manager {
    async fn stop(&self, dir: &Path) -> Result<()>;
    async fn start(&self, dir: &Path, expected: &str) -> Result<()>;
}

impl Manager for Service {
    async fn stop(&self, dir: &Path) -> Result<()> {
        platform::stop(dir).await?;
        if cli::running(dir).map_err(|_| "stop")? {
            return Err("stop");
        }
        Ok(())
    }

    async fn start(&self, dir: &Path, expected: &str) -> Result<()> {
        platform::start()?;
        // Use the same liveness and readiness criteria as web_setup. The
        // control listener is published after the database and public listener.
        loop {
            if cli::running(dir).map_err(|_| "start")?
                && let Some(version) = cli::live_version(dir).await
            {
                return if version == expected {
                    Ok(())
                } else {
                    Err("wrong_version")
                };
            }
            if !platform::starting()? {
                return Err("start");
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }
}

#[cfg(target_os = "macos")]
pub(super) use platform::SubmittedHelper;
pub(super) use platform::{KIND, UNIT, launch};

fn run(command: &mut Command) -> Result<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let out = command
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "service")?;
    if !out.status.success() {
        return Err("service");
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;

    pub(crate) const KIND: &str = "systemd-user";
    pub(crate) const UNIT: &str = "iori-web-managed.service";

    pub(crate) fn launch(bin: &Path, dir: &Path, operation: &str) -> Result<()> {
        // A direct child would be killed with the service's control group.
        let data = dir.to_str().ok_or("helper")?.replace('$', "$$");
        run(Command::new("/usr/bin/systemd-run")
            .args([
                "--user",
                "--quiet",
                "--collect",
                "--service-type=exec",
                "--",
            ])
            .arg(bin)
            .args(["update-helper", operation, "--data-dir", &data]))
        .map(drop)
        .map_err(|_| "helper")
    }

    fn systemctl(args: &[&str]) -> Result<String> {
        run(Command::new("/usr/bin/systemctl")
            .arg("--user")
            .args(args)
            .arg(UNIT))
    }

    pub(super) async fn stop(_: &Path) -> Result<()> {
        systemctl(&["stop"]).map(drop).map_err(|_| "stop")
    }

    pub(super) fn start() -> Result<()> {
        // A crash loop in the new image must not exhaust the old image's start allowance.
        systemctl(&["reset-failed"])?;
        systemctl(&["start"]).map(drop).map_err(|_| "start")
    }

    pub(super) fn starting() -> Result<bool> {
        Ok(matches!(
            systemctl(&["show", "--property=SubState", "--value"])?.as_str(),
            "running" | "start" | "start-pre"
        ))
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;

    pub(crate) const KIND: &str = "launchd";
    pub(crate) const UNIT: &str = "io.github.ioriapp.iori.web";

    fn domain() -> Result<String> {
        let uid = run(Command::new("/usr/bin/id").arg("-u"))?
            .parse::<u32>()
            .map_err(|_| "service")?;
        Ok(format!("gui/{uid}"))
    }

    pub(crate) struct SubmittedHelper<'a>(pub(crate) &'a str);

    impl Drop for SubmittedHelper<'_> {
        fn drop(&mut self) {
            // A submitted job remains registered and may be relaunched after exit.
            let _ = run(Command::new("/bin/launchctl").args(["remove", &helper_label(self.0)]));
        }
    }

    fn helper_label(operation: &str) -> String {
        format!("{UNIT}.update.{operation}")
    }

    pub(crate) fn launch(bin: &Path, dir: &Path, operation: &str) -> Result<()> {
        run(Command::new("/bin/launchctl")
            .args(["submit", "-l", &helper_label(operation), "--"])
            .arg(bin)
            .args(["update-helper", operation, "--data-dir"])
            .arg(dir))
        .map(drop)
        .map_err(|_| "helper")
    }

    pub(super) async fn stop(dir: &Path) -> Result<()> {
        let job = format!("{}/{UNIT}", domain()?);
        let launchctl = |command: &str| {
            Command::new("/bin/launchctl")
                .args([command, &job])
                .output()
                .map(|out| out.status.code())
                .map_err(|_| "stop")
        };
        match launchctl("bootout")? {
            // After a failed bootstrap the job may already be absent.
            Some(0 | 3 | 113) => return Ok(()),
            Some(36) => {} // EINPROGRESS
            _ => return Err("stop"),
        }
        loop {
            match launchctl("print")? {
                Some(3 | 113) if !cli::running(dir).map_err(|_| "stop")? => return Ok(()),
                Some(0 | 3 | 36 | 113) => {}
                _ => return Err("stop"),
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }

    pub(super) fn start() -> Result<()> {
        let plist = std::env::home_dir()
            .ok_or("start")?
            .join(format!("Library/LaunchAgents/{UNIT}.plist"));
        run(Command::new("/bin/launchctl")
            .args(["bootstrap", &domain()?])
            .arg(plist))
        .map(drop)
        .map_err(|_| "start")
    }

    pub(super) fn starting() -> Result<bool> {
        let job =
            run(Command::new("/bin/launchctl").args(["print", &format!("{}/{UNIT}", domain()?)]))?;
        Ok(job.lines().any(|l| l.trim().starts_with("pid = "))
            || !job.lines().any(|l| {
                let l = l.trim();
                l.starts_with("last terminating signal = ")
                    || l.strip_prefix("last exit code = ")
                        .is_some_and(|s| s.parse::<i32>().is_ok())
            }))
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{fs, os::windows::process::CommandExt, path::PathBuf};

    pub(crate) const KIND: &str = "windows-task";
    pub(crate) const UNIT: &str = "iori-web-managed";

    pub(crate) fn launch(bin: &Path, dir: &Path, operation: &str) -> Result<()> {
        // Windows does not allow replacing the image of a running process.
        let helper = dir.join("update-helper.exe");
        if crate::storage::existing(&helper).map_err(|_| "helper")? {
            fs::remove_file(&helper).map_err(|_| "helper")?;
        }
        fs::copy(bin, &helper).map_err(|_| "helper")?;
        Command::new(helper)
            .args(["update-helper", operation, "--data-dir"])
            .arg(dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x08000000)
            .spawn()
            .map(drop)
            .map_err(|_| "helper")
    }

    fn task(action: &str) -> Result<String> {
        let executable = PathBuf::from(std::env::var_os("SystemRoot").ok_or("service")?)
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let script = format!(
            r#"$ErrorActionPreference = 'Stop'
            $scheduler = New-Object -ComObject Schedule.Service
            $scheduler.Connect()
            $task = $scheduler.GetFolder('\').GetTask('{UNIT}')
            {action}"#
        );
        run(Command::new(executable).env_remove("PSModulePath").args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            &script,
        ]))
    }

    pub(super) async fn stop(dir: &Path) -> Result<()> {
        if cli::running(dir).map_err(|_| "stop")? && cli::shutdown(dir).await.is_ok() {
            while starting()? {
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        } else {
            task("$task.Stop(0)")?;
        }
        Ok(())
    }

    pub(super) fn start() -> Result<()> {
        task("$null = $task.Run($null)").map(drop)
    }

    pub(super) fn starting() -> Result<bool> {
        Ok(task("$task.State -in 2,4")? == "True")
    }
}
