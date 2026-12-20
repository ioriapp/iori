use crate::{
    auth::{self, Browser},
    diagnostics::{Failure, host_error, lock},
    http::{Web, one},
    socket::{Lease, Link},
};
use axum::{
    Json,
    body::{Body, Bytes},
    extract::{Extension, FromRequest, Path, Request, State, rejection::JsonRejection},
    http::{StatusCode, header::*},
    response::Response,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::stream;
use iori_client_core::{MAX_FRAME_BYTES, new_upload_session_id};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io,
    sync::{Arc, Mutex},
};
use tokio::time::{Duration, Instant};

pub const CHUNK_BYTES: usize = MAX_FRAME_BYTES / 2 / 3 * 3;
const READ_BYTES: usize = 1_048_576;
const LIFETIME: Duration = Duration::from_secs(600);
const ZIP_GRACE: Duration = Duration::from_secs(300);
const UPLOAD_GRACE: Duration = Duration::from_secs(15);
const MISSING: StatusCode = StatusCode::NOT_FOUND;
const BAD_HOST: StatusCode = StatusCode::BAD_GATEWAY;
type HttpResult<T> = Result<T, StatusCode>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Stage {
    StartingZip,
    Active,
    Download,
}

#[derive(Clone)]
struct Job {
    browser: String,
    peer: u64,
    resume_by: Option<Instant>,
    host: String,
    // The Host sees one device. Reusing a transfer ID must never attach to a
    // previous transfer, even when cancellation is still in flight.
    remote: String,
    archive: bool,
    stage: Stage,
    name: String,
}

impl Job {
    fn within_grace(&self) -> bool {
        self.resume_by.is_none_or(|until| until > Instant::now())
    }
}

// A retired transfer must no longer be reachable by its browser-supplied ID.
// Keep only what the Host needs for cleanup, keyed by the internal ID.
struct Cleanup {
    host: String,
    archive: bool,
    success: bool,
    sent_on: Option<String>,
}

#[derive(Default)]
pub struct Transfers {
    jobs: Mutex<HashMap<String, Job>>,
    downloads: Mutex<HashMap<String, Download>>,
    pending: Mutex<HashMap<String, Cleanup>>,
}

impl Transfers {
    pub fn disconnected(&self, web: &Arc<Web>, peer: u64) {
        let now = Instant::now();
        for (id, job) in lock(&self.jobs, "transfers").iter_mut() {
            if job.peer != peer || job.stage == Stage::Download {
                continue;
            }
            // Pre-download ZIPs allow 5 minutes so switching apps on mobile
            // during archive creation can still resume when returning.
            let until = now + if job.archive { ZIP_GRACE } else { UPLOAD_GRACE };
            job.resume_by = Some(until);
            let (id, remote) = (id.clone(), job.remote.clone());
            // Keep the Host connection alive even when the last tab closes.
            let hold = web.hub.lease(web, None, &job.host);
            let web = web.clone();
            tokio::spawn(async move {
                let _hold = hold;
                let mut deadline = until;
                loop {
                    tokio::time::sleep_until(deadline).await;
                    let mut jobs = lock(&web.transfers.jobs, "transfers");
                    let Some(job) = jobs.get(&id) else { return };
                    if job.peer != peer || job.remote != remote || job.stage == Stage::Download {
                        return;
                    }
                    let Some(current) = job.resume_by else { return };
                    if current == deadline {
                        finish(&web, jobs.remove(&id).unwrap(), false);
                        return;
                    }
                    // HTTP upload chunks can extend the same tab's grace period.
                    if job.archive || current < deadline {
                        return;
                    }
                    deadline = current;
                }
            });
        }
    }

    pub fn revoke(&self, web: &Arc<Web>, browser: &str) {
        let mut downloads = lock(&self.downloads, "downloads");
        downloads.retain(|_, d| d.browser != browser);
        let jobs: Vec<_> = lock(&self.jobs, "transfers")
            .extract_if(|_, job| job.browser == browser)
            .collect();
        drop(downloads);
        for (_, job) in jobs {
            finish(web, job, false);
        }
    }

