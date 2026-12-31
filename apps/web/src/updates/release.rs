use super::{Channel, Result};
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signature, VerifyingKey};
use iori_client_core::encode_hex;
use reqwest::{Client, StatusCode, Url, redirect::Policy};
use semver::Version;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

const SOURCE: &str = include_str!("../../../../release-source.txt");
const KEY: &str = include_str!("../../../../release-public-key.txt");
const HOSTS: &str = include_str!("../../../../release-redirect-hosts.json");

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Release {
    pub version: Version,
    pub notes_url: Option<String>,
    pub docker_version: Option<Version>,
    manifest_sha256: Option<String>,
}

pub(super) struct Checked {
    pub selected: Release,
    pub stable: Option<Release>,
    pub prerelease: Option<Release>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Channels {
    schema_version: u32,
    generation: u64,
    published_at: String,
    stable: Release,
    prerelease: Option<Release>,
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    draft: bool,
}

#[derive(Deserialize)]
struct Manifest {
    version: Version,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
    sha256: String,
}

pub(super) fn asset_name() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => Some("iori-web-linux-x64.tar.gz"),
        ("macos", "aarch64") => Some("iori-web-macos-arm64.tar.gz"),
        ("windows", "x86_64") => Some("iori-web-windows-x64.zip"),
        _ => None,
    }
}

fn digest(data: &[u8]) -> String {
    encode_hex(Sha256::digest(data))
}

fn allowed(url: &Url, source: &Url, hosts: &[&str]) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && (url.origin() == source.origin()
            || (url.port().is_none() && url.host_str().is_some_and(|host| hosts.contains(&host))))
}

pub(super) struct Source {
    root: String,
    key: VerifyingKey,
    client: Client,
}

impl Source {
    pub fn production() -> Result<Self> {
        let root = SOURCE.trim().trim_end_matches('/').to_owned();
        let origin = Url::parse(&root).map_err(|_| "release_source")?;
        if !allowed(&origin, &origin, &[]) {
            return Err("release_source");
        }
        let hosts: Vec<&str> = serde_json::from_str(HOSTS).map_err(|_| "release_source")?;
        let key = STANDARD.decode(KEY.trim()).map_err(|_| "release_key")?;
        let key = VerifyingKey::try_from(key.as_slice()).map_err(|_| "release_key")?;
        // Use the same rustls provider as iroh, including for offline management.
        let _ = iroh::tls::default_provider()
            .as_ref()
            .clone()
            .install_default();
        let client = Client::builder()
            .user_agent("iori-web")
            .https_only(true)
            .redirect(Policy::custom(move |attempt| {
                if allowed(attempt.url(), &origin, &hosts) {
                    Policy::default().redirect(attempt)
                } else {
                    attempt.error("release_redirect")
                }
            }))
            .build()
            .map_err(|_| "release_source")?;
        Ok(Self { root, key, client })
    }

    async fn get(&self, url: &str) -> Result<Vec<u8>> {
        let response = self.client.get(url).send().await.map_err(|_| "download")?;
        match response.status() {
            StatusCode::OK => response
                .bytes()
                .await
                .map(|b| b.to_vec())
                .map_err(|_| "download"),
            StatusCode::NOT_FOUND => Err("release_not_found"),
            _ => Err("download"),
        }
    }

    fn verify<T: DeserializeOwned>(&self, data: &[u8], signature: &[u8]) -> Result<T> {
        let signature = Signature::from_slice(signature).map_err(|_| "signature")?;
        self.key
            .verify_strict(data, &signature)
            .map_err(|_| "signature")?;
        serde_json::from_slice(data).map_err(|_| "invalid_release")
    }

    async fn newest(&self) -> Result<Version> {
        let repository = self
            .root
            .strip_prefix("https://github.com/")
            .ok_or("release_source")?;
        let data = self
            .get(&format!(
                "https://api.github.com/repos/{repository}?per_page=100"
            ))
            .await?;
        let list: Vec<GithubRelease> =
            serde_json::from_slice(&data).map_err(|_| "invalid_release")?;
        list.into_iter()
            .filter(|r| !r.draft)
            .filter_map(|r| r.tag_name.strip_prefix('v')?.parse::<Version>().ok())
            .max_by(Version::cmp_precedence)
            .ok_or("release_not_found")
    }

    fn normalize_release(mut release: Release) -> Result<Release> {
        let notes = release
            .notes_url
            .get_or_insert_with(|| format!("{}/tag/v{}", SOURCE.trim(), release.version));
        let url = Url::parse(notes).map_err(|_| "invalid_release")?;
        if !allowed(
            &url,
            &Url::parse(SOURCE.trim()).map_err(|_| "release_source")?,
            &[],
        ) {
            return Err("invalid_release");
        }
        Ok(release)
    }

