use super::*;
use iori_iroh_config::endpoint_builder;
use iroh::{Endpoint, endpoint::Connection};
use serde_json::{Value, json};
use std::{fs, path::PathBuf};
use tokio::sync::mpsc;

struct TestCipher;

impl ViewCipher for TestCipher {
    async fn protect_view(&self, plaintext: &str) -> Result<Vec<u8>, String> {
        Ok(plaintext.bytes().map(|byte| !byte).collect())
    }

    async fn unprotect_view(&self, bytes: &[u8]) -> Result<String, String> {
        String::from_utf8(bytes.iter().map(|byte| !byte).collect()).map_err(|e| e.to_string())
    }
}

struct TestDevice {
    dir: PathBuf,
    key: SecretKey,
}

impl TestDevice {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(new_upload_session_id());
        fs::create_dir(&dir).unwrap();
        Self {
            dir,
            key: SecretKey::generate(),
        }
    }

    async fn open(&self) -> Arc<ClientCore> {
        let database = ClientDatabase::open(&self.dir).unwrap();
        Arc::new(ClientCore::new(self.key.clone(), database, &TestCipher).await)
    }
}

impl Drop for TestDevice {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[tokio::test]
async fn reopening_restores_registrations_selection_and_encrypted_views() {
    let device = TestDevice::new();
    let core = device.open().await;
    assert!(core.hosts().await.unwrap().is_empty());
    assert_eq!(core.active_host_key().unwrap(), None);
    let first = json!({
        "publicKey": "a", "hostName": "first", "addresses": ["host:1"],
        "sshDestination": "ssh-host", "relay": {"url": "https://relay.example/", "token": "secret"}
    });
    let second = json!({
        "publicKey": "b", "hostName": "second", "addresses": ["127.0.0.1:2"],
        "sshDestination": null, "connectionScope": "loopback", "relay": null
    });
    let mut host: HostInfo = serde_json::from_value(first.clone()).unwrap();
    core.save_host(host.clone(), true, &TestCipher)
        .await
        .unwrap();
    host.metadata.ssh_destination = None;
    core.save_host(host, false, &TestCipher).await.unwrap();
    let second: HostInfo = serde_json::from_value(second).unwrap();
    core.save_host(second, false, &TestCipher).await.unwrap();
    let draft = json!({ "draft": "保存した下書き" });
    core.save_view("view:editor", draft.clone(), &TestCipher)
        .await
        .unwrap();
    drop(core);

    let stored: Vec<u8> = rusqlite::Connection::open(device.dir.join(DATABASE_FILE))
        .unwrap()
        .query_row(
            "SELECT ciphertext FROM client_views WHERE scope = 'view:editor'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        stored,
        TestCipher.protect_view(&draft.to_string()).await.unwrap()
    );
    let restored = device.open().await;
    assert_eq!(restored.active_host_key().unwrap().as_deref(), Some("a"));
    assert_eq!(
        serde_json::to_value(restored.hosts().await.unwrap()).unwrap(),
        json!([first, {
            "publicKey": "b", "hostName": "second", "addresses": ["127.0.0.1:2"],
            "connectionScope": "loopback", "relay": null
        }])
    );
    assert_eq!(
        restored
            .load_view::<Value>("view:editor", &TestCipher)
            .await
            .unwrap(),
        Some(draft)
    );
}

#[derive(Clone)]
struct Events(mpsc::UnboundedSender<(&'static str, Value)>);

impl EventSink for Events {
    fn emit<T: Serialize + Clone>(&self, name: &'static str, payload: T) -> Result<(), String> {
        self.0
            .send((name, serde_json::to_value(payload).unwrap()))
            .map_err(|e| e.to_string())
    }
}

struct Cleanup;

impl HostCleanup for Cleanup {
    async fn stop_host(&self, _: &str) {}
}

async fn connect(core: &Arc<ClientCore>) -> (Endpoint, Connection, String) {
    let host = endpoint_builder(SecretKey::generate(), &[([127, 0, 0, 1], 0).into()], vec![])
        .unwrap()
        .bind()
        .await
        .unwrap();
    let (events, _) = mpsc::unbounded_channel();
    let (peer, client) = tokio::join!(
        async { host.accept().await.unwrap().await.unwrap() },
        async {
            core.connect(
                encode_hex(host.id().as_bytes()),
                vec![host.bound_sockets()[0].to_string()],
                None,
                Events(events),
                Arc::new(Cleanup),
            )
            .await
            .unwrap()
        }
    );
    (host, peer, client.connection_id)
}

#[tokio::test]
async fn frames_use_big_endian_byte_lengths_and_reject_more_than_four_mib() {
    let device = TestDevice::new();
    let core = device.open().await;
    let (_host, peer, id) = connect(&core).await;
    let client = core.get_connection(&id).await.unwrap();
    let (mut send, _receive) = client.open_bi().await.unwrap();
    let frame = encode_frame("字".as_bytes()).unwrap();
    assert_eq!(&frame[..4], &[0, 0, 0, 3]);
    send.write_all(&frame).await.unwrap();
    let limit = 4 * 1024 * 1024;
    assert!(encode_frame(&vec![0; limit]).is_ok());
    assert!(encode_frame(&vec![0; limit + 1]).is_err());
    send.write_all(&((limit + 1) as u32).to_be_bytes())
        .await
        .unwrap();
    send.finish().unwrap();
    let (_send, mut receive) = peer.accept_bi().await.unwrap();
    assert_eq!(
        read_frame(&mut receive).await.unwrap().as_deref(),
        Some("字")
    );
    assert!(matches!(
        read_frame(&mut receive).await,
        Err(FrameReadError::TooLarge)
    ));
}

#[tokio::test]
async fn terminal_input_drains_and_finishes_after_the_host_ends_output() {
    let device = TestDevice::new();
    let core = device.open().await;
    let (_host, peer, id) = connect(&core).await;
    let (events, mut received) = mpsc::unbounded_channel();
    let open = r#"{"kind":"terminal","action":"open","terminalId":"term"}"#;
    core.terminal_open(id.clone(), "term".into(), open.into(), Events(events))
        .await
        .unwrap();
    let (mut output, mut input) = peer.accept_bi().await.unwrap();
    assert_eq!(read_frame(&mut input).await.unwrap().as_deref(), Some(open));
    let frame = r#"{"kind":"terminal.output","data":"ready","sequence":1}"#;
    write_frame(&mut output, frame.as_bytes()).await.unwrap();
    output.finish().unwrap();
    assert_eq!(
        received.recv().await.unwrap(),
        (
            "native://terminal-frame",
            json!({"connectionId": id, "streamId": "term", "json": frame})
        )
    );
    core.terminal_acknowledge("term".into()).await.unwrap();
    assert_eq!(
        received.recv().await.unwrap(),
        (
            "native://terminal-ended",
            json!({"connectionId": id, "streamId": "term", "reason": null})
        )
    );
    let last = r#"{"kind":"terminal.input","data":"last"}"#;
    core.terminal_write("term".into(), last.into())
        .await
        .unwrap();
    // Keep a reference so that dropping the QUIC writer cannot send FIN for us.
    let _writer = core.terminals.lock().await["term"].clone();
    core.terminal_detach("term".into()).await.unwrap();
    assert_eq!(read_frame(&mut input).await.unwrap().as_deref(), Some(last));
    assert_eq!(read_frame(&mut input).await.unwrap(), None);
}

async fn dial(
    core: &Arc<ClientCore>,
    key: &SecretKey,
    addr: std::net::SocketAddr,
) -> Result<ConnectionResponse, String> {
    core.connect(
        encode_hex(key.public().as_bytes()),
        vec![addr.to_string()],
        None,
        Events(mpsc::unbounded_channel().0),
        Arc::new(Cleanup),
    )
    .await
}

#[tokio::test]
async fn relay_replacement_does_not_wait_for_an_unreachable_host_to_drain() {
    let device = TestDevice::new();
    let core = device.open().await;
    let offline = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let key = SecretKey::generate();
    let mut pending = std::pin::pin!(dial(&core, &key, offline.local_addr().unwrap()));
    let mut byte = [0; 1];
    tokio::select! {
        _ = &mut pending => panic!("unexpected connection result"),
        _ = offline.recv(&mut byte) => (),
    }
    let host = serde_json::from_value(json!({
        "publicKey": "relay-host", "hostName": "relay", "addresses": [],
        "relay": {"url":"http://127.0.0.1:1/"}
    }))
    .unwrap();
    core.save_host(host, false, &TestCipher).await.unwrap();
    tokio::select! {
        _ = connect(&core) => (),
        _ = tokio::time::sleep(std::time::Duration::from_secs(2)) => panic!("another Host waited for the old endpoint"),
    }
}

#[tokio::test]
async fn a_restarted_host_accepts_a_fresh_handshake_during_backoff() {
    use std::time::Duration;
    let device = TestDevice::new();
    let core = device.open().await;
    let key = SecretKey::generate();
    let offline = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let addr = offline.local_addr().unwrap();
    let (client, (_host, peer)) = tokio::join!(dial(&core, &key, addr), async {
        offline.recv(&mut [0; 1]).await.unwrap();
        tokio::time::sleep(Duration::from_millis(3500)).await;
        drop(offline);
        let host = endpoint_builder(key.clone(), &[addr], vec![])
            .unwrap()
            .bind()
            .await
            .unwrap();
        let peer = tokio::select! {
            // A cancelled probe may also send its closing packet to the restarted Host.
            accepted = async {
                loop {
                    if let Ok(peer) = host.accept().await.unwrap().await {
                        break peer;
                    }
                }
            } => accepted,
            _ = tokio::time::sleep(Duration::from_millis(2200)) => panic!("still in backoff"),
        };
        (host, peer)
    });
    assert_eq!(peer.remote_id(), device.key.public());
    assert!(
        core.get_connection(&client.unwrap().connection_id)
            .await
            .is_ok()
    );
}

#[tokio::test]
async fn a_stale_request_is_not_replayed_on_the_restarted_host() {
    let device = TestDevice::new();
    let core = device.open().await;
    let key = SecretKey::generate();
    // Stop the old Host's entire network runtime without a QUIC close.
    // A forwarding socket alone cannot do this: iroh can migrate off it.
    let (address, remote) = tokio::sync::oneshot::channel();
    let old_key = key.clone();
    let original = tokio::task::spawn_blocking(move || {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let session = runtime.block_on(async {
            let host = endpoint_builder(old_key, &[([127, 0, 0, 1], 0).into()], vec![])
                .unwrap()
                .bind()
                .await
                .unwrap();
            address.send(host.bound_sockets()[0]).unwrap();
            let peer = host.accept().await.unwrap().await.unwrap();
            (host, peer)
        });
        drop(runtime);
        drop(session);
    });
    let addr = remote.await.unwrap();
    let id = dial(&core, &key, addr).await.unwrap().connection_id;
    original.await.unwrap();
    let restarted = endpoint_builder(key.clone(), &[addr], vec![])
        .unwrap()
        .bind()
        .await
        .unwrap();
    assert_eq!(dial(&core, &key, addr).await.unwrap().connection_id, id);
    let request = core.request(id, "write".into(), None);
    tokio::select! {
        result = async {
            tokio::join!(request, async {
                let peer = restarted.accept().await.unwrap().await.unwrap();
                assert!(peer.accept_bi().await.is_err(), "request was replayed");
            })
        } => assert!(result.0.is_err()),
        _ = tokio::time::sleep(std::time::Duration::from_secs(5)) => panic!("stale connection was reused indefinitely"),
    }
}

#[tokio::test]
async fn browser_preview_keeps_latest_binary_frame_and_rejects_oversized_payload() {
    let device = TestDevice::new();
    let core = device.open().await;
    let (_host, peer, id) = connect(&core).await;
    let stream = Arc::new(BrowserPreviewStream::default());
    let ready = Arc::new(tokio::sync::Notify::new());
    let request = json!({"kind":"browser-preview","worktreePath":"/repo","viewport":{"width":640,"height":480,"deviceScaleFactor":1,"mobile":false},"colorScheme":"light"});
    let (opened, (mut send, mut recv)) = tokio::join!(
        core.open_browser_preview_stream(
            core.get_connection(&id).await.unwrap(),
            stream.clone(),
            request.clone(),
            ready.clone()
        ),
        async {
            let (mut send, mut recv) = peer.accept_bi().await.unwrap();
            let input = read_frame(&mut recv).await.unwrap().unwrap();
            assert_eq!(serde_json::from_str::<Value>(&input).unwrap(), request);
            write_frame(&mut send, br#"{"ok":true,"sessionId":"s","pageId":"p","title":"","url":"","canGoBack":false,"canGoForward":false,"reattached":false}"#).await.unwrap();
            (send, recv)
        }
    );
    let mut output = opened.unwrap().1.unwrap();
    let mut frame = vec![2, 0, 0, 0, 1, 0, 1, 0, 1, 0, 100, 0xff, 0xd8];
    write_frame(&mut send, &frame).await.unwrap();
    frame[4] = 2;
    frame.resize(1 + 1_048_576, 0xff);
    write_frame(&mut send, &frame).await.unwrap();
    // The control is a barrier: both images have reached the slot.
    let control = b"\x01{\"type\":\"focus\",\"pageId\":\"p\",\"editable\":true}";
    write_frame(&mut send, control).await.unwrap();
    loop {
        ready.notified().await;
        if let Some(data) = output.take_control() {
            assert_eq!(data, control);
            break;
        }
    }
    assert_eq!(output.take_frame().unwrap(), frame);
    assert!(output.take_frame().is_none());
    send.write_all(&1_048_578_u32.to_be_bytes()).await.unwrap();
    let end = loop {
        ready.notified().await;
        if let Some(data) = output.take_control() {
            break data;
        }
    };
    assert_eq!(end[0], 3);
    assert!(String::from_utf8_lossy(&end).contains("1 MiB"));
    assert_eq!(read_frame(&mut recv).await.unwrap(), None);
}

#[tokio::test]
async fn web_setup_targets_migrate_and_keep_only_public_metadata() {
    let device = TestDevice::new();
    let path = device.dir.join(DATABASE_FILE);
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch(
            "CREATE TABLE hosts(public_key TEXT PRIMARY KEY, host_name TEXT, addresses_json TEXT);
         INSERT INTO hosts VALUES ('key', 'server', '[]');",
        )
        .unwrap();
    let core = device.open().await;
    assert_eq!(core.hosts().await.unwrap()[0].metadata.host_name, "server");
    assert!(core.web_setup_targets().unwrap().is_empty());
    let mut target: WebSetupTarget = serde_json::from_value(json!({
        "id":random_uuid(),"kind":"ssh","sshDestination":"server","remoteUser":"dev",
        "webPublicKey":"key","publicUrl":"https://example.org","listen":"127.0.0.1:8787","lastCheckedAt":42,
        "coLocatedHost":{"publicKey":"host","hostName":"server","relay":{"token":"private-token"}},
        "password":"private-password","passphrase":"private-passphrase","control":{"token":"private-control"},
        "invite":{"code":"private-code"},"browsers":["private-name"],"logs":["private-log"]
    })).unwrap();
    core.save_web_setup_target(&target).unwrap();
    target.ssh_destination = Some("alias".into());
    core.save_web_setup_target(&target).unwrap();
    drop(core);
    assert!(!String::from_utf8_lossy(&fs::read(path).unwrap()).contains("private-"));
    let reopened = device.open().await;
    assert_eq!(
        reopened.web_setup_targets().unwrap(),
        std::slice::from_ref(&target)
    );
    reopened.remove_web_setup_target(&target.id).unwrap();
    assert!(reopened.web_setup_targets().unwrap().is_empty());
}
