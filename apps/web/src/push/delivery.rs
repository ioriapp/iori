use super::{Subscriber, monitor::Current, notification::Notification};
use crate::{
    auth::{Auth, now},
    diagnostics::{Failure, lock},
    http::Web,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use p256::PublicKey;
use sad_web_push::{
    ContentEncoding, HyperWebPushClient, PartialVapidSignatureBuilder, SubscriptionInfo, Urgency,
    VapidSignature, VapidSignatureBuilder, WebPushClient, WebPushError, WebPushMessageBuilder,
};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    io,
    sync::{Arc, Mutex, Weak},
    time::Duration,
};
use tokio::{
    sync::OnceCell,
    time::{Instant, sleep_until},
};
use url::Url;

const SUBJECT: &str = "https://github.com/ioriapp/iori";
const QUEUE_CAPACITY: usize = 64;
const MAX_RETRIES: u8 = 2;
const FRESHNESS: Duration = Duration::from_secs(5 * 60);
const MAX_DELAY: Duration = Duration::from_secs(60 * 60);

fn retry_delay(error: &WebPushError, failures: u32) -> Option<Duration> {
    let after = match error {
        WebPushError::TooManyRequests { retry_after, .. }
        | WebPushError::ServerError { retry_after, .. } => *retry_after,
        _ => return None,
    };
    let delay = after.unwrap_or_else(|| {
        // Double the 5–10 second range on each consecutive failure.
        let base = 5000_u64 << failures.min(10);
        Duration::from_millis(base + getrandom::u64().unwrap_or_default() % base)
    });
    Some(delay.min(MAX_DELAY))
}

pub(crate) fn valid(sub: &SubscriptionInfo) -> bool {
    let endpoint = &sub.endpoint;
    // An empty message applies the library's endpoint policy without
    // performing any DNS lookup or sending a test notification.
    endpoint.len() <= 2048
        && endpoint.starts_with("https://")
        && !endpoint
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
        && Url::parse(endpoint).is_ok_and(|u| u.fragment().is_none())
        && WebPushMessageBuilder::new(sub).build().is_ok()
        && URL_SAFE_NO_PAD
            .decode(&sub.keys.auth)
            .is_ok_and(|v| v.len() == 16)
        && URL_SAFE_NO_PAD
            .decode(&sub.keys.p256dh)
            .is_ok_and(|v| v.len() == 65 && v[0] == 4 && PublicKey::from_sec1_bytes(&v).is_ok())
}

pub(super) struct Delivery {
    pub public_key: String,
    key: PartialVapidSignatureBuilder,
    client: OnceCell<HyperWebPushClient>,
    queues: Mutex<HashMap<i64, Queue>>,
    #[cfg(test)]
    pub mock: std::sync::OnceLock<std::net::SocketAddr>,
}

impl Delivery {
    pub fn new(auth: &Auth) -> io::Result<Self> {
        let private = auth
            .vapid_key()
            .map_err(|failure| failure.advice("could not load VAPID key"))?;
        let key = VapidSignatureBuilder::from_base64_no_sub(&URL_SAFE_NO_PAD.encode(private))
            .map_err(|_| Failure::new("vapid_key", "invalid_key").advice("invalid VAPID key"))?;
        Ok(Self {
            public_key: URL_SAFE_NO_PAD.encode(key.get_public_key()),
            key,
            client: OnceCell::new(),
            queues: Mutex::default(),
            #[cfg(test)]
            mock: Default::default(),
        })
    }

    fn signature(
        &self,
        auth: &Auth,
        sub: &SubscriptionInfo,
        seconds: i64,
    ) -> Result<VapidSignature, Failure> {
        // The subject and signing key are constant for this server. Only the
        // origin varies, even across browsers with different endpoint paths.
        let origin = Url::parse(&sub.endpoint)
            .map_err(|_| Failure::new("sign", "invalid_uri"))?
            .origin()
            .ascii_serialization();
        let token = auth.vapid_token(&origin, seconds, |expires| {
            let mut builder = self.key.clone().add_sub_info(sub);
            builder.add_claim("aud", origin.as_str());
            builder.add_claim("sub", SUBJECT);
            builder.add_claim("exp", expires);
            builder
                .build()
                .map(|s| s.auth_t)
                .map_err(|error| Failure::new("sign", error.short_description()))
        })?;
        Ok(VapidSignature {
            auth_t: token,
            auth_k: self.key.get_public_key(),
        })
    }

