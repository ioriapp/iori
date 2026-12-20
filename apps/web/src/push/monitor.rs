use super::{
    Subscriber,
    notification::{Notification, Stamp},
};
use crate::{
    auth::now,
    diagnostics::{Failure, Incident},
    http::Web,
    socket::{Hub, Lease},
};
use iori_client_core::{ClientCore, EventSink, HostInfo, new_upload_session_id};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Weak},
    time::Duration,
};
use tokio::{
    sync::{mpsc, watch},
    time::sleep,
};

#[derive(Clone)]
struct Plan {
    host: HostInfo,
    subscribers: Vec<Subscriber>,
}

impl Plan {
    fn repeated(&self) -> bool {
        self.subscribers.iter().any(|s| s.settings.repeated_output)
    }
}

const RETRY: Duration = Duration::from_secs(5);
const EVENT_CAPACITY: usize = 128;
type Plans = (HashMap<String, Plan>, Option<i64>);

async fn plans(web: &Web) -> Result<Plans, Failure> {
    let subscribers = web.auth.subscribers()?;
    let mut plans = HashMap::new();
    let expiry = subscribers.iter().map(|s| s.expires).min();
    if subscribers.is_empty() {
        return Ok((plans, expiry));
    }
    let mut hosts = web
        .core
        .hosts()
        .await
        .map_err(|_| Failure::new("hosts", "database"))?;
    let revoked = web.push.revoked_hosts(&web.auth)?;
    hosts.retain(|host| !revoked.contains(&host.metadata.public_key));
    for sub in subscribers {
        let scope = format!("browser/{}/view:forgotten-hosts", sub.browser);
        let forgotten = web
            .core
            .load_view::<Vec<String>>(&scope, &web.store)
            .await
            .map_err(|_| Failure::new("forgotten_hosts", "database"))?
            .unwrap_or_default();
        for host in &hosts {
            let key = &host.metadata.public_key;
            if !forgotten.contains(key) {
                plans
                    .entry(key.clone())
                    .or_insert_with(|| Plan {
                        host: host.clone(),
                        subscribers: vec![],
                    })
                    .subscribers
                    .push(sub.clone());
            }
        }
    }
    Ok((plans, expiry))
}

fn update_monitors(
    tasks: &mut HashMap<String, watch::Sender<Plan>>,
    result: Result<Plans, Failure>,
    mut start: impl FnMut(watch::Receiver<Plan>),
) -> Option<Duration> {
    let Ok((plans, expiry)) = result else {
        return Some(RETRY);
    };
    tasks.retain(|key, tx| !tx.is_closed() && plans.contains_key(key));
    for (key, plan) in plans {
        if let Some(tx) = tasks.get(&key) {
            tx.send_if_modified(|current| {
                if current.subscribers == plan.subscribers
                    && current.host.metadata.addresses == plan.host.metadata.addresses
                    && current.host.relay == plan.host.relay
                {
                    return false;
                }
                *current = plan;
                true
            });
        } else {
            let (tx, rx) = watch::channel(plan);
            tasks.insert(key, tx);
            start(rx);
        }
    }
    expiry.map(|at| Duration::from_millis((at - now()).max(0) as u64))
}

// Never hold Web while idle. Dropping the server closes the control channel,
// then all watch senders; outstanding Host leases are released by their owners.
pub(super) async fn supervise(web: Weak<Web>, mut refresh: watch::Receiver<()>) {
    let mut tasks = HashMap::new();
    let mut failures = Incident::default();
    loop {
        let delay = {
            let Some(server) = web.upgrade() else { return };
            let pending = server.push.retry_revocations(&server.auth);
            let result = plans(&server).await;
            match &result {
                Err(error) => failures.failed(*error),
                Ok(_) => failures.recovered(),
            }
            let delay = update_monitors(&mut tasks, result, |rx| {
                tokio::spawn(monitor(
                    web.clone(),
                    server.core.clone(),
                    server.hub.clone(),
                    rx,
                ));
            });
            if pending {
                Some(delay.map_or(RETRY, |delay| delay.min(RETRY)))
            } else {
                delay
            }
        };
        let scheduled = async {
            if let Some(delay) = delay {
                sleep(delay).await;
            } else {
                std::future::pending().await
            }
        };
        tokio::select! {
            result = refresh.changed() => if result.is_err() { return },
            _ = scheduled => (),
        };
    }
}

