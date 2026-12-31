use super::{
    Guard, IO, Mode, Phase, Result, Saved, Service, VERSION, docker, mode, newer,
    release::{Package, Source},
    service::{self, Manager},
    uuid, write_atomic,
};
use crate::{auth, cli, storage};
use iori_client_core::DATABASE_FILE;
use rusqlite::{Connection, MAIN_DB, OpenFlags};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

const DATABASES: [&str; 2] = [storage::AUTH_FILE, DATABASE_FILE];
const FILES: [&str; 2] = ["device-key", "config.json"];

fn workspace(dir: &Path, operation: &str) -> Result<PathBuf> {
    if !uuid(operation) {
        return Err("invalid_operation");
    }
    Ok(dir.join(format!("update-{operation}")))
}

pub(super) fn launch(
    dir: &Path,
    service: &Service,
    saved: &mut Saved,
    package: Package,
) -> Result<()> {
    prepare(dir, saved, package, |dir, operation| {
        service::launch(&service.executable_path, dir, operation)
    })
}

fn prepare(
    dir: &Path,
    saved: &mut Saved,
    package: Package,
    launch: impl FnOnce(&Path, &str) -> Result<()>,
) -> Result<()> {
    let operation = saved.operation_id.clone().ok_or("invalid_operation")?;
    let dir = dir.canonicalize().map_err(|_| IO)?;
    let work = workspace(&dir, &operation)?;
    fs::create_dir(&work).map_err(|_| IO)?;
    let staged = || -> Result<()> {
        storage::prepare(&work).map_err(|_| IO)?;
        for (name, data) in [
            ("release.json", package.manifest),
            ("release.json.sig", package.signature),
            ("archive", package.archive),
        ] {
            storage::write(&work.join(name), &data).map_err(|_| IO)?;
        }
        Ok(())
    };
    let result = staged().and_then(|()| {
        saved.phase = Phase::Installing;
        saved.phase_updated_at = Some(auth::now());
        saved.save(&dir)?;
        launch(&dir, &operation)
    });
    if result.is_err() {
        let _ = fs::remove_dir_all(&work);
    }
    result
}

#[cfg(unix)]
fn unpack(bytes: &[u8]) -> Result<Vec<u8>> {
    use std::process::{Command, Stdio};
    fn tar(bytes: &[u8], args: &[&str]) -> Result<Vec<u8>> {
        let mut child = Command::new("/usr/bin/tar")
            .env_remove("TAR_OPTIONS")
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "archive")?;
        let mut stdin = child.stdin.take().ok_or("archive")?;
        let output = std::thread::scope(|scope| {
            let write = scope.spawn(move || {
                let result = stdin.write_all(bytes);
                drop(stdin);
                result
            });
            let output = child.wait_with_output();
            write
                .join()
                .map_err(|_| "archive")?
                .map_err(|_| "archive")?;
            output.map_err(|_| "archive")
        })?;
        if !output.status.success() || output.stdout.is_empty() {
            return Err("archive");
        }
        Ok(output.stdout)
    }
    // Never let tar select an output path or create links.
    if tar(bytes, &["-tzf", "-"])? != b"iori-web\n" {
        return Err("archive");
    }
    tar(bytes, &["-xzOf", "-", "iori-web"])
}

#[cfg(windows)]
fn unpack(bytes: &[u8]) -> Result<Vec<u8>> {
    use std::io::{Cursor, Read};
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "archive")?;
    let first = zip.central_directory_start();
    if zip.len() != 1 {
        return Err("archive");
    }
    let mut entry = zip.by_index(0).map_err(|_| "archive")?;
    if entry.central_header_start() != first || entry.name() != "iori-web.exe" || entry.is_symlink()
    {
        return Err("archive");
    }
    let mut binary = Vec::new();
    entry.read_to_end(&mut binary).map_err(|_| "archive")?;
    if binary.is_empty() {
        return Err("archive");
    }
    Ok(binary)
}

pub(super) async fn helper(dir: &Path, operation: &str) -> Result<()> {
    let work = workspace(dir, operation)?;
    #[cfg(target_os = "macos")]
    let _job = service::SubmittedHelper(operation);
    let _guard = Guard::acquire(dir, true)?;
    let mut saved = Saved::read(dir)?;
    if saved.phase != Phase::Installing || saved.operation_id.as_deref() != Some(operation) {
        return Err("invalid_operation");
    }
    let result = async {
        let exe = std::env::current_exe().map_err(|_| IO)?;
        #[cfg(windows)]
        let exe = {
            let s: Service = serde_json::from_slice(
                &storage::read(&dir.join("service-install.json")).map_err(|_| IO)?,
            )
            .map_err(|_| IO)?;
            if exe.canonicalize().map_err(|_| IO)?
                != dir
                    .join("update-helper.exe")
                    .canonicalize()
                    .map_err(|_| IO)?
                || fs::read(&exe).map_err(|_| IO)?
                    != fs::read(&s.executable_path).map_err(|_| IO)?
            {
                return Err("invalid_operation");
            }
            s.executable_path
        };
        let Mode::Service(service) = mode(dir, docker(), Some(&exe)) else {
            return Err("invalid_operation");
        };
        if saved.install_id.as_ref() != Some(&service.install_id) {
            return Err("invalid_operation");
        }
        perform(
            dir,
            &work,
            &service.executable_path,
            &service,
            &Source::production()?,
            &mut saved,
        )
        .await
    }
    .await;
    finish(dir, &work, &mut saved, result)
}

