mod push;

use crate::diagnostics::{Failure, Incident, io_stage};
use crate::storage::{self, AUTH_FILE};
use axum::http::StatusCode;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    io,
    path::Path,
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;
use tokio::sync::watch;

pub const SESSION_SECONDS: i64 = 365 * 24 * 60 * 60;
const INVITE_MS: i64 = 10 * 60 * 1000;
const INTERNAL: StatusCode = StatusCode::INTERNAL_SERVER_ERROR;
type Result<T> = std::result::Result<T, StatusCode>;

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn secret() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| Operation("random").internal("crypto"))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

// Only an index and a verifier derived from the digest enter SQLite.
fn verifier(token: &str) -> (String, [u8; 32]) {
    let hash: [u8; 32] = Sha256::digest(token.as_bytes()).into();
    (URL_SAFE_NO_PAD.encode(&hash[..16]), hash)
}

#[derive(Clone)]
pub struct Browser {
    pub id: String,
    pub name: String,
    revoked: watch::Receiver<()>,
    expires_at: i64,
}

impl Browser {
    pub fn expired(&self) -> bool {
        self.revoked.has_changed().is_err() || self.expires_at <= now()
    }

    pub async fn ended(&self) {
        if self.expired() {
            return;
        }
        let mut revoked = self.revoked.clone();
        let remaining = Duration::from_millis((self.expires_at - now()).max(0) as u64);
        tokio::select! {
            _ = revoked.changed() => {},
            _ = tokio::time::sleep(remaining) => {},
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Invitation {
    pub id: String,
    pub code: String,
    pub invite_url: String,
    expires_at: i64,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum InviteStatus {
    Pending,
    Expired,
    Cancelled,
    Registered { browser: InvitedBrowser },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitedBrowser {
    id: String,
    name: String,
    created_at: i64,
    last_used_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Registration {
    pub id: String,
    pub name: String,
    created_at: i64,
    last_seen_at: i64,
    current: bool,
}

struct Store {
    db: Connection,
    // Check the verifier and register a listener under the same lock as revoke.
    active: HashMap<String, watch::Sender<()>>,
    attempts: VecDeque<Instant>,
    invalid_subscriptions: Incident,
}

pub struct Auth(Mutex<Store>);

struct Operation(&'static str);

impl Operation {
    fn internal(&self, reason: &'static str) -> StatusCode {
        Failure::new(self.0, reason).log("auth-failed");
        INTERNAL
    }

    fn store<'a>(&self, auth: &'a Auth) -> Result<MutexGuard<'a, Store>> {
        auth.0.lock().map_err(|_| self.internal("lock"))
    }

    fn db<T>(&self, value: rusqlite::Result<T>) -> Result<T> {
        value.map_err(|_| self.internal("database"))
    }
}

impl Auth {
    pub fn open(dir: &Path) -> io::Result<Self> {
        let path = dir.join(AUTH_FILE);
        storage::private_file(&path).map_err(io_stage("auth_open"))?;
        let database = |_| Failure::new("auth_open", "database").advice("");
        let db = Connection::open(path).map_err(database)?;
        db.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS browsers(
                id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL,
                last_seen_at INTEGER NOT NULL, revoked_at INTEGER);
            CREATE TABLE IF NOT EXISTS sessions(
                id TEXT PRIMARY KEY, browser_id TEXT NOT NULL REFERENCES browsers(id),
                verifier_hash BLOB NOT NULL, expires_at INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS invites(
                id TEXT PRIMARY KEY, verifier_hash BLOB NOT NULL, issuer TEXT NOT NULL,
                expires_at INTEGER NOT NULL, consumed_at INTEGER);
            CREATE TABLE IF NOT EXISTS invite_results(
                invite_id TEXT PRIMARY KEY REFERENCES invites(id) ON DELETE CASCADE,
                browser_id TEXT REFERENCES browsers(id));
        ",
        )
        .map_err(database)?;
        push::init(&db).map_err(database)?;
        Ok(Self(Mutex::new(Store {
            db,
            active: HashMap::new(),
            attempts: VecDeque::new(),
            invalid_subscriptions: Incident::default(),
        })))
    }

    pub fn attempt(&self) -> Result<()> {
        let mut store = Operation("attempt").store(self)?;
        let attempts = &mut store.attempts;
        let now = Instant::now();
        while attempts
            .front()
            .is_some_and(|start| now.duration_since(*start) >= Duration::from_secs(60))
        {
            attempts.pop_front();
        }
        if attempts.len() >= 30 {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        attempts.push_back(now);
        Ok(())
    }

    pub fn invite(&self, origin: &str, issuer: &str, now: i64) -> Result<Invitation> {
        let code = secret()?;
        let (id, hash) = verifier(&code);
        let expires_at = now + INVITE_MS;
        let op = Operation("invite");
        let store = op.store(self)?;
        // Browser invitations must not race a completed revocation.
        let count = op.db(store.db.execute(
            "INSERT INTO invites(id, verifier_hash, issuer, expires_at)
             SELECT ?1, ?2, ?3, ?4 WHERE ?3 LIKE 'cli:%'
             OR EXISTS(SELECT 1 FROM browsers WHERE id=?3 AND revoked_at IS NULL)",
            params![id, hash, issuer, expires_at],
        ))?;
        if count == 0 {
            return Err(StatusCode::UNAUTHORIZED);
        }
        Ok(Invitation {
            id,
            invite_url: format!("{origin}/#invite={code}"),
            code,
            expires_at,
        })
    }

    pub fn invite_status(&self, id: &str, now: i64) -> Result<InviteStatus> {
        let op = Operation("invite_status");
        let store = op.store(self)?;
        let status = store.db.query_row(
            "SELECT i.expires_at, r.invite_id, b.id, b.name, b.created_at, b.last_seen_at
             FROM invites i LEFT JOIN invite_results r ON r.invite_id=i.id
             LEFT JOIN browsers b ON b.id=r.browser_id
             WHERE i.id=?1 AND (i.consumed_at IS NULL OR r.invite_id IS NOT NULL)",
            [id],
            |row| {
                Ok(if let Some(id) = row.get(2)? {
                    InviteStatus::Registered {
                        browser: InvitedBrowser {
                            id,
                            name: row.get(3)?,
                            created_at: row.get(4)?,
                            last_used_at: row.get(5)?,
                        },
                    }
                } else if row.get::<_, Option<String>>(1)?.is_some() {
                    InviteStatus::Cancelled
                } else if row.get::<_, i64>(0)? <= now {
                    InviteStatus::Expired
                } else {
                    InviteStatus::Pending
                })
            },
        );
        op.db(status.optional())?.ok_or(StatusCode::NOT_FOUND)
    }

    pub fn cancel_invite(&self, id: &str, now: i64) -> Result<bool> {
        let op = Operation("cancel_invite");
        let mut store = op.store(self)?;
        let tx = op.db(store.db.transaction())?;
        // Mark it consumed for older versions too. A result without a browser
        // records cancellation, distinct from legacy invitations with no result.
        if op.db(tx.execute(
            "UPDATE invites SET consumed_at=?2
             WHERE id=?1 AND consumed_at IS NULL AND expires_at>?2",
            params![id, now],
        ))? == 0
        {
            return if op.db(tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM invites WHERE id=?1)",
                [id],
                |r| r.get(0),
            ))? {
                Ok(false)
            } else {
                Err(StatusCode::NOT_FOUND)
            };
        }
        op.db(tx.execute("INSERT INTO invite_results(invite_id) VALUES(?1)", [id]))?;
        op.db(tx.commit())?;
        Ok(true)
    }

    pub fn accept(&self, code: &str, device_name: &str, now: i64) -> Result<String> {
        let (id, hash) = verifier(code);
        let op = Operation("accept");
        let mut store = op.store(self)?;
        let tx = op.db(store.db.transaction())?;
        let invitation = tx.query_row(
            "SELECT verifier_hash, issuer FROM invites
             WHERE id=?1 AND consumed_at IS NULL AND expires_at>?2",
            params![id, now],
            |row| Ok((row.get::<_, Vec<u8>>(0)?, row.get::<_, String>(1)?)),
        );
        let (expected, issuer) = op
            .db(invitation.optional())?
            .ok_or(StatusCode::UNAUTHORIZED)?;
        if !bool::from(expected.ct_eq(&hash)) {
            return Err(StatusCode::UNAUTHORIZED);
        }
        let name = match device_name.trim() {
            "" => issuer.strip_prefix("cli:").unwrap_or("").trim(),
            name => name,
        };
        if name.is_empty() || name.chars().any(char::is_control) {
            return Err(StatusCode::BAD_REQUEST);
        }
        op.db(tx.execute(
            "UPDATE invites SET consumed_at=?2 WHERE id=?1",
            params![id, now],
        ))?;
        let browser = iori_client_core::new_upload_session_id();
        op.db(tx.execute(
            "INSERT INTO browsers(id,name,created_at,last_seen_at) VALUES (?1,?2,?3,?3)",
            params![browser, name, now],
        ))?;
        op.db(tx.execute(
            "INSERT INTO invite_results(invite_id,browser_id) VALUES(?1,?2)",
            params![id, browser],
        ))?;
        let token = secret()?;
        let (id, hash) = verifier(&token);
        op.db(tx.execute(
            "INSERT INTO sessions(id,browser_id,verifier_hash,expires_at) VALUES (?1,?2,?3,?4)",
            params![id, browser, hash, now + SESSION_SECONDS * 1000],
        ))?;
        op.db(tx.commit())?;
        Ok(token)
    }

    pub fn authenticate(&self, token: &str) -> Result<Browser> {
        let now = now();
        let (id, hash) = verifier(token);
        let op = Operation("authenticate");
        let mut store = op.store(self)?;
        let session = store.db.query_row(
            "SELECT b.id,b.name,s.verifier_hash,s.expires_at FROM sessions s
             JOIN browsers b ON b.id=s.browser_id
             WHERE s.id=?1 AND b.revoked_at IS NULL AND s.expires_at>?2",
            params![id, now],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        );
        let (id, name, expected, expires_at): (String, String, Vec<u8>, i64) =
            op.db(session.optional())?.ok_or(StatusCode::UNAUTHORIZED)?;
        if !bool::from(expected.ct_eq(&hash)) {
            return Err(StatusCode::UNAUTHORIZED);
        }
        op.db(store.db.execute(
            "UPDATE browsers SET last_seen_at=?2 WHERE id=?1",
            params![id, now],
        ))?;
        let revoked = store
            .active
            .entry(id.clone())
            .or_insert_with(|| watch::channel(()).0)
            .subscribe();
        Ok(Browser {
            id,
            name,
            revoked,
            expires_at,
        })
    }

    pub fn list(&self, current: &str) -> Result<Vec<Registration>> {
        let op = Operation("list");
        let store = op.store(self)?;
        let mut statement = op.db(store.db.prepare(
            "SELECT id,name,created_at,last_seen_at
             FROM browsers WHERE revoked_at IS NULL ORDER BY created_at",
        ))?;
        let rows = op.db(statement.query_map([], |row| {
            let id: String = row.get(0)?;
            Ok(Registration {
                current: current == id,
                id,
                name: row.get(1)?,
                created_at: row.get(2)?,
                last_seen_at: row.get(3)?,
            })
        }))?;
        op.db(rows.collect())
    }

    pub fn revoke(&self, id: &str) -> Result<()> {
        let op = Operation("revoke");
        let now = now();
        let mut store = op.store(self)?;
        let tx = op.db(store.db.transaction())?;
        if op.db(tx.execute(
            "UPDATE browsers SET revoked_at=?2 WHERE id=?1 AND revoked_at IS NULL",
            params![id, now],
        ))? == 0
        {
            return Err(StatusCode::NOT_FOUND);
        }
        op.db(tx.execute("DELETE FROM sessions WHERE browser_id=?1", [id]))?;
        op.db(tx.execute("DELETE FROM push_subscriptions WHERE browser_id=?1", [id]))?;
        op.db(tx.execute("DELETE FROM push_settings WHERE browser_id=?1", [id]))?;
        op.db(tx.execute(
            "INSERT INTO invite_results(invite_id)
             SELECT id FROM invites WHERE issuer=?1 AND consumed_at IS NULL AND expires_at>?2",
            params![id, now],
        ))?;
        // Invalidate even expired codes so a clock rollback cannot revive them.
        op.db(tx.execute(
            "UPDATE invites SET consumed_at=?2 WHERE issuer=?1 AND consumed_at IS NULL",
            params![id, now],
        ))?;
        op.db(tx.commit())?;
        store.active.remove(id);
        Ok(())
    }
}
