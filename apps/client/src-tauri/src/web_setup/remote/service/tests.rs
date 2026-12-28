use super::*;
use std::{fs, os::unix::fs::PermissionsExt, process::Command};

fn run_change(change: Change, running: bool, failure: &str) -> (i32, String, String, String) {
    run_change_from(change, running, failure, "old")
}

fn run_change_from(
    change: Change,
    running: bool,
    failure: &str,
    previous: &str,
) -> (i32, String, String, String) {
    let home = tempfile::tempdir().unwrap();
    let dir = home.path().join(".local/lib/iori-web-managed");
    let data = home.path().join(".local/share/iori-web-managed");
    fs::create_dir_all(&dir).unwrap();
    fs::create_dir_all(&data).unwrap();
    fs::write(data.join("config.json"), previous).unwrap();
    let executable = |path, contents| {
        fs::write(&path, contents).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
    };
    // Model systemd's dollar expansion before invoking the actual shell script.
    executable(
        home.path().join("systemd-run"),
        r#"#!/bin/sh
while [ "$1" != /bin/sh ]; do shift || exit 1; done
exec "$1" "$2" "$(printf '%s' "$3" | sed 's/\$\$/$/g')"
"#,
    );
    executable(
        home.path().join("systemctl"),
        r#"#!/bin/sh
echo "$2" >> "$HOME/log"
case "$2" in
  enable) ;;
  restart)
    [ "$failure" != rollback ] || exit 1
    if [ ! -f "$HOME/restarted" ]; then
      touch "$HOME/restarted"
      [ "$failure" != restart ] || exit 1
    else
      touch "$HOME/restored"
    fi ;;
  show)
    if [ "$failure" = initializing ]; then echo running; else echo failed; fi ;;
  reset-failed) ;;
  *) exit 1 ;;
esac
"#,
    );
    let web = r#"#!/bin/sh
case "$1" in
  config)
    test "$3" = --public-url && test "$5" = --listen || exit 1
    printf '%s %s' "$4" "$6" > "$8/config.json"
    test "$failure" != configure ;;
  manage-json)
    if [ "$failure" = invalid ] || { [ "$failure" = initializing ] && [ ! -f "$HOME/initializing" ]; }; then
      touch "$HOME/initializing"
      echo '{"error":"invalid_identity","ok":false}'
    elif [ "$failure" = boot ] && [ ! -f "$HOME/restored" ]; then
      echo '{"data":{"running":false},"ok":true}'
    else
      echo '{"data":{"bootId":"ready","running":true},"ok":true}'
    fi ;;
  *) exit 1 ;;
esac
"#;
    executable(dir.join("iori-web"), web);
    let new = format!("{web}# updated\n");
    fs::write(dir.join("iori-web.new"), &new).unwrap();
    fs::set_permissions(dir.join("iori-web.new"), fs::Permissions::from_mode(0o700)).unwrap();
    let command = format!("{}\n{}", super::super::PATHS, change.command(running));
    let output = Command::new("sh")
        .args(["-ec", &command])
        .env_clear()
        .env("PATH", format!("{}:/usr/bin:/bin", home.path().display()))
        .env("HOME", home.path())
        .env("failure", failure)
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    let reply = String::from_utf8(output.stdout).unwrap();
    let value: Value = serde_json::from_str(reply.strip_prefix("IORI_SETUP ").unwrap()).unwrap();
    let log = fs::read_to_string(home.path().join("log")).unwrap_or_default();
    let config = fs::read_to_string(data.join("config.json")).unwrap();
    let bin = fs::read_to_string(dir.join("iori-web")).unwrap();
    (
        serde_json::from_value(value["code"].clone()).unwrap(),
        log,
        config,
        if bin == new {
            "new"
        } else {
            assert_eq!(bin, web);
            "old"
        }
        .into(),
    )
}

fn url() -> Change<'static> {
    Change::Url("https://new.example", ListenScope::Loopback, 9876)
}

#[test]
fn same_url_switches_scope_and_preserves_it_when_omitted() {
    let mut previous = "https://new.example 127.0.0.1:9876".to_owned();
    for (scope, expected) in [
        (Some("any"), "0.0.0.0:9876"),
        (None, "0.0.0.0:9876"),
        (Some("loopback"), "127.0.0.1:9876"),
    ] {
        let (url, listen) = previous.split_once(' ').unwrap();
        let status = json!({"publicUrl":url, "listen":listen});
        let mut params = json!({"publicUrl":url});
        if let Some(scope) = scope {
            params["listenScope"] = json!(scope);
        }
        let (scope, port) = super::super::change_listener(&params, &status).unwrap();
        let change = Change::Url(url, scope, port);
        let (code, log, config, _) = run_change_from(change, true, "", &previous);
        assert_eq!(code, 0);
        assert_eq!(log, "enable\nrestart\n");
        assert_eq!(config, format!("{url} {expected}"));
        previous = config;
    }
}

#[test]
fn url_change_distinguishes_a_failed_rollback() {
    for (failure, code, error) in [("boot", 10, "configure"), ("rollback", 11, "start")] {
        let change = || Change::Url("https://new.example", ListenScope::Any, 9876);
        let (actual, _, config, _) = run_change(change(), true, failure);
        assert_eq!(config, "old");
        assert_eq!(actual, code);
        assert_eq!(change().result(Some(actual.into())).unwrap_err(), error);
    }
}

#[test]
fn restart_and_replacements_keep_autostart_enabled() {
    for (change, config, binary) in [
        (Change::Restart, "old", "old"),
        (url(), "https://new.example 127.0.0.1:9876", "old"),
        (Change::Update, "old", "new"),
    ] {
        let (code, log, actual_config, actual_binary) = run_change(change, true, "");
        assert_eq!(code, 0);
        assert_eq!(log, "enable\nrestart\n");
        assert_eq!(actual_config, config);
        assert_eq!(actual_binary, binary);
    }
}

#[test]
fn failed_config_does_not_touch_the_running_service() {
    let (code, log, config, _) = run_change(url(), true, "configure");
    assert_ne!(code, 0);
    assert!(log.is_empty());
    assert_eq!(config, "old");
}

#[test]
fn failed_restart_or_boot_restores_and_restarts_in_the_same_script() {
    for failure in ["restart", "boot"] {
        for change in [url(), Change::Update] {
            let (code, log, config, binary) = run_change(change, true, failure);
            assert_eq!(code, 10);
            assert_eq!(log.lines().filter(|line| *line == "restart").count(), 2);
            assert!(!log.contains("disable"));
            assert_eq!(config, "old");
            assert_eq!(binary, "old");
        }
    }
}

#[test]
fn replacements_preserve_a_stopped_service() {
    for change in [url(), Change::Update] {
        let (code, log, _, _) = run_change(change, false, "");
        assert_eq!(code, 0);
        assert!(log.is_empty());
    }
}

#[test]
fn restart_retries_incomplete_identity_only_while_starting() {
    let (code, log, _, _) = run_change(Change::Restart, true, "initializing");
    assert_eq!(code, 0);
    assert!(log.contains("show"));
    assert_eq!(run_change(Change::Restart, true, "invalid").0, 12);
}