#[derive(Debug)]
enum End {
    Retry(Failure),
    Revoked,
    Stop,
}
type ResultOrEnd<T> = Result<T, End>;

fn retry(stage: &'static str, reason: &'static str) -> End {
    End::Retry(Failure::new(stage, reason))
}

impl From<Failure> for End {
    fn from(error: Failure) -> Self {
        Self::Retry(error)
    }
}

async fn stopped(mut rx: watch::Receiver<Plan>) {
    while rx.changed().await.is_ok() {}
}

fn reconnect_delay(previous: Duration, online: bool) -> Duration {
    if online || previous.is_zero() {
        RETRY
    } else {
        (previous * 2).min(Duration::from_secs(60))
    }
}

async fn monitor(
    web: Weak<Web>,
    core: Arc<ClientCore>,
    hub: Hub,
    mut plans: watch::Receiver<Plan>,
) {
    let mut delay = Duration::ZERO;
    let mut failures = Incident::default();
    loop {
        let host = plans.borrow_and_update().host.clone();
        let connected = tokio::select! {
            _ = stopped(plans.clone()) => return,
            result = hub.monitor(&core, host) => result,
        };
        let mut online = false;
        if let Ok((lease, disconnected)) = connected {
            let stream = new_upload_session_id();
            let (overflow, mut full) = watch::channel(());
            let events = Stream {
                id: &stream,
                overflow: &overflow,
            };
            let mut repeated = None;
            let result = tokio::select! {
                biased;
                reason = disconnected => match reason.as_deref() {
                    Ok("not_registered") => Err(End::Revoked),
                    Ok(_) => Err(retry("stream", "disconnected")),
                    Err(_) => Err(retry("stream", "channel_closed")),
                },
                _ = stopped(plans.clone()) => Err(End::Stop),
                _ = full.changed() => Err(retry("stream", "queue_full")),
                result = observe(&web, &lease, events, &mut plans, &mut repeated, &mut online, &mut failures) => result,
            };
            if core.cancel_stream(stream).await.is_err() {
                failures.failed(Failure::new("cancel_stream", "host_request"));
            }
            match result {
                Err(End::Revoked) => {
                    if let Some(web) = web.upgrade() {
                        let key = &plans.borrow().host.metadata.public_key;
                        web.push.revoked(&web.auth, key, true);
                    }
                    return;
                }
                Err(End::Stop) => {
                    if repeated == Some(true)
                        && let Err(End::Retry(error)) = sync(&lease, false).await
                    {
                        failures.failed(error);
                    }
                    return;
                }
                Err(End::Retry(error)) => failures.failed(error),
                Ok(()) => return,
            }
        } else {
            failures.failed(Failure::new("connect", "disconnected"));
        }
        delay = reconnect_delay(delay, online);
        tokio::select! {
            result = plans.changed() => if result.is_err() { return },
            _ = sleep(delay) => (),
        }
    }
}

struct Stream<'a> {
    id: &'a str,
    overflow: &'a watch::Sender<()>,
}

#[derive(Clone)]
struct Events {
    tx: mpsc::Sender<ResultOrEnd<Value>>,
    overflow: watch::Sender<()>,
}

