use crate::{
    assets,
    auth::{self, Auth, Browser, SESSION_SECONDS},
    diagnostics::{Failure, io_stage},
    push::{self, Push},
    socket::{self, Hub},
    storage::{self, FileStore, KeyStore},
    transfer::{self, Transfers},
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Extension, Path, Request, State, rejection::JsonRejection},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header::*},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use iori_client_core::{ClientCore, new_upload_session_id};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs, io,
    path::Path as FsPath,
    sync::{Arc, LazyLock},
};
use url::Url;

pub const PROTOCOL: u32 = 1;
pub static VERSION: LazyLock<String> = LazyLock::new(|| {
    serde_json::from_str::<Value>(include_str!("../../../release-version.json")).unwrap()["version"]
        .as_str()
        .unwrap()
        .to_owned()
});

pub struct Site {
    pub origin: String,
    authority: String,
    pub secure: bool,
    csp: HeaderValue,
}

impl Site {
    pub fn parse(input: &str) -> io::Result<Self> {
        let invalid = || {
            Failure::new("config", "invalid_public_url").advice(
                "expected --public-url http://HOST[:PORT] or https://HOST[:PORT] without credentials, path, query or fragment",
            )
        };
        let input = input.strip_suffix('/').unwrap_or(input);
        let (_, authority) = input.split_once("://").ok_or_else(invalid)?;
        if authority.contains(['/', '\\', '@', '?', '#'])
            || authority.ends_with(':')
            || input.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return Err(invalid());
        }
        let url = Url::parse(input).map_err(|_| invalid())?;
        if !matches!(url.scheme(), "http" | "https") || !url.has_host() {
            return Err(invalid());
        }
        let secure = url.scheme() == "https";
        let origin = url.origin().ascii_serialization();
        let authority = origin.split_once("://").ok_or_else(invalid)?.1.to_owned();
        let ws = if secure { "wss" } else { "ws" };
        let csp = HeaderValue::from_str(&format!(
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
             connect-src 'self' {ws}://{authority}; img-src 'self' data: blob:; font-src 'self' data:; \
             worker-src 'self'; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'; \
             object-src 'none'; form-action 'self'"
        )).map_err(|_|invalid())?;
        Ok(Self {
            origin,
            authority,
            secure,
            csp,
        })
    }

    fn cookie(&self) -> &'static str {
        if self.secure {
            "__Host-iori_session"
        } else {
            "iori_session"
        }
    }

    fn check(&self, request: &Request) -> Result<(), StatusCode> {
        let headers = request.headers();
        let path = request.uri().path();
        let read = matches!(*request.method(), Method::GET | Method::HEAD);
        match one(headers, ORIGIN)? {
            Some(origin) if origin == self.origin.as_bytes() => (),
            None if read && path != "/ws" => (),
            _ => return Err(StatusCode::FORBIDDEN),
        }
        if (read || path.starts_with("/api/push/"))
            && path.starts_with("/api/")
            && one(headers, "sec-fetch-site")?.is_some_and(|v| v != b"same-origin")
        {
            return Err(StatusCode::FORBIDDEN);
        }
        if request.method() == Method::POST && one(headers, "x-iori-request")? != Some(b"1") {
            return Err(StatusCode::FORBIDDEN);
        }
        if matches!(path, "/api/updates/apply" | "/api/updates/channel")
            && !self.secure
            && !Url::parse(&self.origin).is_ok_and(|url| {
                matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
            })
        {
            return Err(StatusCode::FORBIDDEN);
        }
        Ok(())
    }
}

pub fn one(headers: &HeaderMap, name: impl AsHeaderName) -> Result<Option<&[u8]>, StatusCode> {
    let mut values = headers.get_all(name).iter();
    let value = values.next().map(HeaderValue::as_bytes);
    if values.next().is_some() {
        return Err(StatusCode::BAD_REQUEST);
    }
    Ok(value)
}

