use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    collections::HashMap,
    fs::File,
    io::{self, Write},
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
#[cfg(target_os = "android")]
use {
    crate::native::NativeContext,
    std::{io::Seek, sync::Arc},
    tauri_plugin_fs::{FsExt, OpenOptions},
};

static NEXT_SAVE: AtomicU64 = AtomicU64::new(1);

fn format_io_error(error: io::Error, cache: bool) -> String {
    let full = matches!(
        error.kind(),
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded
    ) || (cfg!(unix) && matches!(error.raw_os_error(), Some(28 | 122)))
        || (cfg!(windows) && matches!(error.raw_os_error(), Some(112 | 39)));
    if full {
        let code = if cache {
            "cache_no_space"
        } else {
            "save_no_space"
        };
        format!("{code}: {error}")
    } else if error.kind() == io::ErrorKind::PermissionDenied {
        format!("save_permission_denied: {error}")
    } else {
        error.to_string()
    }
}

fn save_error(error: io::Error) -> String {
    format_io_error(error, false)
}

fn temporary_error(error: io::Error) -> String {
    format_io_error(error, cfg!(target_os = "android"))
}

#[derive(Default)]
pub(crate) struct FileSaves(Mutex<HashMap<String, Saving>>);
struct Saving {
    file: Option<File>,
    temporary: PathBuf,
    created: bool,
    #[cfg(not(target_os = "android"))]
    target: PathBuf,
    #[cfg(target_os = "android")]
    target: FilePath,
    #[cfg(target_os = "android")]
    app: AppHandle,
    #[cfg(target_os = "android")]
    delete_on_abort: bool,
}
impl Drop for Saving {
    fn drop(&mut self) {
        self.file.take();
        if self.created {
            let _ = std::fs::remove_file(&self.temporary);
        }
        #[cfg(target_os = "android")]
        if self.delete_on_abort
            && let FilePath::Url(uri) = &self.target
        {
            let _ = self
                .app
                .state::<Arc<NativeContext>>()
                .delete_saved_document(uri.as_str());
        }
    }
}

impl Saving {
    fn begin(
        target: FilePath,
        id: &str,
        #[cfg(target_os = "android")] app: &AppHandle,
    ) -> Result<Self, String> {
        #[cfg(not(target_os = "android"))]
        let target = target.into_path().map_err(|e| e.to_string())?;
        #[cfg(not(target_os = "android"))]
        let folder = target.parent().ok_or("Save folder is unavailable")?;
        #[cfg(not(target_os = "android"))]
        if !folder.metadata().map_err(save_error)?.is_dir() {
            return Err("Save folder is unavailable".into());
        }
        #[cfg(target_os = "android")]
        let folder = app
            .path()
            .app_cache_dir()
            .map_err(|e| e.to_string())?
            .join("file-saves");
        #[cfg(target_os = "android")]
        let delete_on_abort = matches!(&target, FilePath::Url(uri)
            if app.state::<Arc<NativeContext>>().is_saved_document_empty(uri.as_str()));
        let save = Saving {
            file: None,
            temporary: folder.join(format!(".iori-save-{}-{id}", std::process::id())),
            target,
            created: false,
            #[cfg(target_os = "android")]
            app: app.clone(),
            #[cfg(target_os = "android")]
            delete_on_abort,
        };
        #[cfg(target_os = "android")]
        std::fs::create_dir_all(&folder).map_err(temporary_error)?;
        Ok(save)
    }

    // A save beside the source must stay out of the ZIP while the Host builds it.
    fn temporary_file(&mut self) -> Result<&mut File, String> {
        if let Some(ref mut file) = self.file {
            return Ok(file);
        }
        let file = std::fs::OpenOptions::new()
            .write(true)
            .read(true)
            .create_new(true)
            .open(&self.temporary)
            .map_err(temporary_error)?;
        self.created = true;
        Ok(self.file.insert(file))
    }

    fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.temporary_file()?
            .write_all(bytes)
            .map_err(temporary_error)
    }

    fn finish(mut self) -> Result<(), String> {
        self.temporary_file()?.sync_all().map_err(temporary_error)?;
        #[cfg(not(target_os = "android"))]
        {
            self.file.take();
            std::fs::rename(&self.temporary, &self.target).map_err(save_error)?;
            self.created = false;
        }
        #[cfg(target_os = "android")]
        {
            let source = self.file.as_mut().ok_or("Save closed")?;
            source.rewind().map_err(temporary_error)?;
            let mut options = OpenOptions::new();
            options.write(true).truncate(true);
            let mut target = self
                .app
                .fs()
                .open(self.target.clone(), options)
                .map_err(save_error)?;
            io::copy(source, &mut target).map_err(save_error)?;
            target.sync_all().map_err(save_error)?;
            self.delete_on_abort = false;
        }
        Ok(())
    }
}

