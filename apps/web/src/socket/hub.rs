use super::{Peer, Sender};
use crate::diagnostics::{Failure, host_error, lock};
use crate::http::Web;
use iori_client_core::{
    ClientCore, EventSink, HostCleanup, HostInfo, RelaySettings, next_native_id,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
};
use tokio::sync::{RwLock, oneshot};

struct User {
    id: String,
    browser: String,
    tx: Sender,
}

#[derive(Default)]
struct Shared {
    host: String,
    users: HashMap<u64, User>,
    leases: usize,
    monitor: Option<oneshot::Sender<String>>,
    route: Option<Value>,
}

#[derive(Default)]
struct Table {
    connections: HashMap<String, Shared>,
    gates: HashMap<String, Weak<RwLock<()>>>,
}

#[derive(Clone, Default)]
pub struct Hub(Arc<Mutex<Table>>);

pub struct Link {
    pub host: String,
    pub raw: String,
}

pub struct Lease {
    pub raw: String,
    pub core: Arc<ClientCore>,
    hub: Hub,
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.hub.release(&self.core, &self.raw, None);
    }
}

impl HostCleanup for Hub {
    async fn stop_host(&self, _: &str) {}
}

fn event(tx: &Sender, name: &str, id: &str, mut payload: Value) {
    payload["connectionId"] = json!(id);
    let _ = tx.send(json!({"event":name,"payload":payload}).to_string());
}

impl EventSink for Hub {
    fn emit<T: Serialize + Clone>(&self, name: &'static str, payload: T) -> Result<(), String> {
        let invalid = || Failure::new("connection", "invalid_event").log("socket-failed");
        let payload = serde_json::to_value(payload).map_err(|_| {
            invalid();
            "invalid event"
        })?;
        let id = payload["connectionId"].as_str().ok_or_else(|| {
            invalid();
            "missing connection"
        })?;
        let mut table = lock(&self.0, "connections");
        let entry = table.connections.entry(id.to_owned()).or_default();
        for user in entry.users.values() {
            event(&user.tx, name, &user.id, payload.clone());
        }
        match name {
            "native://disconnected" => {
                if let Some(tx) = entry.monitor.take() {
                    let _ = tx.send(payload["reason"].as_str().unwrap_or_default().to_owned());
                }
                table.connections.remove(id);
            }
            "native://connection-route" => entry.route = Some(payload),
            _ => (),
        }
        Ok(())
    }
}

impl Hub {
    // Joins share a read lock to contribute new addresses to the same dial.
    // Only the last release needs exclusive access for this Host.
    fn gate(&self, host: &str) -> Arc<RwLock<()>> {
        let mut table = lock(&self.0, "connections");
        let gate = table.gates.entry(host.to_owned()).or_default();
        if let Some(lock) = gate.upgrade() {
            return lock;
        }
        let lock = Arc::new(RwLock::new(()));
        *gate = Arc::downgrade(&lock);
        lock
    }

    async fn join<T>(
        &self,
        core: &Arc<ClientCore>,
        host: String,
        addresses: Vec<String>,
        relay: Option<RelaySettings>,
        add: impl FnOnce(&str, &mut Shared) -> T,
    ) -> Result<T, String> {
        let gate = self.gate(&host);
        let _guard = gate.read().await;
        let response = core
            .connect(
                host.clone(),
                addresses,
                relay,
                self.clone(),
                Arc::new(self.clone()),
            )
            .await
            .map_err(|_| "could not connect to Host")?;
        let mut table = lock(&self.0, "connections");
        let entry = table
            .connections
            .entry(response.connection_id.clone())
            .or_default();
        entry.host = host;
        Ok(add(&response.connection_id, entry))
    }

    pub(super) async fn connect(
        &self,
        peer: &Peer,
        host: String,
        addresses: Vec<String>,
        relay: Option<RelaySettings>,
    ) -> Result<Value, String> {
        self.join(&peer.web.core, host, addresses, relay, |_, entry| {
            let user = entry.users.entry(peer.id).or_insert_with(|| User {
                id: next_native_id("web"),
                browser: peer.browser.id.clone(),
                tx: peer.tx.clone(),
            });
            if let Some(route) = &entry.route {
                event(
                    &user.tx,
                    "native://connection-route",
                    &user.id,
                    route.clone(),
                );
            }
            json!({"connectionId":user.id})
        })
        .await
        .inspect_err(|error| host_error("connect", error))
    }