pub struct Asset {
    plain: Bytes,
    gzip: Option<Bytes>,
}

pub type Assets = HashMap<String, Asset>;

pub fn assets(dir: Option<&FsPath>) -> io::Result<Assets> {
    if let Some(root) = dir {
        return assets::files(root)
            .map_err(|error| {
                if let Some(hint) = error
                    .get_ref()
                    .and_then(|e| e.downcast_ref::<assets::InvalidAssets>())
                {
                    Failure::new("assets", "invalid_assets").advice(hint.0)
                } else {
                    io_stage("assets")(error)
                }
            })?
            .into_iter()
            .map(|(name, path)| {
                let plain = Bytes::from(fs::read(path).map_err(io_stage("assets"))?);
                let gzip = assets::gzip(&name, &plain)
                    .map_err(io_stage("assets"))?
                    .map(Bytes::from);
                Ok((name, Asset { plain, gzip }))
            })
            .collect();
    }
    #[cfg(feature = "embed-web")]
    {
        let entries = include!(concat!(env!("OUT_DIR"), "/assets.rs"));
        Ok(entries.into_iter().collect())
    }
    #[cfg(not(feature = "embed-web"))]
    Err(Failure::new("assets", "missing_assets")
        .advice("specify --static-dir DIR or build iori-web with --features embed-web"))
}

pub struct Web {
    pub data_dir: std::path::PathBuf,
    pub site: Site,
    pub boot_id: String,
    assets: Assets,
    pub auth: Auth,
    pub push: Push,
    pub core: Arc<ClientCore>,
    pub store: FileStore,
    pub hub: Hub,
    pub transfers: Transfers,
    pub session_id: String,
}

impl Web {
    pub async fn open(dir: &FsPath, site: Site, assets: Assets) -> io::Result<Arc<Self>> {
        let store = FileStore;
        let key = store.device_key(dir).map_err(io_stage("device_key"))?;
        let core = Arc::new(ClientCore::new(key, storage::registrations(dir)?, &store).await);
        // A damaged 32-byte Ed25519 seed is still a valid key, but identifies
        // a different device. Preserve the original identity on such failures.
        match core
            .load_view::<String>("device-public-key", &store)
            .await
            .map_err(|_| Failure::new("device_identity", "database").advice(""))?
        {
            Some(public) if public != core.public_key() => {
                return Err(Failure::new("device_identity", "key_mismatch").advice(
                    "device-key does not match this data directory; restore the original key",
                ));
            }
            None => core
                .save_view("device-public-key", json!(core.public_key()), &store)
                .await
                .map_err(|_| Failure::new("device_identity", "database").advice(""))?,
            _ => (),
        }
        let auth = Auth::open(dir)?;
        let (push, updates) = Push::new(&auth)?;
        let mut boot_id = [0; 16];
        getrandom::fill(&mut boot_id).map_err(|_| Failure::new("boot_id", "crypto").advice(""))?;
        let web = Arc::new(Self {
            data_dir: dir.to_owned(),
            site,
            boot_id: iori_client_core::encode_hex(boot_id),
            assets,
            auth,
            push,
            core,
            store,
            hub: Hub::default(),
            transfers: Transfers::default(),
            session_id: new_upload_session_id(),
        });
        Push::start(&web, updates);
        Ok(web)
    }

    pub fn revoke(self: &Arc<Self>, id: &str) -> Result<(), StatusCode> {
        self.auth.revoke(id)?;
        self.push.refresh();
        self.transfers.revoke(self, id);
        Ok(())
    }

    fn authenticate(&self, headers: &HeaderMap) -> Result<Browser, StatusCode> {
        let cookie = one(headers, COOKIE)?
            .and_then(|v| std::str::from_utf8(v).ok())
            .ok_or(StatusCode::UNAUTHORIZED)?;
        let mut tokens = cookie
            .split(';')
            .filter_map(|s| s.trim().split_once('='))
            .filter(|(key, _)| *key == self.site.cookie());
        let (_, token) = tokens.next().ok_or(StatusCode::UNAUTHORIZED)?;
        if tokens.next().is_some() {
            return Err(StatusCode::UNAUTHORIZED);
        }
        self.auth.authenticate(token)
    }

