use super::*;

fn info() -> Value {
    json!({"BackendState":"Running","Self":{"DNSName":"PC.tail.ts.net."},"CurrentTailnet":{"MagicDNSEnabled":true},"CertDomains":["pc.tail.ts.net"]})
}

#[test]
fn empty_missing_and_unreadable_serve_are_distinct() {
    for empty in [json!({}), Value::Null] {
        let result = describe(
            Some("tailscale"),
            info(),
            Some(&empty.to_string()),
            None,
            None,
            |_| true,
        )
        .unwrap();
        assert_eq!(result["dnsName"], "pc.tail.ts.net");
        for flag in ["installed", "loggedIn", "magicDnsEnabled", "httpsAvailable"] {
            assert_eq!(result[flag], true);
        }
        assert_eq!(result["serveReadError"], false);
        assert_eq!(result["otherHttpsServicesOnHost"], false);
        assert_eq!(result["recommendedCommand"], "tailscale serve --bg 8787");
    }
    for bad in [
        None,
        Some(json!({"TCP":"invalid"})),
        Some(json!({"Web":{"bad":{"Handlers":{}}}})),
    ] {
        let result = describe(
            Some("tailscale"),
            json!({"BackendState":"NeedsLogin","CertDomains":[]}),
            bad.as_ref().map(Value::to_string).as_deref(),
            None,
            None,
            |_| true,
        )
        .unwrap();
        assert_eq!(result["loggedIn"], false);
        assert_eq!(result["httpsAvailable"], false);
        assert_eq!(result["serveReadError"], true);
        assert!(result.get("recommendedCommand").is_none());
    }
    let result = describe(None, Value::Null, None, None, None, |_| true).unwrap();
    assert_eq!(result["installed"], false);
    assert_eq!(result["serveReadError"], false);
    assert!(result.get("dnsName").is_none());
}

#[test]
fn skips_busy_ports_and_forward_targets_including_foreground_and_http() {
    let serve = json!({
        "TCP":{"443":{"HTTPS":true},"8443":{"TCPForward":"localhost:8788"},"80":{"HTTP":true}},
        "Web":{"pc.tail.ts.net:443":{"Handlers":{"/":{"Path":"/srv"}}},"pc.tail.ts.net:80":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8789"}}}},
        "Foreground":{"id":{"Web":{"pc.tail.ts.net:8444":{"Handlers":{"/app":{"Proxy":"http://localhost:8790/x"}}}}}},
        "Services":{"svc:test":{"TCP":{"100":{"TCPForward":"[::1]:8791"}}}}
    });
    let result = describe(
        Some("tailscale"),
        info(),
        Some(&serve.to_string()),
        None,
        None,
        |p| p != 8787,
    )
    .unwrap();
    assert_eq!(result["suggestedLocalPort"], 8792);
    assert_eq!(result["recommendedHttpsPort"], 8445);
    assert_eq!(
        result["recommendedCommand"],
        "tailscale serve --bg --https=8445 8792"
    );
    assert_eq!(result["otherHttpsServicesOnHost"], true);
    assert_eq!(result["existingRules"].as_array().unwrap().len(), 2);
    assert!(result.get("matchedRule").is_none());
}

#[test]
fn matches_only_root_proxy_and_detects_shared_hostname_across_ports() {
    let mut serve = json!({
        "TCP":{"443":{"HTTPS":true},"8443":{"HTTPS":true}},
        "Web":{"else.tail.ts.net:443":{"Handlers":{"/":{"Text":"other"}}},
               "pc.tail.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://localhost:8787/"}}}}
    });
    let status = |s: Value| {
        describe(
            Some("tailscale"),
            info(),
            Some(&s.to_string()),
            Some(8787),
            None,
            |_| false,
        )
        .unwrap()
    };
    let result = status(serve.clone());
    assert_eq!(
        result["matchedRule"]["publicUrl"],
        "https://pc.tail.ts.net:8443"
    );
    assert_eq!(
        result["removeCommand"],
        "tailscale serve --https=8443 --set-path=/ off"
    );
    assert_eq!(result["otherHttpsServicesOnHost"], false);
    serve["Web"]["pc.tail.ts.net:443"] =
        json!({"Handlers":{"/":{"Proxy":"http://127.0.0.1:87870"}}});
    assert_eq!(status(serve.clone())["otherHttpsServicesOnHost"], true);
    serve["Web"]["pc.tail.ts.net:8443"] =
        json!({"Handlers":{"/nested":{"Proxy":"http://127.0.0.1:8787"}}});
    let result = status(serve);
    assert!(result.get("matchedRule").is_none());
    assert!(result.get("removeCommand").is_none());
}