impl EventSink for Events {
    fn emit<T: Serialize + Clone>(&self, name: &'static str, payload: T) -> Result<(), String> {
        let event = match name {
            "native://stream" => serde_json::to_value(payload)
                .ok()
                .and_then(|payload| serde_json::from_str(payload["json"].as_str()?).ok())
                .ok_or_else(|| retry("stream", "invalid_response")),
            "native://subscription-ended" => Err(retry("stream", "ended")),
            _ => return Ok(()),
        };
        self.tx.try_send(event).map_err(|_| {
            // A full stream may also lose its final event. Wake the outer
            // monitor even if it is still fetching the initial lists.
            self.overflow.send_replace(());
            "monitor stopped".to_owned()
        })
    }
}

async fn request(lease: &Lease, method: &'static str, params: Value) -> ResultOrEnd<Value> {
    let input = json!({"kind":"request","method":method,"operationId":new_upload_session_id(),"params":params});
    let response = lease
        .core
        .request(lease.raw.clone(), input.to_string(), None)
        .await
        .map_err(|_| retry(method, "disconnected"))?;
    let mut data: Value =
        serde_json::from_str(&response).map_err(|_| retry(method, "invalid_response"))?;
    if data["error"]["code"] == "not_registered" {
        return Err(End::Revoked);
    }
    if data["ok"] == false {
        return Err(retry(method, "host_request"));
    }
    if data["ok"] != true || (method == "folders.history" && !data["result"]["folders"].is_array())
    {
        return Err(retry(method, "invalid_response"));
    }
    Ok(data["result"].take())
}

async fn sync(lease: &Lease, repeated: bool) -> ResultOrEnd<()> {
    request(
        lease,
        "notifications.push.set",
        json!({"language":"en","waiting":false,"done":false,"repeatedOutput":repeated}),
    )
    .await
    .map(|_| ())
}

async fn observe(
    web: &Weak<Web>,
    lease: &Lease,
    stream: Stream<'_>,
    plans: &mut watch::Receiver<Plan>,
    repeated: &mut Option<bool>,
    online: &mut bool,
    failures: &mut Incident,
) -> ResultOrEnd<()> {
    let (tx, mut events) = mpsc::channel(EVENT_CAPACITY);
    let active = Arc::new(Active {
        plans: plans.clone(),
        overflow: stream.overflow.subscribe(),
    });
    let input = json!({"kind":"subscribe","method":"events","operationId":stream.id,"params":{}});
    lease
        .core
        .subscribe(
            lease.raw.clone(),
            input.to_string(),
            Some(stream.id.to_owned()),
            Events {
                tx,
                overflow: stream.overflow.clone(),
            },
        )
        .await
        .map_err(|_| retry("subscribe", "disconnected"))?;
    // The snapshot acknowledges that the Host is already publishing events on
    // this stream. Until then a list request could race subscription setup.
    let first = events
        .recv()
        .await
        .ok_or_else(|| retry("subscribe", "channel_closed"))??;
    if first["error"]["code"] == "not_registered" {
        return Err(End::Revoked);
    }
    if first["type"] != "snapshot" {
        return Err(retry("subscribe", "invalid_response"));
    }
    let plan = plans.borrow_and_update().clone();
    let device = lease.core.public_key();
    *repeated = Some(plan.repeated());
    let (_, terminals, folders, children) = tokio::try_join!(
        sync(lease, plan.repeated()),
        request(lease, "terminal.list", json!({})),
        request(lease, "folders.history", json!({})),
        request(lease, "teams.children", json!({})),
    )?;
    let pending: Vec<_> = (0..events.len())
        .map(|_| {
            events
                .try_recv()
                .map_err(|_| retry("stream", "channel_closed"))?
        })
        .collect::<ResultOrEnd<_>>()?;
    for event in &pending {
        check(event, &device)?;
    }
    let (mut state, catch_up) = State::new(
        web.upgrade().ok_or(End::Stop)?.as_ref(),
        plan,
        &terminals,
        folders,
        &children,
        &pending,
    )?;
    drop((terminals, children));
    *online = true;
    failures.recovered();
    let mut pending = pending.into_iter();
    dispatch(web, &active, catch_up)?;
    loop {
        let event = tokio::select! {
            biased;
            result = plans.changed() => {
                result.map_err(|_| End::Stop)?;
                let plan = plans.borrow_and_update().clone();
                state.update(web.upgrade().ok_or(End::Stop)?.as_ref(), &plan)?;
                if *repeated != Some(plan.repeated()) {
                    *repeated = Some(plan.repeated());
                    sync(lease, plan.repeated()).await?;
                }
                continue;
            }
            event = async {
                if let Some(event) = pending.next() { Some(Ok(event)) } else { events.recv().await }
            } => event.ok_or_else(|| retry("stream", "channel_closed"))??,
        };
        check(&event, &device)?;
        if matches!(
            event["type"].as_str(),
            Some("folders.changed" | "worktrees.changed")
        ) {
            state.folders = request(lease, "folders.history", json!({})).await?;
            continue;
        }
        let outgoing = state.apply(web.upgrade().ok_or(End::Stop)?.as_ref(), &event);
        dispatch(web, &active, outgoing)?;
    }
}

