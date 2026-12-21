mod browser_preview;
mod flow;
mod hub;

use crate::{
    auth::Browser,
    diagnostics::{Failure, host_error, lock},
    http::{PROTOCOL, VERSION, Web},
    push::Presence,
    transfer,
};
use axum::{
    body::Bytes,
    extract::{
        Extension, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::Response,
};
use browser_preview::Preview;
use flow::Flow;
use futures_util::{SinkExt, StreamExt, stream::FuturesUnordered};
pub use hub::{Hub, Lease, Link};
use iori_client_core::{EventSink, HostInfo, RelaySettings, next_native_id, next_native_sequence};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
};
use tokio::{
    sync::mpsc,
    time::{Duration, Instant, interval_at},
};

type Sender = mpsc::UnboundedSender<String>;

pub async fn upgrade(
    State(web): State<Arc<Web>>,
    Extension(browser): Extension<Browser>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.on_upgrade(move |socket| run(web, browser, socket))
}

#[derive(Deserialize)]
#[serde(tag = "command", content = "args", rename_all_fields = "camelCase")]
enum Command {
    #[serde(rename = "native_web_presence")]
    Presence(Presence),
    #[serde(rename = "native_initial_state")]
    Initial {
        #[serde(default)]
        language: String,
        #[serde(default)]
        mobile: bool,
    },
    #[serde(rename = "native_save_host")]
    SaveHost {
        host: HostInfo,
        #[serde(default)]
        select: bool,
    },
    #[serde(rename = "native_load_view")]
    LoadView { scope: String },
    #[serde(rename = "native_save_view")]
    SaveView { scope: String, value: Value },
    #[serde(rename = "native_load_workspace_layout")]
    LoadLayout { scope_key: String },
    #[serde(rename = "native_save_workspace_layout")]
    SaveLayout { scope_key: String, layout: Value },
    #[serde(rename = "native_load_client_preferences")]
    LoadPreferences {},
    #[serde(rename = "native_save_client_preferences")]
    SavePreferences { preferences: Value },
    #[serde(rename = "native_connect")]
    Connect {
        public_key: String,
        addresses: Vec<String>,
        relay: Option<RelaySettings>,
    },
    #[serde(rename = "native_request")]
    Request {
        connection_id: String,
        json: String,
        cancel_key: Option<String>,
    },
    #[serde(rename = "native_subscribe")]
    Subscribe {
        connection_id: String,
        json: String,
        cancel_key: Option<String>,
    },
    #[serde(rename = "native_cancel_stream")]
    Cancel { stream_id: String },
    #[serde(rename = "native_disconnect")]
    Disconnect { connection_id: String },
    #[serde(rename = "browserPreviewOpen")]
    PreviewOpen {
        connection_id: String,
        stream_id: u32,
        request: Value,
    },
    #[serde(rename = "browserPreviewSend")]
    PreviewSend { stream_id: u32, message: Value },
    #[serde(rename = "browserPreviewClose")]
    PreviewClose { stream_id: u32 },
    #[serde(rename = "native_terminal_open")]
    Open {
        connection_id: String,
        stream_id: String,
        json: String,
    },
    #[serde(rename = "native_terminal_write")]
    Write { stream_id: String, json: String },
    #[serde(rename = "native_terminal_acknowledge")]
    Acknowledge {
        stream_id: String,
        sequence: Option<u64>,
    },
    #[serde(rename = "native_terminal_detach")]
    Detach { stream_id: String },
}

struct Resource {
    logical: String,
    kind: ResourceKind,
}

enum ResourceKind {
    Subscription,
    Terminal,
    Preview(Box<Preview>),
}

struct Peer {
    web: Arc<Web>,
    id: u64,
    browser: Browser,
    tx: Sender,
    resources: Mutex<HashMap<String, Resource>>,
    flow: Mutex<Flow>,
    preview_ready: Arc<tokio::sync::Notify>,
}

#[derive(Clone)]
struct Events {
    peer: Weak<Peer>,
    connection: String,
    stream: String,
}