    fn authorize(&self, request: &mut Request) -> Result<(), StatusCode> {
        self.site.check(request)?;
        match request.uri().path() {
            "/api/invites/accept" => self.auth.attempt()?,
            path if path == "/ws" || path.starts_with("/api/") => {
                match self.authenticate(request.headers()) {
                    Ok(browser) => {
                        request.extensions_mut().insert(browser);
                    }
                    Err(StatusCode::UNAUTHORIZED) if path == "/api/session" => (),
                    Err(status) => return Err(status),
                }
            }
            _ => (),
        }
        Ok(())
    }

    fn session(&self, browser: Option<&Browser>) -> Json<Value> {
        Json(json!({
            "authenticated": browser.is_some(),
            "browserId": browser.map(|b| &b.id),
            "browserName": browser.map(|b| &b.name),
            "version": *VERSION,
            "bootId": self.boot_id,
            "protocolVersion": PROTOCOL,
            "secure": self.site.secure,
            "httpWarning": !self.site.secure,
        }))
    }
}

pub fn router(web: Arc<Web>) -> Router {
    Router::new()
        .merge(push::routes())
        .merge(crate::updates::routes(crate::updates::docker()))
        .route("/api/session", get(session))
        .route(
            "/api/invites/accept",
            post(accept).layer(DefaultBodyLimit::max(4096)),
        )
        .route("/api/invites", post(invite))
        .route("/api/browsers", get(browsers))
        .route("/api/browsers/{id}/revoke", post(revoke))
        .route(
            "/api/uploads/{id}",
            post(transfer::upload).layer(DefaultBodyLimit::max(transfer::CHUNK_BYTES)),
        )
        .route("/api/downloads", post(transfer::prepare))
        .route("/api/downloads/{id}", get(transfer::download))
        .route("/ws", get(socket::upgrade))
        .fallback(get(asset))
        .layer(middleware::from_fn_with_state(web.clone(), protect))
        .with_state(web)
}

async fn protect(State(web): State<Arc<Web>>, mut request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let cache = if path.starts_with("/assets/") {
        "public, max-age=31536000, immutable"
    } else if path.starts_with("/api/") || path == "/ws" {
        "no-store"
    } else {
        "no-cache"
    };
    let stage = match path {
        "/ws" => "socket",
        "/api/session" => "session",
        path if path.starts_with("/api/invites") => "invite",
        path if path.starts_with("/api/browsers") => "browser",
        path if path.starts_with("/api/push/") => "push",
        path if path.starts_with("/api/updates/") => "updates",
        path if path.starts_with("/api/uploads/") => "upload",
        path if path.starts_with("/api/downloads") => "download",
        _ => "assets",
    };
    let mut response = match one(request.headers(), HOST) {
        _ if request.headers().contains_key("tailscale-funnel-request") => {
            (StatusCode::FORBIDDEN, [("x-iori-blocked", "funnel")]).into_response()
        }
        Ok(Some(host)) if host == web.site.authority.as_bytes() => {
            match web.authorize(&mut request) {
                Ok(()) => next.run(request).await,
                Err(status) => status.into_response(),
            }
        }
        Ok(_) => (
            StatusCode::FORBIDDEN,
            "Open iori-web at the configured public URL.",
        )
            .into_response(),
        Err(status) => status.into_response(),
    };
    if response.status().is_server_error() {
        Failure {
            stage,
            reason: "server_error",
            status: Some(response.status().as_u16()),
        }
        .log("http-failed");
    }
    let headers = response.headers_mut();
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(REFERRER_POLICY, HeaderValue::from_static("same-origin"));
    headers.insert(CONTENT_SECURITY_POLICY, web.site.csp.clone());
    headers.insert(CACHE_CONTROL, HeaderValue::from_static(cache));
    response
}

