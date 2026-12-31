use super::{Failure, distribution, release};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::Path,
};
use tauri::Manager;
use tokio::sync::Mutex;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    version: Version,
    #[serde(skip_serializing_if = "Option::is_none")]
    notes_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manifest_sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    docker_version: Option<Version>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Channels {
    schema_version: u32,
    generation: u64,
    published_at: String,
    stable: Entry,
    #[serde(skip_serializing_if = "Option::is_none")]
    prerelease: Option<Entry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    min_client_version: Option<Version>,
    #[serde(skip_serializing_if = "Option::is_none")]
    min_host_version: Option<Version>,
}

static CURRENT: Mutex<Option<Channels>> = Mutex::const_new(None);

async fn read(client: &reqwest::Client, url: &str) -> Result<reqwest::Response, Failure> {
    client
        .get(url)
        .send()
        .await
        .map_err(|e| Failure::Source.log(e))
}
async fn bytes(response: reqwest::Response) -> Result<Vec<u8>, Failure> {
    Ok(response
        .error_for_status()
        .map_err(|e| Failure::Source.log(e))?
        .bytes()
        .await
        .map_err(|e| Failure::Source.log(e))?
        .to_vec())
}
async fn signed<T: serde::de::DeserializeOwned>(
    client: &reqwest::Client,
    url: &str,
    body: &[u8],
) -> Result<T, Failure> {
    let signature = bytes(read(client, &format!("{url}.sig")).await?).await?;
    release::verify(body, &signature).map_err(|e| Failure::Verification.log(e))
}

#[derive(Deserialize)]
struct Manifest {
    version: Version,
}

async fn legacy(client: &reqwest::Client, base: &str) -> Result<Entry, Failure> {
    let url = format!("{base}release.json");
    let body = bytes(read(client, &url).await?).await?;
    let manifest: Manifest = signed(client, &url, &body).await?;
    Ok(Entry {
        version: manifest.version,
        notes_url: None,
        manifest_sha256: None,
        docker_version: None,
    })
}

fn read_saved_channels(dir: &Path) -> Result<(Option<Channels>, Option<u64>), Failure> {
    let source = |e| Failure::Source.log(e);
    let json_path = dir.join("channels.json");
    match fs::read(&json_path) {
        Ok(bytes) => {
            let saved: Channels =
                serde_json::from_slice(&bytes).map_err(|e| Failure::Verification.log(e))?;
            if saved.schema_version != 1 {
                return Err(Failure::Verification);
            }
            let generation = saved.generation;
            Ok((Some(saved), Some(generation)))
        }
        Err(e) if e.kind() == ErrorKind::NotFound => Ok((None, None)),
        Err(e) => Err(source(e)),
    }
}

// A signed legacy manifest has no generation, even if the first index was generation zero.
// When checking stable-only after observing a newer prerelease index, the stable release
// may still carry an older generation (or no channels.json yet). Returning the saved
// verified index preserves rollback protection without breaking stable checks.
fn resolve_and_remember(
    dir: &Path,
    fetched: Option<Channels>,
    include_prerelease: bool,
) -> Result<Option<Channels>, Failure> {
    let source = |e| Failure::Source.log(e);
    fs::create_dir_all(dir).map_err(source)?;
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("channels.lock"))
        .map_err(source)?;
    lock.lock().map_err(source)?;
    let (saved, max_generation) = read_saved_channels(dir)?;
    let Some(next) = fetched else {
        if let Some(max) = max_generation {
            if !include_prerelease && let Some(cached) = saved {
                return Ok(Some(cached));
            }
            let _ = max;
            return Err(Failure::Verification);
        }
        return Ok(None);
    };
    if let Some(max) = max_generation
        && next.generation < max
    {
        if !include_prerelease && let Some(cached) = saved {
            return Ok(Some(cached));
        }
        return Err(Failure::Verification);
    }
    let json_path = dir.join("channels.json");
    if saved
        .as_ref()
        .is_none_or(|old| next.generation >= old.generation)
    {
        let bytes = serde_json::to_vec(&next).map_err(|e| Failure::Source.log(e))?;
        let tmp = json_path.with_extension("tmp");
        let mut file = fs::File::create(&tmp).map_err(source)?;
        file.write_all(&bytes).map_err(source)?;
        file.sync_all().map_err(source)?;
        drop(file);
        fs::rename(tmp, json_path).map_err(source)?;
    }
    Ok(Some(next))
}

