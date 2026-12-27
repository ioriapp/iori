use super::{
    Paths, command,
    paths::{io_error, regular, remove_file},
    stage,
};
use crate::{host_setup::linux_install, updates};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::AppHandle;
use tokio::io::AsyncWriteExt;

#[cfg(target_os = "linux")]
const ASSET: &str = "iori-web-linux-x64.tar.gz";
#[cfg(target_os = "macos")]
const ASSET: &str = "iori-web-macos-arm64.tar.gz";
#[cfg(windows)]
const ASSET: &str = "iori-web-windows-x64.zip";

fn verify(bytes: &[u8], expected: &str) -> Result<(), String> {
    let digest: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if !digest.eq_ignore_ascii_case(expected) {
        return Err("verify".into());
    }
    Ok(())
}

fn check_listing(list: &[u8], name: &str) -> Result<(), String> {
    let list = std::str::from_utf8(list).map_err(|_| "archive")?;
    if !list.lines().eq([name]) {
        return Err("archive".into());
    }
    Ok(())
}

// Pass the same verified bytes to both commands. Never allow tar to create paths.
async fn tar(bytes: &[u8], args: &[&str]) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    let exe = PathBuf::from(std::env::var_os("SystemRoot").ok_or("home")?).join("System32/tar.exe");
    #[cfg(unix)]
    let exe = "/usr/bin/tar";
    let mut child = command(exe)
        .env_remove("TAR_OPTIONS")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(io_error)?;
    let mut stdin = child.stdin.take().ok_or("archive")?;
    let (write, out) = tokio::join!(
        async move {
            let result = stdin.write_all(bytes).await;
            drop(stdin);
            result
        },
        child.wait_with_output()
    );
    let out = out.map_err(io_error)?;
    if !out.status.success() || out.stdout.is_empty() {
        return Err("archive".into());
    }
    write.map_err(io_error)?;
    Ok(out.stdout)
}

async fn unpack(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let (list, extract, name) = if cfg!(windows) {
        ("-tf", "-xOf", "iori-web.exe")
    } else {
        ("-tzf", "-xzOf", "iori-web")
    };
    check_listing(&tar(bytes, &[list, "-"]).await?, name)?;
    tar(bytes, &[extract, "-", name]).await
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut options = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o700);
    }
    let mut file = options
        .create_new(true)
        .write(true)
        .open(path)
        .map_err(io_error)?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(io_error)
}

pub(super) struct Staged(PathBuf);
impl Drop for Staged {
    fn drop(&mut self) {
        let _ = remove_file(&self.0);
    }
}
pub(super) async fn download(app: &AppHandle, paths: &Paths) -> Result<Staged, String> {
    stage(app, "download");
    let hash = linux_install::asset_hash(app, ASSET)
        .await
        .map_err(|_| "verify")?;
    let url = format!(
        "{}v{}/{ASSET}",
        updates::distribution(),
        app.package_info().version
    );
    let bytes = updates::http(reqwest::Client::builder())
        .build()
        .map_err(|_| "download")?
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| "download")?
        .bytes()
        .await
        .map_err(|_| "download")?;
    stage(app, "verify");
    verify(&bytes, &hash)?;
    let binary = unpack(&bytes).await?;
    paths.prepare().await?;
    let staged = Staged(paths.bin.with_extension("new"));
    remove_file(&staged.0)?;
    write_new(&staged.0, &binary)?;
    Ok(staged)
}

impl Staged {
    pub fn install(self, bin: &Path) -> Result<(), String> {
        fs::rename(&self.0, bin).map_err(io_error)
    }
}

pub(super) fn replace(bin: &Path, staged: Staged) -> Result<(), String> {
    let backup = bin.with_extension("bak");
    if regular(&backup)? {
        remove_file(&backup)?;
    }
    fs::rename(bin, &backup).map_err(io_error)?;
    if let Err(e) = staged.install(bin) {
        rollback(bin)?;
        return Err(e);
    }
    Ok(())
}

pub(super) fn rollback(bin: &Path) -> Result<(), String> {
    fs::rename(bin.with_extension("bak"), bin).map_err(|_| "rollback".into())
}

pub(super) fn save_version(bin: &Path, version: &str) -> Result<(), String> {
    let path = bin.with_extension("version");
    remove_file(&path)?;
    write_new(&path, version.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_extra_entries_and_traversal_for_both_archives() {
        for name in ["iori-web", "iori-web.exe"] {
            check_listing(format!("{name}\r\n").as_bytes(), name).unwrap();
            for entry in [
                format!("../{name}"),
                format!("/{name}"),
                format!("..\\{name}"),
                format!("C:\\{name}"),
                format!("{name}\n../escape"),
                format!("{name}\n{name}"),
            ] {
                assert!(check_listing(entry.as_bytes(), name).is_err());
            }
        }
    }
    #[test]
    fn verifies_original_archive_bytes() {
        let expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        verify(b"abc", expected).unwrap();
        assert!(verify(b"abd", expected).is_err());
    }
    #[cfg(target_os = "linux")]
    #[test]
    fn rollback_restores_binary_after_failed_swap() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("iori-web");
        let staged = bin.with_extension("new");
        write_new(&bin, b"old").unwrap();
        assert!(replace(&bin, Staged(staged.clone())).is_err());
        assert_eq!(fs::read(&bin).unwrap(), b"old");
        write_new(&staged, b"new").unwrap();
        replace(&bin, Staged(staged)).unwrap();
        assert_eq!(fs::read(&bin).unwrap(), b"new");
        rollback(&bin).unwrap();
        assert_eq!(fs::read(&bin).unwrap(), b"old");
    }
}
