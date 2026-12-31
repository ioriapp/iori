mod install;
mod release;
mod service;

use crate::{
    auth, diagnostics,
    http::{VERSION, Web},
    storage,
};
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use iori_client_core::{encode_hex, new_upload_session_id};
use release::{Release, Source};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex},
};

type Result<T> = std::result::Result<T, &'static str>;
const BUSY: &str = "update_in_progress";
const EXTERNAL: &str = "external_management";
const IO: &str = "update_storage";

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Channel {
    #[default]
    Stable,
    Prerelease,
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    #[default]
    Idle,
    Checking,
    Downloading,
    Installing,
    Restarting,
    Succeeded,
    Failed,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    channel: Channel,
    stable_generation: Option<u64>,
    prerelease_generation: Option<u64>,
    selected: Option<Release>,
    #[serde(default)]
    stable: Option<Release>,
    #[serde(default)]
    prerelease: Option<Release>,
    phase: Phase,
    #[serde(default)]
    phase_updated_at: Option<i64>,
    error: Option<String>,
    last_checked_at: Option<i64>,
    operation_id: Option<String>,
    install_id: Option<String>,
    recovery: Option<String>,
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let temp = path.with_extension(format!("tmp-{}", new_upload_session_id()));
    storage::write(&temp, bytes)
        .and_then(|()| fs::rename(&temp, path))
        .map_err(|_| IO)
}