    async fn send(
        &self,
        web: &Web,
        subscriber: &Subscriber,
        notification: &Notification,
        failures: u32,
        current: impl FnOnce() -> bool,
    ) -> Result<Option<Duration>, Failure> {
        let client = self
            .client
            .get_or_try_init(|| async {
                #[cfg(test)]
                if self.mock.get().is_some() {
                    return HyperWebPushClient::builder()
                        .allow_insecure_endpoints(true)
                        .build();
                }
                tokio::task::spawn_blocking(HyperWebPushClient::new)
                    .await
                    .map_err(|_| WebPushError::Unspecified)?
            })
            .await
            .map_err(|error| Failure::new("client", error.short_description()))?;
        let sub = &subscriber.subscription;
        let payload =
            serde_json::to_vec(notification).map_err(|_| Failure::new("payload", "serialize"))?;
        let mut builder = WebPushMessageBuilder::new(sub);
        builder.set_vapid_signature(self.signature(&web.auth, sub, now() / 1000)?);
        builder.set_ttl(86_400);
        // Topic is visible to the push service. Scope the notification tag
        // to this browser without disclosing the Host or destination.
        let topic = Sha256::new()
            .chain_update(subscriber.browser.as_bytes())
            .chain_update([0])
            .chain_update(notification.id.as_bytes())
            .finalize();
        builder.set_topic(URL_SAFE_NO_PAD.encode(&topic[..24]));
        if notification.stamp.needs_input() {
            builder.set_urgency(Urgency::High);
        }
        builder.set_payload(ContentEncoding::Aes128Gcm, &payload);
        let message = builder
            .build()
            .map_err(|error| Failure::new("build", error.short_description()))?;
        #[cfg(test)]
        let message = if let Some(addr) = self.mock.get() {
            sad_web_push::WebPushMessage {
                endpoint: format!("http://{addr}/").parse().unwrap(),
                ..message
            }
        } else {
            message
        };
        if subscriber.expires <= now()
            || !web
                .auth
                .active_push_settings(subscriber.id)?
                .is_some_and(|settings| notification.stamp.enabled(settings))
            || web
                .push
                .displayed(&subscriber.browser, &notification.target)
            || !current()
        {
            return Ok(None);
        }
        match client.send(message).await {
            Ok(()) => Ok(None),
            Err(WebPushError::EndpointNotFound(_) | WebPushError::EndpointNotValid(_)) => {
                if web.auth.expire_push(subscriber.id, &sub.endpoint)? {
                    web.push.refresh();
                }
                Ok(None)
            }
            Err(error) => {
                // ErrorInfo.code may come from the response body. Only these
                // send-time variants identify one HTTP status unambiguously.
                let status = match error {
                    WebPushError::BadRequest(_) => Some(400),
                    WebPushError::Unauthorized(_) => Some(401),
                    WebPushError::PayloadTooLarge => Some(413),
                    WebPushError::TooManyRequests { .. } => Some(429),
                    _ => None,
                };
                Failure {
                    stage: "send",
                    reason: error.short_description(),
                    status,
                }
                .log("push-delivery-failed");
                Ok(retry_delay(&error, failures))
            }
        }
    }

    pub fn enqueue(
        &self,
        web: &Arc<Web>,
        subscriber: Subscriber,
        notification: Notification,
        current: Current,
    ) {
        let id = subscriber.id;
        let mut queues = lock(&self.queues, "delivery");
        let queue = queues.entry(id).or_insert_with(|| {
            tokio::spawn(run(Arc::downgrade(web), id));
            Queue::default()
        });
        queue.insert(Job {
            subscriber,
            notification,
            current,
            expires: Instant::now() + FRESHNESS,
        });
    }

