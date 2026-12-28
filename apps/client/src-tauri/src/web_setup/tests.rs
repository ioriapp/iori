use super::*;
use std::net::TcpListener;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn config_command(paths: &Paths, fail: bool) {
    use std::os::unix::fs::PermissionsExt;
    let script = format!(
        r#"#!/bin/sh
test "$1 $2 $3 $5 $7" = "config set --public-url --listen --data-dir" || exit 1
printf '{{"public_url":"%s","listen":"%s"}}' "$4" "$6" > "$8/config.json"
exit {}
"#,
        u8::from(fail)
    );
    fs::write(&paths.bin, script).unwrap();
    fs::set_permissions(&paths.bin, fs::Permissions::from_mode(0o700)).unwrap();
}

#[tokio::test]
async fn same_url_changes_scope_without_starting_a_stopped_service() {
    let (_dir, paths) = setup();
    paths.prepare().await.unwrap();
    config_command(&paths, false);
    let url = "https://web.example";
    configure(&paths, url, ListenScope::default(), 9876)
        .await
        .unwrap();
    for (scope, expected) in [
        (ListenScope::Any, "0.0.0.0:9876"),
        (ListenScope::Loopback, "127.0.0.1:9876"),
    ] {
        change_config(&paths, url, scope, 9876, || async {
            panic!("unexpected start")
        })
        .await
        .unwrap();
        let status = managed_status(&paths, &semver::Version::new(1, 0, 0))
            .await
            .unwrap();
        assert_eq!(status["listen"], expected);
        assert_eq!(status["publicUrl"], url);
        assert_eq!(
            paths.config().unwrap().unwrap().listener(),
            Some((scope, 9876))
        );
    }
}

#[tokio::test]
async fn failed_config_or_restart_restores_the_previous_file_before_starting() {
    for (write_failed, start_error, rollback_failed, error) in [
        (true, "start", false, "configure"),
        (false, "start", false, "configure"),
        (false, "start", true, "start"),
        (false, "port_in_use", false, "port_in_use"),
        (false, "port_in_use", true, "start"),
    ] {
        let (_dir, paths) = setup();
        paths.prepare().await.unwrap();
        config_command(&paths, write_failed);
        let config = paths.data.join("config.json");
        let old = r#"{"public_url":"https://web.example","listen":"127.0.0.1:9876","other":true}"#;
        fs::write(&config, old).unwrap();
        let lock = running(&paths);
        let reply = control_reply(&paths, json!({})).await;
        let starts = std::cell::RefCell::new(Vec::new());
        let restart = || async {
            let listen = paths.config()?.unwrap().listen;
            let restored = fs::read_to_string(&config).unwrap() == old;
            starts.borrow_mut().push(listen);
            if restored && !rollback_failed {
                Ok(())
            } else {
                Err(start_error.into())
            }
        };
        let (command, result) = tokio::join!(
            async {
                let command = reply.await;
                lock.unlock().unwrap();
                command
            },
            change_config(
                &paths,
                "https://web.example",
                ListenScope::Any,
                9876,
                restart
            )
        );
        assert_eq!(command, "Shutdown");
        assert_eq!(result.unwrap_err(), error);
        assert_eq!(fs::read_to_string(config).unwrap(), old);
        let expected = ["0.0.0.0:9876", "127.0.0.1:9876"];
        assert_eq!(starts.into_inner(), &expected[usize::from(write_failed)..]);
    }
}

#[tokio::test]
async fn any_scope_checks_for_conflicts_outside_localhost() {
    let (_dir, paths) = setup();
    paths.prepare().await.unwrap();
    let busy = TcpListener::bind(("127.0.0.2", 0)).unwrap();
    let port = busy.local_addr().unwrap().port();
    assert_eq!(install_port(&paths, ListenScope::Loopback, port), Ok(port));
    assert_eq!(
        install_port(&paths, ListenScope::Any, port).unwrap_err(),
        "port_in_use"
    );
    config_command(&paths, false);
    configure(&paths, "https://web.example", ListenScope::Any, port)
        .await
        .unwrap();
    fs::create_dir(&paths.service).unwrap();
    assert_eq!(start(&paths).await.unwrap_err(), "port_in_use");
}

pub(super) fn setup() -> (tempfile::TempDir, Paths) {
    let dir = tempfile::tempdir().unwrap();
    let paths = Paths {
        bin: dir.path().join("bin/iori-web"),
        data: dir.path().join("data"),
        manual: dir.path().join("manual"),
        service: dir.path().join("unit"),
    };
    (dir, paths)
}

