mod web_targets;
pub use web_targets::{WebSetupHost, WebSetupTarget};

use crate::{ClientCore, HostInfo, HostMetadata};
use rusqlite::{Connection as SqliteConnection, OptionalExtension, params};
use serde::de::DeserializeOwned;
use std::{path::Path, sync::Mutex};

pub trait ViewCipher: Sync {
    fn protect_view(&self, plaintext: &str)
    -> impl Future<Output = Result<Vec<u8>, String>> + Send;
    fn unprotect_view(&self, bytes: &[u8]) -> impl Future<Output = Result<String, String>> + Send;
}

struct Ciphertext(Vec<u8>);

pub struct ClientDatabase {
    connection: Mutex<SqliteConnection>,
}

pub const DATABASE_FILE: &str = "registrations.sqlite3";

impl ClientDatabase {
    pub(super) fn hosts(&self) -> Result<Vec<HostMetadata>, String> {
        let database = self
            .connection
            .lock()
            .map_err(|_| "registration database is unavailable".to_owned())?;
        let mut statement = database
            .prepare("SELECT hosts.public_key, host_name, addresses_json, host_setup.destination, host_network.scope FROM hosts LEFT JOIN host_setup ON host_setup.public_key = hosts.public_key LEFT JOIN host_network ON host_network.public_key = hosts.public_key ORDER BY hosts.rowid")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                let addresses_json: String = row.get(2)?;
                let addresses = serde_json::from_str(&addresses_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        2,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                Ok(HostMetadata {
                    connection_scope: row.get(4)?,
                    public_key: row.get(0)?,
                    host_name: row.get(1)?,
                    ssh_destination: row.get(3)?,
                    addresses,
                })
            })
            .map_err(|error| error.to_string())?;
        rows.map(|row| row.map_err(|error| error.to_string()))
            .collect()
    }

    fn active_host_key(&self) -> Result<Option<String>, String> {
        self.connection
            .lock()
            .map_err(|_| "registration database is unavailable".to_owned())?
            .query_row(
                "SELECT public_key FROM active_host WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    fn save_host(&self, host: &HostMetadata, select: bool) -> Result<(), String> {
        let addresses_json =
            serde_json::to_string(&host.addresses).map_err(|error| error.to_string())?;
        let mut database = self
            .connection
            .lock()
            .map_err(|_| "registration database is unavailable".to_owned())?;
        let transaction = database.transaction().map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO hosts (public_key, host_name, addresses_json) VALUES (?1, ?2, ?3) \
                 ON CONFLICT(public_key) DO UPDATE SET host_name = excluded.host_name, addresses_json = excluded.addresses_json",
                params![host.public_key, host.host_name, addresses_json],
            )
            .map_err(|error| error.to_string())?;
        transaction.execute("INSERT INTO host_network (public_key, scope) VALUES (?1, ?2) ON CONFLICT(public_key) DO UPDATE SET scope = excluded.scope", params![host.public_key, host.connection_scope]).map_err(|error| error.to_string())?;
        if let Some(destination) = &host.ssh_destination {
            transaction.execute("INSERT INTO host_setup (public_key, destination) VALUES (?1, ?2) ON CONFLICT(public_key) DO UPDATE SET destination = excluded.destination", params![host.public_key, destination]).map_err(|error| error.to_string())?;
        }
        if select {
            transaction
                .execute(
                    "INSERT INTO active_host (singleton, public_key) VALUES (1, ?1) \
                 ON CONFLICT(singleton) DO UPDATE SET public_key = excluded.public_key",
                    params![host.public_key],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(())
    }

    fn stored_view(&self, scope: &str) -> Result<Option<Ciphertext>, String> {
        self.connection
            .lock()
            .map_err(|_| "view database is unavailable".to_owned())?
            .query_row(
                "SELECT ciphertext FROM client_views WHERE scope = ?1",
                params![scope],
                |row| row.get(0).map(Ciphertext),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    fn save_view(&self, scope: &str, ciphertext: &Ciphertext) -> Result<(), String> {
        self.connection
            .lock()
            .map_err(|_| "view database is unavailable".to_owned())?
            .execute(
                "INSERT INTO client_views (scope, ciphertext) VALUES (?1, ?2) \
                 ON CONFLICT(scope) DO UPDATE SET ciphertext = excluded.ciphertext",
                params![scope, ciphertext.0],
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn open(app_data_dir: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(app_data_dir).map_err(|error| error.to_string())?;
        let database = SqliteConnection::open(app_data_dir.join(DATABASE_FILE))
            .map_err(|error| error.to_string())?;
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(
                app_data_dir.join(DATABASE_FILE),
                std::fs::Permissions::from_mode(0o600),
            )
            .map_err(|error| error.to_string())?;
        }
        database
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS hosts (\
               public_key TEXT PRIMARY KEY NOT NULL,\
               host_name TEXT NOT NULL,\
               addresses_json TEXT NOT NULL\
             );\
             CREATE TABLE IF NOT EXISTS host_setup (\
               public_key TEXT PRIMARY KEY NOT NULL,\
               destination TEXT NOT NULL\
             );\
             CREATE TABLE IF NOT EXISTS web_setup_targets (\
               id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL,\
               ssh_destination TEXT, remote_user TEXT, web_public_key TEXT,\
               public_url TEXT, listen TEXT, last_checked_at INTEGER,\
               co_located_host_key TEXT, co_located_host_name TEXT\
             );\
             CREATE TABLE IF NOT EXISTS host_network (\
               public_key TEXT PRIMARY KEY NOT NULL,\
               scope TEXT\
             );\
             CREATE TABLE IF NOT EXISTS active_host (\
               singleton INTEGER PRIMARY KEY,\
               public_key TEXT NOT NULL\
             );\
             CREATE TABLE IF NOT EXISTS client_views (\
               scope TEXT PRIMARY KEY NOT NULL,\
               ciphertext BLOB NOT NULL\
             );",
            )
            .map_err(|error| error.to_string())?;
        Ok(Self {
            connection: Mutex::new(database),
        })
    }
}

impl ClientCore {
    pub async fn hosts(&self) -> Result<Vec<HostInfo>, String> {
        let registered = self.database.hosts()?;
        let endpoint = self.endpoint.lock().await;
        Ok(registered
            .into_iter()
            .map(|metadata| {
                let relay = endpoint.relay_for(&metadata.public_key).cloned();
                HostInfo { metadata, relay }
            })
            .collect())
    }

    pub fn active_host_key(&self) -> Result<Option<String>, String> {
        self.database.active_host_key()
    }

    pub async fn save_host(
        &self,
        host: HostInfo,
        select: bool,
        cipher: &impl ViewCipher,
    ) -> Result<(), String> {
        // Order writers without blocking reads or connections while protecting the token.
        let _write = self.save_registration.lock().await;
        self.database.save_host(&host.metadata, select)?;
        let endpoint = self.endpoint.lock().await;
        if endpoint.relay_for(&host.metadata.public_key) == host.relay.as_ref() {
            return Ok(());
        }
        let mut hosts = endpoint.hosts.clone();
        drop(endpoint);
        hosts.retain(|(key, _)| key != &host.metadata.public_key);
        if let Some(relay) = host.relay {
            hosts.push((host.metadata.public_key, relay));
        }
        let plaintext = serde_json::to_string(&hosts)
            .map_err(|_| "could not save Relay settings".to_owned())?;
        let ciphertext = Ciphertext(cipher.protect_view(&plaintext).await?);
        self.database.save_view("host-relays", &ciphertext)?;
        self.endpoint.lock().await.hosts = hosts;
        Ok(())
    }

    pub async fn load_view<T: DeserializeOwned>(
        &self,
        scope: &str,
        cipher: &impl ViewCipher,
    ) -> Result<Option<T>, String> {
        let Some(ciphertext) = self.database.stored_view(scope)? else {
            return Ok(None);
        };
        let plaintext = cipher.unprotect_view(&ciphertext.0).await?;
        serde_json::from_str(&plaintext)
            .map(Some)
            .map_err(|error| error.to_string())
    }

    pub async fn save_view(
        &self,
        scope: &str,
        value: serde_json::Value,
        cipher: &impl ViewCipher,
    ) -> Result<(), String> {
        let plaintext = serde_json::to_string(&value).map_err(|error| error.to_string())?;
        let ciphertext = Ciphertext(cipher.protect_view(&plaintext).await?);
        self.database.save_view(scope, &ciphertext)
    }
}
