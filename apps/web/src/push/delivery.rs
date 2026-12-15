use super::{Subscriber, notification::Notification};
use crate::{
    auth::{Auth, now},
    http::Web,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use p256::PublicKey;
use sad_web_push::{
    ContentEncoding, HyperWebPushClient, PartialVapidSignatureBuilder, SubscriptionInfo,
    VapidSignature, VapidSignatureBuilder, WebPushClient, WebPushError, WebPushMessageBuilder,
};
use std::{io, sync::Weak};
use tokio::sync::{OnceCell, mpsc};
use url::Url;

const SUBJECT: &str = "https://github.com/ioriapp/iori";

pub(super) fn valid(sub: &SubscriptionInfo) -> bool {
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
    #[cfg(test)]
    pub mock: std::sync::OnceLock<std::net::SocketAddr>,
}

impl Delivery {
    pub fn new(auth: &Auth) -> io::Result<Self> {
        let private = auth
            .vapid_key()
            .map_err(|_| io::Error::other("could not load VAPID key"))?;
        let key = VapidSignatureBuilder::from_base64_no_sub(&URL_SAFE_NO_PAD.encode(private))
            .map_err(|_| io::Error::other("invalid VAPID key"))?;
        Ok(Self {
            public_key: URL_SAFE_NO_PAD.encode(key.get_public_key()),
            key,
            client: OnceCell::new(),
            #[cfg(test)]
            mock: Default::default(),
        })
    }

    fn signature(
        &self,
        auth: &Auth,
        sub: &SubscriptionInfo,
        seconds: i64,
    ) -> Result<VapidSignature, WebPushError> {
        // The subject and signing key are constant for this server. Only the
        // origin varies, even across browsers with different endpoint paths.
        let origin = Url::parse(&sub.endpoint)
            .map_err(|_| WebPushError::InvalidUri)?
            .origin()
            .ascii_serialization();
        let token = auth
            .vapid_token(&origin, seconds, |expires| {
                let mut builder = self.key.clone().add_sub_info(sub);
                builder.add_claim("aud", origin.as_str());
                builder.add_claim("sub", SUBJECT);
                builder.add_claim("exp", expires);
                builder.build().ok().map(|s| s.auth_t)
            })
            .map_err(|_| WebPushError::Unspecified)?;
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
    ) -> Result<(), WebPushError> {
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
            .await?;
        let sub = &subscriber.subscription;
        let payload = serde_json::to_vec(notification).map_err(|_| WebPushError::Unspecified)?;
        let mut builder = WebPushMessageBuilder::new(sub);
        builder.set_vapid_signature(self.signature(&web.auth, sub, now() / 1000)?);
        builder.set_ttl(86_400);
        builder.set_payload(ContentEncoding::Aes128Gcm, &payload);
        let message = builder.build()?;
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
            || web
                .push
                .displayed(&subscriber.browser, &notification.target)
            || !web.auth.push_active(subscriber.id)
        {
            return Ok(());
        }
        client.send(message).await
    }
}

// Preserve event order per browser and Host. A slow waiting notification
// must not overtake the completion replacing it, or stall other browsers.
pub(super) fn sender(
    web: Weak<Web>,
    subscriber: Subscriber,
) -> mpsc::UnboundedSender<Notification> {
    let (tx, mut rx) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Some(notification) = rx.recv().await {
            let Some(web) = web.upgrade() else { break };
            if rx.is_closed() {
                break;
            }
            deliver(&web, &subscriber, &notification).await;
        }
    });
    tx
}

async fn deliver(web: &Web, subscriber: &Subscriber, notification: &Notification) {
    let sub = &subscriber.subscription;
    // Errors can include a response body and capability URL. Never log them.
    if matches!(
        web.push.delivery.send(web, subscriber, notification).await,
        Err(WebPushError::EndpointNotFound(_) | WebPushError::EndpointNotValid(_))
    ) && web
        .auth
        .expire_push(subscriber.id, &sub.endpoint)
        .unwrap_or(false)
    {
        web.push.refresh();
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
    use axum::{Router, http::StatusCode, routing::post};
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
    fn jwt_is_reused_for_the_same_origin_only_until_expiry() {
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
        assert_eq!(first, sign("https://push.example:443/def", 4599));
        assert_ne!(first, sign("https://push.example:8443/abc", 4599));
        assert_ne!(
            first,
            sign("https://push.example/abc", claims["exp"].as_i64().unwrap())
        );
    }

    #[tokio::test]
    async fn only_an_expired_destination_is_deleted_after_a_delivery_error() {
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
        let subscribe = |endpoint: &str| {
            let key = SecretKey::generate();
            let sub = SubscriptionInfo::new(
                endpoint.to_owned(),
                URL_SAFE_NO_PAD.encode(key.public_key().to_sec1_point(false).as_bytes()),
                URL_SAFE_NO_PAD.encode([3; 16]),
            );
            web.auth
                .configure_push(&browser, Change::Subscribe(sub, Settings::default()))
                .unwrap();
        };
        let item = json!({"id":"t","cli":{"name":"CLI"},"cwd":"/a","title":"Done"});
        for status in [StatusCode::NOT_FOUND, StatusCode::GONE] {
            subscribe("https://push.example/old");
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
                    subscribe("https://push.example/new");
                }
                reply.send(status).unwrap();
                pending.await.unwrap();
                assert_eq!(web.auth.subscribers().unwrap().is_empty(), !replace);
            }
        }
    }
}