impl Saved {
    fn read(dir: &Path) -> Result<Self> {
        match storage::read(&dir.join("updates.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| IO),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Self::default()),
            Err(_) => Err(IO),
        }
    }

    fn save(&self, dir: &Path) -> Result<()> {
        write_atomic(
            &dir.join("updates.json"),
            &serde_json::to_vec(self).map_err(|_| IO)?,
        )
    }

    fn helper_may_be_abandoned(&self) -> bool {
        // Installing includes the interval between the launcher releasing the lock
        // and the helper acquiring it. Checking, Downloading, and Restarting
        // always hold updates.lock continuously until they transition out.
        match self.phase {
            Phase::Installing => self
                .phase_updated_at
                .is_none_or(|at| auth::now().saturating_sub(at) >= HELPER_HANDOFF_GRACE_MS),
            Phase::Checking | Phase::Downloading | Phase::Restarting => true,
            _ => false,
        }
    }

    fn fail(&mut self, dir: &Path, code: &str) -> Result<()> {
        self.phase = Phase::Failed;
        self.phase_updated_at = Some(auth::now());
        self.error = Some(code.into());
        self.save(dir)
    }

    fn status(&self, dir: &Path, mode: &Mode) -> Value {
        let latest = self.selected.as_ref();
        let docker = latest.and_then(|r| r.docker_version.as_ref());
        let version = latest.map(|r| &r.version);
        let compare = if matches!(mode, Mode::Docker) {
            docker.or(version)
        } else {
            version
        };
        let name = match mode {
            Mode::Docker => "docker",
            Mode::Manual => "manual",
            Mode::Service(_) => "service",
        };
        let mut channels = serde_json::Map::new();
        for (key, entry) in [("stable", &self.stable), ("prerelease", &self.prerelease)] {
            if let Some(release) = entry {
                channels.insert(
                    key.into(),
                    json!({
                        "version": release.version,
                        "notesUrl": release.notes_url,
                        "dockerVersion": release.docker_version,
                    }),
                );
            }
        }
        let web_public_key = storage::saved_key(dir)
            .ok()
            .flatten()
            .map(|key| encode_hex(key.public().as_bytes()));
        json!({
            "version": *VERSION, "installMode": name,
            "canSelfUpdate": matches!(mode, Mode::Service(_)),
            "channel": self.channel, "latest": version,
            "updateAvailable": compare.is_some_and(newer),
            "dockerVersion": docker,
            "notesUrl": latest.and_then(|r| r.notes_url.as_ref()),
            "phase": self.phase, "error": self.error, "lastCheckedAt": self.last_checked_at,
            "operationId": self.operation_id, "recovery": self.recovery,
            "channels": channels,
            "webPublicKey": web_public_key
        })
    }

    async fn check(&mut self, source: &Source, include_prerelease: bool) -> Result<()> {
        let fetch_prerelease = self.channel == Channel::Prerelease || include_prerelease;
        let max_seen = self
            .stable_generation
            .into_iter()
            .chain(self.prerelease_generation)
            .max();
        match source
            .latest(
                self.channel,
                include_prerelease,
                &mut self.stable_generation,
                &mut self.prerelease_generation,
            )
            .await
        {
            Ok(checked) => {
                // If a prerelease check already observed a newer signed index than the
                // stable release currently carries, keep the newer verified stable entry.
                let stable_is_older = !fetch_prerelease
                    && max_seen
                        .is_some_and(|seen| self.stable_generation.is_some_and(|g| g < seen));
                if stable_is_older && let Some(saved_stable) = self.stable.clone() {
                    self.selected = Some(saved_stable);
                } else {
                    self.selected = Some(checked.selected);
                    if checked.stable.is_some() {
                        self.stable = checked.stable;
                    }
                    if fetch_prerelease || checked.prerelease.is_some() {
                        self.prerelease = checked.prerelease;
                    }
                }
                self.last_checked_at = Some(auth::now());
                Ok(())
            }
            // Before the stable release carries channels.json (after a prerelease check
            // already verified a signed channels.json), keep the verified stable entry
            // instead of falling back to unsigned-index legacy or failing.
            Err("release_not_found")
                if !fetch_prerelease && max_seen.is_some() && self.stable.is_some() =>
            {
                self.selected = self.stable.clone();
                self.last_checked_at = Some(auth::now());
                Ok(())
            }
            Err(e) => Err(e),
        }
    }
}

fn newer(version: &Version) -> bool {
    VERSION
        .parse::<Version>()
        .is_ok_and(|current| version.cmp_precedence(&current).is_gt())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Service {
    schema_version: u32,
    install_id: String,
    service_kind: String,
    unit_name: String,
    executable_path: PathBuf,
}

enum Mode {
    Docker,
    Manual,
    Service(Service),
}

fn uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

fn container(marker: &Path, docker_env: &Path) -> bool {
    docker_env.exists() || fs::read_to_string(marker).is_ok_and(|s| s.trim() == "docker")
}

fn mode(dir: &Path, docker: bool, executable: Option<&Path>) -> Mode {
    if docker {
        return Mode::Docker;
    }
    let metadata = dir.join("service-install.json");
    let service = || -> Option<Service> {
        let s: Service = serde_json::from_slice(&storage::read(&metadata).ok()?).ok()?;
        let bin = &s.executable_path;
        (s.schema_version == 1
            && uuid(&s.install_id)
            && s.service_kind == service::KIND
            && s.unit_name == service::UNIT
            && release::asset_name().is_some()
            && bin.is_absolute()
            && bin.symlink_metadata().ok()?.is_file()
            && bin.canonicalize().ok()? == executable?.canonicalize().ok()?)
        .then_some(s)
    };
    service().map_or(Mode::Manual, Mode::Service)
}

pub(crate) fn docker() -> bool {
    container(
        Path::new("/etc/iori-web-install-mode"),
        Path::new("/.dockerenv"),
    )
}

// Keep the directory reserved in this process as well as across independent
// manage-json invocations. Readers always see one complete status snapshot.
static ACTIVE: LazyLock<Mutex<HashSet<PathBuf>>> = LazyLock::new(Mutex::default);

struct Guard {
    dir: PathBuf,
    _lock: fs::File,
}

impl Guard {
    fn acquire(dir: &Path, helper: bool) -> Result<Self> {
        let dir = dir.canonicalize().map_err(|_| IO)?;
        let lock = storage::private_file(&dir.join("updates.lock")).map_err(|_| IO)?;
        if !diagnostics::lock(&ACTIVE, "updates").insert(dir.clone()) {
            return Err(BUSY);
        }
        let guard = Self { dir, _lock: lock };
        if helper {
            guard._lock.lock().map_err(|_| IO)?;
        } else {
            guard._lock.try_lock().map_err(|e| match e {
                fs::TryLockError::WouldBlock => BUSY,
                fs::TryLockError::Error(_) => IO,
            })?;
        }
        Ok(guard)
    }

    fn read_and_recover(&self) -> Result<Saved> {
        // Re-read under lock: the helper may have finished since the status read.
        let mut saved = Saved::read(&self.dir)?;
        if saved.helper_may_be_abandoned() {
            saved.fail(&self.dir, "helper_abandoned")?;
        }
        Ok(saved)
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        diagnostics::lock(&ACTIVE, "updates").remove(&self.dir);
    }
}

pub(crate) enum Action {
    Status,
    Check { include_prerelease: bool },
    Channel(Channel),
    Apply(String),
}

const HELPER_HANDOFF_GRACE_MS: i64 = 60_000;

enum Caller {
    Browser,
    Management,
}

fn current_mode(dir: &Path, docker: bool) -> Mode {
    mode(dir, docker, std::env::current_exe().ok().as_deref())
}

pub(crate) async fn execute(dir: &Path, docker: bool, action: Action) -> Result<Value> {
    run(dir, action, current_mode(dir, docker)).await
}

async fn run(dir: &Path, action: Action, mode: Mode) -> Result<Value> {
    request(dir, action, mode, Caller::Management, Source::production).await
}

async fn request(
    dir: &Path,
    action: Action,
    mode: Mode,
    caller: Caller,
    source: impl FnOnce() -> Result<Source> + Send + 'static,
) -> Result<Value> {
    if matches!(action, Action::Status) {
        let mut saved = Saved::read(dir)?;
        if saved.helper_may_be_abandoned() {
            match Guard::acquire(dir, false) {
                Ok(guard) => saved = guard.read_and_recover()?,
                Err(BUSY) => {}
                Err(code) => return Err(code),
            }
        }
        return Ok(saved.status(dir, &mode));
    }
    let guard = Guard::acquire(dir, false)?;
    let mut saved = guard.read_and_recover()?;
    if saved.phase == Phase::Installing {
        return Err(BUSY);
    }
    let (target, include_prerelease) = match action {
        Action::Check { include_prerelease } => {
            saved.install_id = None;
            (None, include_prerelease)
        }
        Action::Apply(version) => {
            let Mode::Service(service) = &mode else {
                return Err(EXTERNAL);
            };
            let target = version.parse::<Version>().map_err(|_| "invalid_version")?;
            if !newer(&target) {
                return Err("not_newer");
            }
            saved.install_id = Some(service.install_id.clone());
            (Some(target), false)
        }
        Action::Channel(channel) => {
            if saved.channel != channel {
                saved.channel = channel;
                saved.selected = match channel {
                    Channel::Stable => saved.stable.clone(),
                    Channel::Prerelease => {
                        saved.prerelease.clone().or_else(|| saved.stable.clone())
                    }
                };
                if saved.selected.is_none() {
                    saved.last_checked_at = None;
                }
            }
            saved.phase = Phase::Idle;
            saved.phase_updated_at = Some(auth::now());
            saved.error = None;
            saved.operation_id = None;
            saved.save(dir)?;
            return Ok(saved.status(dir, &mode));
        }
        Action::Status => unreachable!(),
    };
    saved.error = None;
    saved.recovery = None;
    saved.operation_id = target.as_ref().map(|_| new_upload_session_id());
    saved.phase = Phase::Checking;
    saved.phase_updated_at = Some(auth::now());
    saved.save(dir)?;

    let accepted =
        (matches!(caller, Caller::Browser) && target.is_some()).then(|| saved.status(dir, &mode));
    // Dropping the HTTP response or its JoinHandle must not drop the update lock.
    let task = tokio::spawn(async move {
        let dir = &guard.dir;
        let result = async {
            let source = source()?;
            saved.check(&source, include_prerelease).await?;
            if let (Some(target), Mode::Service(service)) = (target, &mode) {
                let release = saved.selected.as_ref().ok_or("invalid_release")?;
                if release.version != target {
                    return Err("version_mismatch");
                }
                saved.phase = Phase::Downloading;
                saved.phase_updated_at = Some(auth::now());
                saved.save(dir)?;
                let package = source.download(release).await?;
                install::launch(dir, service, &mut saved, package)?;
            } else {
                saved.phase = Phase::Idle;
                saved.phase_updated_at = Some(auth::now());
                saved.save(dir)?;
            }
            Ok(())
        }
        .await;
        if let Err(code) = result {
            saved.fail(dir, code)?;
            return Err(code);
        }
        Ok(saved.status(dir, &mode))
    });
    if let Some(status) = accepted {
        return Ok(status);
    }
    task.await.map_err(|_| IO)?
}

pub(crate) async fn helper(dir: &Path, operation: &str) -> io::Result<()> {
    install::helper(dir, operation)
        .await
        .map_err(|code| diagnostics::Failure::new("updates", code).advice("update failed"))
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CheckInput {
    #[serde(default)]
    include_prerelease: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    channel: Channel,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Target {
    version: String,
}

async fn respond(web: Arc<Web>, docker: bool, action: Action) -> Response {
    let dir = &web.data_dir;
    let mode = current_mode(dir, docker);
    match request(dir, action, mode, Caller::Browser, Source::production).await {
        Ok(value) => Json(value).into_response(),
        Err(code) => {
            let status = match code {
                BUSY | EXTERNAL | "not_newer" | "version_mismatch" => StatusCode::CONFLICT,
                "invalid_version" => StatusCode::BAD_REQUEST,
                IO | "helper" => StatusCode::INTERNAL_SERVER_ERROR,
                _ => StatusCode::BAD_GATEWAY,
            };
            (status, Json(json!({"error":code}))).into_response()
        }
    }
}

pub(crate) fn routes(docker: bool) -> Router<Arc<Web>> {
    Router::new()
        .route(
            "/api/updates/status",
            get(move |State(web)| respond(web, docker, Action::Status)),
        )
        .route(
            "/api/updates/check",
            post(move |State(web), input: Option<Json<CheckInput>>| {
                let include_prerelease = input.is_some_and(|Json(v)| v.include_prerelease);
                respond(web, docker, Action::Check { include_prerelease })
            }),
        )
        .route(
            "/api/updates/channel",
            post(move |State(web), Json(input): Json<Selection>| {
                respond(web, docker, Action::Channel(input.channel))
            }),
        )
        .route(
            "/api/updates/apply",
            post(move |State(web), Json(input): Json<Target>| {
                respond(web, docker, Action::Apply(input.version))
            }),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn status_after_unlock(dir: &Path) -> Value {
        let lock = storage::private_file(&dir.join("updates.lock")).unwrap();
        tokio::task::spawn_blocking(move || lock.lock())
            .await
            .unwrap()
            .unwrap();
        execute(dir, false, Action::Status).await.unwrap()
    }

    #[tokio::test]
    async fn browser_check_finishes_after_disconnect() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let source = release::tests::distribution(vec![1]).await;
        let action = Action::Check {
            include_prerelease: false,
        };
        {
            let mut response = std::pin::pin!(request(
                dir,
                action,
                Mode::Manual,
                Caller::Browser,
                move || Ok(source)
            ));
            assert!(futures_util::poll!(&mut response).is_pending());
        }
        let status = status_after_unlock(dir).await;
        assert_eq!(status["phase"], "idle");
        assert_eq!(status["latest"], "1.2.3");
    }

    #[tokio::test]
    async fn browser_apply_returns_before_download_and_saves_new_release_on_mismatch() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let source = release::tests::distribution(vec![1]).await;
        let service = Service {
            schema_version: 1,
            install_id: new_upload_session_id(),
            service_kind: service::KIND.into(),
            unit_name: service::UNIT.into(),
            executable_path: dir.join("iori-web"),
        };
        let action = Action::Apply("1.2.2".into());
        let accepted = request(
            dir,
            action,
            Mode::Service(service),
            Caller::Browser,
            move || Ok(source),
        )
        .await
        .unwrap();
        assert_eq!(accepted["phase"], "checking");
        assert!(accepted["operationId"].is_string());
        let status = status_after_unlock(dir).await;
        assert_eq!(status["operationId"], accepted["operationId"]);
        assert_eq!(status["phase"], "failed");
        assert_eq!(status["error"], "version_mismatch");
        assert_eq!(status["latest"], "1.2.3");
        assert_eq!(status["channels"]["stable"]["version"], "1.2.3");
        assert!(status["lastCheckedAt"].is_number());
    }

    #[tokio::test]
    async fn status_recovers_only_abandoned_helpers_and_reports_recovery() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let status = async || execute(dir, false, Action::Status).await.unwrap();
        let mut saved = Saved {
            phase: Phase::Installing,
            phase_updated_at: Some(auth::now()),
            ..Saved::default()
        };
        saved.save(dir).unwrap();
        assert_eq!(status().await["phase"], "installing");
        for (phase, name, age) in [
            (Phase::Installing, "installing", HELPER_HANDOFF_GRACE_MS + 1),
            (Phase::Restarting, "restarting", 0),
        ] {
            saved.phase = phase;
            saved.phase_updated_at = Some(auth::now() - age);
            saved.save(dir).unwrap();
            let lock = storage::private_file(&dir.join("updates.lock")).unwrap();
            lock.try_lock().unwrap();
            assert_eq!(status().await["phase"], name);
            drop(lock);
            let recovered = status().await;
            assert_eq!(recovered["phase"], "failed");
            assert_eq!(recovered["error"], "helper_abandoned");
            assert!(Saved::read(dir).unwrap().phase == Phase::Failed);
        }
        saved.phase = Phase::Failed;
        saved.recovery = Some("restored".into());
        saved.save(dir).unwrap();
        assert_eq!(status().await["recovery"], "restored");
    }

    #[tokio::test]
    async fn only_matching_service_metadata_allows_self_update_and_never_downgrades() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let bin = dir.join("iori-web");
        fs::write(&bin, "old").unwrap();
        let marker = dir.join("marker");
        let env = dir.join(".dockerenv");
        let detect = || mode(dir, container(&marker, &env), Some(&bin));
        assert!(matches!(detect(), Mode::Manual));
        let path = dir.join("service-install.json");
        let mut metadata = json!({
            "schemaVersion":1, "installId":new_upload_session_id(),
            "serviceKind":service::KIND, "unitName":service::UNIT,
            "executablePath":std::env::current_exe().unwrap()
        });
        fs::write(&path, metadata.to_string()).unwrap();
        assert!(matches!(detect(), Mode::Manual));
        metadata["executablePath"] = json!(bin);
        fs::write(&path, metadata.to_string()).unwrap();
        if release::asset_name().is_some() {
            assert!(matches!(detect(), Mode::Service(_)));
            for v in ["0.0.0", VERSION.as_str()] {
                assert_eq!(
                    run(dir, Action::Apply(v.to_owned()), detect()).await,
                    Err("not_newer")
                );
            }
        }
        fs::write(&marker, "docker\n").unwrap();
        assert!(matches!(detect(), Mode::Docker));
        fs::remove_file(marker.clone()).unwrap();
        fs::write(&env, "").unwrap();
        assert!(matches!(detect(), Mode::Docker));
    }

    #[tokio::test]
    async fn abandoned_installing_or_restarting_phase_recovers_after_handoff_window() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();

        // Recent Installing stays busy during the handoff grace window.
        let recent = Saved {
            phase: Phase::Installing,
            phase_updated_at: Some(auth::now()),
            ..Saved::default()
        };
        recent.save(dir).unwrap();
        assert_eq!(
            run(dir, Action::Channel(Channel::Prerelease), Mode::Manual).await,
            Err(BUSY)
        );

        // Stale Installing (> 60s) with unheld lock recovers and permits retry.
        let stale = Saved {
            phase: Phase::Installing,
            phase_updated_at: Some(auth::now() - HELPER_HANDOFF_GRACE_MS - 1_000),
            ..Saved::default()
        };
        stale.save(dir).unwrap();
        let status = run(dir, Action::Channel(Channel::Prerelease), Mode::Manual)
            .await
            .unwrap();
        assert_eq!(status["channel"], "prerelease");
        assert_eq!(status["phase"], "idle");

        // Checking/Downloading/Restarting with unheld lock always proves abnormal exit.
        for phase in [Phase::Checking, Phase::Downloading, Phase::Restarting] {
            let crashed = Saved {
                phase,
                phase_updated_at: Some(auth::now()),
                ..Saved::default()
            };
            crashed.save(dir).unwrap();
            let status = run(dir, Action::Status, Mode::Manual).await.unwrap();
            assert_eq!(status["phase"], "failed");
            assert_eq!(status["error"], "helper_abandoned");
        }
        let status = run(dir, Action::Channel(Channel::Stable), Mode::Manual)
            .await
            .unwrap();
        assert_eq!(status["channel"], "stable");
        assert_eq!(status["phase"], "idle");
    }
}
