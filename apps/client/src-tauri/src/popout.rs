//! The Files tab can move into a window of its own.
//!
//! Every webview may call these commands, so the window label, the event
//! target and the event name are checked against fixed lists before anything
//! is created or emitted.
use std::{collections::HashMap, sync::Mutex};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub(crate) const MAIN_LABEL: &str = "main";
/// The only popout window.
pub(crate) const FILES_LABEL: &str = "popout-files";
const PAYLOAD_EVENT: &str = "native://popout-payload";
const POPOUT_TO_MAIN_EVENT: &str = "native://popout-to-main";
const MAIN_TO_POPOUT_EVENT: &str = "native://main-to-popout";

/// The latest payload of each popout window. The page reads it when it starts,
/// including after WebView2 reloads it, so it must outlive the page.
#[derive(Default)]
pub(crate) struct PopoutState {
    payloads: Mutex<HashMap<String, String>>,
}

impl PopoutState {
    fn store(&self, label: &str, payload: String) {
        self.payloads
            .lock()
            .unwrap()
            .entry(label.to_owned())
            .or_insert(payload);
    }

    // The old View can refuse to leave (unsaved edits or transfers). Only the
    // View that the popout actually mounted may replace its reload target.
    fn shown(&self, message: &str) -> Option<String> {
        #[derive(serde::Deserialize)]
        struct Event {
            kind: String,
            payload: Option<serde_json::Value>,
        }
        let event: Event = serde_json::from_str(message).ok()?;
        if event.kind != "shown" {
            return None;
        }
        let payload = event.payload?;
        let title = format!(
            "{} · {} — iori",
            payload["label"].as_str()?,
            payload["hostLabel"].as_str()?
        );
        self.payloads
            .lock()
            .unwrap()
            .insert(FILES_LABEL.to_owned(), payload.to_string());
        Some(title)
    }

    fn payload(&self, label: &str) -> Option<String> {
        self.payloads.lock().unwrap().get(label).cloned()
    }

    fn clear(&self, label: &str) {
        self.payloads.lock().unwrap().remove(label);
    }
}

fn check_popout_label(label: &str) -> Result<(), String> {
    if label == FILES_LABEL {
        Ok(())
    } else {
        Err("invalid popout label".to_string())
    }
}

fn check_emit_target(label: &str) -> Result<(), String> {
    if matches!(label, MAIN_LABEL | FILES_LABEL) {
        Ok(())
    } else {
        Err("invalid popout event target".to_string())
    }
}

fn check_emit_event(event: &str) -> Result<(), String> {
    if matches!(event, POPOUT_TO_MAIN_EVENT | MAIN_TO_POPOUT_EVENT) {
        Ok(())
    } else {
        Err("invalid popout event".to_string())
    }
}

