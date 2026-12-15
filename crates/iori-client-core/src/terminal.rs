use crate::{ClientCore, EventSink, read_frame, write_frame};
use iroh::endpoint::SendStream;
use serde::Serialize;
use std::sync::Arc;
use tokio::sync::{Mutex, Notify, watch};

pub(super) struct TerminalStream {
    send: Mutex<SendStream>,
    stopped: watch::Sender<bool>,
    acknowledged: Notify,
}

impl TerminalStream {
    async fn write(&self, json: &str) -> Result<(), String> {
        let mut cancelled = self.stopped.subscribe();
        if *cancelled.borrow() {
            return Err("terminal stream is closed".to_owned());
        }
        tokio::select! {
            _ = cancelled.changed() => Err("terminal stream is closed".to_owned()),
            result = async {
                let mut send = self.send.lock().await;
                write_frame(&mut send, json.as_bytes()).await
            } => result,
        }
    }

    async fn stop(&self) {
        // The frontend drains accepted input before detaching. FIN preserves
        // bytes already buffered by QUIC; RESET could discard them at the Host.
        let _ = self.send.lock().await.finish();
        self.stopped.send_replace(true);
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalFrame {
    connection_id: String,
    stream_id: String,
    json: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalEnded {
    connection_id: String,
    stream_id: String,
    reason: Option<String>,
}

impl ClientCore {
    pub async fn terminal_open(
        &self,
        connection_id: String,
        stream_id: String,
        json: String,
        events: impl EventSink,
    ) -> Result<(), String> {
        let connection = self.get_connection(&connection_id).await?;
        let (send, mut receive) = connection
            .open_bi()
            .await
            .map_err(|error| error.to_string())?;
        let (stopped, mut cancelled) = watch::channel(false);
        let stream = Arc::new(TerminalStream {
            send: Mutex::new(send),
            stopped,
            acknowledged: Notify::new(),
        });
        let previous = self
            .terminals
            .lock()
            .await
            .insert(stream_id.clone(), stream.clone());
        if let Some(previous) = previous {
            previous.stop().await;
        }
        let read_stream = stream.clone();
        let reader_id = stream_id.clone();
        tokio::spawn(async move {
            let reason = loop {
                let result = tokio::select! {
                    _ = cancelled.changed() => break None,
                    result = read_frame(&mut receive) => result,
                };
                match result {
                    Ok(Some(json)) => {
                        if events
                            .emit(
                                "native://terminal-frame",
                                TerminalFrame {
                                    connection_id: connection_id.clone(),
                                    stream_id: reader_id.clone(),
                                    json,
                                },
                            )
                            .is_err()
                        {
                            break Some("could not deliver terminal output".to_owned());
                        }
                        // Read only after xterm has applied this frame. A slow WebView
                        // then applies QUIC backpressure rather than accumulating IPC output.
                        tokio::select! {
                            _ = cancelled.changed() => break None,
                            _ = read_stream.acknowledged.notified() => {},
                        }
                    }
                    Ok(None) => break None,
                    Err(error) => break Some(error.to_string()),
                }
            };
            let _ = receive.stop(0_u32.into());
            // The Host can retire only its output half when this view falls behind.
            // Keep the input writer until the frontend drains its queue and detaches.
            let _ = events.emit(
                "native://terminal-ended",
                TerminalEnded {
                    connection_id,
                    stream_id: reader_id,
                    reason,
                },
            );
        });
        match stream.write(&json).await {
            Ok(()) => Ok(()),
            Err(error) => {
                stream.stop().await;
                Err(error)
            }
        }
    }

    pub async fn terminal_acknowledge(&self, stream_id: String) -> Result<(), String> {
        if let Some(stream) = self.terminals.lock().await.get(&stream_id) {
            stream.acknowledged.notify_one();
        }
        Ok(())
    }

    pub async fn terminal_write(&self, stream_id: String, json: String) -> Result<(), String> {
        let stream = self
            .terminals
            .lock()
            .await
            .get(&stream_id)
            .cloned()
            .ok_or_else(|| "terminal stream is closed".to_owned())?;
        stream.write(&json).await
    }

    pub async fn terminal_detach(&self, stream_id: String) -> Result<(), String> {
        let stream = self.terminals.lock().await.remove(&stream_id);
        if let Some(stream) = stream {
            stream.stop().await;
        }
        Ok(())
    }
}
