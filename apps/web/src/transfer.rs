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
    time::{Duration, Instant},
};

pub const CHUNK_BYTES: usize = MAX_FRAME_BYTES / 2 / 3 * 3;
const READ_BYTES: usize = 1_048_576;
const LIFETIME: Duration = Duration::from_secs(600);
const UPLOAD_GRACE: Duration = Duration::from_secs(15);
const MISSING: StatusCode = StatusCode::NOT_FOUND;
const BAD_HOST: StatusCode = StatusCode::BAD_GATEWAY;
type HttpResult<T> = Result<T, StatusCode>;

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
    name: String,
}

#[derive(Default)]
pub struct Transfers {
    jobs: Mutex<HashMap<String, Job>>,
    downloads: Mutex<HashMap<String, Download>>,
}

impl Transfers {
    pub fn disconnected(&self, web: &Arc<Web>, peer: u64) {
        let until = Instant::now() + UPLOAD_GRACE;
        // Keep the Host connection alive even when the last tab closes.
        let mut holds = Vec::new();
        for job in lock(&self.jobs, "transfers").values_mut() {
            if !job.archive && job.peer == peer {
                job.resume_by = Some(until);
                holds.push(web.hub.lease(web, None, &job.host));
            }
        }
        if holds.is_empty() {
            return;
        }
        let web = web.clone();
        tokio::spawn(async move {
            let mut deadline = Some(until);
            while let Some(next) = deadline {
                tokio::time::sleep_until(next.into()).await;
                deadline = web.transfers.cancel_expired(&web, Some(peer));
            }
            drop(holds);
        });
    }

    fn cancel_expired(&self, web: &Arc<Web>, peer: Option<u64>) -> Option<Instant> {
        let now = Instant::now();
        let mut next = None;
        lock(&self.jobs, "transfers").retain(|_, job| {
            if let Some(until) = job.resume_by
                && peer.is_none_or(|id| id == job.peer)
            {
                if until > now {
                    next = Some(until.min(next.unwrap_or(until)));
                } else if let Some(lease) = web.hub.lease(web, None, &job.host) {
                    finish(web.clone(), lease, job.remote.clone(), false, false);
                    return false;
                }
            }
            true
        });
        next
    }

    pub fn revoke(&self, web: &Arc<Web>, browser: &str) {
        lock(&self.downloads, "downloads").retain(|_, d| d.browser != browser);
        let jobs: Vec<_> = lock(&self.jobs, "transfers")
            .extract_if(|_, job| job.browser == browser)
            .collect();
        for (_, job) in jobs {
            if let Some(lease) = web.hub.lease(web, None, &job.host) {
                finish(web.clone(), lease, job.remote, job.archive, false);
            }
        }
    }

    fn job(&self, id: &str, browser: &str, archive: bool) -> HttpResult<Job> {
        let mut jobs = lock(&self.jobs, "transfers");
        let job = jobs
            .get_mut(id)
            .filter(|j| j.browser == browser && j.archive == archive)
            .ok_or(MISSING)?;
        // A chunk can arrive over HTTP before the replacement socket's status request.
        if let Some(until) = &mut job.resume_by {
            *until = Instant::now() + UPLOAD_GRACE;
        }
        Ok(job.clone())
    }

    fn retire(&self, remote: &str) -> bool {
        lock(&self.jobs, "transfers")
            .extract_if(|_, job| job.remote == remote)
            .next()
            .is_some()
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
        // If the Host was also offline, send the cancellation when it reconnects.
        web.transfers.cancel_expired(web, None);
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
                name: String::new(),
            });
        }
        let job = jobs
            .get_mut(&id)
            .filter(|j| j.browser == browser.id && j.host == link.host && j.archive == archive)
            .ok_or("unknown transfer")?;
        job.peer = peer;
        job.resume_by = None;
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
            return Ok(result.to_string());
        }
        if method.ends_with(".cancel") || method.ends_with(".finish") {
            jobs.remove(&id);
        }
    } else if begin {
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

fn finish(web: Arc<Web>, lease: Lease, id: String, archive: bool, success: bool) {
    tokio::spawn(async move {
        let (method, params) = if archive {
            (
                if success {
                    "files.zip.finish"
                } else {
                    "files.zip.cancel"
                },
                json!({"archiveId":id}),
            )
        } else {
            ("files.put.cancel", json!({"uploadId":id}))
        };
        if let Err(reason) = call(&web, &lease, method, params).await {
            Failure::new(method, reason).log("transfer-failed");
        }
    });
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
    let job = web.transfers.job(&id, &browser.id, false)?;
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
    let filename = match &mut source {
        Source::File { path, .. } => basename(path),
        Source::Zip { archive_id } => {
            let job = web.transfers.job(archive_id, &browser.id, true)?;
            if job.host != host_key || job.name.is_empty() {
                return Err(MISSING);
            }
            *archive_id = job.remote;
            job.name
        }
    };
    let id = auth::secret()?;
    let result = json!({"id":id,"filename":filename});
    let expires = Instant::now() + LIFETIME;
    lock(&web.transfers.downloads, "downloads").insert(
        id.clone(),
        Download {
            browser: browser.id,
            host: host_key,
            source,
            filename,
            expires,
        },
    );
    let weak = Arc::downgrade(&web);
    tokio::spawn(async move {
        tokio::time::sleep_until(expires.into()).await;
        let Some(web) = weak.upgrade() else {
            return;
        };
        let expired = lock(&web.transfers.downloads, "downloads").remove(&id);
        if let Some(Download {
            host,
            source: Source::Zip { archive_id },
            ..
        }) = expired
            && web.transfers.retire(&archive_id)
            && let Some(lease) = web.hub.lease(&web, None, &host)
        {
            finish(web, lease, archive_id, true, false);
        }
    });
    Ok(Json(result))
}

struct Reader {
    web: Arc<Web>,
    browser: Browser,
    lease: Option<Lease>,
    source: Source,
    offset: u64,
    eof: bool,
}

impl Drop for Reader {
    fn drop(&mut self) {
        if let Source::Zip { archive_id } = &self.source
            && self.web.transfers.retire(archive_id)
            && let Some(lease) = self.lease.take()
        {
            finish(self.web.clone(), lease, archive_id.clone(), true, self.eof);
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
            result = call(&self.web, self.lease.as_ref().unwrap(), method, params) =>
                result.map_err(|reason| failed(stage, reason))?,
        };
        let bytes = STANDARD
            .decode(result[data].as_str().ok_or_else(invalid)?)
            .map_err(|_| invalid())?;
        let size = result[size].as_u64().ok_or_else(invalid)?;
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
        lease: Some(lease),
        source: download.source,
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
