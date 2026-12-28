use super::super::ipv4;
use super::{WebSession, manage, quote, run, tailscale};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::net::Ipv4Addr;

const ENVIRONMENT: &str = r#"
systemd=false
if systemctl --user show --property=Version --value >/dev/null; then systemd=true; fi
installed=false
if [ -f "$bin" ]; then installed=true; fi
manual=false
if [ -f "$root/iori-web/config.json" ] || [ -f "$root/iori-web/server.lock" ] || command -v iori-web >/dev/null; then manual=true; fi
linger=$(loginctl show-user "$(id -un)" -p Linger --value) || linger=
case "$linger" in yes|no) ;; *) linger= ;; esac
printf 'IORI_SETUP {"systemdAvailable":%s,"installed":%s,"manualInstallDetected":%s,"linger":"%s"}\n' "$systemd" "$installed" "$manual" "$linger"
"#;

const NETWORK: &str = r#"
encode() { printf '%s' "$1" | base64 | tr -d '\n'; }
route=$(ip -4 route get 1.1.1.1 2>/dev/null) || route=
addresses=$(ip -4 -o addr show scope global 2>/dev/null) || addresses=
hosts=
if [ -z "$addresses" ]; then hosts=$(hostname -I 2>/dev/null) || hosts=; fi
printf 'IORI_SETUP {"route":"%s","addresses":"%s","hosts":"%s"}\n' "$(encode "$route")" "$(encode "$addresses")" "$(encode "$hosts")"
if command -v tailscale >/dev/null; then
    info=$(tailscale status --json) || info=
    serve=$(tailscale serve status --json) || serve=
    printf 'IORI_SETUP {"info":"%s","serve":"%s"}\n' "$(encode "$info")" "$(encode "$serve")"
fi
"#;

fn environment(machine: &Value, session: &str, probes: &Value) -> Value {
    let user = machine["user"].as_str().unwrap_or_default();
    let linger = match probes["linger"].as_str() {
        Some("yes") => "enabled",
        Some("no") => "disabled",
        _ => "unknown",
    };
    let mut result = json!({
        "session":session, "destination":machine["webDestination"],
        "os":if machine["os"]=="Linux" {"linux"} else {"other"},
        "arch":machine["arch"], "user":user,
        "systemdAvailable":probes["systemdAvailable"]==true,
        "linger":linger, "installed":probes["installed"]==true,
        "running":false, "manualInstallDetected":probes["manualInstallDetected"]==true
    });
    if linger == "disabled" && !user.is_empty() {
        let name = if user
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            user.to_owned()
        } else {
            quote(user)
        };
        result["lingerCommand"] = json!(format!("sudo loginctl enable-linger {name}"));
    }
    result
}

fn decoded(value: &Value) -> Option<String> {
    String::from_utf8(STANDARD.decode(value.as_str()?).ok()?).ok()
}

fn route_source(route: &str) -> Option<Ipv4Addr> {
    let mut words = route.split_whitespace();
    words.find(|&word| word == "src")?;
    words.next()?.parse().ok()
}

fn interface_address(line: &str) -> Option<Ipv4Addr> {
    let mut words = line.split_whitespace();
    if words.nth(2)? != "inet" {
        return None;
    }
    words.next()?.split('/').next()?.parse().ok()
}

pub(super) fn listener(status: &Value) -> Option<(super::ListenScope, u16)> {
    super::ListenScope::parse(status["listen"].as_str()?)
}

pub(super) fn port(status: &Value) -> Option<u16> {
    listener(status).map(|(_, port)| port)
}

pub(super) async fn serve(
    remote: &WebSession,
    port: Option<u16>,
    url: Option<&str>,
) -> Result<Value, String> {
    let values = run(remote, NETWORK).await?;
    describe_network(&values, port, url)
}

fn describe_network(
    values: &[Value],
    port: Option<u16>,
    url: Option<&str>,
) -> Result<Value, String> {
    let network = values.first().ok_or("probe")?;
    let source = decoded(&network["route"]).and_then(|route| route_source(&route));
    let addresses = decoded(&network["addresses"]).unwrap_or_default();
    let hosts = decoded(&network["hosts"]).unwrap_or_default();
    let interfaces = addresses
        .lines()
        .filter_map(interface_address)
        .chain(hosts.split_whitespace().filter_map(|ip| ip.parse().ok()));
    let tailscale = values.iter().find(|v| v.get("info").is_some());
    let status = tailscale
        .and_then(|v| decoded(&v["info"]))
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let serve = tailscale.and_then(|v| decoded(&v["serve"]));
    let candidates = ipv4::candidates(source, interfaces, &status);
    let mut result = tailscale::describe(
        tailscale.map(|_| "tailscale"),
        status,
        serve.as_deref(),
        port,
        url,
        |_| true,
    )?;
    result["ipv4Addresses"] = json!(candidates);
    Ok(result)
}

pub(super) async fn status(
    remote: &WebSession,
    version: &semver::Version,
    manual: bool,
) -> Result<Value, String> {
    let raw = manage(remote, json!({"op":"status"})).await?;
    Ok(describe_status(raw, version, manual))
}