impl EventSink for Events {
    fn emit<T: Serialize + Clone>(&self, name: &'static str, payload: T) -> Result<(), String> {
        let peer = self.peer.upgrade().ok_or("socket closed")?;
        let mut payload = serde_json::to_value(payload).map_err(|_| {
            Failure::new("stream", "invalid_event").log("socket-failed");
            "invalid stream event"
        })?;
        payload["connectionId"] = json!(self.connection);
        let terminal = payload.get("streamId").is_some();
        payload[if terminal {
            "streamId"
        } else {
            "subscriptionId"
        }] = json!(self.stream);
        if name == "native://terminal-frame" {
            let data = payload["json"].as_str().ok_or_else(|| {
                Failure::new("terminal_frame", "invalid_event").log("socket-failed");
                "invalid frame"
            })?;
            let snapshot =
                serde_json::from_str::<Frame>(data).is_ok_and(|f| f.kind == "terminal.snapshot");
            let ready = {
                let mut flow = lock(&peer.flow, "terminal_flow");
                if !lock(&peer.resources, "streams").contains_key(&peer.key(&self.stream)) {
                    return Err("Terminal closed".to_owned());
                }
                payload["sequence"] = json!(flow.next(&self.stream));
                let message = json!({"event":name,"payload":payload}).to_string();
                flow.queue(&self.stream, message, snapshot, &peer.tx)
            };
            if !ready.is_empty() {
                tokio::spawn(async move {
                    peer.advance(ready).await;
                });
            }
            return Ok(());
        } else if name == "native://subscription-ended" {
            if lock(&peer.resources, "streams")
                .remove(&peer.key(&self.stream))
                .is_some()
                && !peer.tx.is_closed()
                && payload["reason"].is_string()
            {
                Failure::new("subscription", "stream_error").log("socket-failed");
            }
        } else if name == "native://terminal-ended"
            && !peer.tx.is_closed()
            && payload["reason"].is_string()
            && lock(&peer.resources, "streams").contains_key(&peer.key(&self.stream))
        {
            Failure::new("terminal", "stream_error").log("socket-failed");
        }
        peer.tx
            .send(json!({"event":name,"payload":payload}).to_string())
            .map_err(|_| "socket closed")?;
        Ok(())
    }
}

#[derive(Deserialize)]
struct Frame {
    kind: String,
}

impl Peer {
    fn key(&self, id: &str) -> String {
        format!("{}/{id}", self.id)
    }

    fn track(&self, id: &str, logical: &str, kind: ResourceKind) -> Result<String, String> {
        let key = match &kind {
            ResourceKind::Preview(_) => format!("preview/{id}"),
            _ => self.key(id),
        };
        let mut resources = lock(&self.resources, "streams");
        if resources.contains_key(&key) {
            return Err("stream already open".to_owned());
        }
        resources.insert(
            key.clone(),
            Resource {
                logical: logical.to_owned(),
                kind,
            },
        );
        Ok(key)
    }

    async fn advance(&self, mut ids: Vec<String>) {
        ids.extend(lock(&self.flow, "terminal_flow").flush(&self.tx));
        for id in ids {
            if let Err(error) = self.web.core.terminal_acknowledge(self.key(&id)).await {
                host_error("terminal_acknowledge", &error);
            }
        }
    }

    async fn detach(&self, id: &str) -> Result<(), String> {
        let key = self.key(id);
        self.web
            .core
            .terminal_detach(key.clone())
            .await
            .inspect_err(|error| host_error("terminal_detach", error))?;
        lock(&self.resources, "streams").remove(&key);
        let resume = lock(&self.flow, "terminal_flow").detach(id);
        self.advance(resume).await;
        Ok(())
    }

