use super::{ListenScope, Paths, command, ipv4};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    path::PathBuf,
    time::Duration,
};
use url::Url;

fn executable() -> Option<(PathBuf, String)> {
    let name = if cfg!(windows) {
        "tailscale.exe"
    } else {
        "tailscale"
    };
    if let Some(path) = env::var_os("PATH")
        && let Some(exe) = env::split_paths(&path)
            .filter(|p| p.is_absolute())
            .map(|p| p.join(name))
            .find(|p| p.is_file())
    {
        return Some((exe, "tailscale".into()));
    }
    #[cfg(target_os = "macos")]
    for candidate in [
        "/usr/local/bin/tailscale",
        "/opt/homebrew/bin/tailscale",
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    ] {
        let exe = PathBuf::from(candidate);
        if exe.is_file() {
            return Some((exe, candidate.into()));
        }
    }
    #[cfg(windows)]
    {
        let exe = PathBuf::from(env::var_os("ProgramFiles")?).join(r"Tailscale\tailscale.exe");
        if exe.is_file() {
            let command = format!("& '{}'", exe.to_string_lossy().replace('\'', "''"));
            return Some((exe, command));
        }
    }
    None
}

// The commands displayed in Settings never pass through this function.
#[expect(
    clippy::disallowed_methods,
    reason = "Bound each read-only Tailscale probe to five seconds"
)]
async fn probe(exe: &std::path::Path, serve: bool) -> Option<String> {
    let mut cmd = command(exe);
    cmd.env("TAILSCALE_BE_CLI", "1");
    if serve {
        cmd.arg("serve");
    }
    let output = tokio::time::timeout(
        Duration::from_secs(5),
        cmd.args(["status", "--json"]).kill_on_drop(true).output(),
    )
    .await
    .ok()?
    .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8(output.stdout).ok()
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "PascalCase")]
struct Serve {
    #[serde(rename = "TCP")]
    tcp: BTreeMap<u16, Tcp>,
    web: BTreeMap<String, Web>,
    allow_funnel: BTreeMap<String, bool>,
    foreground: BTreeMap<String, Serve>,
    services: BTreeMap<String, Serve>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Tcp {
    #[serde(rename = "HTTP")]
    http: bool,
    #[serde(rename = "HTTPS")]
    https: bool,
    #[serde(rename = "TCPForward")]
    forward: String,
    #[serde(rename = "TerminateTLS")]
    tls: String,
}

#[derive(Deserialize)]
struct Web {
    #[serde(rename = "Handlers")]
    handlers: BTreeMap<String, Value>,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
enum Persistence {
    Background,
    Service,
    Foreground,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Rule {
    host: String,
    https_port: u16,
    path: String,
    target: String,
    funnel: bool,
    persistence: Persistence,
}

#[derive(Default)]
struct Routes {
    rules: Vec<Rule>,
    used: BTreeSet<u16>,
    targets: BTreeSet<u16>,
    funnel_targets: BTreeSet<u16>,
    funnels: BTreeSet<(String, u16)>,
    other_tls: BTreeSet<String>,
}

fn endpoint(key: &str) -> Option<(String, u16)> {
    let (name, port) = key.rsplit_once(':')?;
    Some((
        name.trim_end_matches('.').to_ascii_lowercase(),
        port.parse().ok()?,
    ))
}

fn local_target(target: &str, root: bool) -> Option<u16> {
    let url = if target.contains("://") {
        Url::parse(target)
    } else {
        Url::parse(&format!("http://{target}"))
    }
    .ok()?;
    if !matches!(url.host_str()?, "127.0.0.1" | "localhost" | "[::1]")
        || (root
            && (url.scheme() != "http"
                || url.path() != "/"
                || url.query().is_some()
                || url.fragment().is_some()
                || !url.username().is_empty()
                || url.password().is_some()))
    {
        return None;
    }
    url.port_or_known_default()
}

impl Routes {
    fn record_target(&mut self, target: &str, funnel: bool) {
        if let Some(port) = local_target(target, false) {
            self.targets.insert(port);
            if funnel {
                self.funnel_targets.insert(port);
            }
        }
    }

    fn collect_funnels(&mut self, config: &Serve) -> Option<()> {
        for (name, on) in &config.allow_funnel {
            if *on {
                let hp = endpoint(name)?;
                self.used.insert(hp.1);
                self.funnels.insert(hp);
            }
        }
        for inner in config.foreground.values().chain(config.services.values()) {
            self.collect_funnels(inner)?;
        }
        Some(())
    }

