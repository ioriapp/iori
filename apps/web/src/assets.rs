use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub fn gzip(name: &str, bytes: &[u8]) -> io::Result<Option<Vec<u8>>> {
    use std::io::Write;

    if !name.ends_with(".js") && !name.ends_with(".css") {
        return Ok(None);
    }
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(bytes)?;
    encoder.finish().map(Some)
}

pub fn content_type(name: &str) -> Option<&'static str> {
    Some(match name {
        "index.html" => "text/html; charset=utf-8",
        "sw.js" => "text/javascript; charset=utf-8",
        "manifest.webmanifest" => "application/manifest+json",
        "THIRD-PARTY-LICENSES.txt" => "text/plain; charset=utf-8",
        "icons/icon-192.png" | "icons/icon-512.png" => "image/png",
        _ => match name.strip_prefix("assets/")?.rsplit_once('.')?.1 {
            "js" => "text/javascript; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "svg" => "image/svg+xml",
            "png" => "image/png",
            "webp" => "image/webp",
            "jpg" | "jpeg" => "image/jpeg",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            "wasm" => "application/wasm",
            _ => return None,
        },
    })
}

// Shared by the build script and the server. Preserve only static guidance.
#[derive(Debug)]
pub struct InvalidAssets(pub &'static str);

impl std::fmt::Display for InvalidAssets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for InvalidAssets {}

fn invalid(hint: &'static str) -> io::Error {
    io::Error::other(InvalidAssets(hint))
}

// Enumerate the build output once. Request paths never reach the filesystem.
pub fn files(root: &Path) -> io::Result<Vec<(String, PathBuf)>> {
    fn visit(dir: &Path, prefix: &str, files: &mut Vec<(String, PathBuf)>) -> io::Result<()> {
        if !dir.symlink_metadata()?.is_dir() {
            return Err(invalid("expected a static directory without symlinks"));
        }
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_symlink() {
                return Err(invalid("symlinks in web assets are not allowed"));
            }
            let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
            if kind.is_dir() && matches!(name.as_str(), "assets" | "icons") {
                visit(&entry.path(), &format!("{name}/"), files)?;
            } else if kind.is_file() && content_type(&name).is_some() {
                files.push((name, entry.path()));
            }
        }
        Ok(())
    }
    let mut result = Vec::new();
    visit(root, "", &mut result)?;
    if !result.iter().any(|(name, _)| name == "index.html") {
        return Err(invalid("web assets are missing index.html"));
    }
    result.sort();
    Ok(result)
}
