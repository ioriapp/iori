use crate::diagnostics::{Failure, io_stage};
use iori_client_core::{ClientDatabase, DATABASE_FILE, ViewCipher};
use iroh::SecretKey;
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::Path,
};

pub const AUTH_FILE: &str = "web-auth.sqlite3";

pub fn prepare(dir: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    builder.recursive(true).create(dir)?;
    if !dir.symlink_metadata()?.is_dir() {
        return Err(Failure::new("data_directory", "invalid_directory")
            .advice("expected a private data directory"));
    }
    #[cfg(unix)]
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    Ok(())
}

pub fn existing(path: &Path) -> io::Result<bool> {
    match path.symlink_metadata() {
        Ok(meta) if meta.is_file() => {
            #[cfg(unix)]
            fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
            Ok(true)
        }
        Ok(_) => Err(Failure::new("data_directory", "invalid_file")
            .advice("expected a private regular file")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

pub fn private_file(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    options.mode(0o600);
    options
        .read(true)
        .write(true)
        .create_new(!existing(path)?)
        .open(path)
}

pub fn write(path: &Path, data: &[u8]) -> io::Result<()> {
    let mut file = private_file(path)?;
    file.set_len(0)?;
    file.write_all(data)?;
    file.sync_all()
}

pub fn read(path: &Path) -> io::Result<Vec<u8>> {
    existing(path)?;
    fs::read(path)
}

pub fn lock(dir: &Path) -> io::Result<File> {
    let lock = private_file(&dir.join("server.lock"))?;
    lock.try_lock().map_err(|_| {
        Failure::new("data_directory", "lock")
            .advice("cannot lock the data directory; another iori-web may be running")
    })?;
    Ok(lock)
}

pub trait KeyStore: ViewCipher {
    fn device_key(&self, dir: &Path) -> io::Result<SecretKey>;
}

// On headless systems the private directory protects both the key and views.
// An OS key store can provide both operations without changing ClientCore.
pub struct FileStore;

pub fn saved_key(dir: &Path) -> io::Result<Option<SecretKey>> {
    let path = dir.join("device-key");
    if !existing(&path)? {
        return Ok(None);
    }
    let key: [u8; 32] = fs::read(path)?.try_into().map_err(|_| {
        Failure::new("device_key", "invalid_key")
            .advice("invalid device-key; restore the original key")
    })?;
    Ok(Some(SecretKey::from_bytes(&key)))
}

impl KeyStore for FileStore {
    fn device_key(&self, dir: &Path) -> io::Result<SecretKey> {
        if let Some(key) = saved_key(dir)? {
            return Ok(key);
        }
        if dir.join(DATABASE_FILE).try_exists()? || dir.join(AUTH_FILE).try_exists()? {
            return Err(Failure::new("device_key", "missing_key")
                .advice("missing device-key; restore the original key"));
        }
        let key = SecretKey::generate();
        write(&dir.join("device-key"), &key.to_bytes())?;
        Ok(key)
    }
}

impl ViewCipher for FileStore {
    async fn protect_view(&self, plaintext: &str) -> Result<Vec<u8>, String> {
        Ok(plaintext.as_bytes().to_vec())
    }
    async fn unprotect_view(&self, bytes: &[u8]) -> Result<String, String> {
        String::from_utf8(bytes.to_owned()).map_err(|_| "invalid saved view".to_owned())
    }
}

pub fn registrations(dir: &Path) -> io::Result<ClientDatabase> {
    private_file(&dir.join(DATABASE_FILE)).map_err(io_stage("registrations"))?;
    ClientDatabase::open(dir).map_err(|_| Failure::new("registrations", "database").advice(""))
}