    fn collect(&mut self, config: Serve, dns: &str, persistence: Persistence) -> Option<()> {
        for (&port, tcp) in &config.tcp {
            self.used.insert(port);
            let host = if tcp.tls.is_empty() {
                dns.to_string()
            } else {
                tcp.tls.trim_end_matches('.').to_ascii_lowercase()
            };
            self.record_target(&tcp.forward, self.funnels.contains(&(host.clone(), port)));
            if !host.is_empty()
                && (!tcp.tls.is_empty()
                    || (tcp.https
                        && !config
                            .web
                            .keys()
                            .any(|key| endpoint(key).is_some_and(|hp| hp.1 == port))))
            {
                self.other_tls.insert(host);
            }
        }
        for (name, web) in config.web {
            let (host, port) = endpoint(&name)?;
            self.used.insert(port);
            let funnel = self.funnels.contains(&(host.clone(), port));
            for (path, handler) in web.handlers {
                let target = handler["Proxy"].as_str().unwrap_or_default();
                self.record_target(target, funnel);
                if config.tcp.get(&port).is_some_and(|tcp| tcp.http) {
                    continue;
                }
                self.rules.push(Rule {
                    host: host.clone(),
                    https_port: port,
                    path,
                    target: target.to_owned(),
                    funnel,
                    persistence,
                });
            }
        }
        for inner in config.foreground.into_values() {
            self.collect(inner, dns, Persistence::Foreground)?;
        }
        for inner in config.services.into_values() {
            self.collect(inner, dns, Persistence::Service)?;
        }
        Some(())
    }
}

fn select_port(
    routes: &Routes,
    current: Option<u16>,
    free: impl Fn(u16) -> bool,
) -> Result<u16, String> {
    current
        .or_else(|| (8787..=u16::MAX).find(|p| !routes.targets.contains(p) && free(*p)))
        .ok_or_else(|| "port".into())
}

fn parse_serve(json: &str, dns: &str) -> Option<Routes> {
    let config = serde_json::from_str::<Option<Serve>>(json)
        .ok()?
        .unwrap_or_default();
    let mut routes = Routes::default();
    routes.collect_funnels(&config)?;
    routes.collect(config, dns, Persistence::Background)?;
    Some(routes)
}

pub(super) fn describe(
    cli: Option<&str>,
    status: Value,
    serve: Option<&str>,
    current: Option<u16>,
    public_url: Option<&str>,
    free: impl Fn(u16) -> bool,
) -> Result<Value, String> {
    let installed = cli.is_some();
    let status_error = installed && !status["BackendState"].is_string();
    let dns = status["Self"]["DNSName"]
        .as_str()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    let parsed = serve.and_then(|json| parse_serve(json, &dns));
    let read_error = installed && parsed.is_none();
    let routes = parsed.unwrap_or_default();
    let port = select_port(&routes, current, free)?;
    let recommended = std::iter::once(443)
        .chain(8443..=u16::MAX)
        .find(|p| !routes.used.contains(p))
        .ok_or("port")?;
    let configured = public_url
        .and_then(|s| Url::parse(s).ok())
        .and_then(|u| Some((u.host_str()?.to_owned(), u.port_or_known_default()?)));
    let matched = routes
        .rules
        .iter()
        .filter(|r| {
            !r.host.is_empty()
                && (r.host == dns || r.persistence == Persistence::Service)
                && r.path == "/"
                && local_target(&r.target, true) == Some(port)
        })
        .min_by_key(|r| {
            (
                configured
                    .as_ref()
                    .is_none_or(|hp| hp.0 != r.host || hp.1 != r.https_port),
                r.persistence,
                r.https_port,
            )
        });
    let host = matched.map_or(dns.as_str(), |m| m.host.as_str());
    let other = routes.other_tls.contains(host)
        || routes.rules.iter().any(|r| {
            !host.is_empty()
                && r.host == host
                && matched.is_none_or(|m| {
                    m.host != r.host
                        || m.https_port != r.https_port
                        || m.path != r.path
                        || m.target != r.target
                })
        });
    let funnel = routes.funnel_targets.contains(&port)
        || configured
            .as_ref()
            .is_some_and(|hp| routes.funnels.contains(hp));
    let mut result = json!({
        "installed": installed,
        "loggedIn": status["BackendState"] == "Running",
        "statusReadError": status_error,
        "serveReadError": read_error,
        "existingRules": routes.rules,
        "otherHttpsServicesOnHost": other,
        "funnelOnTarget": funnel,
        "foregroundOnlyOnTarget": matched.is_some_and(|m|m.persistence == Persistence::Foreground),
        "suggestedLocalPort": port,
        "recommendedHttpsPort": recommended
    });
    if !dns.is_empty() {
        result["dnsName"] = json!(dns);
    }
    if let Some(state) = status["BackendState"].as_str() {
        result["backendState"] = json!(state);
    }
    if let Some(magic) = status["CurrentTailnet"]["MagicDNSEnabled"].as_bool() {
        result["magicDnsEnabled"] = json!(magic);
    }
    if let Some(certs) = status.get("CertDomains") {
        result["httpsAvailable"] = json!(certs.as_array().is_some_and(|v| !v.is_empty()));
    }
    if let Some(rule) = matched
        && !read_error
    {
        let p = rule.https_port;
        let url = if p == 443 {
            format!("https://{host}")
        } else {
            format!("https://{host}:{p}")
        };
        result["matchedRule"] = json!({"httpsPort":p,"publicUrl":url,"target":rule.target,"funnel":rule.funnel,"persistence":rule.persistence});
        if rule.persistence == Persistence::Background
            && let Some(cli) = cli
        {
            result["removeCommand"] = json!(format!("{cli} serve --https={p} --set-path=/ off"));
        }
    }
    if let Some(cli) = cli
        && !read_error
        && !status_error
    {
        let flag = if recommended == 443 {
            String::new()
        } else {
            format!(" --https={recommended}")
        };
        result["recommendedCommand"] = json!(format!("{cli} serve --bg{flag} {port}"));
    }
    Ok(result)
}

async fn probes() -> (Option<String>, Value, Option<String>) {
    let Some((path, cli)) = executable() else {
        return (None, Value::Null, None);
    };
    // TCP forwarding without TerminateTLS needs the machine DNS name too.
    let (info, serve) = tokio::join!(probe(&path, false), probe(&path, true));
    (
        Some(cli),
        info.and_then(|v| serde_json::from_str(&v).ok())
            .unwrap_or_default(),
        serve,
    )
}

pub(super) async fn check_target(port: u16, public_url: &str) -> Result<Value, String> {
    let (cli, info, serve) = probes().await;
    describe(
        cli.as_deref(),
        info,
        serve.as_deref(),
        Some(port),
        Some(public_url),
        |_| false,
    )
}

pub(super) async fn status(
    paths: &Paths,
    local_port: Option<u16>,
    listen_scope: Option<ListenScope>,
) -> Result<Value, String> {
    let (cli, info, serve) = probes().await;
    let addresses = ipv4::candidates(ipv4::local_source(), [], &info);
    let mut result = status_from_probes(
        paths,
        local_port,
        listen_scope,
        cli.as_deref(),
        info,
        serve.as_deref(),
        |scope, port| super::check_port(scope, port).is_ok(),
    )?;
    result["ipv4Addresses"] = json!(addresses);
    Ok(result)
}

fn status_from_probes(
    paths: &Paths,
    local_port: Option<u16>,
    listen_scope: Option<ListenScope>,
    cli: Option<&str>,
    info: Value,
    serve: Option<&str>,
    free: impl Fn(ListenScope, u16) -> bool,
) -> Result<Value, String> {
    let config = paths.config()?;
    let configured = config.as_ref().and_then(|c| c.listener());
    let scope = listen_scope
        .or(configured.map(|(s, _)| s))
        .unwrap_or_default();
    let free = |port| free(scope, port);
    let installed = paths.bin.is_file();
    let pending = if installed {
        None
    } else {
        paths.pending_port()?
    };
    let current = local_port
        .or(pending)
        .or(configured.map(|(_, port)| port))
        .filter(|&p| installed || free(p));
    let result = describe(
        cli,
        info,
        serve,
        current,
        config.as_ref().map(|c| c.public_url.as_str()),
        free,
    )?;
    if !installed {
        let port = result["suggestedLocalPort"].as_u64().ok_or("port")? as u16;
        if pending != Some(port) {
            paths.save_pending_port(port)?;
        }
    }
    Ok(result)
}

#[cfg(test)]
#[path = "tailscale_tests.rs"]
mod tests;
