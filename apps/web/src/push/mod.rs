mod delivery;
mod monitor;
mod notification;

use crate::{
    auth::{Auth, Browser},
    diagnostics::{Failure, Incident, lock},
    http::Web,
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Extension, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use delivery::Delivery;
use sad_web_push::SubscriptionInfo;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    io,
    sync::{Arc, Mutex},
};
use tokio::sync::watch;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    En,
    Ja,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    language: Language,
    waiting: bool,
    done: bool,
    repeated_output: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            language: Language::En,
            waiting: true,
            done: true,
            repeated_output: false,
        }
    }
}

// Missing fields keep their saved values. A present field must have the
// declared type, so an explicit null is never interpreted as "unchanged".
fn present<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    input: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(input).map(Some)
}

#[derive(Default, Deserialize, PartialEq)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct SettingsPatch {
    #[serde(deserialize_with = "present")]
    language: Option<Language>,
    #[serde(deserialize_with = "present")]
    waiting: Option<bool>,
    #[serde(deserialize_with = "present")]
    done: Option<bool>,
    #[serde(deserialize_with = "present")]
    repeated_output: Option<bool>,
}

impl SettingsPatch {
    pub fn apply(&self, current: Settings) -> Settings {
        Settings {
            language: self.language.unwrap_or(current.language),
            waiting: self.waiting.unwrap_or(current.waiting),
            done: self.done.unwrap_or(current.done),
            repeated_output: self.repeated_output.unwrap_or(current.repeated_output),
        }
    }
}

#[derive(Clone, PartialEq)]
pub struct Subscriber {
    pub id: i64,
    pub browser: String,
    pub subscription: SubscriptionInfo,
    pub settings: Settings,
    pub expires: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    visible: bool,
    host_key: Option<String>,
    terminal_id: Option<String>,
    team_id: Option<String>,
}

impl Presence {
    fn shows(&self, target: &notification::Target) -> bool {
        self.host_key.as_ref() == Some(&target.host_key)
            && match &target.team_id {
                Some(id) => self.team_id.as_ref() == Some(id),
                None => self.terminal_id.as_ref() == Some(&target.terminal_id),
            }
    }
}

#[derive(Default)]
struct PendingRevocation {
    revoked: bool,
    failures: Incident,
}

pub struct Push {
    revocations: Mutex<HashMap<String, PendingRevocation>>,
    refresh_failures: Mutex<Incident>,
    delivery: Delivery,
    visible: Mutex<HashMap<u64, (String, Presence)>>,
    refresh: watch::Sender<()>,
}

impl Push {
    #[cfg(test)]
    pub fn mock_endpoint(&self, addr: std::net::SocketAddr) {
        self.delivery.mock.set(addr).unwrap();
    }

    pub fn new(auth: &Auth) -> io::Result<(Self, watch::Receiver<()>)> {
        let (refresh, rx) = watch::channel(());
        Ok((
            Self {
                delivery: Delivery::new(auth)?,
                revocations: Mutex::default(),
                refresh_failures: Mutex::default(),
                visible: Mutex::default(),
                refresh,
            },
            rx,
        ))
    }

    pub fn start(web: &Arc<Web>, rx: watch::Receiver<()>) {
        tokio::spawn(monitor::supervise(Arc::downgrade(web), rx));
    }

    pub fn refresh(&self) {
        if self.refresh.send(()).is_err() {
            lock(&self.refresh_failures, "refresh")
                .failed(Failure::new("refresh", "channel_closed"));
        }
    }

    // Serialize retries with a new pairing so an old failed write can never
    // undo the latest successful change.
    pub fn revoked(&self, auth: &Auth, host: &str, revoked: bool) {
        let mut changes = lock(&self.revocations, "revocations");
        match auth.set_push_revoked(host, revoked) {
            Ok(()) => {
                if let Some(mut change) = changes.remove(host) {
                    change.failures.recovered();
                }
            }
            Err(error) => {
                let change = changes.entry(host.to_owned()).or_default();
                change.revoked = revoked;
                change.failures.failed(error);
            }
        }
        self.refresh();
    }