#[tauri::command]
pub async fn native_release_channels(
    app: tauri::AppHandle,
    include_prerelease: bool,
) -> Result<Channels, Failure> {
    let client = release::client()?;
    let stable = release::endpoint(false, "").await?.ok_or(Failure::Source)?;
    let latest = if include_prerelease {
        release::endpoint(true, "").await?
    } else {
        None
    };
    let mut selected: Option<Channels> = None;
    for base in std::iter::once(&stable).chain(latest.iter()) {
        let url = format!("{base}channels.json");
        let response = read(&client, &url).await?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            continue;
        }
        let channels: Channels = signed(&client, &url, &bytes(response).await?).await?;
        if channels.schema_version != 1 {
            return Err(Failure::Verification);
        }
        if selected
            .as_ref()
            .is_none_or(|old| channels.generation > old.generation)
        {
            selected = Some(channels);
        }
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| Failure::Source.log(e))?;
    let mut current = CURRENT.lock().await;
    let resolved = resolve_and_remember(&dir, selected, include_prerelease)?;
    // Releases before channels.json still carry a signed release manifest.
    let next = if let Some(channels) = resolved {
        channels
    } else {
        Channels {
            schema_version: 1,
            generation: 0,
            published_at: "1970-01-01T00:00:00Z".into(),
            stable: legacy(&client, &stable).await?,
            prerelease: if let Some(base) = latest {
                Some(legacy(&client, &base).await?)
            } else {
                None
            },
            min_client_version: None,
            min_host_version: None,
        }
    };
    *current = Some(next.clone());
    Ok(next)
}

pub(super) async fn updater(development: bool) -> Result<(String, Version), Failure> {
    let channels = CURRENT.lock().await.clone().ok_or(Failure::Source)?;
    let entry = channels
        .prerelease
        .as_ref()
        .filter(|e| development && e.version.cmp_precedence(&channels.stable.version).is_gt())
        .unwrap_or(&channels.stable);
    let base = format!("{}v{}/", distribution(), entry.version);
    if let Some(expected) = &entry.manifest_sha256 {
        let data = bytes(read(&release::client()?, &format!("{base}release.json")).await?).await?;
        use std::fmt::Write;
        let mut actual = String::new();
        for byte in Sha256::digest(data) {
            write!(actual, "{byte:02x}").unwrap();
        }
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(Failure::Verification);
        }
    }
    Ok((format!("{base}updater.json"), entry.version.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(generation: u64, stable: &str, prerelease: Option<&str>) -> Channels {
        Channels {
            schema_version: 1,
            generation,
            published_at: "2026-01-01T00:00:00Z".into(),
            stable: Entry {
                version: Version::parse(stable).unwrap(),
                notes_url: None,
                manifest_sha256: None,
                docker_version: None,
            },
            prerelease: prerelease.map(|v| Entry {
                version: Version::parse(v).unwrap(),
                notes_url: None,
                manifest_sha256: None,
                docker_version: None,
            }),
            min_client_version: None,
            min_host_version: None,
        }
    }

    #[test]
    fn switching_from_prerelease_back_to_stable_keeps_verified_index() {
        let dir = tempfile::tempdir().unwrap();
        let gen10 = sample(10, "0.1.198", None);
        let gen20 = sample(20, "0.1.198", Some("0.1.207-beta.1"));
        assert_eq!(
            resolve_and_remember(dir.path(), Some(gen10.clone()), false)
                .ok()
                .flatten()
                .unwrap()
                .generation,
            10
        );
        assert_eq!(
            resolve_and_remember(dir.path(), Some(gen20.clone()), true)
                .ok()
                .flatten()
                .unwrap()
                .generation,
            20
        );
        // Switching back to stable-only sees gen 10 or 404 on the old stable tag,
        // and cleanly returns the saved gen 20 verified index (no rollback, no failure).
        let back = resolve_and_remember(dir.path(), Some(gen10.clone()), false)
            .ok()
            .flatten()
            .unwrap();
        assert_eq!(back.generation, 20);
        assert_eq!(back.stable.version, Version::parse("0.1.198").unwrap());
        let missing = resolve_and_remember(dir.path(), None, false)
            .ok()
            .flatten()
            .unwrap();
        assert_eq!(missing.generation, 20);
        // A prerelease rollback or legacy downgrade when include_prerelease=true still fails.
        assert!(resolve_and_remember(dir.path(), Some(gen10), true).is_err());
        assert!(resolve_and_remember(dir.path(), None, true).is_err());
    }
}
