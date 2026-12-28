use super::{AppHandle, ListenScope, WebSession, manage, probe, quote, release, run, stage};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

// The PC verifies the signed Linux archive even when the Client runs on Windows.
// Extract only stdout on the destination. Never let tar choose a filesystem path.
pub(super) async fn transfer(
    app: &AppHandle,
    remote: &WebSession,
    update: bool,
) -> Result<(), String> {
    let (archive, hash) = release::archive(app, release::LINUX_X64).await?;
    let hash = hash.to_ascii_lowercase();
    let payload = STANDARD.encode(archive);
    let replace = if update {
        r#"mv -fT "$tmp/new" "$dir/iori-web.new""#
    } else {
        r#"ln -T "$tmp/new" "$bin""#
    };
    let script = format!(
        r#"
mkdir -p "$dir"
chmod 700 "$dir"
tmp=$(mktemp -d "$dir/.install.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
base64 -d >"$tmp/release" <<'IORI_WEB_ARCHIVE'
{payload}
IORI_WEB_ARCHIVE
digest=$(sha256sum <"$tmp/release")
test "${{digest%% *}}" = "{hash}"
unset TAR_OPTIONS
test "$(tar -tzf "$tmp/release")" = iori-web
tar -xzOf "$tmp/release" iori-web >"$tmp/new"
test -s "$tmp/new"
chmod 700 "$tmp/new"
{replace}
"#
    );
    run(remote, &script).await.map(drop)
}

pub(super) async fn configure(
    remote: &WebSession,
    url: &str,
    scope: ListenScope,
    port: u16,
) -> Result<(), String> {
    run(
        remote,
        &format!(
            r#"
"$bin" config set --public-url {} --listen {} --data-dir "$data" >/dev/null
"#,
            quote(url),
            scope.address(port)
        ),
    )
    .await
    .map(drop)
    .map_err(|_| "configure".into())
}

const START: &str = r#"
mkdir -p "$HOME/.config/systemd/user"
tmp=$(mktemp "$unit.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
path=$(printf '%s' "$data" | sed 's/\\/\\\\/g;s/"/\\"/g;s/%/%%/g;s/\$/$$/g')
printf '[Unit]\nDescription=iori WebUI\n[Service]\nExecStart=%%h/.local/lib/iori-web-managed/iori-web serve --data-dir "%s"\nRestart=on-failure\n[Install]\nWantedBy=default.target\n' "$path" >"$tmp"
mv -fT "$tmp" "$unit"
systemctl --user daemon-reload
systemctl --user enable --now iori-web-managed.service
"#;

pub(super) async fn start(
    remote: &WebSession,
    app: &AppHandle,
    manual: bool,
) -> Result<Value, String> {
    stage(app, "start");
    let script = format!(
        r#"{START}
{WAIT_FOR_BOOT}
# Preserve management errors so a rejected identity never triggers uninstall.
wait_for_boot || case "$reply" in *'"ok":false'*) ;; *) exit 1 ;; esac
printf 'IORI_SETUP %s\n' "$reply"
"#
    );
    let values = run(remote, &script).await.map_err(|_| "start")?;
    let raw = super::manage_reply(values)?;
    Ok(probe::describe_status(
        raw,
        &app.package_info().version,
        manual,
    ))
}

pub(super) async fn stop(remote: &WebSession) -> Result<(), String> {
    let _ = manage(remote, json!({"op":"shutdown"})).await;
    run(
        remote,
        r#"if [ -f "$unit" ]; then systemctl --user disable --now iori-web-managed.service; fi"#,
    )
    .await
    .map_err(|_| "stop")?;
    if manage(remote, json!({"op":"status"})).await?["running"] != false {
        return Err("stop".into());
    }
    Ok(())
}

pub(super) async fn uninstall(remote: &WebSession, delete_data: bool) -> Result<(), String> {
    stop(remote).await?;
    let cleanup = if delete_data {
        r#"rm -rf -- "$data""#
    } else {
        ""
    };
    run(
        remote,
        &format!(
            r#"
rm -f -- "$unit"
systemctl --user daemon-reload
rm -f -- "$bin" "$dir/iori-web.bak" "$dir/iori-web.new" "$dir/iori-web.version"
rmdir "$dir" || :
{cleanup}
"#
        ),
    )
    .await
    .map(drop)
}