pub(super) fn describe_status(raw: Value, version: &semver::Version, manual: bool) -> Value {
    let mut status = json!({
        "supported":true, "installed":true, "running":raw["running"]==true,
        "clientVersion":version, "manualInstallDetected":manual, "hosts":[],
        "updateAvailable":raw["version"].as_str().and_then(|v| v.parse::<semver::Version>().ok()).is_some_and(|v|v<*version)
    });
    for key in [
        "webPublicKey",
        "listen",
        "publicUrl",
        "bootId",
        "version",
        "hosts",
        "localHost",
        "controlError",
    ] {
        if let Some(value) = raw.get(key).filter(|v| !v.is_null()) {
            status[key] = value.clone();
        }
    }
    status
}

pub(super) async fn check(
    remote: &WebSession,
    version: &semver::Version,
    session: &str,
    with_serve: bool,
) -> Result<Value, String> {
    if remote.machine["os"] != "Linux" {
        return Ok(environment(&remote.machine, session, &Value::Null));
    }
    let values = run(remote, ENVIRONMENT).await?;
    let mut env = environment(&remote.machine, session, values.first().ok_or("probe")?);
    if env["installed"] == true && env["arch"] == "x64" {
        let status = status(remote, version, env["manualInstallDetected"] == true).await?;
        env["running"] = status["running"].clone();
        env["status"] = status;
    }
    if with_serve {
        env["tailscale"] = serve(
            remote,
            port(&env["status"]),
            env["status"]["publicUrl"].as_str(),
        )
        .await?;
        env["ipv4Addresses"] = env["tailscale"]["ipv4Addresses"].clone();
    }
    Ok(env)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prioritizes_route_source_and_lists_tailscale_addresses_last() {
        let network = json!({
            "route": STANDARD.encode("1.1.1.1 via 192.0.2.1 dev eth0 src 192.0.2.4 uid 1000\n    cache"),
            "addresses": STANDARD.encode(concat!(
                "2: tailscale0    inet 100.64.0.5/32 scope global tailscale0\n",
                "3: eth1    inet 198.51.100.3/24 brd 198.51.100.255 scope global eth1\n",
                "4: eth0    inet 192.0.2.4/24 brd 192.0.2.255 scope global eth0\n",
            )),
        });
        let info = json!({"BackendState":"Running","Self":{
            "TailscaleIPs":["100.64.0.5","fd00::1","100.64.0.6"]
        }});
        let tailscale =
            json!({"info": STANDARD.encode(info.to_string()), "serve": STANDARD.encode("{}")});
        let result = describe_network(&[network, tailscale], None, None).unwrap();
        assert_eq!(result["loggedIn"], true);
        assert_eq!(
            result["ipv4Addresses"],
            json!(["192.0.2.4", "198.51.100.3", "100.64.0.5", "100.64.0.6"])
        );
    }

    #[test]
    fn lists_linux_addresses_without_tailscale_or_login() {
        let network = json!({
            "route": STANDARD.encode("1.1.1.1 dev eth0 src 192.0.2.7"),
            "addresses": STANDARD.encode("3: eth1    inet 198.51.100.9/24 scope global eth1"),
        });
        let mut values = vec![network];
        let result = describe_network(&values, None, None).unwrap();
        assert_eq!(result["installed"], false);
        assert_eq!(
            result["ipv4Addresses"],
            json!(["192.0.2.7", "198.51.100.9"])
        );
        values.push(json!({"info": STANDARD.encode(r#"{"BackendState":"NeedsLogin"}"#)}));
        let signed_out = describe_network(&values, None, None).unwrap();
        assert_eq!(signed_out["installed"], true);
        assert_eq!(signed_out["loggedIn"], false);
        assert_eq!(signed_out["ipv4Addresses"], result["ipv4Addresses"]);
    }

    #[test]
    fn falls_back_to_hostname_without_ip_command() {
        let network = json!({"route":"", "addresses":"",
            "hosts": STANDARD.encode("192.0.2.8  fd00::1 127.1.2.3 192.0.2.8 198.51.100.5 \n")
        });
        let result = describe_network(&[network], None, None).unwrap();
        assert_eq!(
            result["ipv4Addresses"],
            json!(["192.0.2.8", "198.51.100.5"])
        );
    }

    #[test]
    fn distinguishes_linux_x64_arm_and_unknown_linger() {
        for (os, cpu, linger, expected_os, arch, state) in [
            ("Linux", "x86_64", "yes", "linux", "x64", "enabled"),
            ("Linux", "aarch64", "no", "linux", "arm64", "disabled"),
            ("Linux", "riscv64", "", "linux", "other", "unknown"),
            ("Darwin", "arm64", "", "other", "arm64", "unknown"),
            ("Windows", "AMD64", "", "other", "x64", "unknown"),
        ] {
            let machine = json!({"os":os,"arch":crate::host_setup::ssh::architecture(&json!(cpu)),"user":"dev"});
            let env = environment(&machine, "session", &json!({"linger":linger}));
            assert_eq!(env["os"], expected_os);
            assert_eq!(env["arch"], arch);
            assert_eq!(env["linger"], state);
            assert_eq!(
                env["lingerCommand"].as_str(),
                (linger == "no").then_some("sudo loginctl enable-linger dev")
            );
        }
    }
}
