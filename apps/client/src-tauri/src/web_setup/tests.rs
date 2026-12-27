use super::*;
use std::net::TcpListener;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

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
                drop(lock);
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
    assert_eq!(install_port(&paths, free).unwrap(), free);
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