    fn upload(&self, id: &str, browser: &str) -> HttpResult<Job> {
        let mut jobs = lock(&self.jobs, "transfers");
        let job = jobs
            .get_mut(id)
            .filter(|j| j.browser == browser && !j.archive && j.within_grace())
            .ok_or(MISSING)?;
        // A chunk can arrive over HTTP before the replacement socket's status request.
        if let Some(until) = &mut job.resume_by {
            *until = Instant::now() + UPLOAD_GRACE;
        }
        Ok(job.clone())
    }

    fn retire(&self, web: &Arc<Web>, remote: &str, success: bool) {
        if let Some((_, job)) = lock(&self.jobs, "transfers")
            .extract_if(|_, job| job.remote == remote)
            .next()
        {
            finish(web, job, success);
        }
    }
}

// The WebSocket carries control messages, including begin/status/cancel.
// Never let an alternate stream kind or a caller-supplied session select
// another browser's active transfer on the shared Host connection.
pub async fn request(
    web: &Arc<Web>,
    browser: &Browser,
    peer: u64,
    link: Link,
    text: &str,
    key: Option<String>,
) -> Result<String, String> {
    let mut input: Value = serde_json::from_str(text).map_err(|_| "invalid request")?;
    if input["kind"] != "request" {
        return Err("invalid request".to_owned());
    }
    let method = input["method"].as_str().ok_or("missing method")?.to_owned();
    // All tabs use one Host device. Only the background monitor may update it.
    if method == "notifications.push.set" {
        return Err("push settings are managed by iori-web".to_owned());
    }
    let archive = method.starts_with("files.zip.");
    if !archive && !method.starts_with("files.put.") {
        let response = web
            .core
            .request(link.raw, input.to_string(), key)
            .await
            .inspect_err(|error| host_error("request", error))?;
        if method == "pair"
            && serde_json::from_str::<Value>(&response).is_ok_and(|r| r["ok"] == true)
        {
            web.push.revoked(&web.auth, &link.host, false);
        }
        return Ok(response);
    }
    let params = input["params"]
        .as_object_mut()
        .ok_or("missing transfer parameters")?;
    params.insert("sessionId".to_owned(), json!(web.session_id));
    if method == "files.put.session" {
        // The Host can reconnect through any tab, including a different browser.
        for (remote, cleanup) in lock(&web.transfers.pending, "transfers").iter_mut() {
            if cleanup.host == link.host {
                cleanup.send(web, remote);
            }
        }
    }
    if matches!(method.as_str(), "files.put.session" | "files.put.inspect") {
        return web
            .core
            .request(link.raw, input.to_string(), key)
            .await
            .inspect_err(|error| host_error("upload", error));
    }
    let field = if archive { "archiveId" } else { "uploadId" };
    let id = params
        .get(field)
        .and_then(Value::as_str)
        .ok_or("missing transfer id")?
        .to_owned();
    let begin = method.ends_with(".begin");
    let remote = {
        let mut jobs = lock(&web.transfers.jobs, "transfers");
        if begin {
            jobs.entry(id.clone()).or_insert_with(|| Job {
                browser: browser.id.clone(),
                peer,
                resume_by: None,
                host: link.host.clone(),
                remote: new_upload_session_id(),
                archive,
                stage: if archive {
                    Stage::StartingZip
                } else {
                    Stage::Active
                },
                name: if archive {
                    zip_name(params)
                } else {
                    String::new()
                },
            });
        }
        let job = jobs
            .get_mut(&id)
            .filter(|j| {
                j.browser == browser.id
                    && j.host == link.host
                    && j.archive == archive
                    && j.within_grace()
            })
            .ok_or("unknown transfer")?;
        if job.stage != Stage::Download {
            job.peer = peer;
            job.resume_by = None;
        }
        job.remote.clone()
    };
    params.insert(field.to_owned(), json!(remote));
    let stage = if archive { "archive" } else { "upload" };
    let response = web
        .core
        .request(link.raw, input.to_string(), key)
        .await
        .inspect_err(|error| host_error(stage, error))?;
    let mut result: Value = serde_json::from_str(&response).map_err(|_| {
        Failure::new(stage, "invalid_response").log("transfer-failed");
        "invalid transfer response"
    })?;
    let mut jobs = lock(&web.transfers.jobs, "transfers");
    let job = jobs
        .get_mut(&id)
        .filter(|j| j.remote == remote)
        .ok_or("transfer cancelled")?;
    if result["ok"] == true {
        if begin && archive {
            job.name = format!(
                "{}.zip",
                basename(result["result"]["name"].as_str().unwrap_or("archive"))
            );
            result["result"]
                .as_object_mut()
                .ok_or_else(|| {
                    Failure::new("archive", "invalid_response").log("transfer-failed");
                    "invalid ZIP response"
                })?
                .insert("archiveId".to_owned(), json!(id));
            if job.stage == Stage::StartingZip {
                job.stage = Stage::Active;
            }
            return Ok(result.to_string());
        }
        if method == "files.zip.status"
            && result["result"]["state"] == "ready"
            && job.stage == Stage::StartingZip
        {
            job.stage = Stage::Active;
        }
        if method.ends_with(".cancel") || method.ends_with(".finish") {
            jobs.remove(&id);
        }
    } else if begin && job.stage != Stage::Download {
        jobs.remove(&id);
    }
    Ok(response)
}