fn reveal(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Ask the popout to switch. It may cancel the request.
fn update_open(app: &AppHandle, window: &WebviewWindow, payload: &str) {
    let _ = app.emit_to(
        EventTarget::webview_window(window.label()),
        PAYLOAD_EVENT,
        payload,
    );
    reveal(window);
}

/// Opens the popout, or updates and raises it when it is already open.
///
/// Must stay async: wry creates a window on the main thread, so a synchronous
/// command, which runs there, would deadlock waiting for it.
#[tauri::command]
pub(crate) async fn native_popout_open(
    app: AppHandle,
    state: State<'_, PopoutState>,
    label: String,
    title: String,
    payload: String,
) -> Result<(), String> {
    check_popout_label(&label)?;
    state.store(&label, payload.clone());
    if let Some(window) = app.get_webview_window(&label) {
        update_open(&app, &window, &payload);
        return Ok(());
    }
    let builder = WebviewWindowBuilder::new(
        &app,
        &label,
        WebviewUrl::App("index.html?popout=files".into()),
    )
    .title(&title)
    .inner_size(1000.0, 720.0)
    .min_inner_size(480.0, 360.0)
    .visible(false)
    // HTML5 drag and drop of files, as in the main window (tauri.conf.json).
    .disable_drag_drop_handler();
    // The custom title bar of the main window (tauri.windows.conf.json).
    #[cfg(windows)]
    let builder = builder.decorations(false);
    let window = match builder.build() {
        Ok(window) => window,
        Err(error) => {
            // A second request may have created the window while this one waited.
            return match app.get_webview_window(&label) {
                Some(window) => {
                    update_open(&app, &window, &payload);
                    Ok(())
                }
                None => {
                    state.clear(&label);
                    Err(error.to_string())
                }
            };
        }
    };
    if let Err(error) = crate::configure_desktop_window(&app, &window) {
        eprintln!("failed to configure the popout window: {error}");
    }
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

/// Raises the popout; false when it is not open.
#[tauri::command]
pub(crate) fn native_popout_focus(app: AppHandle, label: String) -> Result<bool, String> {
    check_popout_label(&label)?;
    let Some(window) = app.get_webview_window(&label) else {
        return Ok(false);
    };
    reveal(&window);
    Ok(true)
}

/// Asks the popout to close, so its page can save before it goes away.
#[tauri::command]
pub(crate) fn native_popout_close(app: AppHandle, label: String) -> Result<(), String> {
    check_popout_label(&label)?;
    match app.get_webview_window(&label) {
        Some(window) => window.close().map_err(|error| error.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
pub(crate) fn native_popout_get_payload(
    state: State<'_, PopoutState>,
    label: String,
) -> Result<Option<String>, String> {
    check_popout_label(&label)?;
    Ok(state.payload(&label))
}

fn reveals_main(message: &str) -> bool {
    #[derive(serde::Deserialize)]
    struct Event {
        kind: String,
    }
    serde_json::from_str::<Event>(message)
        .is_ok_and(|event| event.kind == "external-editor-settings")
}

#[tauri::command]
pub(crate) fn native_popout_emit(
    app: AppHandle,
    target_label: String,
    event: String,
    payload: String,
) -> Result<(), String> {
    check_emit_target(&target_label)?;
    check_emit_event(&event)?;
    if target_label == MAIN_LABEL && event == POPOUT_TO_MAIN_EVENT {
        if let Some(window) = app.get_webview_window(FILES_LABEL)
            && let Some(title) = app.state::<PopoutState>().shown(&payload)
        {
            let _ = window.set_title(&title);
        }
        if reveals_main(&payload)
            && let Some(window) = app.get_webview_window(MAIN_LABEL)
        {
            reveal(&window);
        }
    }
    app.emit_to(EventTarget::webview_window(&target_label), &event, payload)
        .map_err(|error| error.to_string())
}

/// Forgets the payload of a window that no longer exists.
pub(crate) fn clear_popout_payload(app: &AppHandle, label: &str) {
    app.state::<PopoutState>().clear(label);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn popout_label_allow_list_accepts_only_popout_files() {
        assert_eq!(check_popout_label("popout-files"), Ok(()));
        for label in [
            "",
            "main",
            "popout-files ",
            "Popout-Files",
            "popout-files-2",
            "popout-git",
            "popout-*",
        ] {
            assert_eq!(
                check_popout_label(label),
                Err("invalid popout label".to_string()),
                "{label:?}"
            );
        }
    }

    #[test]
    fn emit_target_allow_list_accepts_only_main_and_popout_files() {
        assert_eq!(check_emit_target("main"), Ok(()));
        assert_eq!(check_emit_target("popout-files"), Ok(()));
        for label in ["", "Main", "popout", "popout-git", "main ", "*"] {
            assert!(check_emit_target(label).is_err(), "{label:?}");
        }
    }

    #[test]
    fn emit_event_allow_list_accepts_only_the_two_popout_events() {
        assert_eq!(check_emit_event("native://popout-to-main"), Ok(()));
        assert_eq!(check_emit_event("native://main-to-popout"), Ok(()));
        for event in [
            "",
            "native://popout-payload",
            "native://foreground",
            "native://popout-closed",
            "tauri://close-requested",
            "native://popout-to-main ",
        ] {
            assert!(check_emit_event(event).is_err(), "{event:?}");
        }
    }

    #[test]
    fn canceled_switch_keeps_the_shown_payload_for_reload() {
        let state = PopoutState::default();
        state.store(FILES_LABEL, "shown".to_string());
        state.store(FILES_LABEL, "requested".to_string());
        assert_eq!(state.payload(FILES_LABEL).as_deref(), Some("shown"));
    }

    #[test]
    fn stored_payload_is_replaced_and_then_cleared() {
        let state = PopoutState::default();
        assert_eq!(state.payload(FILES_LABEL), None);
        state.store(FILES_LABEL, r#"{"path":"a"}"#.to_string());
        assert_eq!(
            state.payload(FILES_LABEL),
            Some(r#"{"path":"a"}"#.to_string())
        );
        let payload = serde_json::json!({"path":"b", "label":"b","hostLabel":"Host"});
        let message = serde_json::json!({"kind":"shown","payload":payload});
        assert_eq!(
            state.shown(&message.to_string()).as_deref(),
            Some("b · Host — iori")
        );
        assert_eq!(state.payload(FILES_LABEL), Some(payload.to_string()));
        state.clear(FILES_LABEL);
        assert_eq!(state.payload(FILES_LABEL), None);
    }

    #[test]
    fn reveals_main_only_for_external_editor_settings_message() {
        assert!(reveals_main(
            r#"{"kind":"external-editor-settings","target":{"section":"general"}}"#
        ));
        assert!(!reveals_main(r#"{"kind":"shown","payload":{}}"#));
        assert!(!reveals_main("not-json"));
    }
}
