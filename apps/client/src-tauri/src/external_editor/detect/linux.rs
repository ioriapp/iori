use super::{Installations, PRODUCTS, Path, PathBuf, children, env};
use std::collections::HashSet;

fn launchers(kind: &str) -> &'static [&'static str] {
    match kind {
        "vscode" => &["code", "com.visualstudio.code"],
        "vscode-insiders" => &["code-insiders", "com.visualstudio.code-insiders"],
        "vscodium" => &["codium", "vscodium", "com.vscodium.codium"],
        "cursor" => &["cursor", "Cursor", "com.cursor.Cursor"],
        "zed" => &["zeditor", "zed", "dev.zed.Zed"],
        "sublime" => &[
            "subl",
            "sublime_text",
            "com.sublimetext.three",
            "com.sublimetext.four",
        ],
        "intellij-idea" => &[
            "idea",
            "idea.sh",
            "intellij-idea-ultimate",
            "intellij-idea-community",
            "com.jetbrains.IntelliJ-IDEA-Ultimate",
            "com.jetbrains.IntelliJ-IDEA-Community",
        ],
        "webstorm" => &["webstorm", "webstorm.sh", "com.jetbrains.WebStorm"],
        "pycharm" => &[
            "pycharm",
            "pycharm.sh",
            "pycharm-professional",
            "pycharm-community",
            "com.jetbrains.PyCharm-Professional",
            "com.jetbrains.PyCharm-Community",
        ],
        "goland" => &["goland", "goland.sh", "com.jetbrains.GoLand"],
        "rustrover" => &["rustrover", "rustrover.sh", "com.jetbrains.RustRover"],
        "clion" => &["clion", "clion.sh", "com.jetbrains.CLion"],
        "rider" => &["rider", "rider.sh", "com.jetbrains.Rider"],
        "phpstorm" => &["phpstorm", "phpstorm.sh", "com.jetbrains.PhpStorm"],
        "rubymine" => &["rubymine", "rubymine.sh", "com.jetbrains.RubyMine"],
        _ => &[],
    }
}

pub(super) fn skip_launcher(found: &Installations, kind: &str, path: &Path, real: &Path) -> bool {
    // OpenZFS also installs a daemon named zed, including in /usr/bin.
    if kind == "zed" && path.ends_with("zed") {
        // When zeditor already exists in the same directory, zed there is
        // either a duplicate or OpenZFS's daemon alongside Arch's zeditor.
        if let Some(dir) = path.parent()
            && found.editors.iter().any(|editor| {
                editor.kind == "zed"
                    && Path::new(&editor.path).ends_with("zeditor")
                    && Path::new(&editor.path).parent() == Some(dir)
            })
        {
            return true;
        }
        let has_marker = |dir: &Path| {
            [
                "../libexec/zed-editor",
                "../lib/zed/zed-editor",
                "../lib/zed-editor",
                "../share/zed",
            ]
            .iter()
            .any(|marker| dir.join(marker).exists())
        };
        return !real.to_string_lossy().contains("zed-editor")
            && !path.parent().is_some_and(has_marker)
            && !real.parent().is_some_and(has_marker);
    }
    // scan tries the preferred launcher in every root before these alternatives.
    if path.extension().is_some_and(|ext| ext == "sh") {
        let primary = path.with_extension("");
        return found
            .editors
            .iter()
            .any(|editor| editor.kind == kind && Path::new(&editor.path) == primary);
    }
    kind == "sublime"
        && real.ends_with("opt/sublime_text/sublime_text")
        && found
            .editors
            .iter()
            .any(|editor| editor.kind == kind && Path::new(&editor.path).ends_with("subl"))
}

pub(super) fn discover(found: &mut Installations) {
    let mut roots: Vec<PathBuf> = [
        "/usr/bin",
        "/usr/local/bin",
        "/snap/bin",
        "/var/lib/flatpak/exports/bin",
    ]
    .into_iter()
    .map(PathBuf::from)
    .collect();
    if let Some(home) = env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
    {
        roots.extend(
            [
                ".local/bin",
                ".local/share/flatpak/exports/bin",
                ".local/share/JetBrains/Toolbox/scripts",
            ]
            .map(|suffix| home.join(suffix)),
        );
    }
    for path in children(Path::new("/opt")) {
        roots.push(path.join("bin"));
        roots.push(path);
    }
    if let Some(path) = env::var_os("PATH") {
        roots.extend(env::split_paths(&path));
    }
    scan(found, roots, env::current_dir().ok().as_deref());
}