fn running(paths: &Paths) -> fs::File {
    let lock = fs::File::create(paths.data.join("server.lock")).unwrap();
    lock.lock().unwrap();
    lock
}

async fn control_reply(paths: &Paths, reply: Value) -> impl Future<Output = Value> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let config = json!({"port":listener.local_addr().unwrap().port(),"token":"test"});
    fs::write(paths.data.join("control.json"), config.to_string()).unwrap();
    async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut bytes = Vec::new();
        stream.read_to_end(&mut bytes).await.unwrap();
        stream
            .write_all(reply.to_string().as_bytes())
            .await
            .unwrap();
        serde_json::from_slice::<Value>(&bytes).unwrap()["command"].take()
    }
}

#[tokio::test]
async fn status_keeps_management_available_when_control_is_unreachable() {
    let (_dir, paths) = setup();
    paths.prepare().await.unwrap();
    fs::write(&paths.bin, "").unwrap();
    let config = json!({"public_url":"https://web.example","listen":"127.0.0.1:8787"});
    fs::write(paths.data.join("config.json"), config.to_string()).unwrap();
    let _lock = running(&paths);
    let version = semver::Version::new(1, 0, 0);
    let status = managed_status(&paths, &version).await.unwrap();
    for key in ["installed", "running", "controlError"] {
        assert_eq!(status[key], true);
    }
    assert_eq!(status["publicUrl"], config["public_url"]);
    assert_eq!(status["listen"], config["listen"]);
    fs::write(paths.data.join("config.json"), "{").unwrap();
    let status = managed_status(&paths, &version).await.unwrap();
    assert_eq!(status["controlError"], true);
    assert_eq!(status["installed"], true);
    assert_eq!(status["running"], true);
    let reply = control_reply(&paths, json!({"webPublicKey":"device","hosts":[]})).await;
    let (command, status) = tokio::join!(reply, managed_status(&paths, &version));
    assert_eq!(command, "Status");
    assert_eq!(status.unwrap()["webPublicKey"], "device");
}

#[tokio::test]
async fn stop_and_uninstall_continue_after_failed_shutdown() {
    let (_dir, paths) = setup();
    paths.prepare().await.unwrap();
    for uninstall in [false, true] {
        let lock = running(&paths);
        let reply = control_reply(&paths, json!({"error":500})).await;
        let (command, result) = tokio::join!(
            async {
                let command = reply.await;
                lock.unlock().unwrap();
                command
            },
            stop(&paths, uninstall)
        );
        assert_eq!(command, "Shutdown");
        result.unwrap();
    }
}

#[tokio::test]
async fn start_reports_busy_port_and_reinstall_can_change_it() {
    let (_dir, paths) = setup();
    paths.prepare().await.unwrap();
    fs::write(&paths.bin, "").unwrap();
    // Never contact systemd if the preflight check regresses.
    fs::create_dir(&paths.service).unwrap();
    let busy = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let config = json!({"public_url":"https://web.example","listen":busy.local_addr().unwrap()});
    fs::write(paths.data.join("config.json"), config.to_string()).unwrap();
    assert_eq!(start(&paths).await.unwrap_err(), "port_in_use");
    remove_file(&paths.bin).unwrap();
    let free = TcpListener::bind(("127.0.0.1", 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    assert_eq!(
        install_port(&paths, ListenScope::Loopback, free).unwrap(),
        free
    );
}

#[tokio::test]
async fn control_only_propagates_known_errors() {
    let (_dir, paths) = setup();
    paths.prepare().await.unwrap();
    let _lock = running(&paths);
    for (error, expected) in [
        (json!({"error":404}), "not_found"),
        (
            json!({"error":400,"code":"invalid_invite"}),
            "invalid_invite",
        ),
        (
            json!({"error":403,"code":"invite_rejected"}),
            "invite_rejected",
        ),
        (
            json!({"error":502,"code":"connect_failed"}),
            "connect_failed",
        ),
        (json!({"error":502,"code":"pair_failed"}), "pair_failed"),
        (
            json!({"error":500,"code":"private-details"}),
            "request_failed",
        ),
    ] {
        let reply = control_reply(&paths, error).await;
        let (_, result) = tokio::join!(reply, request(&paths, json!("Status")));
        assert_eq!(result.unwrap_err(), expected);
    }
}