    pub fn cancel(&self, browser: &str, cancel: impl Fn(&Notification) -> bool) {
        for queue in lock(&self.queues, "delivery").values_mut() {
            queue
                .pending
                .retain(|(job, _)| job.subscriber.browser != browser || !cancel(&job.notification));
        }
    }

    fn next(&self, id: i64) -> Option<Arc<Job>> {
        let mut queues = lock(&self.queues, "delivery");
        let job = queues.get(&id)?.pending.front().map(|(job, _)| job.clone());
        if job.is_none() {
            queues.remove(&id);
        }
        job
    }
}

struct Job {
    subscriber: Subscriber,
    notification: Notification,
    current: Current,
    expires: Instant,
}

impl Job {
    fn active(&self) -> bool {
        self.expires > Instant::now() && self.current.active(self.subscriber.id)
    }
}

#[derive(Default)]
struct Queue {
    // The front remains replaceable during both the request and its cooldown.
    pending: VecDeque<(Arc<Job>, u8)>,
    next_allowed_at: Option<Instant>,
}

impl Queue {
    fn insert(&mut self, job: Job) {
        if self.next_allowed_at.is_some_and(|at| at >= job.expires) {
            Failure::new("delivery", "cooldown_expired").log("push-delivery-failed");
            return;
        }
        self.pending
            .retain(|(old, _)| old.notification.id != job.notification.id && old.active());
        self.pending.push_back((Arc::new(job), 0));
        if self.pending.len() > QUEUE_CAPACITY {
            let oldest = self
                .pending
                .iter()
                .position(|(job, _)| !job.notification.stamp.needs_input())
                .unwrap_or(0);
            self.pending.remove(oldest);
            Failure::new("delivery", "queue_full").log("push-delivery-failed");
        }
    }

    fn is_front(&self, job: &Arc<Job>) -> bool {
        self.pending
            .front()
            .is_some_and(|(pending, _)| Arc::ptr_eq(pending, job))
    }

    fn finish(&mut self, job: &Arc<Job>, delay: Option<Duration>) -> Option<Instant> {
        self.next_allowed_at = delay.map(|wait| Instant::now() + wait);
        if let Some(at) = self.next_allowed_at {
            // Discard payloads that cannot be sent while fresh, including
            // those added during the request. The cooldown still applies.
            self.pending.retain(|(queued, _)| queued.expires > at);
        }
        if let Some((front, retries)) = self.pending.front_mut()
            && Arc::ptr_eq(front, job)
        {
            if delay.is_some() && *retries < MAX_RETRIES {
                *retries += 1;
            } else {
                self.pending.pop_front();
            }
        }
        self.next_allowed_at
    }
}

