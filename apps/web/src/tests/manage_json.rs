use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use iori_client_core::{encode_frame, encode_hex, read_frame, write_frame};
use iroh::endpoint::{Builder, presets};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    net::Ipv4Addr,
    path::Path,
    process::{Child, Command, Stdio},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

const URL: &str = "https://web.example";
const TOKEN: &str = "host-control-token";
const RELAY: &str = "private-relay-token";

fn cli(dir: &Path, subcommand: &str) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_iori-web"));
    cmd.arg(subcommand)
        .arg("--data-dir")
        .arg(dir)
        .env("IORI_HOST_DATA_DIR", dir.join("host"))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

async fn call(dir: &Path, op: Value) -> Value {
    let mut child = cli(dir, "manage-json")
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(op.to_string().as_bytes())
        .unwrap();
    let output = tokio::task::spawn_blocking(move || child.wait_with_output())
        .await
        .unwrap()
        .unwrap();
    assert!(output.status.success());
    assert!(output.stderr.is_empty());
    let out = String::from_utf8(output.stdout).unwrap();
    assert_eq!(out.lines().count(), 1);
    for secret in [TOKEN, RELAY, &URL_SAFE_NO_PAD.encode([42; 32])] {
        assert!(!out.contains(secret));
    }
    serde_json::from_str(&out).unwrap()
}

struct Server(Child);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start(dir: &Path) -> Server {
    let config = json!({"public_url":URL,"listen":"127.0.0.1:0"});
    fs::write(dir.join("config.json"), config.to_string()).unwrap();
    fs::write(dir.join("index.html"), "test").unwrap();
    let mut server = Server(
        cli(dir, "serve")
            .arg("--static-dir")
            .arg(dir)
            .spawn()
            .unwrap(),
    );
    // The server publishes its control address only after both sockets bind.
    let path = dir.join("control.json");
    while !fs::read(&path).is_ok_and(|data| serde_json::from_slice::<Value>(&data).is_ok()) {
        assert!(server.0.try_wait().unwrap().is_none());
        std::thread::yield_now();
    }
    server
}

async fn stop(dir: &Path, mut server: Server) {
    assert_eq!(
        call(dir, json!({"op":"shutdown"})).await,
        json!({"ok":true,"data":{}})
    );
    assert!(server.0.wait().unwrap().success());
    let mut logs = Vec::new();
    std::io::Read::read_to_end(&mut server.0.stderr.take().unwrap(), &mut logs).unwrap();
    std::io::Read::read_to_end(&mut server.0.stdout.take().unwrap(), &mut logs).unwrap();
    assert!(logs.is_empty());
}

#[tokio::test]
async fn status_preserves_identity_across_shutdown_and_rejects_damaged_keys() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let status = || call(dir, json!({"op":"status"}));
    let key = dir.join("device-key");
    assert_eq!(
        status().await,
        json!({"ok":true,"data":{"running":false,"controlError":false,"hosts":[]}})
    );
    assert!(!key.exists());
    let server = start(dir);
    let live = status().await;
    let data = &live["data"];
    assert_eq!(data["running"], true);
    assert_eq!(data["controlError"], false);
    assert_eq!(data["publicUrl"], URL);
    assert!(data["bootId"].is_string());
    assert!(data["listen"].as_str().unwrap().starts_with("127.0.0.1:"));
    assert!(data["webPublicKey"].is_string());
    assert!(data.get("localHost").is_none());
    stop(dir, server).await;
    assert_eq!(
        status().await,
        json!({"ok":true,"data":{
            "running":false,"controlError":false,"hosts":[],"publicUrl":URL,
            "listen":"127.0.0.1:0","webPublicKey":data["webPublicKey"],"version":data["version"]
        }})
    );
    let invalid = json!({"ok":false,"error":"invalid_identity"});
    for bytes in [vec![1; 32], vec![1; 2]] {
        fs::write(&key, &bytes).unwrap();
        assert_eq!(status().await, invalid);
        assert!(fs::read(&key).unwrap() == bytes);
    }
    fs::remove_file(&key).unwrap();
    assert_eq!(status().await, invalid);
    assert!(!key.exists());
}