/// Desktop writes beside the destination and commits with an atomic rename.
/// Android's document is filled only after all Host ranges have arrived.
#[tauri::command]
pub(crate) async fn native_file_save_begin(
    app: AppHandle,
    name: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(target) = app.dialog().file().set_file_name(name).blocking_save_file() else {
            return Ok(None);
        };
        let id = NEXT_SAVE.fetch_add(1, Ordering::Relaxed).to_string();
        let save = Saving::begin(
            target,
            &id,
            #[cfg(target_os = "android")]
            &app,
        )?;
        app.state::<FileSaves>()
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id.clone(), save);
        Ok(Some(id))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) fn native_file_save_write(
    saves: State<'_, FileSaves>,
    id: String,
    data: String,
) -> Result<(), String> {
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let mut saves = saves.0.lock().map_err(|e| e.to_string())?;
    let save = saves.get_mut(&id).ok_or("Save closed")?;
    save.write(&bytes)
}
#[tauri::command]
pub(crate) async fn native_file_save_finish(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let save = app
            .state::<FileSaves>()
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&id)
            .ok_or("Save closed")?;
        save.finish()
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn native_file_save_cancel(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<FileSaves>()
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&id);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::*;
    use std::{fs, io::Seek};

    struct TestFolder(PathBuf);

    impl Drop for TestFolder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn with_target(test: impl FnOnce(Saving, PathBuf)) {
        let id = NEXT_SAVE.fetch_add(1, Ordering::Relaxed).to_string();
        let folder =
            std::env::temp_dir().join(format!("iori-save-test-{}-{id}", std::process::id()));
        fs::create_dir(&folder).unwrap();
        let folder = TestFolder(folder);
        let target = folder.0.join("download.zip");
        fs::write(&target, b"original").unwrap();
        let save = Saving::begin(FilePath::Path(target.clone()), &id).unwrap();
        test(save, target);
    }

    #[test]
    fn first_write_creates_the_temporary_file_and_finish_replaces_the_target() {
        with_target(|mut save, target| {
            let temporary = save.temporary.clone();
            assert!(!temporary.try_exists().unwrap());
            // A hard link keeps the old content only if the target is replaced in full.
            let original = target.with_file_name("original.zip");
            fs::hard_link(&target, &original).unwrap();
            save.write(b"new").unwrap();
            assert_eq!(fs::read(&temporary).unwrap(), b"new");
            assert_eq!(fs::read(&target).unwrap(), b"original");
            save.write(b" data").unwrap();
            save.finish().unwrap();
            assert_eq!(fs::read(target).unwrap(), b"new data");
            assert_eq!(fs::read(original).unwrap(), b"original");
            assert!(!temporary.try_exists().unwrap());
        });
    }

    #[test]
    fn written_temporary_file_can_be_rewound_and_copied_without_reopening() {
        with_target(|mut save, _| {
            save.write(b"download").unwrap();
            let source = save.file.as_mut().unwrap();
            source.rewind().unwrap();
            let mut copied = Vec::new();
            io::copy(source, &mut copied).unwrap();
            assert_eq!(copied, b"download");
        });
    }

    #[test]
    fn finishing_without_writes_saves_an_empty_file() {
        with_target(|save, target| {
            let temporary = save.temporary.clone();
            save.finish().unwrap();
            assert!(fs::read(target).unwrap().is_empty());
            assert!(!temporary.try_exists().unwrap());
        });
    }

    #[test]
    fn cancelling_after_a_write_removes_only_the_temporary_file() {
        with_target(|mut save, target| {
            let temporary = save.temporary.clone();
            save.write(b"partial").unwrap();
            drop(save);
            assert!(!temporary.try_exists().unwrap());
            assert_eq!(fs::read(target).unwrap(), b"original");
        });
    }

    #[test]
    fn save_errors_identify_full_storage_and_denied_access() {
        #[cfg(unix)]
        let codes = [28, 122];
        #[cfg(windows)]
        let codes = [112, 39];
        for code in codes {
            let error = io::Error::from_raw_os_error(code);
            let expected = format!("save_no_space: {error}");
            assert_eq!(temporary_error(error), expected);
        }
        assert_eq!(
            save_error(io::Error::new(io::ErrorKind::StorageFull, "full")),
            "save_no_space: full"
        );
        assert_eq!(
            format_io_error(io::Error::new(io::ErrorKind::StorageFull, "full"), true),
            "cache_no_space: full"
        );
        assert_eq!(
            save_error(io::Error::new(io::ErrorKind::PermissionDenied, "denied")),
            "save_permission_denied: denied"
        );
        assert_eq!(save_error(io::Error::other("other")), "other");
    }
}
