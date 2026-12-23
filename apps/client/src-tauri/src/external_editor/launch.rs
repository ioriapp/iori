use super::{
    ExternalEditorOpenRequest as Request, ExternalEditorTargetKind as Target, error_json,
    invalid_path, launch_failed,
};
use std::{
    fs,
    io::ErrorKind,
    process::{Command, Stdio},
};

#[cfg(target_os = "linux")]
fn sanitize_appimage_env(command: &mut Command, get: impl Fn(&str) -> Option<std::ffi::OsString>) {
    use std::{env, path::Path};

    let Some(appdir) = get("APPDIR").filter(|dir| Path::new(dir).is_absolute()) else {
        return;
    };
    if env::current_dir().is_ok_and(|cwd| cwd.starts_with(&appdir))
        && let Some(dir) = ["OWD", "HOME"]
            .into_iter()
            .filter_map(&get)
            .find(|value| Path::new(value).is_dir() && !Path::new(value).starts_with(&appdir))
    {
        command.current_dir(dir);
    }
    for key in [
        "APPDIR",
        "APPIMAGE",
        "ARGV0",
        "OWD",
        "GTK_THEME",
        "PYTHONDONTWRITEBYTECODE",
    ] {
        command.env_remove(key);
    }
    for key in [
        "PYTHONHOME",
        "GDK_PIXBUF_MODULE_FILE",
        "GTK_EXE_PREFIX",
        "GTK_DATA_PREFIX",
        "GTK_IM_MODULE_FILE",
        "GIO_MODULE_DIR",
        "GDK_PIXBUF_MODULEDIR",
    ] {
        if get(key).is_some_and(|value| Path::new(&value).starts_with(&appdir)) {
            command.env_remove(key);
        }
    }
    for key in [
        "PATH",
        "LD_LIBRARY_PATH",
        "LD_PRELOAD",
        "PYTHONPATH",
        "GTK_PATH",
        "GI_TYPELIB_PATH",
        "QT_PLUGIN_PATH",
        "QML2_IMPORT_PATH",
        "GSETTINGS_SCHEMA_DIR",
        "PERLLIB",
        "GCONV_PATH",
        "GST_PLUGIN_PATH",
        "GST_PLUGIN_SYSTEM_PATH",
        "GST_PLUGIN_SYSTEM_PATH_1_0",
        "XDG_DATA_DIRS",
        "XDG_CONFIG_DIRS",
    ] {
        let Some(value) = get(key) else { continue };
        let paths = env::split_paths(&value)
            .filter(|path| !path.as_os_str().is_empty() && !path.starts_with(&appdir));
        let filtered = env::join_paths(paths).expect("split paths contain no separator");
        if filtered == value {
            continue;
        }
        if filtered.is_empty() {
            command.env_remove(key);
        } else {
            command.env(key, filtered);
        }
    }
}

#[cfg(any(windows, test))]
fn windows_console_wrapper(path: &str) -> bool {
    let mut parts = path.rsplit(['/', '\\']);
    let name = parts.next().unwrap_or_default();
    name.eq_ignore_ascii_case("subl.exe")
        || (name.eq_ignore_ascii_case("zed.exe")
            && parts
                .next()
                .is_some_and(|dir| dir.eq_ignore_ascii_case("bin")))
}

pub(super) fn spawn(path: &str, args: Vec<String>) -> Result<(), String> {
    let mut command = Command::new(path);
    #[cfg(target_os = "linux")]
    sanitize_appimage_env(&mut command, |key| std::env::var_os(key));
    #[cfg(windows)]
    if windows_console_wrapper(path) {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let child = command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| launch_failed())?;
    // Windows releases the process handle on drop. Unix needs wait() to reap
    // the child. Never wait on the webview or terminate the editor on exit.
    #[cfg(unix)]
    std::thread::spawn(move || {
        let mut child = child;
        let _ = child.wait();
    });
    #[cfg(not(unix))]
    drop(child);
    Ok(())
}

pub(super) fn drive_path(path: &str) -> bool {
    matches!(path.as_bytes(), [drive, b':', b'/' | b'\\', ..] if drive.is_ascii_alphabetic())
}

pub(super) fn absolute_path(path: &str, windows: bool) -> bool {
    !path.contains('\0')
        && if windows {
            drive_path(path)
        } else {
            path.starts_with('/') && !path.starts_with("//")
        }
}

pub(super) fn local_arguments(kind: &str, request: &Request) -> Result<Vec<String>, String> {
    let path = &request.path;
    if !absolute_path(path, cfg!(windows)) {
        return Err(invalid_path());
    }
    let target = fs::metadata(path).map_err(|e| match e.kind() {
        ErrorKind::NotFound => error_json("target_not_found", "Target not found"),
        ErrorKind::PermissionDenied => error_json("permission_denied", "Permission denied"),
        _ => invalid_path(),
    })?;
    if target.is_dir() != (request.target_kind == Target::Folder) {
        return Err(invalid_path());
    }
    arguments(kind, request, None)
}

fn numeric_colon(path: &str) -> bool {
    path.as_bytes()
        .windows(2)
        .any(|pair| pair[0] == b':' && pair[1].is_ascii_digit())
}

fn with_position(path: &str, line: u32, column: Option<u32>) -> String {
    match column {
        Some(col) => format!("{path}:{line}:{col}"),
        None => format!("{path}:{line}"),
    }
}