    async fn cleanup(&self, logical: Option<&str>) {
        // Release previews before any asynchronous Terminal cleanup. A tab
        // may share its Host connection with another tab or a download.
        let streams: Vec<_> = {
            let mut resources = lock(&self.resources, "streams");
            resources.retain(|_, stream| {
                if logical.is_none_or(|id| stream.logical == id)
                    && let ResourceKind::Preview(preview) = &stream.kind
                {
                    self.stop_preview(preview);
                    return false;
                }
                true
            });
            resources
                .iter()
                .filter(|(_, stream)| logical.is_none_or(|id| stream.logical == id))
                .map(|(key, stream)| (key.clone(), matches!(stream.kind, ResourceKind::Terminal)))
                .collect()
        };
        for (key, terminal) in streams {
            if terminal {
                if let Some((_, id)) = key.split_once('/') {
                    let _ = self.detach(id).await;
                }
            } else {
                if let Err(error) = self.web.core.cancel_stream(key.clone()).await {
                    host_error("cancel_stream", &error);
                }
                lock(&self.resources, "streams").remove(&key);
            }
        }
        self.web.hub.leave(self, logical);
    }

    fn scope(&self, name: &str) -> String {
        format!("browser/{}/{name}", self.browser.id)
    }
    async fn load(&self, name: &str) -> Result<Value, String> {
        Ok(self
            .web
            .core
            .load_view(&self.scope(name), &self.web.store)
            .await
            .inspect_err(|_| Failure::new("load_view", "database").log("socket-failed"))?
            .unwrap_or(Value::Null))
    }
    async fn save(&self, name: &str, value: Value) -> Result<(), String> {
        self.web
            .core
            .save_view(&self.scope(name), value, &self.web.store)
            .await
            .inspect_err(|_| Failure::new("save_view", "database").log("socket-failed"))
    }

    // A browser can have multiple sockets. Keep the read and write together
    // across those sockets, including when Web Locks are unavailable over HTTP.
    async fn save_settings(&self, name: &str, mut value: Value) -> Result<(), String> {
        static WRITER: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        #[derive(Deserialize)]
        struct Change {
            path: Vec<String>,
            value: Option<Value>,
        }
        let _writer = WRITER.lock().await;
        let Some(changes) = value.get_mut("changes") else {
            // Older clients send the entire document.
            return self.save(name, value).await;
        };
        let changes: Vec<Change> =
            serde_json::from_value(changes.take()).map_err(|_| "invalid settings change")?;
        let mut saved = self.load(name).await?;
        for change in changes {
            let Some((field, parents)) = change.path.split_last() else {
                return Err("invalid settings change".into());
            };
            // The deepest field is terminalInput.terminals[host][terminal].draft.
            if parents.len() > 4 {
                return Err("invalid settings change".into());
            }
            let mut target = &mut saved;
            for key in parents {
                if !target.is_object() {
                    *target = json!({});
                }
                target = &mut target[key];
            }
            if let Some(value) = change.value {
                if !target.is_object() {
                    *target = json!({});
                }
                target[field] = value;
            } else if let Some(map) = target.as_object_mut() {
                map.remove(field);
            }
        }
        if name == "preferences"
            && let Some(input) = saved
                .get_mut("terminalInput")
                .and_then(Value::as_object_mut)
        {
            input.entry("desktopWidth").or_insert(json!(false));
        }
        self.save(name, saved).await
    }

