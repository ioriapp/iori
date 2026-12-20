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
    let out = env::var_os("OUT_DIR").unwrap();
    let out = Path::new(&out);
    let mut source = String::from("vec![\n");
    for (name, path) in assets::files(root)? {
        let path = path.canonicalize()?;
        let gzip = if let Some(bytes) = assets::gzip(&name, &fs::read(&path)?)? {
            let compressed = out.join(format!("{name}.gz"));
            fs::create_dir_all(compressed.parent().unwrap())?;
            fs::write(&compressed, bytes)?;
            format!("Some(Bytes::from_static(include_bytes!({compressed:?})))")
        } else {
            "None".to_owned()
        };
        source.push_str(&format!(
            "({name:?}.to_owned(), Asset {{ plain: Bytes::from_static(include_bytes!({path:?})), gzip: {gzip} }}),\n"
        ));
    }
    source.push(']');
    fs::write(out.join("assets.rs"), source)
}
