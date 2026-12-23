use super::{Installations, Path, PathBuf, children, env};
use ::windows::{
    Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY,
        REG_SAM_FLAGS, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ, RegEnumKeyExW, RegGetValueW,
        RegOpenKeyExW,
    },
    core::{Owned, PCWSTR, PWSTR, w},
};

// Never use an UninstallString, a file association command or a batch wrapper.
const EDITORS: &[(&str, &str, &str)] = &[
    ("vscode", "Microsoft VS Code", "Code.exe"),
    (
        "vscode-insiders",
        "Microsoft VS Code Insiders",
        "Code - Insiders.exe",
    ),
    ("vscodium", "VSCodium", "VSCodium.exe"),
    ("cursor", "Cursor", "Cursor.exe"),
    ("zed", "Zed", "Zed.exe"),
    ("sublime", "Sublime Text", "subl.exe"),
    ("sublime", "Sublime Text 3", "subl.exe"),
    ("intellij-idea", "IntelliJ IDEA", "idea64.exe"),
    ("webstorm", "WebStorm", "webstorm64.exe"),
    ("pycharm", "PyCharm", "pycharm64.exe"),
    ("goland", "GoLand", "goland64.exe"),
    ("rustrover", "RustRover", "rustrover64.exe"),
    ("clion", "CLion", "clion64.exe"),
    ("rider", "Rider", "rider64.exe"),
    ("phpstorm", "PhpStorm", "phpstorm64.exe"),
    ("rubymine", "RubyMine", "rubymine64.exe"),
];

fn add(found: &mut Installations, root: &Path, kind: &'static str, name: &str) {
    let path = root.join(name);
    // The registry can point directly at Zed's bin directory.
    if kind == "zed"
        && root
            .file_name()
            .is_some_and(|dir| dir.eq_ignore_ascii_case(std::ffi::OsStr::new("bin")))
        && let Some(parent) = root.parent()
        && parent.join(name).is_file()
    {
        found.add(kind, parent.join(name));
    } else if kind == "sublime" && !path.is_file() {
        found.add(kind, root.join("sublime_text.exe"));
    } else {
        found.add(kind, path);
    }
}

pub(super) fn discover(found: &mut Installations) {
    let local = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute());
    let mut roots = Vec::new();
    if let Some(ref dir) = local {
        roots.push(dir.join("Programs"));
        for &(kind, _, exe) in EDITORS {
            add(found, &dir.join("JetBrains/Toolbox/scripts"), kind, exe);
        }
    }
    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(dir) = env::var_os(var)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
        {
            roots.push(dir);
        }
    }
    for root in roots {
        let jetbrains = children(&root.join("JetBrains"));
        for &(kind, folder, exe) in EDITORS {
            if exe.ends_with("64.exe") {
                for path in &jetbrains {
                    add(found, &path.join("bin"), kind, exe);
                }
                add(found, &root.join(folder).join("bin"), kind, exe);
            } else {
                add(found, &root.join(folder), kind, exe);
                if kind == "zed" {
                    add(found, &root.join(folder).join("bin"), kind, exe);
                }
            }
        }
    }
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
            scan_uninstall(found, hive, view);
        }
    }
}

fn scan_uninstall(found: &mut Installations, hive: HKEY, view: REG_SAM_FLAGS) {
    let mut key = HKEY::default();
    // SAFETY: constant UTF-16 path, live output handle, owned only on success.
    let result = unsafe {
        RegOpenKeyExW(
            hive,
            w!("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"),
            None,
            KEY_READ | view,
            &mut key,
        )
    };
    if result.is_err() {
        return;
    }
    let key = unsafe { Owned::new(key) };
    for index in 0.. {
        // A registry key name has at most 255 UTF-16 units plus NUL.
        let mut name = [0u16; 256];
        let mut len = name.len() as u32;
        // SAFETY: length is in UTF-16 units and RegEnumKeyExW appends NUL.
        if unsafe {
            RegEnumKeyExW(
                *key,
                index,
                Some(PWSTR(name.as_mut_ptr())),
                &mut len,
                None,
                None,
                None,
                None,
            )
        }
        .is_err()
        {
            break;
        }
        let sub = PCWSTR(name.as_ptr());
        let Some(display) = value(*key, sub, w!("DisplayName")) else {
            continue;
        };
        let display = display.to_ascii_lowercase();
        for &(kind, folder, exe) in EDITORS {
            let product = match kind {
                "vscode" | "vscode-insiders" => "visual studio code",
                _ => folder,
            };
            if !display.contains(&product.to_ascii_lowercase()) {
                continue;
            }
            if let Some(location) = value(*key, sub, w!("InstallLocation")) {
                let root = Path::new(location.trim_matches('"'));
                if root.is_absolute() {
                    add(found, root, kind, exe);
                    add(found, &root.join("bin"), kind, exe);
                }
            }
            if let Some(icon) = value(*key, sub, w!("DisplayIcon")) {
                let path = icon
                    .rsplit_once(',')
                    .filter(|(_, i)| i.trim().parse::<i32>().is_ok())
                    .map_or(icon.as_str(), |(path, _)| path);
                let path = Path::new(path.trim_matches('"'));
                if path.is_absolute()
                    && let Some(root) = path.parent()
                {
                    add(found, root, kind, exe);
                }
            }
        }
    }
}

fn value(key: HKEY, sub: PCWSTR, name: PCWSTR) -> Option<String> {
    let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ;
    let mut bytes = 0;
    // SAFETY: key and NUL-terminated strings live through both calls. The
    // second call gets exactly the queried byte capacity and rejects growth.
    unsafe {
        RegGetValueW(key, sub, name, flags, None, None, Some(&mut bytes))
            .ok()
            .ok()?;
        let mut buf = vec![0u16; (bytes as usize).div_ceil(2)];
        RegGetValueW(
            key,
            sub,
            name,
            flags,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut bytes),
        )
        .ok()
        .ok()?;
        String::from_utf16(&buf[..(bytes as usize / 2).saturating_sub(1)]).ok()
    }
}