// Type=simple can already be running before iori-web has initialized its
// database. Only a successful control response includes a boot ID. Keep
// retries local to startup, while systemd still sees a live start attempt.
const WAIT_FOR_BOOT: &str = r#"
wait_for_boot() {
    while :; do
        reply=$(printf '%s\n' '{"op":"status"}' | "$bin" manage-json --data-dir "$data") || return 1
        boot_error=1
        case "$reply" in
            *'"ok":true'*)
                case "$reply" in
                    *'"running":true'*'"bootId":"'*|*'"bootId":"'*'"running":true'*) return 0 ;;
                esac ;;
            *'"error":"invalid_identity"'*) boot_error=12 ;;
            *'"error":"control_not_ready"'*|*'"error":"not_running"'*) ;;
            *) return 1 ;;
        esac
        case "$(systemctl --user show --property=SubState --value iori-web-managed.service)" in
            running|start|start-pre) sleep 0.2 ;;
            *) return "$boot_error" ;;
        esac
    done
}
"#;

pub(super) enum Change<'a> {
    Restart,
    Url(&'a str, ListenScope, u16),
    Update,
}

impl Change<'_> {
    fn script(&self, running: bool) -> String {
        let mut script = format!("{}\n{WAIT_FOR_BOOT}\n", super::PATHS);
        match self {
            Self::Restart => {
                script.push_str(
                    r#"
systemctl --user enable iori-web-managed.service
systemctl --user restart iori-web-managed.service
wait_for_boot
"#,
                );
                return script;
            }
            // config set locks its data directory. Stage beside the live
            // file so a failed write cannot affect the running service.
            Self::Url(url, scope, port) => script.push_str(&format!(
                r#"
tmp=$(mktemp -d "$data/.configure.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
"$bin" config set --public-url {} --listen {} --data-dir "$tmp" >/dev/null
target="$data/config.json"
new="$tmp/config.json"
backup="$tmp/previous"
"#,
                quote(url),
                scope.address(*port)
            )),
            Self::Update => script.push_str(
                r#"
target="$bin"
new="$dir/iori-web.new"
backup="$dir/iori-web.bak"
"#,
            ),
        }
        if !running {
            script.push_str(r#"mv -fT "$new" "$target""#);
            return script;
        }
        script.push_str(
            r#"
systemctl --user enable iori-web-managed.service
ln -fT "$target" "$backup"
mv -fT "$new" "$target"
if systemctl --user restart iori-web-managed.service && wait_for_boot; then
    rm -f -- "$backup"
else
    mv -fT "$backup" "$target" || { trap - EXIT; exit 11; }
    # Restart=on-failure can exhaust the systemd start limit before rollback.
    systemctl --user reset-failed iori-web-managed.service || :
    systemctl --user restart iori-web-managed.service && wait_for_boot || exit 11
    exit 10
fi
"#,
        );
        script
    }

    fn command(&self, running: bool) -> String {
        // Hand the whole change to the user manager before touching live
        // files. It owns the job even if the SSH client exits mid-restart.
        // Escape dollars for systemd's ExecStart environment expansion.
        format!(
            r#"
code=0
systemd-run --user --quiet --wait --collect --description=iori-web-managed \
    --setenv="HOME=$HOME" --setenv="XDG_DATA_HOME=$root" \
    -p StandardOutput=null -p StandardError=null /bin/sh -ec {} || code=$?
printf 'IORI_SETUP {{"code":%s}}\n' "$code"
"#,
            quote(&self.script(running).replace('$', "$$"))
        )
    }

    pub(super) async fn apply(
        &self,
        remote: &WebSession,
        app: &AppHandle,
        running: bool,
    ) -> Result<(), String> {
        if running {
            stage(app, "start");
        }
        let reply = run(remote, &self.command(running)).await?;
        self.result(reply.first().and_then(|v| v["code"].as_i64()))
    }

    fn result(&self, code: Option<i64>) -> Result<(), String> {
        match code {
            Some(0) => Ok(()),
            Some(12) => Err("invalid_identity".into()),
            Some(11) => Err("start".into()),
            Some(10) if matches!(self, Self::Url(..)) => Err("configure".into()),
            Some(10) => Err("update".into()),
            _ if matches!(self, Self::Url(..)) => Err("configure".into()),
            _ => Err("start".into()),
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests;