    pub async fn pair_connection(
        &self,
        core: &Arc<ClientCore>,
        host: String,
        addresses: Vec<String>,
        relay: Option<RelaySettings>,
    ) -> Result<Lease, String> {
        self.join(core, host, addresses, relay, |raw, entry| {
            self.hold(core, raw, entry)
        })
        .await
    }

    pub async fn monitor(
        &self,
        core: &Arc<ClientCore>,
        host: HostInfo,
    ) -> Result<(Lease, oneshot::Receiver<String>), String> {
        self.join(
            core,
            host.metadata.public_key,
            host.metadata.addresses,
            host.relay,
            |raw, entry| {
                let (tx, rx) = oneshot::channel();
                entry.monitor = Some(tx);
                (self.hold(core, raw, entry), rx)
            },
        )
        .await
    }

    pub(super) fn link(&self, peer: u64, logical: &str) -> Result<Link, String> {
        lock(&self.0, "connections")
            .connections
            .iter()
            .find_map(|(raw, entry)| {
                let user = entry.users.get(&peer)?;
                (user.id == logical).then(|| Link {
                    raw: raw.clone(),
                    host: entry.host.clone(),
                })
            })
            .ok_or_else(|| "unknown connection".to_owned())
    }

    pub fn lease(&self, web: &Arc<Web>, browser: Option<&str>, host: &str) -> Option<Lease> {
        let mut table = lock(&self.0, "connections");
        let (raw, entry) = table.connections.iter_mut().find(|(_, e)| {
            e.host == host
                && browser.is_none_or(|browser| e.users.values().any(|u| u.browser == browser))
        })?;
        Some(self.hold(&web.core, raw, entry))
    }

    fn hold(&self, core: &Arc<ClientCore>, raw: &str, entry: &mut Shared) -> Lease {
        entry.leases += 1;
        Lease {
            raw: raw.to_owned(),
            core: core.clone(),
            hub: self.clone(),
        }
    }

    pub(super) fn leave(&self, peer: &Peer, logical: Option<&str>) {
        let links: Vec<_> = lock(&self.0, "connections")
            .connections
            .iter()
            .filter_map(|(raw, entry)| {
                let user = entry.users.get(&peer.id)?;
                logical.is_none_or(|id| id == user.id).then(|| raw.clone())
            })
            .collect();
        for raw in links {
            self.release(&peer.web.core, &raw, Some(peer.id));
        }
    }

    fn release(&self, core: &Arc<ClientCore>, raw: &str, peer: Option<u64>) {
        let host = {
            let mut table = lock(&self.0, "connections");
            let Some(entry) = table.connections.get_mut(raw) else {
                return;
            };
            if let Some(peer) = peer {
                entry.users.remove(&peer);
            } else {
                entry.leases -= 1;
            }
            if !entry.users.is_empty() || entry.leases != 0 {
                return;
            }
            entry.host.clone()
        };
        let gate = self.gate(&host);
        // Reserve the disconnect before replying to native_disconnect. An
        // immediate reconnect must not reacquire the last tab's stale id.
        let reserved = gate.clone().try_write_owned().ok();
        let hub = self.clone();
        let core = core.clone();
        let raw = raw.to_owned();
        tokio::spawn(async move {
            let _guard = match reserved {
                Some(guard) => guard,
                None => gate.write_owned().await,
            };
            {
                let mut table = lock(&hub.0, "connections");
                if !table
                    .connections
                    .get(&raw)
                    .is_some_and(|entry| entry.users.is_empty() && entry.leases == 0)
                {
                    return;
                }
                table.connections.remove(&raw);
            }
            if let Err(error) = core.disconnect(raw, &hub).await {
                host_error("disconnect", &error);
            }
        });
    }
}
