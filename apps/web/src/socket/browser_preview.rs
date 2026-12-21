use super::{Message, Peer, ResourceKind, lock};
use iori_client_core::{BrowserPreviewOutput, BrowserPreviewStream};
use serde_json::{Value, json};
use std::sync::Arc;

pub(super) struct Preview {
    id: u32,
    stream: Arc<BrowserPreviewStream>,
    output: Option<BrowserPreviewOutput>,
}

fn ended(id: u32, reason: Option<&str>) -> String {
    json!({"event":"browserPreviewClosed","payload":{"streamId":id,"reason":reason}}).to_string()
}

fn binary(id: u32, frame: &[u8]) -> Message {
    let mut bytes = Vec::with_capacity(4 + frame.len() - 1);
    bytes.extend_from_slice(&id.to_be_bytes());
    bytes.extend_from_slice(&frame[1..]);
    Message::Binary(bytes.into())
}

impl Peer {
    pub(super) async fn open_preview(
        &self,
        logical: String,
        id: u32,
        request: Value,
    ) -> Result<Value, String> {
        let link = self.web.hub.link(self.id, &logical)?;
        let stream = Arc::new(BrowserPreviewStream::default());
        let preview = Preview {
            id,
            stream: stream.clone(),
            output: None,
        };
        let key = self.track(
            &id.to_string(),
            &logical,
            ResourceKind::Preview(Box::new(preview)),
        )?;
        let opened = async {
            let connection = self.web.core.get_connection(&link.raw).await?;
            self.web
                .core
                .open_browser_preview_stream(
                    connection,
                    stream.clone(),
                    request,
                    self.preview_ready.clone(),
                )
                .await
        }
        .await;
        let mut resources = lock(&self.resources, "streams");
        let Some(ResourceKind::Preview(preview)) =
            resources.get_mut(&key).map(|r| &mut r.kind).filter(
                |kind| matches!(kind, ResourceKind::Preview(p) if Arc::ptr_eq(&p.stream, &stream)),
            )
        else {
            return Err("browser preview cancelled".into());
        };
        match opened {
            Ok((reply, Some(output))) => {
                preview.output = Some(output);
                self.preview_ready.notify_one();
                Ok(reply)
            }
            other => {
                resources.remove(&key);
                other.map(|(reply, _)| reply)
            }
        }
    }

    pub(super) fn preview_stream(&self, id: u32) -> Result<Arc<BrowserPreviewStream>, String> {
        match lock(&self.resources, "streams")
            .get(&format!("preview/{id}"))
            .map(|r| &r.kind)
        {
            Some(ResourceKind::Preview(preview)) => Ok(preview.stream.clone()),
            _ => Err("browser preview closed".into()),
        }
    }

    pub(super) fn close_preview(&self, id: u32) {
        if let Some(ResourceKind::Preview(preview)) = lock(&self.resources, "streams")
            .remove(&format!("preview/{id}"))
            .map(|r| r.kind)
        {
            self.stop_preview(&preview);
        }
    }

    pub(super) fn stop_preview(&self, preview: &Preview) {
        self.web.core.close_browser_preview_stream(&preview.stream);
        if preview.output.is_some() {
            let _ = self.tx.send(ended(preview.id, None));
        }
    }

    // Poll controls for every stream before consuming a single JPEG. No image
    // is removed from its replaceable slot while the socket writer is busy.
    pub(super) async fn next_preview(&self) -> Message {
        loop {
            if let Some(message) = self.take_preview() {
                return message;
            }
            self.preview_ready.notified().await;
        }
    }

    fn take_preview(&self) -> Option<Message> {
        let mut resources = lock(&self.resources, "streams");
        let control = resources.values_mut().find_map(|resource| {
            let ResourceKind::Preview(preview) = &mut resource.kind else {
                return None;
            };
            Some((preview.id, preview.output.as_mut()?.take_control()?))
        });
        if let Some((id, data)) = control {
            let text = if data[0] == 3 {
                resources.remove(&format!("preview/{id}"));
                ended(
                    id,
                    std::str::from_utf8(&data[1..])
                        .ok()
                        .filter(|s| !s.is_empty()),
                )
            } else {
                let message = std::str::from_utf8(&data[1..]).unwrap();
                json!({"event":"browserPreviewMessage","payload":{"streamId":id,"json":message}})
                    .to_string()
            };
            return Some(Message::Text(text.into()));
        }
        resources.values().find_map(|resource| {
            let ResourceKind::Preview(preview) = &resource.kind else {
                return None;
            };
            Some(binary(preview.id, &preview.output.as_ref()?.take_frame()?))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        sync::mpsc,
        time::{Duration, Instant, interval_at},
    };

    #[tokio::test]
    async fn queued_text_precedes_ready_preview_binary() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let period = Duration::from_secs(30);
        let mut ping = interval_at(Instant::now() + period, period);
        tx.send("terminal".into()).unwrap();
        let jpeg = [2, 0, 0, 0, 42, 0, 2, 0, 3, 0, 100, 0xff, 0xd8];
        let next = || async { binary(0x01020304, &jpeg) };
        assert_eq!(
            super::super::next_outgoing(&mut rx, &mut ping, next()).await,
            Some(Message::Text("terminal".into()))
        );
        let Some(Message::Binary(data)) =
            super::super::next_outgoing(&mut rx, &mut ping, next()).await
        else {
            panic!("missing binary");
        };
        assert_eq!(&data[..4], &[1, 2, 3, 4]);
        assert_eq!(&data[4..], &jpeg[1..]);
    }
}
