use crate::ClientCore;
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WebSetupHost {
    pub public_key: String,
    pub host_name: String,
}

// Never persist the management response, browser list, invitation or credentials.
#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WebSetupTarget {
    pub id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_destination: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_public_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub listen: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_checked_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub co_located_host: Option<WebSetupHost>,
}

impl ClientCore {
    pub fn web_setup_targets(&self) -> Result<Vec<WebSetupTarget>, String> {
        let database = self
            .database
            .connection
            .lock()
            .map_err(|_| "registration database is unavailable")?;
        let mut statement = database
            .prepare(
                "SELECT id, kind, ssh_destination, remote_user, web_public_key, public_url, listen,
                    last_checked_at, co_located_host_key, co_located_host_name
             FROM web_setup_targets ORDER BY kind, rowid",
            )
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok(WebSetupTarget {
                    id: row.get(0)?,
                    kind: row.get(1)?,
                    ssh_destination: row.get(2)?,
                    remote_user: row.get(3)?,
                    web_public_key: row.get(4)?,
                    public_url: row.get(5)?,
                    listen: row.get(6)?,
                    last_checked_at: row.get(7)?,
                    co_located_host: row.get::<_, Option<String>>(8)?.zip(row.get(9)?).map(
                        |(public_key, host_name)| WebSetupHost {
                            public_key,
                            host_name,
                        },
                    ),
                })
            })
            .map_err(|e| e.to_string())?;
        rows.map(|row| row.map_err(|e| e.to_string())).collect()
    }

    pub fn save_web_setup_target(&self, target: &WebSetupTarget) -> Result<(), String> {
        let host = target.co_located_host.as_ref();
        self.database.connection.lock().map_err(|_| "registration database is unavailable")?
            .execute("INSERT INTO web_setup_targets (id, kind, ssh_destination, remote_user,
                web_public_key, public_url, listen, last_checked_at, co_located_host_key, co_located_host_name)
                VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
                ON CONFLICT(id) DO UPDATE SET ssh_destination=excluded.ssh_destination,
                remote_user=excluded.remote_user, web_public_key=excluded.web_public_key,
                public_url=excluded.public_url, listen=excluded.listen, last_checked_at=excluded.last_checked_at,
                co_located_host_key=excluded.co_located_host_key, co_located_host_name=excluded.co_located_host_name",
                params![target.id,target.kind,target.ssh_destination,target.remote_user,target.web_public_key,
                    target.public_url,target.listen,target.last_checked_at,host.map(|h|&h.public_key),host.map(|h|&h.host_name)])
            .map(drop).map_err(|e|e.to_string())
    }

    pub fn remove_web_setup_target(&self, id: &str) -> Result<(), String> {
        self.database
            .connection
            .lock()
            .map_err(|_| "registration database is unavailable")?
            .execute("DELETE FROM web_setup_targets WHERE id = ?1", [id])
            .map(drop)
            .map_err(|e| e.to_string())
    }
}
