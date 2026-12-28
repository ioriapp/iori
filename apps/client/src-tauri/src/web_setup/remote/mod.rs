mod probe;
mod service;
mod targets;

use super::{ListenScope, control, release, stage, tailscale};
use crate::host_setup::{
    linux_install::quote,
    ssh::{self, WebSession},
};
use iori_client_core::WebSetupTarget;
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, State};
use tokio::sync::Mutex;

static MANAGEMENT: Mutex<()> = Mutex::const_new(());

const PATHS: &str = r#"
umask 077
root=${XDG_DATA_HOME:-"$HOME/.local/share"}
dir="$HOME/.local/lib/iori-web-managed"
bin="$dir/iori-web"
data="$root/iori-web-managed"
unit="$HOME/.config/systemd/user/iori-web-managed.service"
case "$root" in /*) ;; *) exit 1 ;; esac
case "$root" in *'
'*) exit 1 ;; esac
for path in "$dir" "$bin" "$data" "$unit"; do test ! -L "$path"; done
"#;

async fn run(remote: &WebSession, script: &str) -> Result<Vec<Value>, String> {
    remote.run(format!("{PATHS}\n{script}")).await
}

async fn manage(remote: &WebSession, request: Value) -> Result<Value, String> {
    let script = format!(
        r#"
reply=$(printf '%s\n' {} | "$bin" manage-json --data-dir "$data") || test -n "$reply"
printf 'IORI_SETUP %s\n' "$reply"
"#,
        quote(&request.to_string())
    );
    manage_reply(run(remote, &script).await?)
}

fn manage_reply(mut values: Vec<Value>) -> Result<Value, String> {
    let mut value = values.pop().ok_or("control")?;
    if value["ok"] == true {
        return Ok(value["data"].take());
    }
    // Do not pass remote diagnostics (including malformed replies) to the UI.
    let error = value["error"]
        .as_str()
        .filter(|code| {
            matches!(
                *code,
                "invalid_identity"
                    | "not_running"
                    | "control_not_ready"
                    | "not_found"
                    | "pair_failed"
                    | "host_mismatch"
                    | "invalid_invite"
                    | "invite_rejected"
                    | "connect_failed"
                    | "funnel_blocked"
            )
        })
        .unwrap_or("request_failed");
    Err(error.to_owned())
}

fn supported(remote: &WebSession) -> Result<(), String> {
    if remote.machine["os"] != "Linux" || remote.machine["arch"] != "x64" {
        return Err("unsupported".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn native_web_setup_targets_list(app: AppHandle) -> Result<Vec<WebSetupTarget>, String> {
    targets::list(&app).await
}

#[tauri::command]
pub async fn native_web_setup_target_remove(
    app: AppHandle,
    target_id: String,
) -> Result<(), String> {
    let _guard = MANAGEMENT.lock().await;
    let core = targets::database(&app).await?;
    let target = targets::get(&core, &target_id)?;
    core.remove_web_setup_target(&target.id)
}

#[tauri::command]
pub async fn native_web_setup_target_update_destination(
    app: AppHandle,
    state: State<'_, ssh::State>,
    target_id: String,
    session: String,
) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    let remote = state.web_session(&session).await?;
    supported(&remote)?;
    let core = targets::database(&app).await?;
    let target = targets::get(&core, &target_id)?;
    let status = probe::status(&remote, &app.package_info().version, false).await?;
    targets::update_destination(&core, &remote, &target, &status)
}

#[tauri::command]
pub async fn native_web_setup_ssh_connect(
    app: AppHandle,
    state: State<'_, ssh::State>,
    destination: String,
    session: String,
) -> Result<Value, Value> {
    // Never accept embedded credentials as a public SSH destination.
    let address = destination.strip_prefix("ssh://").unwrap_or(&destination);
    if address.contains(['/', '?', '#'])
        || address
            .rsplit_once('@')
            .is_some_and(|(user, _)| user.contains([':', '@']))
    {
        return Err(json!("destination"));
    }
    ssh::connect_web(app.clone(), state.clone(), destination, session.clone())
        .await
        .map_err(|failure| json!(failure))?;
    let result = native_web_setup_ssh_check_env(app, state.clone(), session.clone()).await;
    if result.is_err() {
        let _ = ssh::native_ssh_cancel(state, session).await;
    }
    result.map_err(Value::String)
}

#[tauri::command]
pub async fn native_web_setup_ssh_disconnect(
    state: State<'_, ssh::State>,
    session: String,
) -> Result<(), String> {
    if state.web_session(&session).await.is_ok() {
        ssh::native_ssh_cancel(state, session).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn native_web_setup_ssh_check_env(
    app: AppHandle,
    state: State<'_, ssh::State>,
    session: String,
) -> Result<Value, String> {
    let remote = state.web_session(&session).await?;
    probe::check(&remote, &app.package_info().version, &session, true).await
}

#[tauri::command]
pub async fn native_web_setup_ssh_tailscale_status(
    app: AppHandle,
    state: State<'_, ssh::State>,
    session: String,
    local_port: Option<u16>,
) -> Result<Value, String> {
    let remote = state.web_session(&session).await?;
    let env = probe::check(&remote, &app.package_info().version, &session, false).await?;
    let status = &env["status"];
    probe::serve(
        &remote,
        local_port.or_else(|| probe::port(status)),
        status["publicUrl"].as_str(),
    )
    .await
}

#[tauri::command]
pub async fn native_web_setup_ssh_register(
    app: AppHandle,
    state: State<'_, ssh::State>,
    session: String,
) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    let remote = state.web_session(&session).await?;
    supported(&remote)?;
    let env = probe::check(&remote, &app.package_info().version, &session, false).await?;
    let status = env.get("status").ok_or("not_installed")?;
    let core = targets::database(&app).await?;
    let target = targets::save(&core, &remote, None, status)?;
    Ok(json!({"target":target,"status":status}))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum AccessMode {
    Tailscale,
    Custom,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    public_url: String,
    local_port: u16,
    access_mode: AccessMode,
    #[serde(default)]
    listen_scope: ListenScope,
    target_id: Option<String>,
}

fn change_listener(params: &Value, status: &Value) -> Result<(ListenScope, u16), String> {
    let current = probe::listener(status);
    let port = match params.get("localPort") {
        Some(value) => serde_json::from_value(value.clone()).map_err(|_| "port")?,
        None => current.ok_or("port")?.1,
    };
    let scope = match params.get("listenScope") {
        Some(value) => serde_json::from_value(value.clone()).map_err(|_| "unsupported")?,
        None => current.map(|(scope, _)| scope).unwrap_or_default(),
    };
    Ok((scope, port))
}

async fn allow_url(
    remote: &WebSession,
    url: &str,
    port: u16,
    mode: AccessMode,
    require_persistent: bool,
    scope: ListenScope,
) -> Result<(String, ListenScope), String> {
    if port == 0 {
        return Err("port".into());
    }
    let url = control::public_url(url)?.origin().ascii_serialization();
    let serve = probe::serve(remote, Some(port), Some(&url)).await?;
    let scope = check_forwarding(&serve, &url, mode, require_persistent, scope)?;
    Ok((url, scope))
}

fn check_forwarding(
    serve: &Value,
    url: &str,
    mode: AccessMode,
    require_persistent: bool,
    scope: ListenScope,
) -> Result<ListenScope, String> {
    if serve["funnelOnTarget"] == true {
        return Err("funnel_blocked".into());
    }
    if matches!(mode, AccessMode::Tailscale) {
        if require_persistent && serve["foregroundOnlyOnTarget"] == true {
            return Err("foreground_only".into());
        }
        if serve["matchedRule"]["publicUrl"] != url {
            return Err("tailscale".into());
        }
    }
    Ok(scope.for_url(serve, url))
}

async fn pair(remote: &WebSession, expected: &str) -> Result<(), String> {
    manage(
        remote,
        json!({"op":"pair_local_host","expectedPublicKey":expected}),
    )
    .await
    .map(drop)
}

#[tauri::command]
pub async fn native_web_setup_ssh_install(
    app: AppHandle,
    state: State<'_, ssh::State>,
    session: String,
    options: Options,
) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    let remote = state.web_session(&session).await?;
    supported(&remote)?;
    let version = &app.package_info().version;
    let env = probe::check(&remote, version, &session, false).await?;
    if env["installed"] == true {
        return Err("installed".into());
    }
    if env["systemdAvailable"] != true {
        return Err("systemctl".into());
    }
    let core = targets::database(&app).await?;
    let previous = options
        .target_id
        .map(|id| targets::get(&core, &id))
        .transpose()?;
    let (url, scope) = allow_url(
        &remote,
        &options.public_url,
        options.local_port,
        options.access_mode,
        true,
        options.listen_scope,
    )
    .await?;
    service::transfer(&app, &remote, false).await?;
    stage(&app, "configure");
    let configure = async {
        // A previous uninstall may have retained a database. Check its identity
        // before changing configuration, even when registering it on a new PC.
        let status = manage(&remote, json!({"op":"status"})).await?;
        if let Some(target) = &previous {
            targets::verify(target, &status)?;
        }
        service::configure(&remote, &url, scope, options.local_port).await
    }
    .await;
    if let Err(e) = configure {
        run(&remote, r#"rm -f -- "$bin""#).await?;
        return Err(e);
    }
    if env["linger"] == "disabled" {
        run(
            &remote,
            r#"loginctl --no-ask-password enable-linger "$(id -un)" || :"#,
        )
        .await?;
    }
    let status = match service::start(&remote, &app, env["manualInstallDetected"] == true).await {
        Ok(status) => status,
        Err(error) => {
            // A failed first boot must not leave a service restarting in the background.
            // Keep its data, including any registrations retained by a previous uninstall.
            if error == "start" {
                service::uninstall(&remote, false).await?;
            }
            return Err(error);
        }
    };
    let target = targets::save(&core, &remote, previous.as_ref(), &status)?;
    let final_env = probe::check(&remote, version, &session, false).await?;
    let status = &final_env["status"];
    let target = targets::save(&core, &remote, Some(&target), status)?;
    let mut result = json!({"target":target,"status":status,"linger":final_env["linger"]});
    if let Some(command) = final_env.get("lingerCommand") {
        result["lingerCommand"] = command.clone();
    }
    Ok(result)
}

#[tauri::command]
pub async fn native_web_setup_ssh_action(
    app: AppHandle,
    state: State<'_, ssh::State>,
    session: String,
    target_id: String,
    action: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let _guard = MANAGEMENT.lock().await;
    let remote = state.web_session(&session).await?;
    supported(&remote)?;
    let core = targets::database(&app).await?;
    let target = targets::get(&core, &target_id)?;
    let version = &app.package_info().version;
    let params = params.unwrap_or_default();
    let env = probe::check(&remote, version, &session, false).await?;
    let status = env.get("status").ok_or("not_installed")?;
    targets::verify(&target, status)?;
    let manual = env["manualInstallDetected"] == true;
    let running = status["running"] == true;
    match action.as_str() {
        "status" => {
            targets::save(&core, &remote, Some(&target), status)?;
            return Ok(status.clone());
        }
        "start" => {
            service::start(&remote, &app, manual).await?;
        }
        "stop" => service::stop(&remote).await?,
        "restart" => service::Change::Restart.apply(&remote, &app, true).await?,
        "update" => {
            service::transfer(&app, &remote, true).await?;
            service::Change::Update
                .apply(&remote, &app, running)
                .await?;
        }
        "change_url" => {
            let (scope, port) = change_listener(&params, status)?;
            let mode = match params.get("accessMode") {
                Some(mode) => serde_json::from_value(mode.clone()).map_err(|_| "unsupported")?,
                None => AccessMode::Custom,
            };
            let (url, scope) = allow_url(
                &remote,
                params["publicUrl"].as_str().ok_or("url")?,
                port,
                mode,
                false,
                scope,
            )
            .await?;
            service::Change::Url(&url, scope, port)
                .apply(&remote, &app, running)
                .await?;
        }
        "add_local_host" => {
            pair(
                &remote,
                params["expectedPublicKey"]
                    .as_str()
                    .ok_or("host_mismatch")?,
            )
            .await?
        }
        "browsers_list" => return manage(&remote, json!({"op":"browsers_list"})).await,
        "browser_revoke" | "invite_status" | "invite_cancel" => {
            let id = params["id"].as_str().ok_or("not_found")?;
            let result = manage(&remote, json!({"op":action,"id":id})).await?;
            return Ok(if action == "invite_status" {
                result
            } else {
                Value::Null
            });
        }
        "invite_create" => {
            let (url, port, boot) = control::endpoint(status)?;
            allow_url(
                &remote,
                url,
                port,
                AccessMode::Custom,
                false,
                ListenScope::Loopback,
            )
            .await?;
            if let error @ ("funnel_blocked" | "redirect" | "different_service") =
                control::verify_public_url(url, Some(boot)).await?
            {
                return Err(error.into());
            }
            return manage(&remote, json!({"op":"invite_create"})).await;
        }
        "uninstall" => {
            let mut result = json!({});
            if let Ok(serve) =
                probe::serve(&remote, probe::port(status), status["publicUrl"].as_str()).await
                && let Some(cmd) = serve.get("removeCommand")
            {
                result["removeCommand"] = cmd.clone();
            }
            service::uninstall(&remote, params["deleteData"] == true).await?;
            core.remove_web_setup_target(&target.id)?;
            return Ok(result);
        }
        _ => return Err("unsupported".into()),
    }
    let status = probe::status(&remote, version, manual).await?;
    targets::save(&core, &remote, Some(&target), &status)?;
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn install_and_change_accept_only_named_listen_scopes() {
        let mut options =
            json!({"publicUrl":"https://web.example","localPort":9876,"accessMode":"custom"});
        let parse = |options: &Value| serde_json::from_value::<Options>(options.clone());
        assert_eq!(parse(&options).unwrap().listen_scope, ListenScope::Loopback);
        options["listenScope"] = json!("any");
        assert_eq!(parse(&options).unwrap().listen_scope, ListenScope::Any);
        options["listenScope"] = json!("0.0.0.0:9876");
        assert!(parse(&options).is_err());
        assert!(change_listener(&options, &Value::Null).is_err());
    }

    #[test]
    fn changing_url_accepts_foreground_serve_but_never_funnel() {
        let url = "https://pc.tail.ts.net";
        let mut config = json!({"Foreground":{"session":{"Web":{"pc.tail.ts.net:443":{
            "Handlers":{"/":{"Proxy":"http://127.0.0.1:8787"}}
        }}}}});
        let describe = |config: &Value| {
            tailscale::describe(
                Some("tailscale"),
                json!({"BackendState":"Running","Self":{"DNSName":"pc.tail.ts.net."}}),
                Some(&config.to_string()),
                Some(8787),
                Some(url),
                |_| false,
            )
            .unwrap()
        };
        let serve = describe(&config);
        assert_eq!(
            check_forwarding(&serve, url, AccessMode::Tailscale, true, ListenScope::Any),
            Err("foreground_only".into())
        );
        assert_eq!(
            check_forwarding(&serve, url, AccessMode::Tailscale, false, ListenScope::Any),
            Ok(ListenScope::Loopback)
        );
        config["AllowFunnel"] = json!({"pc.tail.ts.net:443":true});
        assert_eq!(
            check_forwarding(
                &describe(&config),
                url,
                AccessMode::Tailscale,
                false,
                ListenScope::Any
            ),
            Err("funnel_blocked".into())
        );
    }
}