fn finish(dir: &Path, work: &Path, saved: &mut Saved, result: Result<()>) -> Result<()> {
    saved.phase = if result.is_ok() {
        Phase::Succeeded
    } else {
        Phase::Failed
    };
    saved.phase_updated_at = Some(auth::now());
    saved.error = result.err().map(String::from);
    saved.save(dir)?;
    if saved.recovery.as_deref() == Some("rollback_failed") {
        // Keep a durable record alongside the backup even after the next check.
        saved.save(work)?;
    } else {
        let _ = fs::remove_dir_all(work);
    }
    result
}

struct Staged(PathBuf);
impl Drop for Staged {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn stage(bin: &Path, bytes: &[u8]) -> Result<Staged> {
    // Keep renames on the executable's filesystem even with a separate data mount.
    let path = bin.with_extension(format!("new-{}", iori_client_core::new_upload_session_id()));
    let mut options = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o700);
    }
    let mut file = options
        .create_new(true)
        .write(true)
        .open(&path)
        .map_err(|_| IO)?;
    let staged = Staged(path);
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|_| IO)?;
    Ok(staged)
}

async fn perform(
    dir: &Path,
    work: &Path,
    bin: &Path,
    manager: &impl Manager,
    source: &Source,
    saved: &mut Saved,
) -> Result<()> {
    let release = saved.selected.as_ref().ok_or("invalid_operation")?;
    if !newer(&release.version) {
        return Err("not_newer");
    }
    let version = release.version.to_string();
    let package = Package {
        manifest: storage::read(&work.join("release.json")).map_err(|_| IO)?,
        signature: storage::read(&work.join("release.json.sig")).map_err(|_| IO)?,
        archive: storage::read(&work.join("archive")).map_err(|_| IO)?,
    };
    source.verify_package(release, &package)?;
    let staged = stage(bin, &unpack(&package.archive)?)?;
    let running = cli::running(dir).map_err(|_| "stop")?;
    if running && cli::live_version(dir).await.as_deref() != Some(VERSION.as_str()) {
        return Err("wrong_version");
    }
    let mut replaced = false;
    let mut starting = false;
    let result = async {
        if running {
            manager.stop(dir).await?;
        }
        {
            let _server = storage::lock(dir).map_err(|_| "stop")?;
            backup(dir, work, bin)?;
            fs::rename(&staged.0, bin).map_err(|_| "replace")?;
            replaced = true;
            write_atomic(&bin.with_extension("version"), version.as_bytes())?;
        }
        if running {
            saved.phase = Phase::Restarting;
            saved.phase_updated_at = Some(auth::now());
            saved.save(dir)?;
            starting = true;
            manager.start(dir, &version).await?;
        }
        Ok(())
    }
    .await;
    if result.is_err() {
        let restored = async {
            if starting {
                manager.stop(dir).await?;
            }
            if replaced {
                let _server = storage::lock(dir).map_err(|_| "stop")?;
                restore(dir, work, bin)?;
            }
            if running {
                manager.start(dir, &VERSION).await?;
            }
            Ok::<(), &'static str>(())
        }
        .await;
        saved.recovery = Some(
            if restored.is_ok() {
                "restored"
            } else {
                "rollback_failed"
            }
            .into(),
        );
    }
    result
}

fn backup(dir: &Path, work: &Path, bin: &Path) -> Result<()> {
    fs::copy(bin, work.join("previous")).map_err(|_| "backup")?;
    let version = bin.with_extension("version");
    if storage::existing(&version).map_err(|_| "backup")? {
        fs::copy(version, work.join("version")).map_err(|_| "backup")?;
    }
    for name in FILES {
        let path = dir.join(name);
        if storage::existing(&path).map_err(|_| "backup")? {
            fs::copy(path, work.join(name)).map_err(|_| "backup")?;
        }
    }
    for name in DATABASES {
        let path = dir.join(name);
        if storage::existing(&path).map_err(|_| "backup")? {
            Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .and_then(|db| db.backup(MAIN_DB, work.join(name), None))
                .map_err(|_| "backup")?;
        }
    }
    Ok(())
}

fn restore(dir: &Path, work: &Path, bin: &Path) -> Result<()> {
    // Preserve the backup if any step fails. Move aside the failed boot's
    // database and journal together so SQLite cannot replay them on old data.
    for name in DATABASES {
        for suffix in ["", "-wal", "-shm", "-journal"] {
            let path = dir.join(format!("{name}{suffix}"));
            if storage::existing(&path).map_err(|_| IO)? {
                fs::rename(path, work.join(format!("failed-{name}{suffix}"))).map_err(|_| IO)?;
            }
        }
        if work.join(name).is_file() {
            fs::copy(work.join(name), dir.join(name)).map_err(|_| IO)?;
        }
    }
    for (name, path) in FILES
        .map(|n| (n, dir.join(n)))
        .into_iter()
        .chain([("version", bin.with_extension("version"))])
    {
        if work.join(name).is_file() {
            write_atomic(&path, &storage::read(&work.join(name)).map_err(|_| IO)?)?;
        } else if storage::existing(&path).map_err(|_| IO)? {
            fs::rename(path, work.join(format!("failed-{name}"))).map_err(|_| IO)?;
        }
    }
    let previous = stage(bin, &fs::read(work.join("previous")).map_err(|_| IO)?)?;
    fs::rename(&previous.0, bin).map_err(|_| IO)
}

