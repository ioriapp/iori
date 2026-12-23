use super::{Installations, Path, PathBuf, children, env};
use core_foundation::{bundle::CFBundle, string::CFString, url::CFURL};

fn executable(id: &str) -> Option<(&'static str, &'static str)> {
    Some(match id {
        "com.microsoft.vscode" => ("vscode", "Resources/app/bin/code"),
        "com.microsoft.vscodeinsiders" => ("vscode-insiders", "Resources/app/bin/code-insiders"),
        "com.vscodium" | "com.vscodium.vscodium" => ("vscodium", "Resources/app/bin/codium"),
        "com.todesktop.230313mzl4w4u92" | "com.cursor.cursor" => {
            ("cursor", "Resources/app/bin/cursor")
        }
        "dev.zed.zed" => ("zed", "MacOS/cli"),
        "com.sublimetext.3" | "com.sublimetext.4" => ("sublime", "SharedSupport/bin/subl"),
        "com.jetbrains.intellij" | "com.jetbrains.intellij.ce" => ("intellij-idea", "MacOS/idea"),
        "com.jetbrains.webstorm" => ("webstorm", "MacOS/webstorm"),
        "com.jetbrains.pycharm" | "com.jetbrains.pycharm.ce" => ("pycharm", "MacOS/pycharm"),
        "com.jetbrains.goland" => ("goland", "MacOS/goland"),
        "com.jetbrains.rustrover" => ("rustrover", "MacOS/rustrover"),
        "com.jetbrains.clion" => ("clion", "MacOS/clion"),
        "com.jetbrains.rider" => ("rider", "MacOS/rider"),
        "com.jetbrains.phpstorm" => ("phpstorm", "MacOS/phpstorm"),
        "com.jetbrains.rubymine" => ("rubymine", "MacOS/rubymine"),
        _ => return None,
    })
}

fn inspect(found: &mut Installations, app: &Path) -> Option<()> {
    if !app.join("Contents/Info.plist").is_file() {
        return None;
    }
    // Core Foundation handles both XML and binary Info.plist files.
    let bundle = CFBundle::new(CFURL::from_path(app, true)?)?;
    let info = bundle.info_dictionary();
    let id = info
        .find(&CFString::new("CFBundleIdentifier"))?
        .downcast::<CFString>()?;
    let id = id.to_string().to_ascii_lowercase();
    let (kind, executable) = executable(&id)?;
    let mut path = app.join("Contents").join(executable);
    if id == "com.todesktop.230313mzl4w4u92" && !path.exists() {
        path.set_file_name("code");
    }
    if path.canonicalize().ok()?.starts_with(app) {
        found.add(kind, path);
    }
    Some(())
}

pub(super) fn discover(found: &mut Installations) {
    let mut roots = vec![PathBuf::from("/Applications")];
    if let Some(home) = env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
    {
        roots.push(home.join("Applications"));
        roots.push(home.join("Applications/JetBrains Toolbox"));
        roots.push(home.join("Library/Application Support/JetBrains/Toolbox/scripts"));
    }
    for root in roots {
        for entry in children(&root) {
            // Also accept Toolbox links to executables inside a verified app.
            let Ok(real) = entry.canonicalize() else {
                continue;
            };
            if let Some(app) = real
                .ancestors()
                .find(|p| p.extension().is_some_and(|ext| ext == "app"))
            {
                inspect(found, app);
            }
        }
    }
}