struct Active {
    plans: watch::Receiver<Plan>,
    overflow: watch::Receiver<()>,
}

// Do not keep either the Host monitor or a superseded event alive while
// waiting to retry. Plan removal also takes effect before the next event.
pub(super) struct Current {
    monitor: Weak<Active>,
    event: Weak<Stamp>,
}

impl Current {
    pub fn active(&self, id: i64) -> bool {
        self.event.strong_count() != 0
            && self.monitor.upgrade().is_some_and(|active| {
                matches!(active.overflow.has_changed(), Ok(false))
                    && active.plans.has_changed().is_ok()
                    && active.plans.borrow().subscribers.iter().any(|s| s.id == id)
            })
    }
}

type Outgoing = Vec<(Subscriber, Notification, Weak<Stamp>)>;

fn dispatch(web: &Weak<Web>, active: &Arc<Active>, outgoing: Outgoing) -> ResultOrEnd<()> {
    let web = web.upgrade().ok_or(End::Stop)?;
    for (sub, notification, event) in outgoing {
        let current = Current {
            monitor: Arc::downgrade(active),
            event,
        };
        web.push.delivery.enqueue(&web, sub, notification, current);
    }
    Ok(())
}

fn check(event: &Value, device: &str) -> ResultOrEnd<()> {
    if event["error"]["code"] == "not_registered"
        || (event["type"] == "device.revoked" && event["publicKey"] == device)
    {
        Err(End::Revoked)
    } else if !event["type"].is_string() {
        Err(retry("stream", "invalid_response"))
    } else {
        Ok(())
    }
}

struct Update<'a> {
    key: String,
    stamp: Option<Stamp>,
    item: &'a Value,
}

fn terminal(item: &Value) -> Option<Update<'_>> {
    Some(Update {
        key: format!("terminal:{}", item["id"].as_str()?),
        stamp: Stamp::terminal(item),
        item,
    })
}

fn child(item: &Value) -> Option<Update<'_>> {
    Some(Update {
        key: format!("child:{}", item["id"].as_str()?),
        stamp: (item["notified"] == true).then_some(Stamp::Candidate),
        item,
    })
}

fn updates(event: &Value) -> Vec<Update<'_>> {
    match event["type"].as_str() {
        Some("terminal.created" | "terminal.updated") => {
            terminal(&event["terminal"]).into_iter().collect()
        }
        Some("terminal.closed") => event["terminalId"]
            .as_str()
            .map(|id| Update {
                key: format!("terminal:{id}"),
                stamp: None,
                item: event,
            })
            .into_iter()
            .collect(),
        Some("teams.child.updated") => child(&event["child"]).into_iter().collect(),
        Some("teams.children") => event["children"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(child)
            .collect(),
        Some("teams.children.removed") => event["ids"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| {
                Some(Update {
                    key: format!("child:{}", v.as_str()?),
                    stamp: None,
                    item: event,
                })
            })
            .collect(),
        _ => vec![],
    }
}