fn scan(found: &mut Installations, roots: Vec<PathBuf>, cwd: Option<&Path>) {
    let mut visited = HashSet::new();
    let roots: Vec<_> = roots
        .into_iter()
        .filter(|dir| {
            dir.is_absolute()
                && dir
                    .canonicalize()
                    .is_ok_and(|p| Some(p.as_path()) != cwd && visited.insert(p))
        })
        .collect();
    for &(kind, _, _) in PRODUCTS {
        for name in launchers(kind) {
            for dir in &roots {
                found.add(kind, dir.join(name));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{PermissionsExt, symlink},
    };
    use tempfile::tempdir;

    fn executable(path: &Path) {
        fs::write(path, []).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn known_editors_are_unique_sorted_and_prefer_zeditor() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("bin");
        let local_bin = dir.path().join("local/bin");
        let zed_app = dir.path().join("zed.app");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&local_bin).unwrap();
        fs::create_dir_all(zed_app.join("bin")).unwrap();
        fs::create_dir_all(zed_app.join("libexec")).unwrap();
        fs::create_dir(dir.path().join("libexec")).unwrap();
        executable(&dir.path().join("libexec/zed-editor"));
        executable(&zed_app.join("bin/zed"));
        executable(&zed_app.join("libexec/zed-editor"));
        symlink(zed_app.join("bin/zed"), local_bin.join("zed")).unwrap();
        for name in [
            "code",
            "code-insiders",
            "codium",
            "cursor",
            "zed",
            "zeditor",
            "subl",
            "idea",
            "idea.sh",
            "webstorm",
            "pycharm",
            "goland",
            "rustrover",
            "clion",
            "rider",
            "phpstorm",
            "rubymine",
        ] {
            executable(&root.join(name));
        }
        symlink("code", root.join("com.visualstudio.code")).unwrap();
        let mut found = Installations::default();
        scan(&mut found, vec![root, local_bin], None);
        let editors = found.sorted();
        assert_eq!(
            editors.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            [
                "CLion",
                "Cursor",
                "GoLand",
                "IntelliJ IDEA",
                "PhpStorm",
                "PyCharm",
                "Rider",
                "RubyMine",
                "RustRover",
                "Sublime Text",
                "VS Code",
                "VS Code Insiders",
                "VSCodium",
                "WebStorm",
                "Zed",
                "Zed"
            ]
        );
        assert_eq!(
            editors
                .iter()
                .filter(|e| e.supports_remote_ssh && e.id == e.kind)
                .map(|e| (e.kind.as_str(), e.ssh_extension_name.as_deref()))
                .collect::<Vec<_>>(),
            [
                ("cursor", Some("Anysphere Remote - SSH")),
                ("vscode", Some("Remote - SSH")),
                ("vscode-insiders", Some("Remote - SSH")),
                ("vscodium", Some("Open Remote - SSH")),
                ("zed", None)
            ]
        );
        assert!(editors[3].path.ends_with("/idea"));
        assert_eq!(editors[14].id, "zed");
        assert!(editors[14].path.ends_with("/bin/zeditor"));
        assert!(editors[15].id.starts_with("zed:"));
        assert!(editors[15].path.ends_with("/local/bin/zed"));
    }

    #[test]
    fn sublime_launcher_and_binary_are_one_installation() {
        let dir = tempdir().unwrap();
        let bin = dir.path().join("usr/bin");
        let opt = dir.path().join("opt/sublime_text");
        fs::create_dir_all(&bin).unwrap();
        fs::create_dir_all(&opt).unwrap();
        executable(&opt.join("sublime_text"));
        let subl = bin.join("subl");
        executable(&subl);
        fs::write(
            &subl,
            "#!/bin/sh\nexec /opt/sublime_text/sublime_text \"$@\"\n",
        )
        .unwrap();
        let mut found = Installations::default();
        scan(&mut found, vec![opt, bin], None);
        let editors = found.sorted();
        assert_eq!(editors.len(), 1);
        assert_eq!(Path::new(&editors[0].path), subl);
    }

    #[test]
    fn zed_requires_editor_installation_to_exclude_openzfs() {
        let dir = tempdir().unwrap();
        let bin = dir.path().join("bin");
        fs::create_dir(&bin).unwrap();
        executable(&bin.join("zed"));
        let mut found = Installations::default();
        scan(&mut found, vec![bin.clone()], None);
        assert!(found.sorted().is_empty());

        fs::create_dir(dir.path().join("libexec")).unwrap();
        executable(&dir.path().join("libexec/zed-editor"));
        let mut found = Installations::default();
        scan(&mut found, vec![bin], None);
        let editors = found.sorted();
        assert_eq!(editors.len(), 1);
        assert_eq!(editors[0].id, "zed");
    }

    #[test]
    fn rejects_zfs_agent_and_working_directory_launchers() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        for folder in ["sbin", "zfs", "cursor-agent", "grok", "cwd", "bin"] {
            fs::create_dir(root.join(folder)).unwrap();
        }
        executable(&root.join("sbin/zed"));
        executable(&root.join("zfs/zed"));
        executable(&root.join("cursor-agent/cursor-agent"));
        executable(&root.join("grok/grok"));
        executable(&root.join("cwd/code"));
        symlink("../sbin/zed", root.join("bin/zed")).unwrap();
        symlink("../zfs/zed", root.join("bin/zeditor")).unwrap();
        symlink("../cursor-agent/cursor-agent", root.join("bin/cursor")).unwrap();
        symlink("../grok/grok", root.join("bin/Cursor")).unwrap();
        let mut found = Installations::default();
        scan(
            &mut found,
            vec![
                root.join("bin"),
                root.join("sbin"),
                root.join("cwd"),
                ".".into(),
                "".into(),
            ],
            Some(&root.join("cwd")),
        );
        assert!(found.sorted().is_empty());
    }
}
