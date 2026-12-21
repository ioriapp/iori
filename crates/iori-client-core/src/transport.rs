use crate::{ClientCore, EventSink, HostCleanup, RelaySettings, decode_hex, next_native_id};
use futures_lite::Stream;
use iori_iroh_config::{ALPN, endpoint_builder};
use iroh::{Endpoint, EndpointAddr, EndpointId, endpoint::Connection};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    net::{SocketAddr, ToSocketAddrs},
    sync::Arc,
    time::Duration,
};
use tokio::{
    sync::{Mutex, Semaphore, watch},
    task::JoinSet,
    time::sleep,
};

pub const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionResponse {
    pub connection_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionResponse {
    pub subscription_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamEvent {
    connection_id: String,
    subscription_id: String,
    json: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SubscriptionEndedEvent {
    connection_id: String,
    subscription_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DisconnectedEvent {
    connection_id: String,
    reason: String,
}

#[derive(Debug)]
pub enum FrameReadError {
    TooLarge,
    Other(String),
}

impl std::fmt::Display for FrameReadError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooLarge => write!(
                formatter,
                "received frame exceeds the {MAX_FRAME_BYTES}-byte limit"
            ),
            Self::Other(reason) => formatter.write_str(reason),
        }
    }
}

// Ordered by receipt of a changed Host setting. A relay accepts one active
// connection per endpoint identity, so every Host uses the same Client endpoint.
#[derive(Default)]
pub(super) struct RelayEndpoint {
    endpoint: Option<Endpoint>,
    pub(super) hosts: Vec<(String, RelaySettings)>,
    applied: Vec<RelaySettings>,
}

impl RelayEndpoint {
    pub(super) fn relay_for(&self, host_key: &str) -> Option<&RelaySettings> {
        self.hosts
            .iter()
            .find(|(key, _)| key == host_key)
            .map(|(_, settings)| settings)
    }

    fn configuration(
        &self,
        host_key: &str,
        relay: Option<&RelaySettings>,
        local_hosts: &[String],
    ) -> Vec<RelaySettings> {
        let changed = self.relay_for(host_key) != relay;
        let mut relays = std::collections::BTreeMap::new();
        for (key, settings) in &self.hosts {
            if (!changed || key != host_key) && !local_hosts.contains(key) {
                relays.insert(settings.url.clone(), settings.clone());
            }
        }
        if changed && let Some(settings) = relay {
            relays.insert(settings.url.clone(), settings.clone());
        }
        relays.into_values().collect()
    }
}

// Only live callers own this set. A second tab can contribute a new route
// before it waits for the caller performing the shared handshake.
#[derive(Default)]
pub(super) struct ConnectGate {
    dialing: Mutex<()>,
    addresses: watch::Sender<Vec<String>>,
}

const PROBE_INTERVAL: Duration = Duration::from_secs(2);

// Keep the primary attempt (including its normal QUIC error deadline). At most
// one additional handshake runs, so a slow path can still win. Dropping either
// Connecting releases its noq handle. No application stream is opened here.
async fn handshake(
    endpoint: &Endpoint,
    peer: &mut EndpointAddr,
    mut pending: Lookups,
) -> Result<Connection, String> {
    let primary = endpoint.connect(peer.clone(), ALPN);
    let probes = async {
        sleep(PROBE_INTERVAL).await;
        loop {
            // A stored IP can be obsolete. Include late DNS answers in retries
            // without delaying the primary handshake or repeating any lookup.
            while let Some(answer) = pending.try_join_next() {
                if let Ok(Ok(ips)) = answer {
                    peer.addrs
                        .extend(ips.into_iter().map(iroh::TransportAddr::Ip));
                }
            }
            tokio::select! {
                Ok(connection) = endpoint.connect(peer.clone(), ALPN) => break connection,
                _ = sleep(PROBE_INTERVAL) => (),
            }
        }
    };
    let connection = tokio::select! {
        result = primary => result.map_err(|error| error.to_string())?,
        connection = probes => connection,
    };
    if connection.remote_id() != peer.id {
        connection.close(0_u32.into(), b"unexpected endpoint identity");
        return Err("the Host endpoint identity did not match the invitation".to_owned());
    }
    Ok(connection)
}

struct ConnectionEntry {
    host_key: String,
    connection: Connection,
    endpoint: Endpoint,
    peer: watch::Sender<EndpointAddr>,
    probing: Mutex<()>,
}

impl ConnectionEntry {
    // A slow application response is not a transport failure. Only race a
    // fresh handshake while QUIC has not acknowledged the original stream.
    // The probe never carries a request. The existing disconnect event makes
    // all consumers acquire a new generation, with no replay of writes.
    async fn first_frame(
        &self,
        send: iroh::endpoint::SendStream,
        receive: &mut iroh::endpoint::RecvStream,
    ) -> Result<Option<String>, FrameReadError> {
        let read = read_frame(receive);
        tokio::pin!(read);
        let probe = async {
            sleep(PROBE_INTERVAL).await;
            let _guard = self.probing.lock().await;
            if self.connection.close_reason().is_some() {
                return;
            }
            let received = self.connection.stats().udp_rx.datagrams;
            let mut candidates = self.peer.subscribe();
            loop {
                let mut target = candidates.borrow_and_update().clone();
                tokio::select! {
                    result = handshake(&self.endpoint, &mut target, Lookups::new()) => {
                        if let Ok(fresh) = result {
                            fresh.close(0_u32.into(), b"probe complete");
                            if received == self.connection.stats().udp_rx.datagrams {
                                self.connection.close(0_u32.into(), b"stale connection");
                            }
                        }
                        return;
                    }
                    _ = candidates.changed() => (),
                }
            }
        };
        tokio::select! {
            biased;
            result = &mut read => return result,
            _ = send.stopped() => (),
            _ = probe => (),
        }
        read.await
    }
}

#[derive(Default)]
pub(super) struct ConnectionTable {
    by_id: HashMap<String, Arc<ConnectionEntry>>,
    by_host: HashMap<String, String>,
}

// Cancels for keys not registered yet; the WebView may cancel before the request reaches Rust.
const EARLY_CANCELS: usize = 64;

/// Stop handles of cancellable streams, keyed by the WebView's cancel key.
#[derive(Default)]
pub(super) struct StreamStops {
    stops: HashMap<String, tokio::sync::oneshot::Sender<()>>,
    early: std::collections::VecDeque<String>,
}

impl StreamStops {
    /// Registers a stream; `None` when its cancel already arrived.
    fn register(&mut self, key: &str) -> Option<tokio::sync::oneshot::Receiver<()>> {
        if let Some(index) = self.early.iter().position(|value| value == key) {
            self.early.remove(index);
            return None;
        }
        let (stop, stopped) = tokio::sync::oneshot::channel();
        self.stops.insert(key.to_owned(), stop);
        Some(stopped)
    }

    fn cancel(&mut self, key: &str) {
        if let Some(stop) = self.stops.remove(key) {
            let _ = stop.send(());
            return;
        }
        self.early.push_back(key.to_owned());
        while self.early.len() > EARLY_CANCELS {
            self.early.pop_front();
        }
    }

    fn remove(&mut self, key: &str) {
        self.stops.remove(key);
    }
}

impl ClientCore {
    pub async fn connection_for_host(&self, host_key: &str) -> Option<Connection> {
        let connections = self.connections.lock().await;
        let id = connections.by_host.get(host_key)?;
        let entry = connections.by_id.get(id)?;
        Some(entry.connection.clone())
    }

    fn connection_gate(&self, host_key: &str) -> Result<Arc<ConnectGate>, String> {
        let mut gates = self
            .connect_gates
            .lock()
            .map_err(|_| "connection state is unavailable".to_owned())?;
        let slot = gates.entry(host_key.to_owned()).or_default();
        if let Some(gate) = slot.upgrade() {
            return Ok(gate);
        }
        let gate = Arc::new(ConnectGate::default());
        *slot = Arc::downgrade(&gate);
        Ok(gate)
    }

    async fn endpoint(
        &self,
        host_key: &str,
        relay: Option<RelaySettings>,
    ) -> Result<Endpoint, String> {
        let _bind = self.bind_endpoint.lock().await;
        let local_hosts = self
            .database
            .hosts()?
            .into_iter()
            .filter(|host| host.connection_scope.as_deref() == Some("loopback"))
            .map(|host| host.public_key)
            .collect::<Vec<_>>();
        let current = self.endpoint.lock().await;
        let settings = current.configuration(host_key, relay.as_ref(), &local_hosts);
        if current.applied == settings
            && let Some(endpoint) = &current.endpoint
        {
            return Ok(endpoint.clone());
        }
        drop(current);
        let configs = settings
            .iter()
            .map(|relay| iori_iroh_config::relay_config(&relay.url, relay.token.as_deref()))
            .collect::<Result<Vec<_>, _>>()?;

        let ipv4 = SocketAddr::from(([0, 0, 0, 0], 0));
        let ipv6 = SocketAddr::from(([0u16; 8], 0));
        let builder = endpoint_builder(self.secret_key.clone(), &[ipv4, ipv6], configs.clone())
            .map_err(|error| error.to_string())?;
        let bound = match builder.bind().await {
            Ok(endpoint) => endpoint,
            Err(ipv6_error) => {
                let builder = endpoint_builder(self.secret_key.clone(), &[ipv4], configs)
                    .map_err(|error| error.to_string())?;
                builder.bind().await.map_err(|ipv4_error| {
                    format!("could not bind a network endpoint: {ipv4_error}; IPv6 attempt: {ipv6_error}")
                })?
            }
        };
        let mut current = self.endpoint.lock().await;
        let old = current.endpoint.replace(bound.clone());
        current.applied = settings;
        drop(current);
        if let Some(old) = old {
            // Draining unacknowledged packets must not hold up the new endpoint.
            tokio::spawn(async move { old.close().await });
        }
        Ok(bound)
    }

    pub async fn connect(
        self: &Arc<Self>,
        public_key: String,
        addresses: Vec<String>,
        relay: Option<RelaySettings>,
        events: impl EventSink,
        cleanup: Arc<impl HostCleanup>,
    ) -> Result<ConnectionResponse, String> {
        let gate = self.connection_gate(&public_key)?;
        let mut candidates = gate.addresses.subscribe();
        gate.addresses.send_if_modified(|current| {
            let count = current.len();
            for address in addresses {
                if !current.contains(&address) {
                    current.push(address);
                }
            }
            current.len() != count
        });
        let _gate = gate.dialing.lock().await;

        {
            let mut connections = self.connections.lock().await;
            if let Some(connection_id) = connections.by_host.get(&public_key).cloned() {
                if let Some(entry) = connections.by_id.get(&connection_id)
                    && entry.connection.close_reason().is_none()
                {
                    entry.peer.send_if_modified(|peer| {
                        let before = peer.addrs.len();
                        for address in candidates.borrow().iter() {
                            if let Ok(ip) = address.parse::<SocketAddr>() {
                                peer.addrs.insert(iroh::TransportAddr::Ip(ip));
                            }
                        }
                        before != peer.addrs.len()
                    });
                    return Ok(ConnectionResponse { connection_id });
                }
                connections.by_host.remove(&public_key);
            }
        }

        let peer_id = parse_public_key(&public_key)?;
        let mut target = EndpointAddr::from(peer_id);
        if let Some(relay) = &relay {
            target = target.with_relay_url(
                relay
                    .url
                    .parse()
                    .map_err(|_| "invalid Relay URL".to_owned())?,
            );
        }
        let (connection, peer, endpoint) = loop {
            let addresses = candidates.borrow_and_update().clone();
            let attempt = async {
                let mut peer = target.clone();
                let mut pending = Lookups::new();
                for address in
                    resolve_batch(&addresses, relay.is_some(), system_lookup, &mut pending).await?
                {
                    peer = peer.with_ip_addr(address);
                }
                let endpoint = self.endpoint(&public_key, relay.clone()).await?;
                let connection =
                    handshake(&endpoint, &mut peer, pending)
                        .await
                        .map_err(|message| {
                            let safe = match relay.as_ref().and_then(|relay| relay.token.as_deref())
                            {
                                Some(token) => message.replace(token, "[token removed]"),
                                None => message,
                            };
                            eprintln!(
                                "[connection] native_connect failed: {}",
                                safe.replace(['\r', '\n'], " ")
                            );
                            safe
                        })?;
                Ok::<_, String>((connection, peer, endpoint))
            };
            tokio::select! {
                result = attempt => break result?,
                _ = candidates.changed() => continue,
            }
        };

        let connection_id = next_native_id("connection");
        {
            let mut connections = self.connections.lock().await;
            connections
                .by_host
                .insert(public_key.clone(), connection_id.clone());
            connections.by_id.insert(
                connection_id.clone(),
                Arc::new(ConnectionEntry {
                    host_key: public_key.clone(),
                    connection: connection.clone(),
                    endpoint,
                    peer: watch::Sender::new(peer),
                    probing: Mutex::new(()),
                }),
            );
        }

        let path_connection = connection.clone();
        let path_events = events.clone();
        let path_id = connection_id.clone();
        let path_host = public_key.clone();
        tokio::spawn(async move {
            let mut paths = std::pin::pin!(path_connection.paths_stream());
            while let Some(paths) =
                std::future::poll_fn(|cx| std::pin::Pin::as_mut(&mut paths).poll_next(cx)).await
            {
                let route = paths
                    .iter()
                    .find(|path| path.is_selected())
                    .map(|path| if path.is_relay() { "relay" } else { "direct" });
                let _ = path_events.emit(
                    "native://connection-route",
                    serde_json::json!({ "hostKey": path_host, "connectionId": path_id, "route": route }),
                );
            }
        });

        let state_for_close = self.clone();
        let host_key = public_key;
        let watch_id = connection_id.clone();
        tokio::spawn(async move {
            let close_reason = connection.closed().await;
            let reason = connection_close_reason(close_reason);
            let should_notify = {
                let mut connections = state_for_close.connections.lock().await;
                let is_current = connections
                    .by_host
                    .get(&host_key)
                    .is_some_and(|current_id| current_id == &watch_id);
                if is_current {
                    connections.by_host.remove(&host_key);
                }
                // A replacement may have been installed before this task ran.
                // Notify users of the old id unless explicitly disconnected.
                connections.by_id.remove(&watch_id).is_some()
            };
            if should_notify {
                if reason == "not_registered" {
                    cleanup.stop_host(&host_key).await;
                }
                let _ = events.emit(
                    "native://disconnected",
                    DisconnectedEvent {
                        connection_id: watch_id,
                        reason,
                    },
                );
            }
        });

        Ok(ConnectionResponse { connection_id })
    }

    pub async fn request(
        &self,
        connection_id: String,
        json: String,
        cancel_key: Option<String>,
    ) -> Result<String, String> {
        let entry = self.connection_entry(&connection_id).await?;
        let connection = &entry.connection;
        // The cancel handle exists before the stream is opened, so a cancel that
        // arrives while the request is still being sent also stops it.
        let stopped = match &cancel_key {
            Some(key) => match self.stream_stops.lock().await.register(key) {
                Some(stopped) => Some(stopped),
                None => return Err("read cancelled".to_owned()),
            },
            None => None,
        };
        let exchange = async {
            let (mut send, mut receive) = connection
                .open_bi()
                .await
                .map_err(|error| FrameReadError::Other(error.to_string()))?;
            write_frame(&mut send, json.as_bytes())
                .await
                .map_err(FrameReadError::Other)?;
            send.finish()
                .map_err(|error| FrameReadError::Other(error.to_string()))?;
            entry.first_frame(send, &mut receive).await
        };
        let response = match stopped {
            Some(stopped) => {
                // Dropping the exchange drops its streams, which stops the Host's side.
                let result = tokio::select! {
                    result = exchange => result,
                    _ = stopped => Err(FrameReadError::Other("read cancelled".to_owned())),
                };
                if let Some(key) = &cancel_key {
                    self.stream_stops.lock().await.remove(key);
                }
                result
            }
            None => exchange.await,
        };
        match response {
            Ok(Some(response)) => Ok(response),
            Ok(None) => Err("the response stream ended before a frame arrived".to_owned()),
            Err(error @ FrameReadError::TooLarge) => {
                connection.close(0_u32.into(), b"frame exceeds 4 MiB limit");
                Err(error.to_string())
            }
            Err(error) => Err(error.to_string()),
        }
    }

    pub async fn subscribe(
        &self,
        connection_id: String,
        json: String,
        cancel_key: Option<String>,
        events: impl EventSink,
    ) -> Result<SubscriptionResponse, String> {
        let entry = self.connection_entry(&connection_id).await?;
        let connection = &entry.connection;
        let subscription_id = cancel_key.unwrap_or_else(|| next_native_id("subscription"));
        let Some(mut stopped) = self.stream_stops.lock().await.register(&subscription_id) else {
            return Err("subscription cancelled".to_owned());
        };
        let opened = async {
            let (mut send, receive) = connection
                .open_bi()
                .await
                .map_err(|error| error.to_string())?;
            write_frame(&mut send, json.as_bytes()).await?;
            send.finish().map_err(|error| error.to_string())?;
            Ok::<_, String>((send, receive))
        };
        let opened = tokio::select! {
            result = opened => result,
            _ = &mut stopped => Err("subscription cancelled".to_owned()),
        };
        let (send, mut receive) = match opened {
            Ok(streams) => streams,
            Err(error) => {
                self.stream_stops.lock().await.remove(&subscription_id);
                return Err(error);
            }
        };

        let stream_subscription_id = subscription_id.clone();
        let stops = self.stream_stops.clone();
        tokio::spawn(async move {
            let mut first = Some(send);
            let reason = loop {
                let frame = tokio::select! {
                    result = async {
                        match first.take() {
                            Some(send) => entry.first_frame(send, &mut receive).await,
                            None => read_frame(&mut receive).await,
                        }
                    } => result,
                    _ = &mut stopped => {
                        let _ = receive.stop(0_u32.into());
                        break None;
                    }
                };
                match frame {
                    Ok(Some(json)) => {
                        if events
                            .emit(
                                "native://stream",
                                StreamEvent {
                                    connection_id: connection_id.clone(),
                                    subscription_id: stream_subscription_id.clone(),
                                    json,
                                },
                            )
                            .is_err()
                        {
                            break Some("could not deliver a stream event".to_owned());
                        }
                    }
                    Ok(None) => break None,
                    Err(error) => {
                        if matches!(&error, FrameReadError::TooLarge) {
                            entry
                                .connection
                                .close(0_u32.into(), b"frame exceeds 4 MiB limit");
                        }
                        break Some(error.to_string());
                    }
                }
            };
            stops.lock().await.remove(&stream_subscription_id);
            let _ = events.emit(
                "native://subscription-ended",
                SubscriptionEndedEvent {
                    connection_id,
                    subscription_id: stream_subscription_id,
                    reason,
                },
            );
        });

        Ok(SubscriptionResponse { subscription_id })
    }

    pub async fn cancel_stream(&self, stream_id: String) -> Result<(), String> {
        self.stream_stops.lock().await.cancel(&stream_id);
        Ok(())
    }

    pub async fn disconnect(
        &self,
        connection_id: String,
        cleanup: &impl HostCleanup,
    ) -> Result<(), String> {
        let connection = {
            let mut connections = self.connections.lock().await;
            let Some(entry) = connections.by_id.remove(&connection_id) else {
                return Ok(());
            };
            if connections.by_host.get(&entry.host_key) == Some(&connection_id) {
                connections.by_host.remove(&entry.host_key);
            }
            entry
        };
        connection
            .connection
            .close(0_u32.into(), b"client disconnected");
        cleanup.stop_host(&connection.host_key).await;
        Ok(())
    }

    pub async fn get_connection(&self, connection_id: &str) -> Result<Connection, String> {
        Ok(self
            .connection_entry(connection_id)
            .await?
            .connection
            .clone())
    }

    async fn connection_entry(&self, connection_id: &str) -> Result<Arc<ConnectionEntry>, String> {
        self.connections
            .lock()
            .await
            .by_id
            .get(connection_id)
            .cloned()
            .ok_or_else(|| "connection is not available".to_owned())
    }
}

pub async fn write_frame(
    send: &mut iroh::endpoint::SendStream,
    bytes: &[u8],
) -> Result<(), String> {
    let frame = encode_frame(bytes)?;
    send.write_all(&frame)
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub async fn read_frame(
    receive: &mut iroh::endpoint::RecvStream,
) -> Result<Option<String>, FrameReadError> {
    read_raw_frame(receive, MAX_FRAME_BYTES)
        .await?
        .map(String::from_utf8)
        .transpose()
        .map_err(|error| FrameReadError::Other(error.to_string()))
}

pub(super) async fn read_raw_frame(
    receive: &mut iroh::endpoint::RecvStream,
    limit: usize,
) -> Result<Option<Vec<u8>>, FrameReadError> {
    let mut length = [0_u8; 4];
    match receive.read_exact(&mut length).await {
        Ok(()) => {}
        Err(iroh::endpoint::ReadExactError::FinishedEarly(0)) => return Ok(None),
        Err(error) => return Err(FrameReadError::Other(error.to_string())),
    }
    let length = u32::from_be_bytes(length) as usize;
    if length > limit {
        return Err(FrameReadError::TooLarge);
    }
    let mut bytes = vec![0_u8; length];
    receive
        .read_exact(&mut bytes)
        .await
        .map_err(|error| FrameReadError::Other(error.to_string()))?;
    Ok(Some(bytes))
}

pub async fn resolve_addresses(
    addresses: &[String],
    allow_relay: bool,
) -> Result<Vec<SocketAddr>, String> {
    resolve_addresses_with(addresses, allow_relay, system_lookup).await
}

fn system_lookup(address: &str) -> std::io::Result<Vec<SocketAddr>> {
    address.to_socket_addrs().map(Iterator::collect)
}

type Lookups = JoinSet<std::io::Result<Vec<SocketAddr>>>;

async fn resolve_addresses_with(
    addresses: &[String],
    allow_relay: bool,
    lookup: impl Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Clone + Send + 'static,
) -> Result<Vec<SocketAddr>, String> {
    resolve_batch(addresses, allow_relay, lookup, &mut Lookups::new()).await
}

async fn resolve_batch(
    addresses: &[String],
    allow_relay: bool,
    lookup: impl Fn(&str) -> std::io::Result<Vec<SocketAddr>> + Clone + Send + 'static,
    lookups: &mut Lookups,
) -> Result<Vec<SocketAddr>, String> {
    let mut resolved = Vec::new();
    let mut seen = HashSet::new();
    let mut names = Vec::new();
    let mut seen_names = HashSet::new();
    for address in addresses {
        match address.parse::<SocketAddr>() {
            Ok(ip) if seen.insert(ip) => resolved.push(ip),
            Err(_) if seen_names.insert(address) => names.push(address),
            _ => {}
        }
    }
    // Bound the whole batch, including queuing for a DNS slot. Consume
    // completed lookups in readiness order, even when the first name stalls.
    let have_route = !resolved.is_empty() || allow_relay;
    let grace = sleep(Duration::from_millis(250));
    tokio::pin!(grace);
    let slots = Arc::new(Semaphore::new(4));
    for name in names {
        let slots = slots.clone();
        let lookup = lookup.clone();
        let name = name.clone();
        lookups.spawn(async move {
            let permit = slots.acquire_owned().await.map_err(std::io::Error::other)?;
            tokio::task::spawn_blocking(move || {
                let _permit = permit;
                lookup(&name)
            })
            .await
            .map_err(std::io::Error::other)?
        });
    }
    let mut resolution_error = None;
    while !lookups.is_empty() {
        let result = tokio::select! {
            result = lookups.join_next() => result.unwrap().map_err(|error| error.to_string())?,
            _ = &mut grace, if have_route => break,
        };
        match result {
            Ok(entries) => resolved.extend(entries.into_iter().filter(|entry| seen.insert(*entry))),
            Err(error) => resolution_error = Some(error),
        }
    }
    if resolved.is_empty() && !allow_relay {
        return Err(resolution_error.map_or_else(
            || "no Host addresses were provided".to_owned(),
            |error| format!("could not resolve Host address: {error}"),
        ));
    }
    Ok(resolved)
}

pub fn parse_public_key(public_key: &str) -> Result<EndpointId, String> {
    let bytes = decode_hex(public_key)?;
    let bytes: [u8; 32] = bytes
        .try_into()
        .map_err(|_| "Host public key must be 32 bytes".to_owned())?;
    EndpointId::from_bytes(&bytes).map_err(|error| error.to_string())
}

pub fn encode_frame(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes.len() > MAX_FRAME_BYTES {
        return Err(format!("frame exceeds the {MAX_FRAME_BYTES}-byte limit"));
    }
    let length = u32::try_from(bytes.len()).map_err(|error| error.to_string())?;
    let mut frame = Vec::with_capacity(4 + bytes.len());
    frame.extend_from_slice(&length.to_be_bytes());
    frame.extend_from_slice(bytes);
    Ok(frame)
}

pub fn connection_close_reason(reason: iroh::endpoint::ConnectionError) -> String {
    match reason {
        iroh::endpoint::ConnectionError::ApplicationClosed(close) => {
            String::from_utf8_lossy(&close.reason).into_owned()
        }
        reason => reason.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[expect(
        clippy::disallowed_methods,
        reason = "Fail the test even if a regression serializes the blocking lookups"
    )]
    async fn numeric_candidates_bypass_dns_and_names_resolve_concurrently() {
        let addresses = [
            "first.example:1",
            "127.0.0.1:1",
            "[::1]:1",
            "second.example:2",
            "first.example:1",
            "127.0.0.1:1",
            "missing.example:3",
        ]
        .map(str::to_owned);
        // Two Hosts with three names each must be able to resolve independently.
        let started = Arc::new((std::sync::Mutex::new(0), std::sync::Condvar::new()));
        let lookup = move |address: &str| {
            let (count, changed) = &*started;
            let mut count = count.lock().unwrap();
            *count += 1;
            changed.notify_all();
            let (count, timeout) = changed
                .wait_timeout_while(count, std::time::Duration::from_secs(2), |n| *n < 6)
                .unwrap();
            drop(count);
            assert!(!timeout.timed_out(), "DNS lookups did not run concurrently");
            match address {
                "missing.example:3" => return Err(std::io::ErrorKind::NotFound.into()),
                "first.example:1" | "second.example:2" => {}
                _ => panic!("numeric addresses must not be resolved"),
            }
            Ok(vec![
                "127.0.0.1:1".parse().unwrap(),
                "[::1]:1".parse().unwrap(),
                "127.0.0.1:2".parse().unwrap(),
            ])
        };
        let (first, second) = tokio::join!(
            resolve_addresses_with(&addresses, false, lookup.clone()),
            resolve_addresses_with(&addresses, false, lookup)
        );
        let expected =
            ["127.0.0.1:1", "[::1]:1", "127.0.0.1:2"].map(|s| s.parse::<SocketAddr>().unwrap());
        assert_eq!(first.unwrap(), expected);
        assert_eq!(second.unwrap(), expected);
    }

    #[tokio::test]
    async fn slow_dns_only_blocks_when_there_is_no_other_route() {
        let lookup = |name: &str| {
            if name == "fast:1" {
                return Ok(vec!["127.0.0.1:2".parse().unwrap()]);
            }
            std::thread::sleep(std::time::Duration::from_millis(650));
            Ok(vec!["127.0.0.1:3".parse().unwrap()])
        };
        let mixed = [
            "slow:1",
            "fast:1",
            "slow:2",
            "slow:3",
            "slow:4",
            "slow:5",
            "127.0.0.1:1",
        ]
        .map(str::to_owned);
        let only_name = ["slow:1".to_owned()];
        let (direct, relay, name) = tokio::join!(
            resolve_addresses_with(&mixed, false, lookup),
            resolve_addresses_with(&only_name, true, lookup),
            resolve_addresses_with(&only_name, false, lookup),
        );
        assert_eq!(
            direct.unwrap(),
            ["127.0.0.1:1", "127.0.0.1:2"].map(|s| s.parse::<SocketAddr>().unwrap())
        );
        assert!(relay.unwrap().is_empty());
        assert_eq!(
            name.unwrap(),
            ["127.0.0.1:3".parse::<SocketAddr>().unwrap()]
        );
    }

    #[tokio::test]
    async fn a_relay_is_enough_without_any_resolved_candidates() {
        assert!(resolve_addresses(&[], true).await.unwrap().is_empty());
        let invalid = ["missing-port".to_owned()];
        assert!(resolve_addresses(&invalid, true).await.unwrap().is_empty());
        assert!(resolve_addresses(&invalid, false).await.is_err());
    }

    #[test]
    fn relays_skip_loopback_and_use_the_latest_setting_for_each_url() {
        let relay = |url: &str, token: &str| RelaySettings {
            url: url.into(),
            token: Some(token.into()),
        };
        let first = relay("https://relay.example/", "old");
        let other = relay("https://other.example/", "other");
        let latest = relay(&first.url, "latest");
        let local = relay("https://local.example/", "local");
        let endpoint = RelayEndpoint {
            hosts: vec![
                ("a".into(), first.clone()),
                ("b".into(), other.clone()),
                ("c".into(), latest.clone()),
                ("local".into(), local),
            ],
            ..Default::default()
        };
        let loopback = ["local".into()];
        let settings = endpoint.configuration("a", Some(&first), &loopback);
        assert!(settings.len() == 2 && settings.contains(&other) && settings.contains(&latest));
        let changed = relay(&first.url, "updated");
        let settings = endpoint.configuration("a", Some(&changed), &loopback);
        assert!(settings.len() == 2 && settings.contains(&other) && settings.contains(&changed));
    }

    #[test]
    fn early_cancels_are_consumed_once_and_keep_only_the_latest_64() {
        let mut stops = StreamStops::default();
        for id in 0..=64 {
            stops.cancel(&id.to_string());
        }
        assert!(stops.register("0").is_some());
        for id in 1..=64 {
            assert!(stops.register(&id.to_string()).is_none());
        }
        let mut registered = stops.register("64").unwrap();
        stops.cancel("64");
        registered.try_recv().unwrap();
    }
}