    pub async fn latest(
        &self,
        channel: Channel,
        include_prerelease: bool,
        stable_generation: &mut Option<u64>,
        prerelease_generation: &mut Option<u64>,
    ) -> Result<Checked> {
        let fetch_prerelease = channel == Channel::Prerelease || include_prerelease;
        let tag = if fetch_prerelease {
            Some(self.newest().await?)
        } else {
            None
        };
        let signed_channels_seen = stable_generation.is_some() || prerelease_generation.is_some();
        let generation = if fetch_prerelease {
            prerelease_generation
        } else {
            stable_generation
        };
        let base = match &tag {
            None => format!("{}/latest/download", self.root),
            Some(v) => format!("{}/download/v{v}", self.root),
        };
        let (stable, prerelease) = match self.get(&format!("{base}/channels.json")).await {
            Ok(data) => {
                let sig = self.get(&format!("{base}/channels.json.sig")).await?;
                let channels: Channels = self.verify(&data, &sig)?;
                if channels.schema_version != 1
                    || generation.is_some_and(|g| g > channels.generation)
                    || OffsetDateTime::parse(&channels.published_at, &Rfc3339).is_err()
                {
                    return Err("invalid_channels");
                }
                *generation = Some(channels.generation);
                let stable = Self::normalize_release(channels.stable)?;
                let prerelease = match channels.prerelease {
                    Some(pre) if pre.version.cmp_precedence(&stable.version).is_gt() => {
                        Some(Self::normalize_release(pre)?)
                    }
                    _ => None,
                };
                (Some(stable), prerelease)
            }
            // Both channels share the same transition away from legacy manifests.
            Err("release_not_found") if !signed_channels_seen => {
                let data = self.get(&format!("{base}/release.json")).await?;
                let sig = self.get(&format!("{base}/release.json.sig")).await?;
                let manifest: Manifest = self.verify(&data, &sig)?;
                if tag.as_ref().is_some_and(|v| v != &manifest.version) {
                    return Err("version_mismatch");
                }
                let fallback = Self::normalize_release(Release {
                    version: manifest.version,
                    notes_url: None,
                    docker_version: None,
                    manifest_sha256: Some(digest(&data)),
                })?;
                if fetch_prerelease {
                    (None, Some(fallback))
                } else {
                    (Some(fallback), None)
                }
            }
            Err(e) => return Err(e),
        };
        let selected = match channel {
            Channel::Prerelease => prerelease
                .clone()
                .or_else(|| stable.clone())
                .ok_or("release_not_found")?,
            Channel::Stable => stable
                .clone()
                .or_else(|| prerelease.clone())
                .ok_or("release_not_found")?,
        };
        Ok(Checked {
            selected,
            stable,
            prerelease,
        })
    }

    pub async fn download(&self, release: &Release) -> Result<Package> {
        let base = format!("{}/download/v{}", self.root, release.version);
        let manifest = self.get(&format!("{base}/release.json")).await?;
        let signature = self.get(&format!("{base}/release.json.sig")).await?;
        let asset = self.asset(release, &manifest, &signature)?;
        let mut response = self
            .client
            .get(format!("{base}/{}", asset.name))
            .send()
            .await
            .map_err(|_| "download")?;
        if response.status() != StatusCode::OK {
            return Err("download");
        }
        if response.content_length().is_some_and(|n| n != asset.size) {
            return Err("asset_size");
        }
        let mut archive = Vec::new();
        while let Some(bytes) = response.chunk().await.map_err(|_| "download")? {
            if archive.len() as u64 + bytes.len() as u64 > asset.size {
                return Err("asset_size");
            }
            archive.extend_from_slice(&bytes);
        }
        asset.verify(&archive)?;
        Ok(Package {
            manifest,
            signature,
            archive,
        })
    }

    fn asset(&self, release: &Release, manifest: &[u8], signature: &[u8]) -> Result<Asset> {
        let signed: Manifest = self.verify(manifest, signature)?;
        if signed.version != release.version {
            return Err("version_mismatch");
        }
        if release
            .manifest_sha256
            .as_ref()
            .is_some_and(|hash| !hash.eq_ignore_ascii_case(&digest(manifest)))
        {
            return Err("manifest_hash");
        }
        let name = asset_name().ok_or("unsupported_platform")?;
        let mut matches = signed.assets.into_iter().filter(|a| a.name == name);
        let asset = matches.next().ok_or("missing_asset")?;
        if matches.next().is_some() {
            return Err("invalid_release");
        }
        Ok(asset)
    }

    pub fn verify_package(&self, release: &Release, package: &Package) -> Result<()> {
        self.asset(release, &package.manifest, &package.signature)?
            .verify(&package.archive)
    }
}

pub(super) struct Package {
    pub manifest: Vec<u8>,
    pub signature: Vec<u8>,
    pub archive: Vec<u8>,
}