async fn answer(listener: &TcpListener, method: &str, result: Value) {
    let (mut socket, _) = listener.accept().await.unwrap();
    let size = socket.read_u32().await.unwrap() as usize;
    let mut bytes = Vec::new();
    socket.read_to_end(&mut bytes).await.unwrap();
    assert_eq!(bytes.len(), size);
    let request: Value = serde_json::from_slice(&bytes).unwrap();
    assert!(request["token"] == TOKEN);
    assert_eq!(request["method"], method);
    assert!(request["operationId"].is_string());
    assert_eq!(request["params"], json!({}));
    let response = json!({"ok":true,"result":result});
    socket
        .write_all(&encode_frame(response.to_string().as_bytes()).unwrap())
        .await
        .unwrap();
}

#[tokio::test]
async fn local_host_only_pairs_the_expected_key_and_keeps_credentials_on_server() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let server = start(dir);
    let endpoint = Builder::new(presets::Minimal)
        .clear_ip_transports()
        .bind_addr((Ipv4Addr::LOCALHOST, 0))
        .unwrap()
        .alpns(vec![b"iori".to_vec()])
        .bind()
        .await
        .unwrap();
    let key = encode_hex(endpoint.id().as_bytes());
    let pair = |expected: &str| {
        call(
            dir,
            json!({"op":"pair_local_host","expectedPublicKey":expected}),
        )
    };
    assert_eq!(
        pair(&key).await,
        json!({"ok":false,"error":"host_unavailable"})
    );
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let control = json!({"port":listener.local_addr().unwrap().port(),"token":TOKEN});
    fs::create_dir(dir.join("host")).unwrap();
    fs::write(dir.join("host/control.json"), control.to_string()).unwrap();
    let public = json!({"publicKey":key,"hostName":"test"});
    let mut local = public.clone();
    local["connectionScope"] = json!("network");
    let mut info = local.clone();
    info["relay"] = json!({"url":"https://relay.example","token":RELAY});
    info["addresses"] = json!([]);
    let secret = URL_SAFE_NO_PAD.encode([42; 32]);
    let invite = json!({
        "version":1,"hostKey":key,"hostName":"test","secret":secret,
        "addresses":[endpoint.bound_sockets()[0].to_string()],"expiresAt":1234567890000_u64
    });
    let host = async {
        for _ in 0..3 {
            answer(&listener, "host.info", info.clone()).await;
        }
        answer(&listener, "invite.create", json!({"invite":invite})).await;
        let peer = endpoint.accept().await.unwrap().await.unwrap();
        let (mut send, mut recv) = peer.accept_bi().await.unwrap();
        let frame = read_frame(&mut recv).await.unwrap().unwrap();
        let req: Value = serde_json::from_str(&frame).unwrap();
        assert_eq!(req["method"], "pair");
        assert!(req["params"]["secret"] == secret);
        let result =
            json!({"host":info,"device":{"publicKey":encode_hex(peer.remote_id().as_bytes())}});
        write_frame(
            &mut send,
            json!({"ok":true,"result":result}).to_string().as_bytes(),
        )
        .await
        .unwrap();
        send.finish().unwrap();
        peer
    };
    tokio::pin!(host);
    let manage = async {
        let status = call(dir, json!({"op":"status"})).await;
        assert_eq!(status["data"]["localHost"], local);
        assert_eq!(
            pair("other").await,
            json!({"ok":false,"error":"host_mismatch"})
        );
        assert_eq!(pair(&key).await, json!({"ok":true,"data":{"host":public}}));
    };
    tokio::pin!(manage);
    let _peer = tokio::select! {
        peer = &mut host => peer,
        _ = &mut manage => panic!("pair returned before the Host replied"),
    };
    manage.await;
    stop(dir, server).await;
}