fn failed(stage: &'static str, reason: &'static str) -> StatusCode {
    Failure::new(stage, reason).log("transfer-failed");
    BAD_HOST
}

async fn call(
    web: &Web,
    lease: &Lease,
    method: &str,
    mut params: Value,
) -> Result<Value, &'static str> {
    if method != "files.read" {
        params["sessionId"] = json!(web.session_id);
    }
    let input = json!({"kind":"request","operationId":new_upload_session_id(),"method":method,"params":params});
    let response = web
        .core
        .request(lease.raw.clone(), input.to_string(), None)
        .await
        .map_err(|_| "disconnected")?;
    let mut result: Value = serde_json::from_str(&response).map_err(|_| "invalid_response")?;
    if result["ok"] == false {
        return Err("host_request");
    }
    if result["ok"] != true {
        return Err("invalid_response");
    }
    Ok(result["result"].take())
}

fn finish(web: &Arc<Web>, job: Job, success: bool) {
    let mut pending = lock(&web.transfers.pending, "transfers");
    let mut cleanup = Cleanup {
        host: job.host,
        archive: job.archive,
        success,
        sent_on: None,
    };
    cleanup.send(web, &job.remote);
    pending.insert(job.remote, cleanup);
}

impl Cleanup {
    fn send(&mut self, web: &Arc<Web>, id: &str) {
        let Some(lease) = web.hub.lease(web, None, &self.host) else {
            return;
        };
        if self.sent_on.as_ref() == Some(&lease.raw) {
            return;
        }
        self.sent_on = Some(lease.raw.clone());
        let (method, params) = if self.archive {
            (
                if self.success {
                    "files.zip.finish"
                } else {
                    "files.zip.cancel"
                },
                json!({"archiveId":id}),
            )
        } else {
            ("files.put.cancel", json!({"uploadId":id}))
        };
        let (web, id) = (web.clone(), id.to_owned());
        tokio::spawn(async move {
            let result = call(&web, &lease, method, params).await;
            let mut pending = lock(&web.transfers.pending, "transfers");
            if let Err(reason) = result {
                Failure::new(method, reason).log("transfer-failed");
                if reason == "disconnected" {
                    if let Some(cleanup) = pending.get_mut(&id)
                        && cleanup.sent_on.as_ref() == Some(&lease.raw)
                    {
                        cleanup.sent_on = None;
                    }
                    return;
                }
            }
            pending.remove(&id);
        });
    }
}

