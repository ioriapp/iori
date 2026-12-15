mod delivery;
mod monitor;
mod notification;

use crate::{
    auth::{Auth, Browser},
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
    collections::HashMap,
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

pub struct Push {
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
        let _ = self.refresh.send(());
    }

    pub fn presence(&self, tab: u64, browser: &str, presence: Option<Presence>) {
        let mut tabs = self.visible.lock().unwrap();
        if let Some(presence) = presence.filter(|p| p.visible) {
            tabs.insert(tab, (browser.to_owned(), presence));
        } else {
            tabs.remove(&tab);
        }
    }

    fn displayed(&self, browser: &str, target: &notification::Target) -> bool {
        self.visible.lock().unwrap().values().any(|(owner, p)| {
            owner == browser
                && p.host_key.as_ref() == Some(&target.host_key)
                && match &target.team_id {
                    Some(id) => p.team_id.as_ref() == Some(id),
                    None => p.terminal_id.as_ref() == Some(&target.terminal_id),
                }
        })
    }
}

pub enum Change {
    Read,
    Subscribe(SubscriptionInfo, Settings),
    Settings(Settings),
    Unsubscribe,
}

#[derive(Deserialize)]
struct Subscribe {
    subscription: SubscriptionInfo,
    settings: Settings,
}

type Input<T> = Result<Json<T>, JsonRejection>;
type Response = Result<Json<Value>, StatusCode>;

fn configure(web: &Web, browser: &Browser, change: Change) -> Response {
    let refresh = !matches!(change, Change::Read);
    let (settings, hash) = web.auth.configure_push(browser, change)?;
    if refresh {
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
    }) = input.map_err(|e| e.status())?;
    if !delivery::valid(&subscription) {
        return Err(StatusCode::BAD_REQUEST);
    }
    configure(&web, &browser, Change::Subscribe(subscription, settings))
}

async fn settings(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    input: Input<Settings>,
) -> Response {
    let Json(settings) = input.map_err(|e| e.status())?;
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
