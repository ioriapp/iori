use crate::native::NativeContext;
use iori_client_core::{BrowserPreviewStream, ClientCore, next_native_id};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{
    Manager, State, Window,
    ipc::{Channel, InvokeResponseBody},
};

#[derive(Clone)]
struct Preview {
    core: Arc<ClientCore>,
    stream: Arc<BrowserPreviewStream>,
}

#[derive(Default)]
pub(crate) struct Streams(Mutex<HashMap<(String, String), Preview>>);

pub(crate) fn window_destroyed(window: &Window) {
    let streams = window.state::<Streams>();
    streams.0.lock().unwrap().retain(|(owner, _), preview| {
        if owner != window.label() {
            return true;
        }
        preview.core.close_browser_preview_stream(&preview.stream);
        false
    });
}

#[tauri::command]
pub(crate) async fn browser_preview_open(
    host_key: String,
    request: Value,
    channel: Channel<InvokeResponseBody>,
    window: Window,
    context: State<'_, Arc<NativeContext>>,
) -> Result<Value, String> {
    let core = context.native_state().await?.core.clone();
    let connection = core
        .connection_for_host(&host_key)
        .await
        .ok_or("unknown connection")?;
    let id = next_native_id("preview");
    let key = (window.label().to_owned(), id.clone());
    let stream = Arc::new(BrowserPreviewStream::default());
    let app = window.app_handle().clone();
    let streams = app.state::<Streams>();
    streams.0.lock().unwrap().insert(
        key.clone(),
        Preview {
            core: core.clone(),
            stream: stream.clone(),
        },
    );
    if app.get_webview_window(window.label()).is_none() {
        streams.0.lock().unwrap().remove(&key);
        return Err("window closed".into());
    }
    let ready = Arc::default();
    let opened = core
        .open_browser_preview_stream(connection, stream, request, Arc::clone(&ready))
        .await;
    let (response, mut output) = match opened {
        Ok((response, Some(output))) => (response, output),
        other => {
            streams.0.lock().unwrap().remove(&key);
            return other.map(|(response, _)| json!({"response":response}));
        }
    };
    tokio::spawn(async move {
        loop {
            let Some(bytes) = output.take_control().or_else(|| output.take_frame()) else {
                ready.notified().await;
                continue;
            };
            let ended = bytes[0] == 3;
            if channel.send(InvokeResponseBody::Raw(bytes)).is_err() || ended {
                break;
            }
        }
        app.state::<Streams>().0.lock().unwrap().remove(&key);
    });
    Ok(json!({"response":response, "streamId":id}))
}

#[tauri::command]
pub(crate) async fn browser_preview_send(
    stream_id: String,
    message: Value,
    window: Window,
    streams: State<'_, Streams>,
) -> Result<(), String> {
    let preview = streams
        .0
        .lock()
        .unwrap()
        .get(&(window.label().to_owned(), stream_id))
        .cloned()
        .ok_or("browser preview closed")?;
    preview
        .core
        .send_browser_preview_message(&preview.stream, message)
        .await
}

#[tauri::command]
pub(crate) fn browser_preview_close(
    stream_id: String,
    window: Window,
    streams: State<'_, Streams>,
) {
    if let Some(preview) = streams
        .0
        .lock()
        .unwrap()
        .remove(&(window.label().to_owned(), stream_id))
    {
        preview.core.close_browser_preview_stream(&preview.stream);
    }
}
