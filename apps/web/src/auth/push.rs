use super::{Auth, Browser, Operation, Result, now};
use crate::diagnostics::Failure;
use crate::push::{Change, Settings, Subscriber};
use axum::http::StatusCode;
use iori_client_core::encode_hex;
use p256::{SecretKey, elliptic_curve::Generate};
use rusqlite::{Connection, OptionalExtension, params};
use sad_web_push::SubscriptionInfo;
use sha2::{Digest, Sha256};

pub(super) fn init(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS vapid_key(
             id INTEGER PRIMARY KEY CHECK(id=1), private_key BLOB NOT NULL);
         CREATE TABLE IF NOT EXISTS vapid_tokens(
             origin TEXT PRIMARY KEY, expires INTEGER NOT NULL, jwt TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS push_settings(
             browser_id TEXT PRIMARY KEY REFERENCES browsers(id), settings TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS push_revoked_hosts(host TEXT PRIMARY KEY);
         CREATE TABLE IF NOT EXISTS push_subscriptions(
             id INTEGER PRIMARY KEY AUTOINCREMENT, browser_id TEXT UNIQUE NOT NULL REFERENCES browsers(id),
             endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS push_seen(
             subscription_id INTEGER REFERENCES push_subscriptions(id) ON DELETE CASCADE,
             host TEXT NOT NULL, events TEXT NOT NULL, PRIMARY KEY(subscription_id,host));",
    )
}

type PushResult<T> = std::result::Result<T, Failure>;

impl Auth {
    // Push callers log at the delivery or retry boundary, once per failure.
    fn push_db<T>(
        &self,
        stage: &'static str,
        action: impl FnOnce(&Connection) -> rusqlite::Result<T>,
    ) -> PushResult<T> {
        let store = self.0.lock().map_err(|_| Failure::new(stage, "lock"))?;
        action(&store.db).map_err(|_| Failure::new(stage, "database"))
    }

    pub fn vapid_key(&self) -> PushResult<Vec<u8>> {
        self.push_db("vapid_key", |db| {
            let saved = db
                .query_row("SELECT private_key FROM vapid_key WHERE id=1", [], |row| {
                    row.get(0)
                })
                .optional()?;
            if let Some(key) = saved {
                return Ok(key);
            }
            let key = SecretKey::generate().to_bytes().to_vec();
            db.execute("INSERT INTO vapid_key VALUES(1,?1)", [&key])?;
            Ok(key)
        })
    }

    // Share a signature across simultaneous sends and server restarts. The
    // origin never includes the endpoint's capability path or query string.
    pub fn vapid_token(
        &self,
        origin: &str,
        seconds: i64,
        sign: impl FnOnce(i64) -> PushResult<String>,
    ) -> PushResult<String> {
        let store = self
            .0
            .lock()
            .map_err(|_| Failure::new("vapid_token", "lock"))?;
        let conn = &store.db;
        let database = |_| Failure::new("vapid_token", "database");
        if let Some(jwt) = conn
            .query_row(
                "SELECT jwt FROM vapid_tokens WHERE origin=?1 AND expires>?2",
                params![origin, seconds + 120],
                |row| row.get(0),
            )
            .optional()
            .map_err(database)?
        {
            return Ok(jwt);
        }
        let expires = seconds + 12 * 60 * 60;
        let jwt = sign(expires)?;
        conn.execute("DELETE FROM vapid_tokens WHERE expires<=?1", [seconds])
            .map_err(database)?;
        conn.execute(
            "INSERT OR REPLACE INTO vapid_tokens VALUES(?1,?2,?3)",
            params![origin, expires, jwt],
        )
        .map_err(database)?;
        Ok(jwt)
    }

    // Read back the settings and endpoint within the same transaction as the
    // change. An authenticated request may have lost its session while uploading.
    pub fn configure_push(
        &self,
        browser: &Browser,
        change: Change,
    ) -> Result<(Settings, Option<String>)> {
        let op = Operation("configure_push");
        let mut store = op.store(self)?;
        if browser.expired() {
            return Err(StatusCode::UNAUTHORIZED);
        }
        let tx = op.db(store.db.transaction())?;
        let id = &browser.id;
        let saved: Option<String> = op.db(tx
            .query_row(
                "SELECT settings FROM push_settings WHERE browser_id=?1",
                [id],
                |row| row.get(0),
            )
            .optional())?;
        let mut settings = saved
            .map(|s| serde_json::from_str(&s))
            .transpose()
            .map_err(|_| op.internal("invalid_settings"))?
            .unwrap_or_default();
        if let Change::Settings(patch) | Change::Subscribe(_, patch) = &change {
            settings = patch.apply(settings);
            let value =
                serde_json::to_string(&settings).map_err(|_| op.internal("invalid_settings"))?;
            op.db(tx.execute(
                "INSERT OR REPLACE INTO push_settings VALUES(?1,?2)",
                params![id, value],
            ))?;
        }
        match change {
            Change::Subscribe(sub, _) => {
                // A fresh generation also clears the previous delivery history.
                op.db(tx.execute(
                    "INSERT OR REPLACE INTO push_subscriptions(browser_id,endpoint,p256dh,auth)
                     VALUES(?1,?2,?3,?4)",
                    params![id, sub.endpoint, sub.keys.p256dh, sub.keys.auth],
                ))?;
            }
            Change::Unsubscribe => {
                op.db(tx.execute("DELETE FROM push_subscriptions WHERE browser_id=?1", [id]))?;
            }
            _ => {}
        }
        let endpoint: Option<String> = op.db(tx
            .query_row(
                "SELECT endpoint FROM push_subscriptions WHERE browser_id=?1",
                [id],
                |row| row.get(0),
            )
            .optional())?;
        op.db(tx.commit())?;
        Ok((
            settings,
            endpoint.map(|s| encode_hex(Sha256::digest(s.as_bytes()))),
        ))
    }

    pub fn subscribers(&self) -> PushResult<Vec<Subscriber>> {
        let mut store = self
            .0
            .lock()
            .map_err(|_| Failure::new("subscribers", "lock"))?;
        let (subscribers, invalid) =
            read_subscribers(&store.db).map_err(|_| Failure::new("subscribers", "database"))?;
        if invalid {
            store
                .invalid_subscriptions
                .failed(Failure::new("subscribers", "invalid_record"));
        } else {
            store.invalid_subscriptions.recovered();
        }
        Ok(subscribers)
    }

    // A change to the selected Host or its addresses is not a new pairing.
    // Preserve revocations through server restarts until a pair request succeeds.
    pub fn set_push_revoked(&self, host: &str, revoked: bool) -> PushResult<()> {
        let (stage, sql) = if revoked {
            (
                "save_revoked",
                "INSERT OR IGNORE INTO push_revoked_hosts VALUES(?1)",
            )
        } else {
            (
                "clear_revoked",
                "DELETE FROM push_revoked_hosts WHERE host=?1",
            )
        };
        self.push_db(stage, |db| db.execute(sql, [host]).map(|_| ()))
    }

    pub fn revoked_push_hosts(&self) -> PushResult<std::collections::HashSet<String>> {
        self.push_db("load_revoked", |db| {
            let mut statement = db.prepare("SELECT host FROM push_revoked_hosts")?;
            statement.query_map([], |row| row.get(0))?.collect()
        })
    }

    pub fn expire_push(&self, id: i64, endpoint: &str) -> PushResult<bool> {
        self.push_db("expire", |db| {
            Ok(db.execute(
                "DELETE FROM push_subscriptions WHERE id=?1 AND endpoint=?2",
                params![id, endpoint],
            )? != 0)
        })
    }

    // A subscription ID is a generation, including when the same endpoint
    // is registered again. Check the current session and settings together.
    pub fn active_push_settings(&self, id: i64) -> PushResult<Option<Settings>> {
        let saved: Option<String> = self.push_db("check_subscription", |db| {
            db.query_row(
                "SELECT c.settings FROM push_subscriptions p
                 JOIN push_settings c USING(browser_id) JOIN sessions s USING(browser_id)
                 JOIN browsers b ON b.id=p.browser_id
                 WHERE p.id=?1 AND s.expires_at>?2 AND b.revoked_at IS NULL",
                params![id, now()],
                |row| row.get(0),
            )
            .optional()
        })?;
        saved
            .map(|s| serde_json::from_str(&s))
            .transpose()
            .map_err(|_| Failure::new("check_subscription", "invalid_settings"))
    }

    pub fn push_seen(&self, id: i64, host: &str) -> PushResult<Option<String>> {
        self.push_db("load_seen", |db| {
            db.query_row(
                "SELECT events FROM push_seen WHERE subscription_id=?1 AND host=?2",
                params![id, host],
                |row| row.get(0),
            )
            .optional()
        })
    }

    pub fn save_push_seen(&self, id: i64, host: &str, events: &str) -> PushResult<bool> {
        // Deleting a subscription must also invalidate work queued for delivery.
        self.push_db("save_seen", |db| {
            Ok(db.execute(
                "INSERT OR REPLACE INTO push_seen
             SELECT id,?2,?3 FROM push_subscriptions WHERE id=?1",
                params![id, host, events],
            )? != 0)
        })
    }
}

fn read_subscribers(db: &Connection) -> rusqlite::Result<(Vec<Subscriber>, bool)> {
    db.execute(
        "DELETE FROM push_subscriptions WHERE NOT EXISTS (
            SELECT 1 FROM sessions s JOIN browsers b ON b.id=s.browser_id
            WHERE b.id=push_subscriptions.browser_id AND b.revoked_at IS NULL AND s.expires_at>?1)",
        [now()],
    )?;
    let mut statement = db.prepare(
        "SELECT p.id,p.browser_id,p.endpoint,p.p256dh,p.auth,c.settings,MAX(s.expires_at)
         FROM push_subscriptions p LEFT JOIN push_settings c USING(browser_id)
         JOIN sessions s USING(browser_id) GROUP BY p.id",
    )?;
    let mut rows = statement.query([])?;
    let mut subscribers = Vec::new();
    let mut invalid = false;
    // A SQLite step error invalidates the whole plan. A bad value in one row
    // must not discard the other browsers' subscriptions.
    while let Some(row) = rows.next()? {
        let decode = || -> Option<Subscriber> {
            Some(Subscriber {
                id: row.get(0).ok()?,
                browser: row.get(1).ok()?,
                subscription: SubscriptionInfo::new(
                    row.get::<_, String>(2).ok()?,
                    row.get(3).ok()?,
                    row.get(4).ok()?,
                ),
                settings: serde_json::from_str(&row.get::<_, String>(5).ok()?).ok()?,
                expires: row.get(6).ok()?,
            })
        };
        if let Some(subscriber) = decode() {
            subscribers.push(subscriber);
        } else {
            invalid = true;
        }
    }
    Ok((subscribers, invalid))
}