pub async fn upload(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    Path(id): Path<String>,
    request: Request,
) -> HttpResult<Json<Value>> {
    let offset = one(request.headers(), "x-iori-offset")?
        .and_then(|v| std::str::from_utf8(v).ok())
        .and_then(|s| s.parse::<u64>().ok())
        .ok_or(StatusCode::BAD_REQUEST)?;
    let job = web.transfers.upload(&id, &browser.id)?;
    let lease = web
        .hub
        .lease(&web, Some(&browser.id), &job.host)
        .ok_or(StatusCode::CONFLICT)?;
    let upload = async {
        // The route's body limit gives Bytes distinct 413 (size) and 400
        // (interrupted request) rejections, without exposing the read error.
        let bytes = Bytes::from_request(request, &())
            .await
            .map_err(|error| error.status())?;
        let params =
            json!({"uploadId": job.remote, "offset": offset, "data": STANDARD.encode(bytes)});
        let result = call(&web, &lease, "files.put.chunk", params)
            .await
            .map_err(|reason| failed("upload_chunk", reason))?;
        let written = result["written"]
            .as_u64()
            .ok_or_else(|| failed("upload_chunk", "invalid_response"))?;
        Ok(Json(json!({"written":written})))
    };
    tokio::select! {
        biased;
        _ = browser.ended() => Err(StatusCode::UNAUTHORIZED),
        result = upload => result,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRequest {
    host_key: String,
    #[serde(flatten)]
    source: Source,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Source {
    File {
        root: String,
        path: String,
    },
    Zip {
        #[serde(rename = "archiveId")]
        archive_id: String,
    },
}

struct Download {
    browser: String,
    host: String,
    source: Source,
    filename: String,
    expires: Instant,
}

fn basename(path: &str) -> String {
    let name = path
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim()
        .trim_end_matches('.');
    if name.is_empty() {
        return "download".to_owned();
    }
    name.replace(|c: char| c.is_control() || "<>:\"|?*".contains(c), "_")
}

// After a lost begin reply, status confirms the archive but has no name.
// Use the same suggestion as the Client, keeping only a safe basename.
fn zip_name(params: &serde_json::Map<String, Value>) -> String {
    let folder = params
        .get("path")
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())
        .or_else(|| params.get("root")?.as_str())
        .unwrap_or_default()
        .trim_end_matches(['/', '\\']);
    if folder.is_empty()
        || matches!(folder.as_bytes(), [drive, b':'] if drive.is_ascii_alphabetic())
    {
        "root.zip".to_owned()
    } else {
        format!("{}.zip", basename(folder))
    }
}

fn disposition(name: &str) -> String {
    let ascii = name.replace(|c: char| !c.is_ascii() || c == '%', "_");
    format!(
        "attachment; filename=\"{ascii}\"; filename*=UTF-8''{}",
        utf8_percent_encode(name, NON_ALPHANUMERIC)
    )
}

pub async fn prepare(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    input: Result<Json<DownloadRequest>, JsonRejection>,
) -> HttpResult<Json<Value>> {
    let Json(DownloadRequest {
        host_key,
        mut source,
    }) = input.map_err(|error| error.status())?;
    let id = auth::secret()?;
    // Serialize publication with revocation. The jobs lock also excludes a
    // racing disconnect timer until ownership has passed to HTTP.
    let mut downloads = lock(&web.transfers.downloads, "downloads");
    let filename = match &mut source {
        Source::File { path, .. } => basename(path),
        Source::Zip { archive_id } => {
            let mut jobs = lock(&web.transfers.jobs, "transfers");
            let job = jobs
                .get_mut(archive_id)
                .filter(|job| {
                    job.browser == browser.id
                        && job.host == host_key
                        && job.archive
                        && job.stage == Stage::Active
                        && job.within_grace()
                })
                .ok_or(MISSING)?;
            job.stage = Stage::Download;
            job.resume_by = None;
            *archive_id = job.remote.clone();
            std::mem::take(&mut job.name)
        }
    };
    let result = json!({"id":id,"filename":filename});
    let expires = Instant::now() + LIFETIME;
    downloads.insert(
        id.clone(),
        Download {
            browser: browser.id,
            host: host_key,
            source,
            filename,
            expires,
        },
    );
    drop(downloads);
    let weak = Arc::downgrade(&web);
    tokio::spawn(async move {
        tokio::time::sleep_until(expires).await;
        let Some(web) = weak.upgrade() else {
            return;
        };
        let expired = lock(&web.transfers.downloads, "downloads").remove(&id);
        if let Some(Download {
            source: Source::Zip { archive_id },
            ..
        }) = expired
        {
            web.transfers.retire(&web, &archive_id, false);
        }
    });
    Ok(Json(result))
}

struct Reader {
    web: Arc<Web>,
    browser: Browser,
    lease: Lease,
    source: Source,
    file_version: Option<(String, u64)>,
    offset: u64,
    eof: bool,
}

impl Drop for Reader {
    fn drop(&mut self) {
        if let Source::Zip { archive_id } = &self.source {
            self.web.transfers.retire(&self.web, archive_id, self.eof);
        }
    }
}

impl Reader {
    async fn chunk(&mut self) -> HttpResult<(Bytes, u64)> {
        let (method, params, data, size) = match &self.source {
            Source::File { root, path } => (
                "files.read",
                json!({"root":root,"path":path,"offset":self.offset,"length":READ_BYTES}),
                "bytesBase64",
                "sizeBytes",
            ),
            Source::Zip { archive_id } => (
                "files.zip.chunk",
                json!({"archiveId":archive_id,"offset":self.offset,"maxBytes":READ_BYTES}),
                "data",
                "size",
            ),
        };
        // Once headers are sent an interrupted download can no longer
        // return a 5xx. Record Host and decoding failures at the read itself.
        let stage = if self.offset == 0 {
            "download_start"
        } else {
            "download_stream"
        };
        let invalid = || failed(stage, "invalid_response");
        let result = tokio::select! {
            biased;
            _ = self.browser.ended() => return Err(StatusCode::UNAUTHORIZED),
            result = call(&self.web, &self.lease, method, params) =>
                result.map_err(|reason| failed(stage, reason))?,
        };
        let bytes = STANDARD
            .decode(result[data].as_str().ok_or_else(invalid)?)
            .map_err(|_| invalid())?;
        let size = result[size].as_u64().ok_or_else(invalid)?;
        if matches!(self.source, Source::File { .. }) {
            let revision = result["revision"].as_str().ok_or_else(invalid)?;
            let (original, length) = self
                .file_version
                .get_or_insert_with(|| (revision.to_owned(), size));
            if revision != original || size != *length {
                return Err(failed(stage, "file_changed"));
            }
        }
        let eof = result["eof"].as_bool().ok_or_else(invalid)?;
        if bytes.len() > READ_BYTES || (bytes.is_empty() && !eof) {
            return Err(invalid());
        }
        self.offset += bytes.len() as u64;
        self.eof = eof;
        Ok((bytes.into(), size))
    }
}

pub async fn download(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    Path(id): Path<String>,
) -> HttpResult<Response> {
    let (download, lease) = {
        let mut downloads = lock(&web.transfers.downloads, "downloads");
        let download = downloads.get(&id).ok_or(MISSING)?;
        if download.browser != browser.id || download.expires <= Instant::now() {
            return Err(MISSING);
        }
        let lease = web
            .hub
            .lease(&web, Some(&browser.id), &download.host)
            .ok_or(StatusCode::CONFLICT)?;
        (downloads.remove(&id).unwrap(), lease)
    };
    let mut reader = Reader {
        web,
        browser,
        lease,
        source: download.source,
        file_version: None,
        offset: 0,
        eof: false,
    };
    let (first, size) = reader.chunk().await?;
    let stream = stream::try_unfold((reader, Some(first)), |(mut reader, first)| async move {
        if reader.browser.expired() {
            return Err(io::Error::other("download interrupted"));
        }
        let bytes = if let Some(bytes) = first {
            bytes
        } else if reader.eof {
            return Ok::<_, io::Error>(None);
        } else {
            reader
                .chunk()
                .await
                .map_err(|_| io::Error::other("download interrupted"))?
                .0
        };
        Ok(Some((bytes, (reader, None))))
    });
    Response::builder()
        .header(CONTENT_TYPE, "application/octet-stream")
        .header(CONTENT_LENGTH, size)
        .header(CONTENT_DISPOSITION, disposition(&download.filename))
        .body(Body::from_stream(stream))
        .map_err(|_| failed("download_headers", "invalid_response"))
}
