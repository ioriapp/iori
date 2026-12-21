use crate::{ClientCore, FrameReadError, read_frame, transport::read_raw_frame, write_frame};
use iroh::endpoint::{Connection, RecvStream, SendStream};
use serde_json::Value;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::{Mutex, Notify, mpsc, watch};

const MAX_FRAME: usize = 1 + 1_048_576;
const JSON: u8 = 1;
const JPEG: u8 = 2;
const END: u8 = 3;

/// One handle per owner (WebSocket or window). Register before the handshake
/// so a disconnect can also cancel a pending open.
#[derive(Default)]
pub struct BrowserPreviewStream {
    stopped: watch::Sender<bool>,
    send: Mutex<Option<SendStream>>,
}

pub struct BrowserPreviewOutput {
    controls: mpsc::Receiver<Vec<u8>>,
    latest: Arc<StdMutex<Option<Vec<u8>>>>,
}

impl BrowserPreviewOutput {
    pub fn take_control(&mut self) -> Option<Vec<u8>> {
        self.controls.try_recv().ok()
    }

    pub fn take_frame(&self) -> Option<Vec<u8>> {
        self.latest.lock().unwrap().take()
    }
}

impl ClientCore {
    pub async fn open_browser_preview_stream(
        &self,
        connection: Connection,
        stream: Arc<BrowserPreviewStream>,
        request: Value,
        ready: Arc<Notify>,
    ) -> Result<(Value, Option<BrowserPreviewOutput>), String> {
        if request["kind"] != "browser-preview" {
            return Err("invalid browser preview request".into());
        }
        let mut stopped = stream.stopped.subscribe();
        let handshake = async {
            let (mut send, mut receive) = connection.open_bi().await.map_err(|e| e.to_string())?;
            write_frame(&mut send, request.to_string().as_bytes()).await?;
            let reply = read_frame(&mut receive)
                .await
                .map_err(|e| e.to_string())?
                .ok_or("missing browser preview response")?;
            let reply: Value = serde_json::from_str(&reply).map_err(|e| e.to_string())?;
            Ok::<_, String>((send, receive, reply))
        };
        let (send, mut receive, reply) = tokio::select! {
            biased;
            _ = stopped.wait_for(|closed| *closed) => return Err("browser preview cancelled".into()),
            result = handshake => result?,
        };
        match reply["ok"].as_bool() {
            Some(true) => (),
            Some(false) => return Ok((reply, None)),
            None => return Err("invalid browser preview response".into()),
        }
        *stream.send.lock().await = Some(send);
        let (tx, controls) = mpsc::channel(1);
        let latest = Arc::default();
        let output = BrowserPreviewOutput {
            controls,
            latest: Arc::clone(&latest),
        };
        tokio::spawn(async move {
            let result = tokio::select! {
                _ = stopped.changed() => Ok(()),
                _ = tx.closed() => Ok(()),
                reason = connection.closed() => Err(reason.to_string()),
                result = read_preview(&mut receive, &tx, &latest, &ready) => result,
            };
            stream.stopped.send_replace(true);
            let _ = receive.stop(0_u32.into());
            if let Some(mut send) = stream.send.lock().await.take() {
                let _ = send.finish();
            }
            let mut end = vec![END];
            if let Err(reason) = result {
                end.extend_from_slice(reason.as_bytes());
            }
            let _ = tx.send(end).await;
            ready.notify_one();
        });
        Ok((reply, Some(output)))
    }

    pub async fn send_browser_preview_message(
        &self,
        stream: &BrowserPreviewStream,
        message: Value,
    ) -> Result<(), String> {
        let mut stopped = stream.stopped.subscribe();
        tokio::select! {
            biased;
            _ = stopped.wait_for(|closed| *closed) => Err("browser preview closed".into()),
            result = async {
                let mut send = stream.send.lock().await;
                write_frame(send.as_mut().ok_or("browser preview closed")?, message.to_string().as_bytes()).await
            } => result,
        }
    }

    pub fn close_browser_preview_stream(&self, stream: &BrowserPreviewStream) {
        stream.stopped.send_replace(true);
    }
}

async fn read_preview(
    receive: &mut RecvStream,
    controls: &mpsc::Sender<Vec<u8>>,
    latest: &StdMutex<Option<Vec<u8>>>,
    ready: &Notify,
) -> Result<(), String> {
    loop {
        let frame = match read_raw_frame(receive, MAX_FRAME).await {
            Ok(Some(frame)) => frame,
            Ok(None) => return Ok(()),
            Err(FrameReadError::TooLarge) => {
                return Err("browser preview frame exceeds 1 MiB payload".into());
            }
            Err(error) => return Err(error.to_string()),
        };
        match frame.first() {
            Some(&JSON) => {
                std::str::from_utf8(&frame[1..]).map_err(|e| e.to_string())?;
                controls
                    .send(frame)
                    .await
                    .map_err(|_| "browser preview closed")?;
            }
            Some(&JPEG) if frame.len() > 1 + 10 => *latest.lock().unwrap() = Some(frame),
            _ => return Err("invalid browser preview frame".into()),
        }
        ready.notify_one();
    }
}