// The remote URI has already been encoded, so check collisions in the original path.
pub(super) fn arguments(
    kind: &str,
    request: &Request,
    uri: Option<String>,
) -> Result<Vec<String>, String> {
    let remote = uri.is_some();
    let path = uri.unwrap_or_else(|| request.path.clone());
    let folder = request.target_kind == Target::Folder;
    let (line, col) = (request.line, request.column);
    if line == Some(0) || col == Some(0) || (col.is_some() && line.is_none()) {
        return Err(invalid_path());
    }
    match kind {
        "vscode" | "vscode-insiders" | "vscodium" | "cursor" => {
            let mut args = Vec::new();
            let position = line.map(|n| (n, col)).or_else(|| {
                request
                    .path
                    .ends_with(".code-workspace")
                    .then_some((1, Some(1)))
            });
            let collision = if remote {
                numeric_colon(&request.path)
            } else {
                !cfg!(windows) && path.contains(':')
            };
            let target = if !folder
                && !collision
                && let Some((line, col)) = position
            {
                args.push("--goto".into());
                with_position(&path, line, col)
            } else {
                path
            };
            if remote {
                args.push(if folder { "--folder-uri" } else { "--file-uri" }.into());
            }
            args.push(target);
            Ok(args)
        }
        "zed" | "sublime" => {
            if !folder
                && let Some(line) = line
                && (kind == "zed" || !numeric_colon(&path))
            {
                return Ok(vec![with_position(&path, line, col)]);
            }
            Ok(vec![path])
        }
        _ => {
            // JetBrains uses one-based lines and zero-based columns.
            let mut args = Vec::new();
            if !folder && let Some(line) = line {
                args.extend(["--line".into(), line.to_string()]);
                if let Some(col) = col {
                    args.extend(["--column".into(), (col - 1).to_string()]);
                }
            }
            args.push(path);
            Ok(args)
        }
    }
}

#[test]
fn only_windows_console_wrappers_hide_the_console() {
    for path in [
        r"C:\Sublime Text\subl.exe",
        r"C:\Zed\bin\zed.exe",
        "Zed/bin/Zed.exe",
    ] {
        assert!(windows_console_wrapper(path), "{path}");
    }
    for path in [
        "Code.exe",
        "Cursor.exe",
        r"C:\Zed\Zed.exe",
        "idea64.exe",
        "sublime_text.exe",
    ] {
        assert!(!windows_console_wrapper(path), "{path}");
    }
}

#[cfg(target_os = "linux")]
#[test]
fn appimage_paths_are_removed_without_overwriting_the_user_environment() {
    use std::{collections::HashMap, ffi::OsStr};

    for (library_path, expected) in [
        ("/tmp/.mount_iori123/lib", None),
        (
            "/opt/lib:/tmp/.mount_iori123/lib:/usr/lib",
            Some("/opt/lib:/usr/lib"),
        ),
    ] {
        let vars = HashMap::from([
            ("APPDIR", "/tmp/.mount_iori123"),
            ("APPIMAGE", "/opt/iori.AppImage"),
            ("ARGV0", "iori"),
            ("OWD", "/home/user"),
            ("HOME", "/home/user"),
            ("GTK_THEME", "Adwaita:light"),
            ("PYTHONDONTWRITEBYTECODE", "1"),
            ("PYTHONHOME", "/tmp/.mount_iori123"),
            ("LD_LIBRARY_PATH", library_path),
            (
                "PATH",
                "/tmp/.mount_iori123/bin:/tmp/.mount_iori1234/bin:/usr/bin",
            ),
            (
                "GDK_PIXBUF_MODULE_FILE",
                "/tmp/.mount_iori123/loaders.cache",
            ),
            (
                "GTK_IM_MODULE_FILE",
                "/tmp/.mount_iori123//usr/lib/gtk-3.0/3.0.0/immodules.cache",
            ),
            (
                "GI_TYPELIB_PATH",
                "/tmp/.mount_iori123//usr/lib/girepository-1.0",
            ),
            (
                "GST_PLUGIN_SYSTEM_PATH_1_0",
                "/tmp/.mount_iori123/usr/lib/gstreamer-1.0:",
            ),
            ("GIO_MODULE_DIR", "/tmp/.mount_iori123/gio"),
        ]);
        let mut command = Command::new("code");
        sanitize_appimage_env(&mut command, |key| vars.get(key).map(Into::into));
        let changes: HashMap<_, _> = command.get_envs().collect();
        for key in [
            "APPDIR",
            "APPIMAGE",
            "ARGV0",
            "OWD",
            "GTK_THEME",
            "PYTHONDONTWRITEBYTECODE",
            "PYTHONHOME",
            "GDK_PIXBUF_MODULE_FILE",
            "GTK_IM_MODULE_FILE",
            "GI_TYPELIB_PATH",
            "GST_PLUGIN_SYSTEM_PATH_1_0",
            "GIO_MODULE_DIR",
        ] {
            assert_eq!(changes[OsStr::new(key)], None, "{key}");
        }
        assert_eq!(
            changes[OsStr::new("LD_LIBRARY_PATH")],
            expected.map(OsStr::new)
        );
        assert_eq!(
            changes[OsStr::new("PATH")],
            Some(OsStr::new("/tmp/.mount_iori1234/bin:/usr/bin"))
        );
        assert!(!changes.contains_key(OsStr::new("HOME")));
    }
}