// Exactly one worker owns the subscription's cooldown across all Hosts. Keep
// its entry even if the last attempt failed or the waiting job was removed.
async fn run(server: Weak<Web>, id: i64) {
    let mut failures = 0;
    loop {
        let next_allowed_at = {
            let Some(web) = server.upgrade() else { return };
            let delivery = &web.push.delivery;
            let Some(job) = delivery.next(id) else { return };
            let current = || job.active() && lock(&delivery.queues, "delivery")[&id].is_front(&job);
            let delay = if job.active() {
                delivery
                    .send(&web, &job.subscriber, &job.notification, failures, current)
                    .await
                    .unwrap_or_else(|failure| {
                        failure.log("push-delivery-failed");
                        None
                    })
            } else {
                None
            };
            lock(&delivery.queues, "delivery")
                .get_mut(&id)
                .unwrap()
                .finish(&job, delay)
        };
        if let Some(next) = next_allowed_at {
            failures += 1;
            sleep_until(next).await;
        } else {
            failures = 0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        auth,
        http::Site,
        push::{Change, Settings, notification::Stamp},
    };
    use axum::{
        Json, Router,
        http::{
            HeaderMap, StatusCode,
            header::{AUTHORIZATION, RETRY_AFTER},
        },
        routing::post,
    };
    use p256::{
        SecretKey,
        elliptic_curve::{Generate, sec1::ToSec1Point},
    };
    use serde_json::{Value, json};
    use tokio::{
        net::TcpListener,
        sync::{mpsc, oneshot},
    };

    #[test]
    fn concurrent_sends_refresh_the_same_origin_jwt_two_minutes_before_expiry() {
        let dir = tempfile::tempdir().unwrap();
        let auth = Auth::open(dir.path()).unwrap();
        let sign = |endpoint: &str, now| {
            Delivery::new(&auth)
                .unwrap()
                .signature(&auth, &SubscriptionInfo::new(endpoint, "", ""), now)
                .unwrap()
        };
        let first = sign("https://push.example/abc", 1000);
        let claims: Value = serde_json::from_slice(
            &URL_SAFE_NO_PAD
                .decode(first.auth_t.split('.').nth(1).unwrap())
                .unwrap(),
        )
        .unwrap();
        assert_eq!(claims["sub"], "https://github.com/ioriapp/iori");
        assert_eq!(claims["aud"], "https://push.example");
        let expires = claims["exp"].as_i64().unwrap();
        assert_eq!(expires, 1000 + 12 * 60 * 60);
        assert!(first == sign("https://push.example:443/def", expires - 121));
        assert!(first != sign("https://push.example:8443/abc", expires - 121));
        let barrier = std::sync::Barrier::new(2);
        let renew = || {
            barrier.wait();
            sign("https://push.example/abc", expires - 120)
        };
        let (a, b) = std::thread::scope(|scope| {
            let a = scope.spawn(renew);
            (renew(), a.join().unwrap())
        });
        assert!(a != first);
        assert!(b == a);
        assert!(a == sign("https://push.example/abc", expires));
    }

    async fn setup() -> (tempfile::TempDir, std::sync::Arc<Web>, auth::Browser) {
        let dir = tempfile::tempdir().unwrap();
        let web = Web::open(
            dir.path(),
            Site::parse("https://web.example").unwrap(),
            Default::default(),
        )
        .await
        .unwrap();
        let invite = web
            .auth
            .invite(&web.site.origin, "cli:", auth::now())
            .unwrap();
        let token = web
            .auth
            .accept(&invite.code, "device", auth::now())
            .unwrap();
        let browser = web.auth.authenticate(&token).unwrap();
        (dir, web, browser)
    }

    fn subscribe(web: &Web, browser: &auth::Browser, endpoint: &str) -> Subscriber {
        let key = SecretKey::generate();
        let sub = SubscriptionInfo::new(
            endpoint.to_owned(),
            URL_SAFE_NO_PAD.encode(key.public_key().to_sec1_point(false).as_bytes()),
            URL_SAFE_NO_PAD.encode([3; 16]),
        );
        let patch = serde_json::from_value(json!({"repeatedOutput":true})).unwrap();
        web.auth
            .configure_push(browser, Change::Subscribe(sub, patch))
            .unwrap();
        web.auth.subscribers().unwrap().pop().unwrap()
    }

    async fn deliver(
        web: &Web,
        subscriber: &Subscriber,
        notification: &Notification,
    ) -> Option<Duration> {
        web.push
            .delivery
            .send(web, subscriber, notification, 0, || true)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn delivery_failures_log_only_fixed_fields_and_preserve_the_subscription() {
        // Isolate stderr from the other tests, including the library's own output.
        const CHILD: &str = "IORI_WEB_DELIVERY_TEST";
        if std::env::var_os(CHILD).is_none() {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    std::thread::current().name().unwrap(),
                    "--nocapture",
                ])
                .env(CHILD, "1")
                .output()
                .unwrap();
            let stderr = String::from_utf8(output.stderr).unwrap();
            assert!(output.status.success(), "{stderr}");
            assert_eq!(
                stderr.lines().collect::<Vec<_>>(),
                [
                    "iori-web push-delivery-failed stage=send reason=unspecified",
                    "iori-web push-delivery-failed stage=send reason=bad_request status=400",
                    "iori-web push-delivery-failed stage=send reason=unauthorized status=401",
                    "iori-web push-delivery-failed stage=send reason=other",
                    "iori-web push-delivery-failed stage=send reason=unauthorized status=401",
                    "iori-web push-delivery-failed stage=send reason=other",
                    "iori-web push-delivery-failed stage=send reason=too_many_requests status=429",
                    "iori-web push-delivery-failed stage=send reason=server_error",
                ]
            );
            return;
        }
        let (_dir, web, browser) = setup().await;
        let subscriber = subscribe(&web, &browser, "https://push.example/private-endpoint");
        let notice = Stamp::Done(1, false)
            .notification(
                "host",
                &json!({"id":"t","cli":{"name":"CLI"},"cwd":"/private","title":"private title"}),
                &[],
                Settings::default(),
            )
            .unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        web.push.mock_endpoint(listener.local_addr().unwrap());
        let (retry, ()) = tokio::join!(deliver(&web, &subscriber, &notice), async {
            drop(listener.accept().await.unwrap());
        });
        assert!(retry.is_none());
        let responses = [400, 401, 403, 401, 403, 429, 503, 201];
        let (tx, mut requests) = mpsc::unbounded_channel();
        let statuses = std::sync::Arc::new(std::sync::Mutex::new(responses.into_iter()));
        let handler = move |headers: HeaderMap| async move {
            let status = statuses.lock().unwrap().next().unwrap();
            tx.send((status, headers[AUTHORIZATION].clone())).unwrap();
            (
                StatusCode::from_u16(status).unwrap(),
                Json(json!({
                    "code":if status < 429 { 429 } else { 410 },
                    "errno":1,"error":"private error","message":"private response body"
                })),
            )
        };
        tokio::spawn(async move {
            axum::serve(listener, Router::new().route("/", post(handler)))
                .await
                .unwrap()
        });
        let mut authorization = None;
        for status in responses {
            assert!(web.auth.subscribers().unwrap() == std::slice::from_ref(&subscriber));
            let retry = deliver(&web, &subscriber, &notice).await;
            assert_eq!(retry.is_some(), matches!(status, 429 | 503));
            let (actual, token) = requests.try_recv().unwrap();
            assert_eq!(actual, status);
            assert!(authorization.get_or_insert_with(|| token.clone()) == &token);
        }
        assert!(web.auth.subscribers().unwrap() == [subscriber]);
    }

    #[tokio::test]
    async fn retry_after_dates_seconds_and_backoff_are_bounded_and_timeout_is_final() {
        let (_dir, web, browser) = setup().await;
        let subscriber = subscribe(&web, &browser, "https://push.example/token");
        let notice = Stamp::Done(1, false)
            .notification(
                "host",
                &json!({"id":"t","cli":{"name":"CLI"},"cwd":"/dir"}),
                &[],
                Settings::default(),
            )
            .unwrap();
        let replies = [
            (429, None),
            (503, None),
            (429, Some("42")),
            (500, Some("Wed, 21 Oct 2015 07:28:00 GMT")),
            (503, Some("Thu, 31 Dec 2099 23:59:59 GMT")),
            (429, Some("31536000")),
        ];
        let responses = Arc::new(Mutex::new(replies.into_iter()));
        let handler = move || async move {
            let (status, after) = responses.lock().unwrap().next().unwrap();
            let mut headers = HeaderMap::new();
            if let Some(value) = after {
                headers.insert(RETRY_AFTER, value.parse().unwrap());
            }
            (StatusCode::from_u16(status).unwrap(), headers)
        };
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        web.push.mock_endpoint(listener.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(listener, Router::new().route("/", post(handler)))
                .await
                .unwrap()
        });
        let mut delays = vec![];
        for failures in 0..replies.len() {
            let delay = web
                .push
                .delivery
                .send(&web, &subscriber, &notice, failures as u32, || true)
                .await
                .unwrap()
                .unwrap();
            delays.push(delay.as_secs());
        }
        assert!((5..10).contains(&delays[0]));
        assert!((10..20).contains(&delays[1]));
        assert_eq!(&delays[2..], &[42, 0, 3600, 3600]);

        let (_dir, web, browser) = setup().await;
        let subscriber = subscribe(&web, &browser, "https://push.example/timeout");
        let silent = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        web.push.mock_endpoint(silent.local_addr().unwrap());
        let client = HyperWebPushClient::builder()
            .allow_insecure_endpoints(true)
            .timeout(Duration::ZERO)
            .build()
            .unwrap();
        assert!(web.push.delivery.client.set(client).is_ok());
        assert!(deliver(&web, &subscriber, &notice).await.is_none());
        assert!(web.auth.subscribers().unwrap() == [subscriber]);
    }

    #[tokio::test]
    async fn urgency_and_opaque_topics_follow_the_notification_kind_and_tag() {
        let (_dir, web, browser) = setup().await;
        let subscriber = subscribe(&web, &browser, "https://push.example/abc");
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        web.push.mock_endpoint(listener.local_addr().unwrap());
        let (tx, mut requests) = mpsc::unbounded_channel();
        let handler = move |headers: HeaderMap| async move {
            tx.send(headers).unwrap();
            StatusCode::CREATED
        };
        tokio::spawn(async move {
            axum::serve(listener, Router::new().route("/", post(handler)))
                .await
                .unwrap()
        });
        let terminal = |kind| {
            json!({"id":"t","cli":{"name":"CLI"},"cwd":"/a",
            "cliStatus":{"attention":{"kind":kind}}})
        };
        let mut topics = Vec::new();
        for (stamp, item, urgent) in [
            (Stamp::Waiting(Some(1)), terminal("approval"), true),
            (Stamp::Waiting(Some(2)), terminal("question"), true),
            (
                Stamp::Candidate,
                json!({"id":"child","state":"waiting","waiting":"candidates",
                "title":"Build","teamId":"team"}),
                true,
            ),
            (Stamp::Done(3, false), terminal(""), false),
            (Stamp::Repeated(4), terminal(""), false),
        ] {
            let settings = Settings {
                repeated_output: true,
                ..Default::default()
            };
            let notice = stamp
                .notification("private-host-key", &item, &[], settings)
                .unwrap();
            deliver(&web, &subscriber, &notice).await;
            let headers = requests.try_recv().unwrap();
            let topic = headers["topic"].to_str().unwrap();
            assert_eq!(topic.len(), 32);
            assert_eq!(URL_SAFE_NO_PAD.decode(topic).unwrap().len(), 24);
            assert!(!topic.contains("private-host-key"));
            topics.push(topic.to_owned());
            assert_eq!(
                headers
                    .get("urgency")
                    .map_or("normal", |v| v.to_str().unwrap()),
                if urgent { "high" } else { "normal" }
            );
        }
        assert!(topics[0] == topics[1] && topics[0] == topics[3]);
        assert!(topics[0] != topics[2] && topics[0] != topics[4] && topics[2] != topics[4]);
    }

    #[tokio::test]
    async fn only_an_expired_destination_is_deleted_after_a_delivery_error() {
        let (_dir, web, browser) = setup().await;
        let (tx, mut responses) = mpsc::unbounded_channel::<oneshot::Sender<StatusCode>>();
        let handler = move || async move {
            let (reply, rx) = oneshot::channel();
            tx.send(reply).unwrap();
            rx.await.unwrap()
        };
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        web.push.mock_endpoint(listener.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(listener, Router::new().route("/", post(handler)))
                .await
                .unwrap()
        });
        let item = json!({"id":"t","cli":{"name":"CLI"},"cwd":"/a","title":"Done"});
        for status in [StatusCode::NOT_FOUND, StatusCode::GONE] {
            subscribe(&web, &browser, "https://push.example/old");
            for replace in [true, false] {
                let subscriber = web.auth.subscribers().unwrap().pop().unwrap();
                let message = Stamp::Done(1, false)
                    .notification("host", &item, &[], Settings::default())
                    .unwrap();
                let server = web.clone();
                let pending =
                    tokio::spawn(async move { deliver(&server, &subscriber, &message).await });
                let reply = responses.recv().await.unwrap();
                if replace {
                    subscribe(&web, &browser, "https://push.example/new");
                }
                reply.send(status).unwrap();
                pending.await.unwrap();
                assert_eq!(web.auth.subscribers().unwrap().is_empty(), !replace);
            }
        }
    }
}