#[test]
fn detects_funnel_by_public_endpoint_and_by_forward_target() {
    let serve = json!({
        "AllowFunnel":{"pc.tail.ts.net:443":true,"pc.tail.ts.net:8443":false},
        "Web":{"pc.tail.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8787"},"/x":{"Text":"x"}}}},
        "Foreground":{"id":{"AllowFunnel":{"pc.tail.ts.net:10000":true},"TCP":{"10000":{"TCPForward":"localhost:8789","TerminateTLS":"pc.tail.ts.net"}}}}
    });
    let status = |port, url| {
        describe(
            Some("tailscale"),
            info(),
            Some(&serve.to_string()),
            Some(port),
            url,
            |_| false,
        )
        .unwrap()
    };
    let result = status(8787, None);
    assert_eq!(result["matchedRule"]["publicUrl"], "https://pc.tail.ts.net");
    assert_eq!(result["matchedRule"]["funnel"], true);
    assert_eq!(result["otherHttpsServicesOnHost"], true);
    assert_eq!(result["funnelOnTarget"], true);
    assert_eq!(
        status(8788, Some("https://pc.tail.ts.net"))["funnelOnTarget"],
        true
    );
    assert_eq!(
        status(8788, Some("https://pc.tail.ts.net:8443"))["funnelOnTarget"],
        false
    );
    assert_eq!(status(8789, None)["funnelOnTarget"], true);
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn suggested_port_uses_the_selected_or_saved_scope_until_installed() {
    let (_dir, paths) = super::super::tests::setup();
    paths.prepare().await.unwrap();
    let config = json!({"public_url":"https://web.example","listen":"0.0.0.0:8787"});
    std::fs::write(paths.data.join("config.json"), config.to_string()).unwrap();
    let suggested = |scope| {
        status_from_probes(
            &paths,
            Some(8787),
            scope,
            None,
            Value::Null,
            None,
            |scope, port| scope == ListenScope::Loopback || port != 8787,
        )
        .unwrap()["suggestedLocalPort"]
            .clone()
    };
    assert_eq!(suggested(None), 8788);
    assert_eq!(suggested(Some(ListenScope::Loopback)), 8787);
    assert_eq!(suggested(Some(ListenScope::Any)), 8788);
    std::fs::write(&paths.bin, "").unwrap();
    assert_eq!(suggested(None), 8787);
}

#[cfg(target_os = "linux")]
#[test]
fn reopening_matches_the_suggested_port_without_counting_its_own_rule() {
    let (_dir, paths) = super::super::tests::setup();
    let check = |serve: Value, busy| {
        status_from_probes(
            &paths,
            None,
            None,
            Some("tailscale"),
            info(),
            Some(&serve.to_string()),
            |_, port| port != busy,
        )
        .unwrap()
    };
    assert_eq!(
        check(json!({}), 0)["recommendedCommand"],
        "tailscale serve --bg 8787"
    );
    let mut serve = json!({
        "TCP":{"443":{"HTTPS":true}},
        "Web":{"pc.tail.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8787"}}}}
    });
    let reopened = check(serve.clone(), 0);
    assert_eq!(reopened["suggestedLocalPort"], 8787);
    assert_eq!(reopened["matchedRule"]["httpsPort"], 443);
    assert_eq!(reopened["otherHttpsServicesOnHost"], false);
    serve["Web"]["pc.tail.ts.net:8443"] = json!({"Handlers":{"/":{"Text":"other"}}});
    assert_eq!(check(serve.clone(), 0)["otherHttpsServicesOnHost"], true);
    let busy = check(serve, 8787);
    assert_eq!(busy["suggestedLocalPort"], 8788);
    assert!(busy.get("matchedRule").is_none());
}