fn prefers_gzip(headers: &HeaderMap) -> bool {
    let mut gzip = None;
    let mut wildcard = None;
    let mut identity = None;
    for value in headers
        .get_all(ACCEPT_ENCODING)
        .iter()
        .filter_map(|v| v.to_str().ok())
    {
        for item in value.split(',') {
            let (coding, quality) = match item.split_once(';') {
                None => (item, 1.0),
                Some((coding, params)) => {
                    let q = params
                        .split_once('=')
                        .filter(|(key, _)| key.trim().eq_ignore_ascii_case("q"))
                        .and_then(|(_, q)| q.trim().parse::<f32>().ok())
                        .filter(|q| (0.0..=1.0).contains(q))
                        .unwrap_or(0.0);
                    (coding, q)
                }
            };
            match coding.trim() {
                "*" => wildcard = Some(quality),
                name if name.eq_ignore_ascii_case("gzip") => gzip = Some(quality),
                name if name.eq_ignore_ascii_case("identity") => identity = Some(quality),
                _ => (),
            }
        }
    }
    gzip.or(wildcard)
        .is_some_and(|q| q > 0.0 && q >= identity.unwrap_or(0.0))
}

async fn asset(
    State(web): State<Arc<Web>>,
    request: Request,
) -> Result<impl IntoResponse, StatusCode> {
    let path = request
        .uri()
        .path()
        .strip_prefix('/')
        .ok_or(StatusCode::NOT_FOUND)?;
    let name = if path.is_empty() { "index.html" } else { path };
    let asset = web.assets.get(name).ok_or(StatusCode::NOT_FOUND)?;
    let mut headers = HeaderMap::new();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static(assets::content_type(name).ok_or(StatusCode::NOT_FOUND)?),
    );
    let bytes = if let Some(gzip) = &asset.gzip {
        headers.insert(VARY, HeaderValue::from_static("Accept-Encoding"));
        if prefers_gzip(request.headers()) {
            headers.insert(CONTENT_ENCODING, HeaderValue::from_static("gzip"));
            gzip
        } else {
            &asset.plain
        }
    } else {
        &asset.plain
    };
    headers.insert(CONTENT_LENGTH, HeaderValue::from(bytes.len()));
    Ok((headers, bytes.clone()))
}

async fn session(State(web): State<Arc<Web>>, browser: Option<Extension<Browser>>) -> Json<Value> {
    web.session(browser.as_deref())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Accept {
    code: String,
    device_name: String,
}

async fn accept(
    State(web): State<Arc<Web>>,
    input: Result<Json<Accept>, JsonRejection>,
) -> Result<impl IntoResponse, StatusCode> {
    let Json(input) = input.map_err(|error| error.status())?;
    let token = web
        .auth
        .accept(&input.code, &input.device_name, auth::now())?;
    let secure = if web.site.secure { "; Secure" } else { "" };
    let cookie = format!(
        "{}={token}; Path=/; HttpOnly{secure}; SameSite=Strict; Max-Age={SESSION_SECONDS}",
        web.site.cookie()
    );
    Ok((
        [(SET_COOKIE, cookie)],
        web.session(Some(&web.auth.authenticate(&token)?)),
    ))
}

async fn invite(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
) -> Result<Json<auth::Invitation>, StatusCode> {
    web.auth
        .invite(&web.site.origin, &browser.id, auth::now())
        .map(Json)
}

async fn browsers(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
) -> Result<Json<Value>, StatusCode> {
    Ok(Json(json!({"browsers":web.auth.list(&browser.id)?})))
}

async fn revoke(
    State(web): State<Arc<Web>>,
    Extension(_): Extension<Browser>,
    Path(id): Path<String>,
) -> Result<StatusCode, StatusCode> {
    web.revoke(&id)?;
    Ok(StatusCode::NO_CONTENT)
}