#[cfg(all(
    test,
    unix,
    any(
        all(target_os = "linux", target_arch = "x86_64"),
        all(target_os = "macos", target_arch = "aarch64")
    )
))]
mod tests {
    use super::*;
    use crate::{auth, updates::release};
    use serde_json::json;
    use std::{cell::RefCell, process::Command};
    use tokio::task::JoinHandle;

    struct TestService {
        server: RefCell<Option<JoinHandle<std::io::Result<()>>>>,
        fail: bool,
        starts: RefCell<Vec<String>>,
    }

    impl Manager for TestService {
        async fn stop(&self, dir: &Path) -> Result<()> {
            let server = self.server.take();
            if let Some(server) = server {
                let reply =
                    cli::manage_json::respond(dir, br#"{"op":"shutdown"}"#.as_slice()).await;
                assert_eq!(reply["ok"], true);
                server.await.unwrap().unwrap();
            }
            Ok(())
        }

        async fn start(&self, dir: &Path, expected: &str) -> Result<()> {
            self.starts.borrow_mut().push(expected.to_owned());
            let binary = fs::read_to_string(dir.join("iori-web")).unwrap();
            if expected == "1.2.3" {
                assert_eq!(binary, "new");
                if self.fail {
                    let db = Connection::open(dir.join(storage::AUTH_FILE)).unwrap();
                    db.execute_batch("PRAGMA user_version=42;").unwrap();
                    return Err("start");
                }
            } else {
                assert_eq!(binary, "old");
            }
            let server = cli::Server::bind(dir, Some(dir)).await.unwrap();
            self.server.replace(Some(tokio::spawn(server.serve())));
            Ok(())
        }
    }

    #[tokio::test]
    async fn signed_download_installs_or_rolls_back_with_original_browser_session() {
        let archive_dir = tempfile::tempdir().unwrap();
        fs::write(archive_dir.path().join("iori-web"), "new").unwrap();
        let tar = Command::new("/usr/bin/tar")
            .env_remove("TAR_OPTIONS")
            .current_dir(archive_dir.path())
            .args(["-czf", "-", "iori-web"])
            .output()
            .unwrap();
        assert!(tar.status.success());
        let source = release::tests::distribution(tar.stdout).await;
        for fail in [false, true] {
            let temp = tempfile::tempdir().unwrap();
            let dir = temp.path();
            let bin = dir.join("iori-web");
            fs::write(&bin, "old").unwrap();
            fs::write(dir.join("index.html"), "test").unwrap();
            let config = json!({"public_url":"https://web.example","listen":"127.0.0.1:0"});
            fs::write(dir.join("config.json"), config.to_string()).unwrap();
            let server = cli::Server::bind(dir, Some(dir)).await.unwrap();
            let invite = server
                .web
                .auth
                .invite("https://web.example", "cli:", auth::now())
                .unwrap();
            let token = server
                .web
                .auth
                .accept(&invite.code, "browser", auth::now())
                .unwrap();
            let manager = TestService {
                server: RefCell::new(Some(tokio::spawn(server.serve()))),
                fail,
                starts: RefCell::default(),
            };
            let operation = iori_client_core::new_upload_session_id();
            let mut saved = Saved {
                operation_id: Some(operation.clone()),
                ..Saved::default()
            };
            saved.check(&source, false).await.unwrap();
            let package = source
                .download(saved.selected.as_ref().unwrap())
                .await
                .unwrap();
            prepare(dir, &mut saved, package, |_, _| Ok(())).unwrap();
            let work = workspace(dir, &operation).unwrap();
            let result = perform(dir, &work, &bin, &manager, &source, &mut saved).await;
            let result = finish(dir, &work, &mut saved, result);
            let status = Saved::read(dir).unwrap();
            if fail {
                assert_eq!(result, Err("start"));
                assert_eq!(status.recovery.as_deref(), Some("restored"));
                assert_eq!(status.error.as_deref(), Some("start"));
                assert_eq!(*manager.starts.borrow(), ["1.2.3", VERSION.as_str()]);
            } else {
                result.unwrap();
                assert!(status.phase == Phase::Succeeded);
                assert_eq!(*manager.starts.borrow(), ["1.2.3"]);
            }
            manager.stop(dir).await.unwrap();
            let db = Connection::open(dir.join(storage::AUTH_FILE)).unwrap();
            let version: i32 = db
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_ne!(version, 42);
            assert!(auth::Auth::open(dir).unwrap().authenticate(&token).is_ok());
        }
    }
}