type Seen = HashMap<String, Stamp>;
struct State {
    host: String,
    folders: Value,
    recipients: Vec<(Subscriber, Seen)>,
    pending: HashMap<String, Arc<Stamp>>,
    writes: Incident,
}

fn save(web: &Web, host: &str, id: i64, seen: &Seen) -> Result<bool, Failure> {
    let events = serde_json::to_string(seen).map_err(|_| Failure::new("save_seen", "serialize"))?;
    web.auth.save_push_seen(id, host, &events)
}

impl State {
    fn new(
        web: &Web,
        plan: Plan,
        terminals: &Value,
        folders: Value,
        children: &Value,
        pending: &[Value],
    ) -> ResultOrEnd<(Self, Outgoing)> {
        let host = plan.host.metadata.public_key;
        // Pending live updates win over the list, which may already include
        // them. On reconnect compare unresolved waits with the saved stamps
        // too. Seed everything else silently, including old completions.
        let live: HashSet<_> = pending.iter().flat_map(updates).map(|u| u.key).collect();
        let entries = terminals["terminals"]
            .as_array()
            .ok_or_else(|| retry("terminal.list", "invalid_response"))?
            .iter()
            .filter_map(terminal)
            .chain(
                children["children"]
                    .as_array()
                    .ok_or_else(|| retry("teams.children", "invalid_response"))?
                    .iter()
                    .filter_map(child),
            )
            .filter(|u| !live.contains(&u.key));
        let mut initial = Seen::new();
        let mut waiting = Vec::new();
        for update in entries {
            if let Some(stamp) = update.stamp {
                initial.insert(update.key.clone(), stamp);
                if stamp.needs_input() {
                    waiting.push(update);
                }
            }
        }
        let mut recipients = Vec::new();
        for sub in plan.subscribers {
            let mut seen = initial.clone();
            if let Some(saved) = web.auth.push_seen(sub.id, &host)?
                && let Ok(prior) = serde_json::from_str::<Seen>(&saved).inspect_err(|_| {
                    Failure::new("load_seen", "invalid_record").log("push-seen-reset");
                })
            {
                for update in &waiting {
                    seen.remove(&update.key);
                }
                seen.extend(prior.into_iter().filter(|(key, _)| {
                    live.contains(key) || initial.get(key).is_some_and(|s| s.needs_input())
                }));
            }
            save(web, &host, sub.id, &seen)?;
            recipients.push((sub, seen));
        }
        let mut state = Self {
            host,
            folders,
            recipients,
            pending: HashMap::new(),
            writes: Incident::default(),
        };
        let outgoing = state.apply_updates(web, waiting);
        Ok((state, outgoing))
    }

    fn update(&mut self, web: &Web, plan: &Plan) -> ResultOrEnd<()> {
        // Keep each browser's committed history. Only a new browser needs
        // seeding, even if another browser just failed to save an update.
        let current = &self.recipients[0].1;
        self.recipients = plan
            .subscribers
            .iter()
            .map(|sub| {
                let seen = if let Some((_, seen)) =
                    self.recipients.iter().find(|(old, _)| old.id == sub.id)
                {
                    seen
                } else {
                    save(web, &self.host, sub.id, current)?;
                    current
                };
                Ok((sub.clone(), seen.clone()))
            })
            .collect::<ResultOrEnd<_>>()?;
        Ok(())
    }

    fn apply(&mut self, web: &Web, event: &Value) -> Outgoing {
        self.apply_updates(web, updates(event))
    }