    fn retry_revocations(&self, auth: &Auth) -> bool {
        let mut changes = lock(&self.revocations, "revocations");
        changes.retain(
            |host, change| match auth.set_push_revoked(host, change.revoked) {
                Ok(()) => {
                    change.failures.recovered();
                    false
                }
                Err(error) => {
                    change.failures.failed(error);
                    true
                }
            },
        );
        !changes.is_empty()
    }

    // A failed write for one Host must neither undo a successful pairing
    // nor prevent another Host's subscriptions from being refreshed.
    fn revoked_hosts(&self, auth: &Auth) -> Result<HashSet<String>, Failure> {
        let changes = lock(&self.revocations, "revocations");
        let mut revoked = auth.revoked_push_hosts()?;
        for (host, change) in changes.iter() {
            if change.revoked {
                revoked.insert(host.clone());
            } else {
                revoked.remove(host);
            }
        }
        Ok(revoked)
    }

    pub fn presence(&self, tab: u64, browser: &str, presence: Option<Presence>) {
        let mut tabs = lock(&self.visible, "presence");
        if let Some(presence) = presence.filter(|p| p.visible) {
            self.delivery.cancel(browser, |n| presence.shows(&n.target));
            tabs.insert(tab, (browser.to_owned(), presence));
        } else {
            tabs.remove(&tab);
        }
    }

    fn displayed(&self, browser: &str, target: &notification::Target) -> bool {
        lock(&self.visible, "presence")
            .values()
            .any(|(owner, p)| owner == browser && p.shows(target))
    }
}

pub enum Change {
    Read,
    Subscribe(SubscriptionInfo, SettingsPatch),
    Settings(SettingsPatch),
    Unsubscribe,
}

#[derive(Deserialize)]
struct Subscribe {
    subscription: SubscriptionInfo,
    #[serde(default)]
    settings: SettingsPatch,
}

type Input<T> = Result<Json<T>, JsonRejection>;
type Response = Result<Json<Value>, StatusCode>;

fn input_error(error: JsonRejection) -> StatusCode {
    match error.status() {
        StatusCode::UNPROCESSABLE_ENTITY => StatusCode::BAD_REQUEST,
        status => status,
    }
}

fn configure(web: &Web, browser: &Browser, change: Change) -> Response {
    let refresh = !matches!(change, Change::Read);
    let (settings, hash) = web.auth.configure_push(browser, change)?;
    if refresh {
        web.push.delivery.cancel(&browser.id, |n| {
            hash.is_none() || !n.stamp.enabled(settings)
        });
        web.push.refresh();
    }
    Ok(Json(json!({
        "vapidPublicKey": web.push.delivery.public_key,
        "enabled":hash.is_some(),
        "endpointHash":hash,
        "settings":settings,
    })))
}

async fn config(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    _: Bytes,
) -> Response {
    configure(&web, &browser, Change::Read)
}

async fn subscribe(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    input: Input<Subscribe>,
) -> Response {
    let Json(Subscribe {
        subscription,
        settings,
    }) = input.map_err(input_error)?;
    if !delivery::valid(&subscription) {
        return Err(StatusCode::BAD_REQUEST);
    }
    configure(&web, &browser, Change::Subscribe(subscription, settings))
}

async fn settings(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    input: Input<SettingsPatch>,
) -> Response {
    let Json(settings) = input.map_err(input_error)?;
    if settings == SettingsPatch::default() {
        return Err(StatusCode::BAD_REQUEST);
    }
    configure(&web, &browser, Change::Settings(settings))
}

async fn unsubscribe(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    input: Input<Value>,
) -> Response {
    if input.map_err(|e| e.status())?.0 != json!({}) {
        return Err(StatusCode::BAD_REQUEST);
    }
    configure(&web, &browser, Change::Unsubscribe)
}

pub fn routes() -> Router<Arc<Web>> {
    Router::new()
        .route("/api/push/config", get(config))
        .route("/api/push/subscribe", post(subscribe))
        .route("/api/push/settings", post(settings))
        .route("/api/push/unsubscribe", post(unsubscribe))
        .layer(DefaultBodyLimit::max(8 * 1024))
}