    async fn invoke(self: &Arc<Self>, command: Command) -> Result<Value, String> {
        let core = &self.web.core;
        match command {
            Command::Presence(presence) => {
                self.web
                    .push
                    .presence(self.id, &self.browser.id, Some(presence));
            }
            Command::Initial { language, mobile } => {
                let hosts = core
                    .hosts()
                    .await
                    .inspect_err(|_| Failure::new("load_hosts", "database").log("socket-failed"))?;
                return Ok(json!({
                    "publicKey": core.public_key(),
                    "deviceName": "iori-web",
                    "language": language,
                    "mobile": mobile,
                    "canScanQr": false,
                    "canPortForward": false,
                    "canSetupHost": false,
                    "canCloseToExit": false,
                    "canPopout": false,
                    "uploadSessionId": self.web.session_id,
                    "hosts": hosts,
                    "activeHostKey": self.load("activeHostKey").await?,
                }));
            }
            Command::SaveHost { mut host, select } => {
                host.metadata.ssh_destination = None;
                let key = host.metadata.public_key.clone();
                core.save_host(host, false, &self.web.store)
                    .await
                    .inspect_err(|_| Failure::new("save_host", "database").log("socket-failed"))?;
                self.web.push.refresh();
                if select {
                    self.save("activeHostKey", json!(key)).await?;
                }
            }
            Command::LoadView { scope } => return self.load(&format!("view:{scope}")).await,
            Command::SaveView { scope, value } => {
                let name = format!("view:{scope}");
                if scope.starts_with("teams:") && scope.ends_with(":drafts") {
                    self.save_settings(&name, value).await?;
                } else {
                    self.save(&name, value).await?;
                }
                if scope == "forgotten-hosts" {
                    self.web.push.refresh();
                }
            }
            Command::LoadLayout { scope_key } => {
                return self.load(&format!("workspace:{scope_key}")).await;
            }
            Command::SaveLayout { scope_key, layout } => {
                self.save(&format!("workspace:{scope_key}"), layout).await?
            }
            Command::LoadPreferences {} => return self.load("preferences").await,
            Command::SavePreferences { preferences } => {
                self.save_settings("preferences", preferences).await?
            }
            Command::Connect {
                public_key,
                addresses,
                relay,
            } => {
                return self
                    .web
                    .hub
                    .connect(self, public_key.to_ascii_lowercase(), addresses, relay)
                    .await;
            }
            Command::Request {
                connection_id,
                json,
                cancel_key,
            } => {
                let link = self.web.hub.link(self.id, &connection_id)?;
                let key = cancel_key
                    .map(|id| self.track(&id, &connection_id, ResourceKind::Subscription))
                    .transpose()?;
                let result =
                    transfer::request(&self.web, &self.browser, self.id, link, &json, key.clone())
                        .await;
                if let Some(key) = key {
                    lock(&self.resources, "streams").remove(&key);
                }
                return result.map(Value::String);
            }
            Command::Subscribe {
                connection_id,
                json,
                cancel_key,
            } => {
                let link = self.web.hub.link(self.id, &connection_id)?;
                let input: Value =
                    serde_json::from_str(&json).map_err(|_| "invalid subscription")?;
                if input["kind"] != "subscribe"
                    || !matches!(input["method"].as_str(), Some("reading.watch" | "events"))
                {
                    return Err("invalid subscription".to_owned());
                }
                let id = cancel_key.unwrap_or_else(|| next_native_id("subscription"));
                let key = self.track(&id, &connection_id, ResourceKind::Subscription)?;
                let events = Events {
                    peer: Arc::downgrade(self),
                    connection: connection_id,
                    stream: id.clone(),
                };
                if let Err(error) = core
                    .subscribe(link.raw, input.to_string(), Some(key.clone()), events)
                    .await
                {
                    host_error("subscribe", &error);
                    lock(&self.resources, "streams").remove(&key);
                    return Err(error);
                }
                return Ok(json!({"subscriptionId":id}));
            }
            Command::Cancel { stream_id } => core
                .cancel_stream(self.key(&stream_id))
                .await
                .inspect_err(|error| host_error("cancel_stream", error))?,
            Command::Disconnect { connection_id } => self.cleanup(Some(&connection_id)).await,
            Command::PreviewOpen {
                connection_id,
                stream_id,
                request,
            } => {
                return self.open_preview(connection_id, stream_id, request).await;
            }
            Command::PreviewSend { stream_id, message } => {
                let stream = self.preview_stream(stream_id)?;
                core.send_browser_preview_message(&stream, message).await?;
            }
            Command::PreviewClose { stream_id } => self.close_preview(stream_id),
            Command::Open {
                connection_id,
                stream_id,
                json,
            } => {
                let link = self.web.hub.link(self.id, &connection_id)?;
                let input: Value = serde_json::from_str(&json).map_err(|_| "invalid Terminal")?;
                if input["kind"] != "terminal" || input["action"] != "open" {
                    return Err("invalid Terminal".to_owned());
                }
                let key = self.track(&stream_id, &connection_id, ResourceKind::Terminal)?;
                let events = Events {
                    peer: Arc::downgrade(self),
                    connection: connection_id,
                    stream: stream_id.clone(),
                };
                if let Err(error) = core
                    .terminal_open(link.raw, key, input.to_string(), events)
                    .await
                {
                    host_error("terminal_open", &error);
                    self.detach(&stream_id).await?;
                    return Err(error);
                }
            }
            Command::Write { stream_id, json } => core
                .terminal_write(self.key(&stream_id), json)
                .await
                .inspect_err(|error| host_error("terminal_write", error))?,
            Command::Acknowledge {
                stream_id,
                sequence,
            } => {
                let resume = lock(&self.flow, "terminal_flow").applied(&stream_id, sequence);
                self.advance(resume).await;
            }
            Command::Detach { stream_id } => self.detach(&stream_id).await?,
        }
        Ok(Value::Null)
    }

