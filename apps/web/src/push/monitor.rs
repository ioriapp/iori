use super::{
    Subscriber, delivery,
    notification::{Notification, Stamp},
};
use crate::{
    auth::now,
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

type Plans = (HashMap<String, Plan>, Option<i64>);

async fn plans(web: &Web) -> Result<Plans, ()> {
    let subscribers = web.auth.subscribers().map_err(|_| ())?;
    let mut plans = HashMap::new();
    let expiry = subscribers.iter().map(|s| s.expires).min();
    if subscribers.is_empty() {
        return Ok((plans, expiry));
    }
    let mut hosts = web.core.hosts().await.map_err(|_| ())?;
    let revoked = web.auth.revoked_push_hosts().map_err(|_| ())?;
    hosts.retain(|host| !revoked.contains(&host.metadata.public_key));
    for sub in subscribers {
        let scope = format!("browser/{}/view:forgotten-hosts", sub.browser);
        let Ok(forgotten) = web.core.load_view::<Vec<String>>(&scope, &web.store).await else {
            continue;
        };
        let forgotten = forgotten.unwrap_or_default();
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
    result: Result<Plans, ()>,
    mut start: impl FnMut(watch::Receiver<Plan>),
) -> Option<Duration> {
    let Ok((plans, expiry)) = result else {
        return Some(Duration::from_secs(5));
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
    loop {
        let delay = {
            let Some(server) = web.upgrade() else { return };
            update_monitors(&mut tasks, plans(&server).await, |rx| {
                tokio::spawn(monitor(
                    web.clone(),
                    server.core.clone(),
                    server.hub.clone(),
                    rx,
                ));
            })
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
    Retry,
    Revoked,
    Stop,
}
type ResultOrEnd<T> = Result<T, End>;

async fn stopped(mut rx: watch::Receiver<Plan>) {
    while rx.changed().await.is_ok() {}
}

fn reconnect_delay(previous: Duration, online: bool) -> Duration {
    if online || previous.is_zero() {
        Duration::from_secs(5)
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
    loop {
        let host = plans.borrow_and_update().host.clone();
        let connected = tokio::select! {
            _ = stopped(plans.clone()) => return,
            result = hub.monitor(&core, host) => result,
        };
        let mut online = false;
        if let Ok((lease, disconnected)) = connected {
            let stream = new_upload_session_id();
            let mut repeated = None;
            let result = tokio::select! {
                biased;
                reason = disconnected => if reason.as_deref() == Ok("not_registered") {
                    Err(End::Revoked)
                } else { Err(End::Retry) },
                _ = stopped(plans.clone()) => Err(End::Stop),
                result = observe(&web, &lease, &stream, &mut plans, &mut repeated, &mut online) => result,
            };
            let _ = core.cancel_stream(stream).await;
            match result {
                Err(End::Revoked) => {
                    if let Some(web) = web.upgrade() {
                        let key = &plans.borrow().host.metadata.public_key;
                        if web.auth.set_push_revoked(key, true).is_ok() {
                            web.push.refresh();
                        }
                    }
                    return;
                }
                Err(End::Stop) => {
                    if repeated == Some(true) {
                        let _ = sync(&lease, false).await;
                    }
                    return;
                }
                _ => (),
            }
        }
        delay = reconnect_delay(delay, online);
        tokio::select! {
            result = plans.changed() => if result.is_err() { return },
            _ = sleep(delay) => (),
        }
    }
}

#[derive(Clone)]
struct Events(mpsc::UnboundedSender<Value>);

impl EventSink for Events {
    fn emit<T: Serialize + Clone>(&self, name: &'static str, payload: T) -> Result<(), String> {
        let event = match name {
            "native://stream" => {
                let payload = serde_json::to_value(payload).map_err(|_| "invalid event")?;
                serde_json::from_str(payload["json"].as_str().ok_or("missing event")?)
                    .map_err(|_| "invalid event")?
            }
            "native://subscription-ended" => Value::Null,
            _ => return Ok(()),
        };
        self.0.send(event).map_err(|_| "monitor stopped".to_owned())
    }
}

async fn request(lease: &Lease, method: &str, params: Value) -> ResultOrEnd<Value> {
    let input = json!({"kind":"request","method":method,"operationId":new_upload_session_id(),"params":params});
    let response = lease
        .core
        .request(lease.raw.clone(), input.to_string(), None)
        .await
        .map_err(|_| End::Retry)?;
    let mut data: Value = serde_json::from_str(&response).map_err(|_| End::Retry)?;
    if data["error"]["code"] == "not_registered" {
        return Err(End::Revoked);
    }
    if data["ok"] != true {
        return Err(End::Retry);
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
    stream: &str,
    plans: &mut watch::Receiver<Plan>,
    repeated: &mut Option<bool>,
    online: &mut bool,
) -> ResultOrEnd<()> {
    let (tx, mut events) = mpsc::unbounded_channel();
    let input = json!({"kind":"subscribe","method":"events","operationId":stream,"params":{}});
    lease
        .core
        .subscribe(
            lease.raw.clone(),
            input.to_string(),
            Some(stream.to_owned()),
            Events(tx),
        )
        .await
        .map_err(|_| End::Retry)?;
    // The snapshot acknowledges that the Host is already publishing events on
    // this stream. Until then a list request could race subscription setup.
    let first = events.recv().await.ok_or(End::Retry)?;
    if first["error"]["code"] == "not_registered" {
        return Err(End::Revoked);
    }
    if first["type"] != "snapshot" {
        return Err(End::Retry);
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
        .filter_map(|_| events.try_recv().ok())
        .collect();
    for event in &pending {
        check(event, &device)?;
    }
    let mut state = State::new(
        web.upgrade().ok_or(End::Stop)?.as_ref(),
        plan,
        &terminals,
        folders,
        &children,
        &pending,
    )?;
    drop((terminals, children));
    *online = true;
    let mut pending = pending.into_iter();
    let mut senders = HashMap::new();
    loop {
        let event = tokio::select! {
            biased;
            result = plans.changed() => {
                result.map_err(|_| End::Stop)?;
                let plan = plans.borrow_and_update().clone();
                senders.retain(|id, _| {
                    state.recipients.iter().any(|(previous, _)| {
                        previous.id == *id && plan.subscribers.contains(previous)
                    })
                });
                state.update(web.upgrade().ok_or(End::Stop)?.as_ref(), &plan);
                if *repeated != Some(plan.repeated()) {
                    *repeated = Some(plan.repeated());
                    sync(lease, plan.repeated()).await?;
                }
                continue;
            }
            event = async {
                if let Some(event) = pending.next() { Some(event) } else { events.recv().await }
            } => event.ok_or(End::Retry)?,
        };
        check(&event, &device)?;
        if matches!(
            event["type"].as_str(),
            Some("folders.changed" | "worktrees.changed")
        ) {
            state.folders = request(lease, "folders.history", json!({})).await?;
            continue;
        }
        for (sub, notification) in state.apply(web.upgrade().ok_or(End::Stop)?.as_ref(), &event) {
            let tx = senders
                .entry(sub.id)
                .or_insert_with(|| delivery::sender(web.clone(), sub));
            let _ = tx.send(notification);
        }
    }
}

fn check(event: &Value, device: &str) -> ResultOrEnd<()> {
    if event.is_null() {
        Err(End::Retry)
    } else if event["error"]["code"] == "not_registered"
        || (event["type"] == "device.revoked" && event["publicKey"] == device)
    {
        Err(End::Revoked)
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
}

fn save(web: &Web, host: &str, id: i64, seen: &Seen) -> bool {
    serde_json::to_string(seen)
        .is_ok_and(|s| web.auth.save_push_seen(id, host, &s).unwrap_or(false))
}

impl State {
    fn new(
        web: &Web,
        plan: Plan,
        terminals: &Value,
        folders: Value,
        children: &Value,
        pending: &[Value],
    ) -> ResultOrEnd<Self> {
        let host = plan.host.metadata.public_key;
        // A live update may already be included in a list response. For those
        // IDs compare against the last observed value, not the list.
        let live: HashSet<_> = pending.iter().flat_map(updates).map(|u| u.key).collect();
        let initial: Seen = terminals["terminals"]
            .as_array()
            .ok_or(End::Retry)?
            .iter()
            .filter_map(terminal)
            .chain(
                children["children"]
                    .as_array()
                    .ok_or(End::Retry)?
                    .iter()
                    .filter_map(child),
            )
            .filter(|u| !live.contains(&u.key))
            .filter_map(|u| Some((u.key, u.stamp?)))
            .collect();
        let mut recipients = Vec::new();
        for sub in plan.subscribers {
            let mut seen = initial.clone();
            if !live.is_empty()
                && let Some(saved) = web.auth.push_seen(sub.id, &host).map_err(|_| End::Retry)?
            {
                let prior: Seen = serde_json::from_str(&saved).map_err(|_| End::Retry)?;
                seen.extend(prior.into_iter().filter(|(key, _)| live.contains(key)));
            }
            save(web, &host, sub.id, &seen);
            recipients.push((sub, seen));
        }
        Ok(Self {
            host,
            folders,
            recipients,
        })
    }

    fn update(&mut self, web: &Web, plan: &Plan) {
        // The Host is already being monitored. Seed a new browser from its
        // current state without replaying anything to existing subscribers.
        let current = &self.recipients[0].1;
        self.recipients = plan
            .subscribers
            .iter()
            .map(|sub| {
                if !self.recipients.iter().any(|(old, _)| old.id == sub.id) {
                    save(web, &self.host, sub.id, current);
                }
                (sub.clone(), current.clone())
            })
            .collect();
    }

    fn apply(&mut self, web: &Web, event: &Value) -> Vec<(Subscriber, Notification)> {
        let mut outgoing = vec![];
        let folders = self.folders["folders"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        for update in updates(event) {
            for (sub, seen) in &mut self.recipients {
                if seen.get(&update.key).copied() == update.stamp {
                    continue;
                }
                if let Some(stamp) = update.stamp {
                    seen.insert(update.key.clone(), stamp);
                } else {
                    seen.remove(&update.key);
                }
                if save(web, &self.host, sub.id, seen)
                    && let Some(stamp) = update.stamp
                    && let Some(notification) =
                        stamp.notification(&self.host, update.item, folders, sub.settings)
                    && !web.push.displayed(&sub.browser, &notification.target)
                {
                    outgoing.push((sub.clone(), notification));
                }
            }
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

        let retry = refresh(Err(()));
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
        let subscribe = |name: &str| {
            let invite = web
                .auth
                .invite(&web.site.origin, "cli:", auth::now())
                .unwrap();
            let token = web.auth.accept(&invite.code, name, auth::now()).unwrap();
            let browser = web.auth.authenticate(&token).unwrap();
            let sub = SubscriptionInfo::new(
                "https://push.example/abc",
                &web.push.delivery.public_key,
                "AQEBAQEBAQEBAQEBAQEBAQ",
            );
            let settings = Settings {
                repeated_output: true,
                ..Default::default()
            };
            web.auth
                .configure_push(&browser, Change::Subscribe(sub, settings))
                .unwrap();
            browser.id
        };
        let first = subscribe("pc");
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
        let second = subscribe("phone");
        state.update(&web, &plan());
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
