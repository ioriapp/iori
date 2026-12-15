use super::{Auth, Browser, INTERNAL, Result, db, now};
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

impl Auth {
    pub fn vapid_key(&self) -> Result<Vec<u8>> {
        let store = self.0.lock().map_err(|_| INTERNAL)?;
        let saved = db(store
            .db
            .query_row("SELECT private_key FROM vapid_key WHERE id=1", [], |row| {
                row.get(0)
            })
            .optional())?;
        if let Some(key) = saved {
            return Ok(key);
        }
        let key = SecretKey::generate().to_bytes().to_vec();
        db(store
            .db
            .execute("INSERT INTO vapid_key VALUES(1,?1)", [&key]))?;
        Ok(key)
    }

    // Share a signature across simultaneous sends and server restarts. The
    // origin never includes the endpoint's capability path or query string.
    pub fn vapid_token(
        &self,
        origin: &str,
        seconds: i64,
        sign: impl FnOnce(i64) -> Option<String>,
    ) -> Result<String> {
        let store = self.0.lock().map_err(|_| INTERNAL)?;
        let conn = &store.db;
        if let Some(jwt) = db(conn
            .query_row(
                "SELECT jwt FROM vapid_tokens WHERE origin=?1 AND expires>?2",
                params![origin, seconds],
                |row| row.get(0),
            )
            .optional())?
        {
            return Ok(jwt);
        }
        let expires = seconds + 12 * 60 * 60;
        let jwt = sign(expires).ok_or(INTERNAL)?;
        db(conn.execute("DELETE FROM vapid_tokens WHERE expires<=?1", [seconds]))?;
        db(conn.execute(
            "INSERT OR REPLACE INTO vapid_tokens VALUES(?1,?2,?3)",
            params![origin, expires, jwt],
        ))?;
        Ok(jwt)
    }

    // Read back the settings and endpoint within the same transaction as the
    // change. An authenticated request may have lost its session while uploading.
    pub fn configure_push(
        &self,
        browser: &Browser,
        change: Change,
    ) -> Result<(Settings, Option<String>)> {
        let mut store = self.0.lock().map_err(|_| INTERNAL)?;
        if browser.expired() {
            return Err(StatusCode::UNAUTHORIZED);
        }
        let tx = db(store.db.transaction())?;
        let id = &browser.id;
        if let Change::Settings(settings) | Change::Subscribe(_, settings) = &change {
            let value = serde_json::to_string(settings).map_err(|_| INTERNAL)?;
            db(tx.execute(
                "INSERT OR REPLACE INTO push_settings VALUES(?1,?2)",
                params![id, value],
            ))?;
        }
        match change {
            Change::Subscribe(sub, _) => {
                // A fresh generation also clears the previous delivery history.
                db(tx.execute(
                    "INSERT OR REPLACE INTO push_subscriptions(browser_id,endpoint,p256dh,auth)
                     VALUES(?1,?2,?3,?4)",
                    params![id, sub.endpoint, sub.keys.p256dh, sub.keys.auth],
                ))?;
            }
            Change::Unsubscribe => {
                db(tx.execute("DELETE FROM push_subscriptions WHERE browser_id=?1", [id]))?;
            }
            _ => {}
        }
        let (settings, endpoint): (Option<String>, Option<String>) = db(tx.query_row(
            "SELECT (SELECT settings FROM push_settings WHERE browser_id=?1),
                    (SELECT endpoint FROM push_subscriptions WHERE browser_id=?1)",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ))?;
        let settings = settings
            .map(|s| serde_json::from_str(&s))
            .transpose()
            .map_err(|_| INTERNAL)?
            .unwrap_or_default();
        db(tx.commit())?;
        Ok((
            settings,
            endpoint.map(|s| encode_hex(Sha256::digest(s.as_bytes()))),
        ))
    }

    pub fn subscribers(&self) -> Result<Vec<Subscriber>> {
        let store = self.0.lock().map_err(|_| INTERNAL)?;
        db(store.db.execute(
            "DELETE FROM push_subscriptions WHERE NOT EXISTS (
                SELECT 1 FROM sessions s JOIN browsers b ON b.id=s.browser_id
                WHERE b.id=push_subscriptions.browser_id AND b.revoked_at IS NULL AND s.expires_at>?1)",
            [now()],
        ))?;
        let mut statement = db(store.db.prepare(
            "SELECT p.id,p.browser_id,p.endpoint,p.p256dh,p.auth,c.settings,MAX(s.expires_at)
             FROM push_subscriptions p JOIN push_settings c USING(browser_id)
             JOIN sessions s USING(browser_id) GROUP BY p.id",
        ))?;
        let rows = db(statement.query_map([], |row| {
            let settings: String = row.get(5)?;
            Ok(Subscriber {
                id: row.get(0)?,
                browser: row.get(1)?,
                subscription: SubscriptionInfo::new(
                    row.get::<_, String>(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ),
                settings: serde_json::from_str(&settings).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        5,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?,
                expires: row.get(6)?,
            })
        }))?;
        db(rows.collect())
    }

    // A change to the selected Host or its addresses is not a new pairing.
    // Preserve revocations through server restarts until a pair request succeeds.
    pub fn set_push_revoked(&self, host: &str, revoked: bool) -> Result<()> {
        let store = self.0.lock().map_err(|_| INTERNAL)?;
        let sql = if revoked {
            "INSERT OR IGNORE INTO push_revoked_hosts VALUES(?1)"
        } else {
            "DELETE FROM push_revoked_hosts WHERE host=?1"
        };
        db(store.db.execute(sql, [host]))?;
        Ok(())
    }

    pub fn revoked_push_hosts(&self) -> Result<std::collections::HashSet<String>> {
        let store = self.0.lock().map_err(|_| INTERNAL)?;
        let mut statement = db(store.db.prepare("SELECT host FROM push_revoked_hosts"))?;
        db(db(statement.query_map([], |row| row.get(0)))?.collect())
    }

    pub fn expire_push(&self, id: i64, endpoint: &str) -> Result<bool> {
        let store = self.0.lock().map_err(|_| INTERNAL)?;
        Ok(db(store.db.execute(
            "DELETE FROM push_subscriptions WHERE id=?1 AND endpoint=?2",
            params![id, endpoint],
        ))? != 0)
    }

    pub fn push_active(&self, id: i64) -> bool {
        self.0.lock().is_ok_and(|store| {
            store
                .db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE id=?1)",
                    [id],
                    |row| row.get(0),
                )
                .unwrap_or(false)
        })
    }

    pub fn push_seen(&self, id: i64, host: &str) -> Result<Option<String>> {
        let store = self.0.lock().map_err(|_| INTERNAL)?;
        db(store
            .db
            .query_row(
                "SELECT events FROM push_seen WHERE subscription_id=?1 AND host=?2",
                params![id, host],
                |row| row.get(0),
            )
            .optional())
    }

    pub fn save_push_seen(&self, id: i64, host: &str, events: &str) -> Result<bool> {
        let store = self.0.lock().map_err(|_| INTERNAL)?;
        // Deleting a subscription must also invalidate work queued for delivery.
        Ok(db(store.db.execute(
            "INSERT OR REPLACE INTO push_seen
             SELECT id,?2,?3 FROM push_subscriptions WHERE id=?1",
            params![id, host, events],
        ))? != 0)
    }
}
