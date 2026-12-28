use super::{AppHandle, WebSession, control, probe};
use crate::native::NativeContext;
use iori_client_core::{ClientCore, WebSetupTarget, random_uuid};
use serde_json::{Value, json};
use std::{sync::Arc, time::SystemTime};
use tauri::Manager;

pub(super) async fn database(app: &AppHandle) -> Result<Arc<ClientCore>, String> {
    Ok(app
        .state::<Arc<NativeContext>>()
        .native_state()
        .await?
        .core
        .clone())
}

pub(super) fn get(core: &ClientCore, id: &str) -> Result<WebSetupTarget, String> {
    core.web_setup_targets()?
        .into_iter()
        .find(|t| t.kind == "ssh" && t.id == id)
        .ok_or_else(|| "not_found".into())
}

fn public_key(status: &Value) -> Result<&str, String> {
    status["webPublicKey"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "invalid_identity".into())
}

fn conflict(target: &WebSetupTarget, status: &Value) -> Result<Option<Value>, String> {
    let actual = public_key(status)?;
    let expected = target.web_public_key.as_deref().ok_or("invalid_identity")?;
    Ok((actual != expected).then(|| json!({"conflict":"different_webui","webPublicKey":actual})))
}

pub(super) fn verify(target: &WebSetupTarget, status: &Value) -> Result<(), String> {
    if conflict(target, status)?.is_some() {
        return Err("different_webui".into());
    }
    Ok(())
}

fn metadata(
    id: String,
    remote: Option<&WebSession>,
    status: &Value,
) -> Result<WebSetupTarget, String> {
    let public_url = status["publicUrl"]
        .as_str()
        .map(control::public_url)
        .transpose()?
        .map(|u| u.origin().ascii_serialization());
    Ok(WebSetupTarget {
        id,
        kind: if remote.is_some() { "ssh" } else { "local" }.into(),
        ssh_destination: remote
            .and_then(|r| r.machine["webDestination"].as_str())
            .map(str::to_owned),
        remote_user: remote
            .and_then(|r| r.machine["user"].as_str())
            .map(str::to_owned),
        web_public_key: status["webPublicKey"].as_str().map(str::to_owned),
        public_url,
        listen: probe::listener(status).map(|(scope, port)| scope.address(port).to_string()),
        last_checked_at: SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .ok()
            .map(|d| d.as_millis() as i64),
        co_located_host: serde_json::from_value(status["localHost"].clone()).ok(),
    })
}

pub(super) fn save(
    core: &ClientCore,
    remote: &WebSession,
    target: Option<&WebSetupTarget>,
    status: &Value,
) -> Result<WebSetupTarget, String> {
    let key = public_key(status)?;
    let id = if let Some(target) = target {
        verify(target, status)?;
        target.id.clone()
    } else {
        core.web_setup_targets()?
            .into_iter()
            .find(|t| t.kind == "ssh" && t.web_public_key.as_deref() == Some(key))
            .map_or_else(random_uuid, |t| t.id)
    };
    let target = metadata(id, Some(remote), status)?;
    core.save_web_setup_target(&target)?;
    Ok(target)
}

pub(super) fn update_destination(
    core: &ClientCore,
    remote: &WebSession,
    target: &WebSetupTarget,
    status: &Value,
) -> Result<Value, String> {
    if let Some(conflict) = conflict(target, status)? {
        return Ok(conflict);
    }
    let target = save(core, remote, Some(target), status)?;
    Ok(json!({"updated":true,"target":target}))
}

pub(super) async fn list(app: &AppHandle) -> Result<Vec<WebSetupTarget>, String> {
    let core = database(app).await?;
    let mut targets = core.web_setup_targets()?;
    let previous = targets.iter().find(|t| t.kind == "local");
    // Only inspect this PC. Remote entries always come from public metadata.
    let Ok(paths) = super::super::Paths::new() else {
        return Ok(targets);
    };
    if paths.bin.is_file() {
        let local = super::super::native_web_setup_status(app.clone())
            .await
            .unwrap_or_default();
        let mut target = metadata("local".into(), None, &local)
            .or_else(|_| metadata("local".into(), None, &Value::Null))?;
        if target.web_public_key.is_none() {
            target.web_public_key = previous.and_then(|t| t.web_public_key.clone());
        }
        core.save_web_setup_target(&target)?;
        targets.retain(|t| t.kind == "ssh");
        targets.insert(0, target);
    } else if previous.is_some() {
        core.remove_web_setup_target("local")?;
        targets.retain(|t| t.kind == "ssh");
    }
    Ok(targets)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn status_and_saved_target_keep_the_listen_address() {
        use iori_client_core::{ClientDatabase, ViewCipher};

        struct NoSecrets;
        impl ViewCipher for NoSecrets {
            async fn protect_view(&self, _: &str) -> Result<Vec<u8>, String> {
                unreachable!()
            }
            async fn unprotect_view(&self, _: &[u8]) -> Result<String, String> {
                unreachable!()
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let db = ClientDatabase::open(dir.path()).unwrap();
        let core = ClientCore::new(iroh::SecretKey::generate(), db, &NoSecrets).await;
        for listen in ["127.0.0.1:9876", "0.0.0.0:9876"] {
            let raw = json!({"listen":listen, "publicUrl":"https://web.example","bootId":"boot","running":true});
            let status = probe::describe_status(raw, &semver::Version::new(1, 0, 0), false);
            let target = metadata("local".into(), None, &status).unwrap();
            core.save_web_setup_target(&target).unwrap();
            assert_eq!(
                core.web_setup_targets().unwrap()[0].listen.as_deref(),
                Some(listen)
            );
            assert_eq!(probe::port(&status), Some(9876));
            assert_eq!(control::endpoint(&status).unwrap().1, 9876);
        }
    }

    #[test]
    fn target_identity_survives_restarts_and_rejects_a_different_webui() {
        let target = metadata(random_uuid(), None, &json!({"webPublicKey":"first"})).unwrap();
        let restart = json!({"webPublicKey":"first","bootId":"new"});
        assert_eq!(verify(&target, &restart), Ok(()));
        let other = json!({"webPublicKey":"second","bootId":"new"});
        assert_eq!(verify(&target, &other), Err("different_webui".into()));
        assert_eq!(
            conflict(&target, &other).unwrap(),
            Some(json!({"conflict":"different_webui","webPublicKey":"second"}))
        );
        assert_eq!(
            verify(&target, &json!({"running":false})),
            Err("invalid_identity".into())
        );
    }
}