impl Asset {
    fn verify(&self, archive: &[u8]) -> Result<()> {
        if self.size == 0 || archive.len() as u64 != self.size {
            return Err("asset_size");
        }
        if !self.sha256.eq_ignore_ascii_case(&digest(archive)) {
            return Err("asset_hash");
        }
        Ok(())
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use serde_json::json;

    fn signing_key() -> SigningKey {
        SigningKey::from_bytes(&[3; 32])
    }

    fn fixture() -> Source {
        let mut source = Source::production().unwrap();
        source.key = signing_key().verifying_key();
        source
    }

    #[test]
    fn verifies_original_channel_and_manifest_bytes_and_rejects_changed_assets() {
        let source = fixture();
        let manifest = json!({"version":"1.2.3","assets":[]}).to_string();
        let channels = json!({"schemaVersion":1,"generation":10,"publishedAt":"2026-01-01T00:00:00Z","stable":{"version":"1.2.3"}}).to_string();
        let sign = |text: &str| signing_key().sign(text.as_bytes()).to_bytes();
        let sig = sign(&channels);
        source
            .verify::<Channels>(channels.as_bytes(), &sig)
            .unwrap();
        assert!(
            source
                .verify::<Channels>(channels.replace("1.2.3", "1.2.4").as_bytes(), &sig)
                .is_err()
        );
        let sig = sign(&manifest);
        source
            .verify::<Manifest>(manifest.as_bytes(), &sig)
            .unwrap();
        assert!(
            source
                .verify::<Manifest>(manifest.replace("1.2.3", "1.2.4").as_bytes(), &sig)
                .is_err()
        );
        let asset = Asset {
            name: "iori-web".into(),
            size: 3,
            sha256: digest(b"123"),
        };
        assert_eq!(asset.verify(b"12"), Err("asset_size"));
        assert_eq!(asset.verify(b"124"), Err("asset_hash"));
    }

    #[test]
    fn redirects_are_limited_to_the_https_source_and_exact_asset_hosts() {
        let source = Url::parse(SOURCE.trim()).unwrap();
        let hosts: Vec<&str> = serde_json::from_str(HOSTS).unwrap();
        assert!(allowed(&source, &source, &hosts));
        assert!(allowed(
            &Url::parse(&format!("https://{}/asset", hosts[0])).unwrap(),
            &source,
            &hosts
        ));
        for raw in [
            "https://other.example/file",
            "https://objects.githubusercontent.com.example/file",
            "http://github.com/file",
            "https://objects.githubusercontent.com:444/file",
            "https://user@github.com/file",
        ] {
            assert!(!allowed(&Url::parse(raw).unwrap(), &source, &hosts));
        }
    }

    #[tokio::test]
    async fn signed_prerelease_index_prevents_legacy_stable_fallback() {
        let manifest = json!({"version":"1.2.3","assets":[]}).to_string();
        let sig = signing_key().sign(manifest.as_bytes()).to_bytes().to_vec();
        let router = axum::Router::new()
            .route(
                "/latest/download/release.json",
                axum::routing::get(move || async move { manifest }),
            )
            .route(
                "/latest/download/release.json.sig",
                axum::routing::get(move || async move { sig }),
            );
        let source = serve(router).await;
        let mut stable = None;
        let mut prerelease = None;
        source
            .latest(Channel::Stable, false, &mut stable, &mut prerelease)
            .await
            .unwrap();
        prerelease = Some(10);
        assert!(matches!(
            source
                .latest(Channel::Stable, false, &mut stable, &mut prerelease)
                .await,
            Err("release_not_found")
        ));
    }

    pub(in crate::updates) async fn distribution(archive: Vec<u8>) -> Source {
        use axum::{Router, routing::get};
        let name = asset_name().unwrap_or("iori-web");
        let manifest = json!({"version":"1.2.3","assets":[{"name":name,"size":archive.len(),"sha256":digest(&archive)}]}).to_string();
        let channels = json!({"schemaVersion":1,"generation":10,"publishedAt":"2026-01-01T00:00:00Z","stable":{"version":"1.2.3","manifestSha256":digest(manifest.as_bytes())}}).to_string();
        let mut router = Router::new();
        for (path, bytes) in [
            ("/latest/download/channels.json", channels),
            ("/download/v1.2.3/release.json", manifest),
        ] {
            let sig = signing_key().sign(bytes.as_bytes()).to_bytes().to_vec();
            router = router
                .route(path, get(move || async move { bytes }))
                .route(&format!("{path}.sig"), get(move || async move { sig }));
        }
        router = router.route(
            &format!("/download/v1.2.3/{name}"),
            get(move || async move { archive }),
        );
        serve(router).await
    }

    async fn serve(router: axum::Router) -> Source {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut source = fixture();
        source.root = format!("http://{}", listener.local_addr().unwrap());
        source.client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .build()
            .unwrap();
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        source
    }
}