    async fn respond(self: &Arc<Self>, input: Value) {
        let Some(id) = input["id"].as_u64() else {
            return;
        };
        let reply = match serde_json::from_value::<Command>(input) {
            Ok(command) => match self.invoke(command).await {
                Ok(result) => json!({"id":id,"result":result}),
                Err(_) => json!({"id":id,"error":"Web bridge request failed"}),
            },
            Err(_) => json!({"id":id,"error":"Unsupported command or invalid arguments"}),
        };
        let _ = self.tx.send(reply.to_string());
    }
}

async fn next_outgoing(
    rx: &mut mpsc::UnboundedReceiver<String>,
    ping: &mut tokio::time::Interval,
    preview: impl Future<Output = Message>,
) -> Option<Message> {
    tokio::select! {
        biased;
        text = rx.recv() => text.map(|text| Message::Text(text.into())),
        _ = ping.tick() => Some(Message::Ping(Bytes::new())),
        message = preview => Some(message),
    }
}

async fn run(web: Arc<Web>, browser: Browser, socket: WebSocket) {
    let (tx, mut rx) = mpsc::unbounded_channel();
    let peer = Arc::new(Peer {
        web,
        browser,
        tx,
        id: next_native_sequence(),
        resources: Mutex::default(),
        flow: Mutex::default(),
        preview_ready: Arc::default(),
    });
    let (mut sink, mut source) = socket.split();
    let _ = peer
        .tx
        .send(json!({"type":"hello","version":*VERSION,"protocolVersion":PROTOCOL}).to_string());
    let write = async {
        // Keep idle WebSockets open through reverse proxies.
        let period = Duration::from_secs(30);
        let mut ping = interval_at(Instant::now() + period, period);
        while let Some(message) = next_outgoing(&mut rx, &mut ping, peer.next_preview()).await {
            if sink.send(message).await.is_err() {
                break;
            }
        }
    };
    let read = async {
        let mut calls = FuturesUnordered::new();
        loop {
            tokio::select! {
                Some(_) = calls.next(), if !calls.is_empty() => (),
                message = source.next() => match message {
                    Some(Ok(Message::Text(text))) => {
                        let Ok(value) = serde_json::from_str::<Value>(&text) else { break; };
                        if value["type"] == "ping" {
                            let _ = peer.tx.send(json!({"type":"pong","id":value["id"]}).to_string());
                        } else if matches!(value["command"].as_str(), Some("native_save_client_preferences" | "native_save_view")) {
                            // A pagehide write can be followed immediately by the close frame.
                            // Process it in receive order before accepting that close.
                            peer.respond(value).await;
                        } else {
                            calls.push(peer.respond(value));
                        }
                    }
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => (),
                    _ => break,
                }
            }
        }
    };
    tokio::select! {
        biased;
        _ = peer.browser.ended() => (),
        _ = read => (),
        _ = write => (),
    }
    drop(source);
    drop(sink);
    peer.web.push.presence(peer.id, &peer.browser.id, None);
    peer.web.transfers.disconnected(&peer.web, peer.id);
    peer.cleanup(None).await;
}
