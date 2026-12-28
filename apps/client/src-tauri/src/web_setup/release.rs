use super::{
    Paths,
    paths::{io_error, regular, remove_file},
    stage,
};
use crate::{host_setup::linux_install, updates};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::AppHandle;

pub(super) const LINUX_X64: &str = "iori-web-linux-x64.tar.gz";
#[cfg(target_os = "linux")]
const ASSET: &str = LINUX_X64;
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

#[cfg(unix)]
fn check_listing(list: &[u8], name: &str) -> Result<(), String> {
    let list = std::str::from_utf8(list).map_err(|_| "archive")?;
    if !list.lines().eq([name]) {
        return Err("archive".into());
    }
    Ok(())
}

// Pass the same verified bytes to both commands. Never allow tar to create paths.
#[cfg(unix)]
async fn tar(bytes: &[u8], args: &[&str]) -> Result<Vec<u8>, String> {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;

    let mut child = super::command("/usr/bin/tar")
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

#[cfg(unix)]
async fn unpack_tar(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let name = "iori-web";
    check_listing(&tar(bytes, &["-tzf", "-"]).await?, name)?;
    tar(bytes, &["-xzOf", "-", name]).await
}

#[cfg(any(windows, test))]
fn unpack_zip(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::{Cursor, Read};

    const MAX_BINARY_BYTES: u64 = 256 * 1024 * 1024;
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "archive")?;
    if archive.len() != 1 {
        return Err("archive".into());
    }
    // zip keeps only the last entry for each name. It must also be the first.
    let first_header = archive.central_directory_start();
    let entry = archive.by_index(0).map_err(|_| "archive")?;
    if entry.central_header_start() != first_header
        || entry.name() != "iori-web.exe"
        || entry.is_symlink()
        || !(1..=MAX_BINARY_BYTES).contains(&entry.size())
    {
        return Err("archive".into());
    }
    let mut binary = Vec::with_capacity(entry.size() as usize);
    entry
        .take(MAX_BINARY_BYTES + 1)
        .read_to_end(&mut binary)
        .map_err(|_| "archive")?;
    if binary.is_empty() || binary.len() as u64 > MAX_BINARY_BYTES {
        return Err("archive".into());
    }
    Ok(binary)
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
pub(super) async fn archive(app: &AppHandle, asset: &str) -> Result<(Vec<u8>, String), String> {
    stage(app, "download");
    let hash = linux_install::asset_hash(app, asset)
        .await
        .map_err(|_| "verify")?;
    let url = format!(
        "{}v{}/{asset}",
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
    Ok((bytes.to_vec(), hash))
}

pub(super) async fn download(app: &AppHandle, paths: &Paths) -> Result<Staged, String> {
    let (bytes, _) = archive(app, ASSET).await?;
    #[cfg(unix)]
    let binary = unpack_tar(&bytes).await?;
    #[cfg(windows)]
    let binary = tokio::task::spawn_blocking(move || unpack_zip(&bytes))
        .await
        .map_err(|_| "archive")??;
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
    use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

    fn zip_bytes(method: CompressionMethod, entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut writer = ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default().compression_method(method);
        for &(name, contents) in entries {
            if name.ends_with('/') {
                writer.add_directory(name, options).unwrap();
            } else {
                writer.start_file(name, options).unwrap();
                writer.write_all(contents).unwrap();
            }
        }
        writer.finish().unwrap().into_inner()
    }

    #[test]
    fn unpacks_stored_and_deflated_windows_binary() {
        let binary = b"MZ\x00\xffiori-web";
        for method in [CompressionMethod::Stored, CompressionMethod::Deflated] {
            let bytes = zip_bytes(method, &[("iori-web.exe", binary)]);
            assert_eq!(unpack_zip(&bytes).unwrap(), binary);
        }
    }

    #[test]
    fn rejects_invalid_windows_archives() {
        let stored = CompressionMethod::Stored;
        for bytes in [
            zip_bytes(stored, &[]),
            zip_bytes(stored, &[("iori-web.exe", b"MZ"), ("extra.txt", b"x")]),
            zip_bytes(stored, &[("iori-web.exe/", b"")]),
            zip_bytes(stored, &[("iori-web.exe", b"")]),
            b"broken zip".to_vec(),
        ] {
            assert_eq!(unpack_zip(&bytes), Err("archive".into()));
        }
        for name in [
            "../iori-web.exe",
            "/iori-web.exe",
            r"..\iori-web.exe",
            r"C:\iori-web.exe",
            "other.exe",
        ] {
            let bytes = zip_bytes(stored, &[(name, b"MZ")]);
            assert_eq!(unpack_zip(&bytes), Err("archive".into()), "{name}");
        }
    }

    #[test]
    fn rejects_duplicate_windows_binary() {
        // ZipWriter rejects duplicate names. Rename the second file in both headers.
        let mut bytes = zip_bytes(
            CompressionMethod::Stored,
            &[("iori-web.exe", b"MZ"), ("iori-web.ex2", b"MZ")],
        );
        let alias = b"iori-web.ex2";
        while let Some(start) = bytes.windows(alias.len()).position(|name| name == alias) {
            bytes[start..start + alias.len()].copy_from_slice(b"iori-web.exe");
        }
        assert_eq!(unpack_zip(&bytes), Err("archive".into()));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_extra_entries_and_traversal_in_tar_listing() {
        let name = "iori-web";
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
