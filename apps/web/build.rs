#[path = "src/assets.rs"]
mod assets;

use std::{env, fs, io, path::Path};

fn main() -> io::Result<()> {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=src/assets.rs");
    println!("cargo:rerun-if-changed=../../release-version.json");
    if env::var_os("CARGO_FEATURE_EMBED_WEB").is_none() {
        return Ok(());
    }
    let root = Path::new("../client/dist-web");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut source = String::from("&[\n");
    for (name, path) in assets::files(root)? {
        let path = path.canonicalize()?;
        source.push_str(&format!("({name:?}, &include_bytes!({path:?})[..]),\n"));
    }
    source.push(']');
    fs::write(
        Path::new(&env::var_os("OUT_DIR").unwrap()).join("assets.rs"),
        source,
    )
}
