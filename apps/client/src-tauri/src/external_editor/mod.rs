#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod detect;
mod launch;
mod ssh;
#[cfg(test)]
mod tests;

use crate::native::NativeContext;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{State, WebviewWindow, async_runtime::spawn_blocking};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExternalEditor {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub path: String,
    pub supports_remote_ssh: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_extension_name: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalEditorOpenRequest {
    pub editor_id: String,
    pub host_key: String,
    pub mode: ExternalEditorMode,
    pub target_kind: ExternalEditorTargetKind,
    pub path: String,
    pub line: Option<u32>,
    pub column: Option<u32>,
    pub remote_os: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExternalEditorMode {
    Local,
    Ssh,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum ExternalEditorTargetKind {
    File,
    Folder,
}

#[derive(Serialize)]
struct ExternalEditorError {
    code: &'static str,
    message: &'static str,
}

fn error_json(code: &'static str, message: &'static str) -> String {
    serde_json::to_string(&ExternalEditorError { code, message }).unwrap()
}

fn invalid_path() -> String {
    error_json("invalid_path", "Invalid path, target type or position")
}

fn launch_failed() -> String {
    error_json("launch_failed", "Could not launch the editor")
}

#[tauri::command]
pub(crate) async fn native_external_editors_list(
    window: WebviewWindow,
) -> Result<Vec<ExternalEditor>, String> {
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    {
        use crate::popout::{FILES_LABEL, MAIN_LABEL};
        if !matches!(window.label(), MAIN_LABEL | FILES_LABEL) {
            return Err(error_json("unsupported_window", "Unsupported window"));
        }
        spawn_blocking(detect::editors)
            .await
            .map_err(|_| error_json("editor_not_found", "Could not detect editors"))
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = window;
        Err(error_json("unsupported", "Desktop only"))
    }
}

#[tauri::command]
pub(crate) async fn native_external_editor_open(
    window: WebviewWindow,
    context: State<'_, Arc<NativeContext>>,
    request: ExternalEditorOpenRequest,
) -> Result<(), String> {
    // Re-discover on every open. The webview can only select an ID.
    let editor = native_external_editors_list(window)
        .await?
        .into_iter()
        .find(|e| e.id == request.editor_id)
        .ok_or_else(|| error_json("editor_not_found", "Editor not found"))?;
    if !context
        .has_registered_host(&request.host_key)
        .await
        .unwrap_or(false)
    {
        return Err(error_json("host_not_registered", "Host is not registered"));
    }
    let destination = match request.mode {
        ExternalEditorMode::Local => None,
        ExternalEditorMode::Ssh => {
            if !editor.supports_remote_ssh {
                return Err(error_json(
                    "editor_ssh_unsupported",
                    "Editor does not support SSH",
                ));
            }
            Some(
                context
                    .external_editor_ssh(&request.host_key)
                    .await
                    .ok()
                    .flatten()
                    .ok_or_else(|| {
                        error_json("ssh_destination_missing", "No saved SSH destination")
                    })?,
            )
        }
    };
    spawn_blocking(move || {
        let args = match destination {
            Some(dest) => ssh::arguments(&editor.kind, &request, &dest)?,
            None => {
                #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
                if crate::host_setup::local_public_key().as_deref() != Some(&request.host_key) {
                    return Err(error_json("not_same_machine", "Host is not on this PC"));
                }
                launch::local_arguments(&editor.kind, &request)?
            }
        };
        launch::spawn(&editor.path, args)
    })
    .await
    .map_err(|_| launch_failed())?
}