#[test]
fn other_target_on_the_same_https_route_is_a_separate_service() {
    let serve = json!({
        "Web":{"pc.tail.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8787"}}}},
        "Foreground":{"id":{"Web":{"pc.tail.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}}
    });
    let result = describe(
        Some("tailscale"),
        info(),
        Some(&serve.to_string()),
        Some(8787),
        None,
        |_| false,
    )
    .unwrap();
    assert_eq!(result["matchedRule"]["httpsPort"], 443);
    assert_eq!(result["otherHttpsServicesOnHost"], true);
}

#[test]
fn unreadable_status_is_distinct_from_needing_login() {
    let status = |value| {
        describe(
            Some("tailscale"),
            value,
            Some(&json!({}).to_string()),
            None,
            None,
            |_| true,
        )
        .unwrap()
    };
    for value in [Value::Null, json!({})] {
        let failed = status(value);
        assert_eq!(failed["statusReadError"], true);
        assert_eq!(failed["serveReadError"], false);
    }
    let signed_out = status(json!({"BackendState":"NeedsLogin"}));
    assert_eq!(signed_out["statusReadError"], false);
    assert_eq!(signed_out["loggedIn"], false);
}

#[test]
fn commands_use_the_detected_cli() {
    let cli = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
    let serve =
        json!({"Web":{"pc.tail.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8787"}}}}});
    let result = describe(
        Some(cli),
        info(),
        Some(&serve.to_string()),
        Some(8787),
        None,
        |_| false,
    )
    .unwrap();
    assert_eq!(
        result["recommendedCommand"],
        format!("{cli} serve --bg --https=8443 8787")
    );
    assert_eq!(
        result["removeCommand"],
        format!("{cli} serve --https=443 --set-path=/ off")
    );
}

#[test]
fn persistent_routes_take_priority_unless_an_explicit_url_selects_foreground() {
    let handler = json!({"Handlers":{"/":{"Proxy":"http://127.0.0.1:8787"}}});
    let mut serve = json!({"Foreground":{"id":{"Web":{"pc.tail.ts.net:443":handler}}}});
    let status = |v: &Value, url| {
        describe(
            Some("tailscale"),
            info(),
            Some(&v.to_string()),
            Some(8787),
            url,
            |_| false,
        )
        .unwrap()
    };
    let foreground = status(&serve, None);
    assert_eq!(foreground["foregroundOnlyOnTarget"], true);
    assert_eq!(foreground["matchedRule"]["persistence"], "foreground");
    serve["Services"] = json!({"svc:work":{"Web":{"work.tail.ts.net:8443":handler, "work.tail.ts.net:8444":{"Handlers":{"/":{"Text":"other"}}}}}});
    let service = status(&serve, None);
    assert_eq!(service["matchedRule"]["persistence"], "service");
    assert_eq!(
        service["matchedRule"]["publicUrl"],
        "https://work.tail.ts.net:8443"
    );
    assert_eq!(service["otherHttpsServicesOnHost"], true);
    assert_eq!(service["foregroundOnlyOnTarget"], false);
    serve["AllowFunnel"] = json!({"work.tail.ts.net:8443":true});
    let exposed = status(&serve, None);
    assert_eq!(exposed["matchedRule"]["funnel"], true);
    assert_eq!(exposed["funnelOnTarget"], true);
    assert!(service.get("removeCommand").is_none());
    serve["Web"] = json!({"pc.tail.ts.net:8445":handler});
    let background = status(&serve, Some("https://pc.tail.ts.net:8445"));
    assert_eq!(background["matchedRule"]["persistence"], "background");
    assert_eq!(background["existingRules"][0]["persistence"], "background");
    assert_eq!(
        status(&serve, Some("https://pc.tail.ts.net"))["foregroundOnlyOnTarget"],
        true
    );
}
