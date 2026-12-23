use super::ExternalEditor;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    env, fs,
    path::{Path, PathBuf},
};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

// The product ID also names its primary installation. Extra installations
// retain a path-based ID independent of directory iteration order.
const PRODUCTS: &[(&str, &str, Option<&str>)] = &[
    ("vscode", "VS Code", Some("Remote - SSH")),
    ("vscode-insiders", "VS Code Insiders", Some("Remote - SSH")),
    ("vscodium", "VSCodium", Some("Open Remote - SSH")),
    ("cursor", "Cursor", Some("Anysphere Remote - SSH")),
    ("zed", "Zed", None),
    ("sublime", "Sublime Text", None),
    ("intellij-idea", "IntelliJ IDEA", None),
    ("webstorm", "WebStorm", None),
    ("pycharm", "PyCharm", None),
    ("goland", "GoLand", None),
    ("rustrover", "RustRover", None),
    ("clion", "CLion", None),
    ("rider", "Rider", None),
    ("phpstorm", "PhpStorm", None),
    ("rubymine", "RubyMine", None),
];

#[derive(Default)]
struct Installations {
    editors: Vec<ExternalEditor>,
    seen: HashSet<(&'static str, PathBuf)>,
}

fn children(root: &Path) -> Vec<PathBuf> {
    if !root.is_absolute() {
        return vec![];
    }
    let mut paths: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .collect();
    paths.sort();
    paths
}

fn excluded(kind: &str, path: &Path) -> bool {
    if path.extension().is_some_and(|ext| {
        ext.eq_ignore_ascii_case(std::ffi::OsStr::new("cmd"))
            || ext.eq_ignore_ascii_case(std::ffi::OsStr::new("bat"))
    }) {
        return true;
    }
    path.iter().any(|part| {
        let part = part.to_string_lossy().to_ascii_lowercase();
        match kind {
            "cursor" => {
                let name = part.trim_start_matches('.');
                name == "grok"
                    || name.starts_with("grok.")
                    || name.starts_with("grok-")
                    || name.starts_with("cursor-agent")
            }
            "zed" => {
                part == "zfs" || part.starts_with("zfs-") || part == "openzfs" || part == "sbin"
            }
            _ => false,
        }
    })
}

impl Installations {
    fn add(&mut self, kind: &'static str, path: PathBuf) {
        if !path.is_absolute() {
            return;
        }
        let Some(path_str) = path.to_str() else {
            return;
        };
        let Ok(metadata) = path.metadata() else {
            return;
        };
        if !metadata.is_file() {
            return;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.permissions().mode() & 0o111 == 0 {
                return;
            }
        }
        let Ok(real) = path.canonicalize() else {
            return;
        };
        #[cfg(windows)]
        if [&path, &real].iter().any(|p| {
            !p.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case(std::ffi::OsStr::new("exe")))
        }) {
            return;
        }
        if excluded(kind, &path)
            || excluded(kind, &real)
            || path.read_link().is_ok_and(|link| excluded(kind, &link))
        {
            return;
        }
        #[cfg(target_os = "linux")]
        if linux::skip_launcher(self, kind, &path, &real) {
            return;
        }
        // Snap launchers for distinct products may all resolve to /usr/bin/snap.
        // Keep the original launcher name for argv[0].
        if !self.seen.insert((kind, real.clone())) {
            return;
        }
        let &(_, name, extension) = PRODUCTS.iter().find(|p| p.0 == kind).unwrap();
        let id = if self.editors.iter().any(|e| e.kind == kind) {
            let digest = Sha256::digest(real.as_os_str().as_encoded_bytes());
            format!(
                "{kind}:{:08x}",
                u32::from_be_bytes(digest[..4].try_into().unwrap())
            )
        } else {
            kind.to_string()
        };
        self.editors.push(ExternalEditor {
            id,
            kind: kind.into(),
            name: name.into(),
            path: path_str.into(),
            supports_remote_ssh: kind == "zed" || extension.is_some(),
            ssh_extension_name: extension.map(String::from),
        });
    }

    fn sorted(mut self) -> Vec<ExternalEditor> {
        self.editors
            .sort_by_cached_key(|e| (e.name.to_ascii_lowercase(), e.path.clone()));
        self.editors
    }
}

pub(super) fn editors() -> Vec<ExternalEditor> {
    let mut found = Installations::default();
    #[cfg(target_os = "linux")]
    linux::discover(&mut found);
    #[cfg(target_os = "macos")]
    macos::discover(&mut found);
    #[cfg(windows)]
    windows::discover(&mut found);
    found.sorted()
}
