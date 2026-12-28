use serde::Deserialize;
use std::{
    env, fs, io,
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
pub(super) struct Config {
    pub public_url: String,
    pub listen: String,
}
impl Config {
    pub fn listener(&self) -> Option<(super::ListenScope, u16)> {
        super::ListenScope::parse(&self.listen)
    }
}

pub(super) struct Paths {
    pub bin: PathBuf,
    pub data: PathBuf,
    pub manual: PathBuf,
    #[cfg(unix)]
    pub service: PathBuf,
}

pub(super) fn io_error(e: io::Error) -> String {
    e.to_string()
}

pub(super) fn remove_file(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result.map_err(io_error),
    }
}

pub(super) fn regular(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => Ok(true),
        Ok(_) => Err("invalid_file".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(io_error(e)),
    }
}

fn directory(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => Ok(()),
        Ok(_) => Err("invalid_directory".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io_error(e)),
    }
}

impl Paths {
    pub fn new() -> Result<Self, String> {
        #[cfg(unix)]
        let home = env::home_dir().ok_or("home")?;
        #[cfg(target_os = "linux")]
        let root = home.join(".local/share");
        #[cfg(target_os = "macos")]
        let root = home.join("Library/Application Support");
        #[cfg(unix)]
        let default_data = env::var_os("XDG_DATA_HOME")
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or(root.clone());
        #[cfg(target_os = "linux")]
        let paths = Self {
            bin: home.join(".local/lib/iori-web-managed/iori-web"),
            data: default_data.join("iori-web-managed"),
            manual: default_data.join("iori-web"),
            service: home.join(".config/systemd/user/iori-web-managed.service"),
        };
        #[cfg(target_os = "macos")]
        let paths = Self {
            bin: root.join("iori-web-managed/bin/iori-web"),
            data: root.join("iori-web-managed/data"),
            manual: default_data.join("iori-web"),
            service: home.join("Library/LaunchAgents/io.github.ioriapp.iori.web.plist"),
        };
        #[cfg(windows)]
        let paths = {
            let root = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("home")?);
            Self {
                bin: root.join("iori-web-managed/bin/iori-web.exe"),
                data: root.join("iori-web-managed/data"),
                manual: root.join("iori-web"),
            }
        };
        if !paths.bin.is_absolute() || !paths.data.is_absolute() {
            return Err("home".into());
        }
        #[cfg(any(windows, target_os = "macos"))]
        directory(paths.data.parent().ok_or("home")?)?;
        directory(paths.bin.parent().ok_or("home")?)?;
        directory(&paths.data)?;
        regular(&paths.bin)?;
        Ok(paths)
    }
    pub fn config(&self) -> Result<Option<Config>, String> {
        let file = self.data.join("config.json");
        if !regular(&file)? {
            return Ok(None);
        }
        serde_json::from_slice(&fs::read(file).map_err(io_error)?)
            .map(Some)
            .map_err(|_| "config".into())
    }

    // Keep the suggestion separate from the WebUI configuration and credentials.
    pub fn pending_port(&self) -> Result<Option<u16>, String> {
        let file = self.bin.with_file_name("pending-port");
        if !regular(&file)? {
            return Ok(None);
        }
        Ok(fs::read_to_string(file).map_err(io_error)?.parse().ok())
    }

    pub fn save_pending_port(&self, port: u16) -> Result<(), String> {
        fs::create_dir_all(self.bin.parent().ok_or("home")?).map_err(io_error)?;
        self.clear_pending_port()?;
        let mut file =
            fs::File::create_new(self.bin.with_file_name("pending-port")).map_err(io_error)?;
        write!(file, "{port}").map_err(io_error)
    }

    pub fn clear_pending_port(&self) -> Result<(), String> {
        remove_file(&self.bin.with_file_name("pending-port"))
    }

    pub fn running(&self) -> Result<bool, String> {
        let path = self.data.join("server.lock");
        if !regular(&path)? {
            return Ok(false);
        }
        let lock = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(path)
            .map_err(io_error)?;
        match lock.try_lock() {
            Err(fs::TryLockError::WouldBlock) => Ok(true),
            Ok(()) => Ok(false),
            Err(fs::TryLockError::Error(e)) => Err(io_error(e)),
        }
    }

    pub async fn prepare(&self) -> Result<(), String> {
        fs::create_dir_all(self.bin.parent().ok_or("home")?).map_err(io_error)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
            fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(&self.data)
                .map_err(io_error)?;
            fs::set_permissions(&self.data, fs::Permissions::from_mode(0o700)).map_err(io_error)
        }
        #[cfg(windows)]
        super::service::prepare(self).await
    }
}