    fn apply_updates(&mut self, web: &Web, updates: Vec<Update<'_>>) -> Outgoing {
        let mut outgoing = vec![];
        let folders = self.folders["folders"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut saved = false;
        let mut failure = None;
        for update in updates {
            // Invalidate before saving. A failed write must not keep the old
            // wait deliverable or mark this new observation as committed.
            if self.pending.get(&update.key).is_some_and(|previous| {
                Some(**previous) != update.stamp || !previous.pending(update.item)
            }) {
                self.pending.remove(&update.key);
            }
            for (sub, seen) in &mut self.recipients {
                if seen.get(&update.key).copied() == update.stamp {
                    continue;
                }
                let mut next = seen.clone();
                if let Some(stamp) = update.stamp {
                    next.insert(update.key.clone(), stamp);
                } else {
                    next.remove(&update.key);
                }
                match save(web, &self.host, sub.id, &next) {
                    Ok(true) => {
                        *seen = next;
                        saved = true;
                    }
                    Ok(false) => continue,
                    Err(error) => {
                        failure = Some(error);
                        continue;
                    }
                }
                if let Some(stamp) = update.stamp
                    && let Some(notification) =
                        stamp.notification(&self.host, update.item, folders, sub.settings)
                    && !web.push.displayed(&sub.browser, &notification.target)
                {
                    let current = self
                        .pending
                        .entry(update.key.clone())
                        .or_insert_with(|| Arc::new(stamp));
                    outgoing.push((sub.clone(), notification, Arc::downgrade(current)));
                }
            }
        }
        if let Some(error) = failure {
            self.writes.failed(error);
        } else if saved {
            self.writes.recovered();
        }
        outgoing
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        auth,
        http::Site,
        push::{Change, Settings},
    };
    use sad_web_push::SubscriptionInfo;

    fn subscribe(web: &Web, name: &str, settings: Settings) -> String {
        let invite = web
            .auth
            .invite(&web.site.origin, "cli:", auth::now())
            .unwrap();
        let token = web.auth.accept(&invite.code, name, auth::now()).unwrap();
        let browser = web.auth.authenticate(&token).unwrap();
        let sub = SubscriptionInfo::new(
            format!("https://push.example/{name}").as_str(),
            &web.push.delivery.public_key,
            "AQEBAQEBAQEBAQEBAQEBAQ",
        );
        let patch = serde_json::from_value(json!(settings)).unwrap();
        web.auth
            .configure_push(&browser, Change::Subscribe(sub, patch))
            .unwrap();
        browser.id
    }

    async fn subscriber() -> (tempfile::TempDir, Arc<Web>, Plan) {
        let dir = tempfile::tempdir().unwrap();
        let web = Web::open(
            dir.path(),
            Site::parse("https://web.example").unwrap(),
            Default::default(),
        )
        .await
        .unwrap();
        subscribe(&web, "phone", Settings::default());
        let plan = Plan {
            host: serde_json::from_value(
                json!({"publicKey":"host","hostName":"test","addresses":[]}),
            )
            .unwrap(),
            subscribers: web.auth.subscribers().unwrap(),
        };
        (dir, web, plan)
    }

    #[tokio::test]
    async fn failed_forgotten_hosts_read_keeps_the_monitor_until_retry() {
        let (dir, web, plan) = subscriber().await;
        web.core
            .save_host(plan.host.clone(), false, &web.store)
            .await
            .unwrap();
        let mut tasks = HashMap::new();
        let mut receiver = None;
        update_monitors(&mut tasks, plans(&web).await, |rx| receiver = Some(rx));
        let rx = receiver.unwrap();
        let scope = format!(
            "browser/{}/view:forgotten-hosts",
            plan.subscribers[0].browser
        );
        let db =
            rusqlite::Connection::open(dir.path().join(iori_client_core::DATABASE_FILE)).unwrap();
        // A single view fails the SQLite blob read. The Host list remains readable.
        db.execute("INSERT INTO client_views VALUES(?1, 1)", [&scope])
            .unwrap();
        let retry = update_monitors(&mut tasks, plans(&web).await, |_| unreachable!());
        assert!(matches!(rx.has_changed(), Ok(false)));
        assert!(retry.is_some());
        web.core
            .save_view(&scope, json!(["host"]), &web.store)
            .await
            .unwrap();
        update_monitors(&mut tasks, plans(&web).await, |_| unreachable!());
        assert!(rx.has_changed().is_err());
    }

    #[tokio::test]
    async fn invalid_seen_record_only_seeds_the_affected_subscription() {
        let (_dir, web, mut plan) = subscriber().await;
        let pc = subscribe(&web, "pc", Settings::default());
        plan.subscribers = web.auth.subscribers().unwrap();
        for sub in &plan.subscribers {
            let history = if sub.browser == pc { "{}" } else { "{" };
            web.auth.save_push_seen(sub.id, "host", history).unwrap();
        }
        let wait = |since: i64| {
            json!({"id":"t","cwd":"/dir","cli":{"name":"CLI"},
                "cliStatus":{"state":"waiting","waitingSince":since,"since":since}})
        };
        let (mut state, notices) = State::new(
            &web,
            plan,
            &json!({"terminals":[wait(1)]}),
            json!({"folders":[]}),
            &json!({"children":[]}),
            &[],
        )
        .unwrap();
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0].0.browser, pc);
        let next = json!({"type":"terminal.updated","terminal":wait(2)});
        assert_eq!(state.apply(&web, &next).len(), 2);
    }

    #[tokio::test]
    async fn failed_seen_write_does_not_silence_the_next_observation() {
        let (dir, web, plan) = subscriber().await;
        let (mut state, _) = State::new(
            &web,
            plan,
            &json!({"terminals":[]}),
            json!({"folders":[]}),
            &json!({"children":[]}),
            &[],
        )
        .unwrap();
        let wait = json!({"type":"terminal.updated","terminal":{
            "id":"t","cwd":"/dir","cli":{"name":"CLI"},
            "cliStatus":{"state":"waiting","waitingSince":1,"since":1}
        }});
        let db = rusqlite::Connection::open(dir.path().join(crate::storage::AUTH_FILE)).unwrap();
        db.execute_batch(
            "CREATE TRIGGER fail_seen BEFORE INSERT ON push_seen
            BEGIN SELECT RAISE(ABORT,'unavailable'); END;",
        )
        .unwrap();
        assert!(state.apply(&web, &wait).is_empty());
        db.execute_batch("DROP TRIGGER fail_seen").unwrap();
        assert_eq!(state.apply(&web, &wait).len(), 1);
        assert!(state.apply(&web, &wait).is_empty());
    }

    #[test]
    fn failed_plan_refresh_keeps_existing_monitor_and_schedules_retry() {
        let (tx, rx) = watch::channel(Plan {
            host: serde_json::from_value(
                json!({"publicKey":"host","hostName":"test","addresses":[]}),
            )
            .unwrap(),
            subscribers: vec![Subscriber {
                id: 1,
                browser: "pc".into(),
                subscription: SubscriptionInfo::new("https://push.example/abc", "key", "auth"),
                settings: Settings {
                    repeated_output: true,
                    ..Default::default()
                },
                expires: i64::MAX,
            }],
        });
        let mut tasks = HashMap::from([("host".to_owned(), tx)]);
        let mut refresh = |result| update_monitors(&mut tasks, result, |_| unreachable!());

        let retry = refresh(Err(Failure::new("hosts", "database")));
        assert!(matches!(rx.has_changed(), Ok(false)));
        assert!(rx.borrow().repeated());
        assert_eq!(retry, Some(Duration::from_secs(5)));

        // A successful retry with no subscribers really does stop the monitor.
        assert_eq!(refresh(Ok((HashMap::new(), None))), None);
        assert!(rx.has_changed().is_err());
    }

    #[test]
    fn reconnect_delay_grows_to_one_minute_and_resets_after_subscription() {
        let mut delay = Duration::ZERO;
        for seconds in [5, 10, 20, 40, 60, 60] {
            delay = reconnect_delay(delay, false);
            assert_eq!(delay, Duration::from_secs(seconds));
        }
        delay = reconnect_delay(delay, true);
        assert_eq!(delay, Duration::from_secs(5));
        assert_eq!(reconnect_delay(delay, false), Duration::from_secs(10));
    }

    #[tokio::test]
    async fn seed_continuous_wait_foreground_and_reconnect_are_quiet_per_browser() {
        let dir = tempfile::tempdir().unwrap();
        let web = Web::open(
            dir.path(),
            Site::parse("https://web.example").unwrap(),
            Default::default(),
        )
        .await
        .unwrap();
        let settings = Settings {
            repeated_output: true,
            ..Default::default()
        };
        let first = subscribe(&web, "pc", settings);
        let plan = || Plan {
            host: serde_json::from_value(
                json!({"publicKey":"host","hostName":"test","addresses":[]}),
            )
            .unwrap(),
            subscribers: web.auth.subscribers().unwrap(),
        };
        let wait = |start: i64, since: i64| {
            json!({"type":"terminal.updated","terminal":{
                "id":"t","cwd":"/dir","cli":{"name":"CLI"},
                "cliStatus":{"state":"waiting","waitingSince":start,"since":since}
            }})
        };
        let child = json!({"id":"child","teamId":"team","notified":true,
            "title":"Build","role":"worker","state":"waiting","waiting":"candidates"});
        let candidates = json!({"type":"teams.child.updated","child":child});
        let initial = |pending: &[Value]| {
            State::new(
                &web,
                plan(),
                &json!({"terminals":[wait(1,1)["terminal"]]}),
                json!({"folders":[]}),
                &json!({"children":[child]}),
                pending,
            )
            .unwrap()
            .0
        };
        let mut state = initial(std::slice::from_ref(&candidates));
        assert!(state.apply(&web, &wait(1, 2)).is_empty());
        let notice = state.apply(&web, &candidates).pop().unwrap().1;
        let value = serde_json::to_value(notice).unwrap();
        assert_eq!(value["kind"], "teamCandidates");
        assert_eq!(
            value["target"],
            json!({"hostKey":"host","terminalId":"child","teamId":"team"})
        );
        assert!(state.apply(&web, &candidates).is_empty());
        let second = subscribe(&web, "phone", settings);
        state.update(&web, &plan()).unwrap();
        assert!(state.apply(&web, &wait(1, 3)).is_empty());
        web.push.presence(
            1,
            &first,
            Some(
                serde_json::from_value(json!({
                    "visible":true,"hostKey":"host","terminalId":"t","teamId":"team"
                }))
                .unwrap(),
            ),
        );
        web.push.presence(
            2,
            &first,
            Some(
                serde_json::from_value(json!({
                    "visible":true,"hostKey":"host","terminalId":"other"
                }))
                .unwrap(),
            ),
        );
        let updates = state.apply(&web, &wait(4, 4));
        assert_eq!(updates.len(), 1);
        assert_eq!(updates[0].0.browser, second);
        let mut other_child = candidates;
        other_child["child"]["id"] = json!("second");
        let updates = state.apply(&web, &other_child);
        assert_eq!(updates.len(), 1);
        assert_eq!(updates[0].0.browser, second);
        web.push.presence(1, &first, None);
        assert!(state.apply(&web, &wait(4, 5)).is_empty());
        let mut restored = initial(&[wait(4, 6), other_child.clone()]);
        assert!(restored.apply(&web, &wait(4, 6)).is_empty());
        assert!(restored.apply(&web, &other_child).is_empty());
        assert_eq!(restored.apply(&web, &wait(7, 7)).len(), 2);
        let mut event = wait(7, 7);
        for status in [
            json!({"state":"done","since":8}),
            json!({"state":"done","since":8,"outcome":"failure"}),
            json!({"state":"active","since":9,"repeatingSince":10}),
        ] {
            event["terminal"]["cliStatus"] = status;
            assert_eq!(restored.apply(&web, &event).len(), 2);
            assert!(restored.apply(&web, &event).is_empty());
        }
    }
}
