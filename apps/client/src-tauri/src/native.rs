#[cfg(target_os = "linux")]
mod linux_storage;
#[cfg(any(target_os = "macos", all(test, target_os = "linux")))]
mod macos_storage;
mod storage;
#[cfg(any(target_os = "linux", target_os = "macos"))]
mod view_cipher;
use iori_client_core::{
    ClientCore, ConnectionResponse, EventSink, HostCleanup, HostInfo, RelaySettings,
    SubscriptionResponse, new_upload_session_id,
};
use iroh::SecretKey;
#[cfg(target_os = "android")]
use serde::Deserialize;
use serde::Serialize;
use std::sync::{Arc, atomic::AtomicBool};
#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;
use tauri::{
    AppHandle, Emitter, Manager, State, Wry,
    plugin::{Builder, TauriPlugin},
};
use tokio::sync::Mutex;
#[cfg(any(target_os = "linux", target_os = "macos"))]
use zeroize::Zeroizing;

#[derive(Clone)]
pub(crate) struct TauriEvents(pub(crate) AppHandle<Wry>);

impl EventSink for TauriEvents {
    fn emit<T: Serialize + Clone>(&self, name: &'static str, payload: T) -> Result<(), String> {
        self.0
            .emit(name, payload)
            .map_err(|error| error.to_string())
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InitialState {
    public_key: String,
    device_name: String,
    language: String,
    can_scan_qr: bool,
    mobile: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    client_os: Option<&'static str>,
    can_setup_host: bool,
    can_close_to_exit: bool,
    can_popout: bool,
    /// One value for the whole process, so every window shares the Host's
    /// per-device upload session instead of replacing each other's.
    upload_session_id: String,
    hosts: Vec<HostInfo>,
    active_host_key: Option<String>,
}

struct PlatformIdentity {
    secret_key: SecretKey,
    device_name: String,
    language: String,
    can_scan_qr: bool,
}

pub(crate) struct NativeState {
    pub(crate) core: Arc<ClientCore>,
    device_name: String,
    language: String,
    can_scan_qr: bool,
    #[cfg(not(target_os = "android"))]
    pub(crate) forwards: Mutex<crate::port_forward::Forwards>,
}

impl HostCleanup for NativeState {
    async fn stop_host(&self, key: &str) {
        #[cfg(not(target_os = "android"))]
        self.forwards.lock().await.stop_host(key).await;
        #[cfg(target_os = "android")]
        let _ = key;
    }
}

pub(crate) struct NativeContext {
    app: AppHandle<Wry>,
    #[cfg(target_os = "android")]
    android_plugin: Result<PluginHandle<Wry>, String>,
    initialized: Mutex<Option<Arc<NativeState>>>,
    registration_reset_allowed: AtomicBool,
    upload_session_id: String,
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    storage_key: Mutex<Option<Zeroizing<[u8; 32]>>>,
}

impl NativeContext {
    pub(crate) async fn has_registered_host(&self, key: &str) -> Result<bool, String> {
        Ok(self
            .native_state()
            .await?
            .core
            .hosts()
            .await?
            .iter()
            .any(|host| host.metadata.public_key == key))
    }

    pub(crate) async fn external_editor_ssh(&self, key: &str) -> Result<Option<String>, String> {
        let value = self
            .load_view(&format!("view:external-editor-ssh:{key}"))
            .await?;
        Ok(value.and_then(|v| v.as_str().map(String::from)))
    }

    #[cfg(target_os = "android")]
    pub(crate) fn is_saved_document_empty(&self, uri: &str) -> bool {
        self.android_plugin.as_ref().is_ok_and(|plugin| {
            plugin
                .run_mobile_plugin("isSavedDocumentEmpty", serde_json::json!({ "value": uri }))
                .unwrap_or(false)
        })
    }

    #[cfg(target_os = "android")]
    pub(crate) fn delete_saved_document(&self, uri: &str) -> Result<(), String> {
        self.android_plugin
            .as_ref()
            .map_err(|error| error.clone())?
            .run_mobile_plugin::<serde_json::Value>(
                "deleteSavedDocument",
                serde_json::json!({ "value": uri }),
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn new(
        app: AppHandle<Wry>,
        #[cfg(target_os = "android")] android_plugin: Result<PluginHandle<Wry>, String>,
    ) -> Self {
        Self {
            app,
            #[cfg(target_os = "android")]
            android_plugin,
            initialized: Mutex::new(None),
            registration_reset_allowed: AtomicBool::new(false),
            upload_session_id: new_upload_session_id(),
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            storage_key: Mutex::new(None),
        }
    }
}

/// A View's saved state, encrypted with the OS-protected key like the layout.
#[tauri::command]
pub(crate) async fn native_load_view(
    scope: String,
    context: State<'_, Arc<NativeContext>>,
) -> Result<Option<serde_json::Value>, String> {
    context.load_view(&format!("view:{scope}")).await
}

#[tauri::command]
pub(crate) async fn native_save_view(
    scope: String,
    value: serde_json::Value,
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    context.save_view(&format!("view:{scope}"), value).await
}

#[tauri::command]
pub(crate) async fn native_load_workspace_layout(
    scope_key: String,
    context: State<'_, Arc<NativeContext>>,
) -> Result<Option<serde_json::Value>, String> {
    context.load_view(&format!("workspace:{scope_key}")).await
}

#[tauri::command]
pub(crate) async fn native_save_workspace_layout(
    scope_key: String,
    layout: serde_json::Value,
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    context
        .save_view(&format!("workspace:{scope_key}"), layout)
        .await
}

#[tauri::command]
pub(crate) async fn native_load_client_preferences(
    context: State<'_, Arc<NativeContext>>,
) -> Result<Option<serde_json::Value>, String> {
    context.load_view("preferences").await
}

#[tauri::command]
pub(crate) async fn native_save_client_preferences(
    preferences: serde_json::Value,
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    context.save_view("preferences", preferences).await
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::<Wry>::new("iori-native")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let android_plugin = api
                .register_android_plugin("io.github.ioriapp.iori", "IoriNativePlugin")
                .map_err(|error| error.to_string());
            #[cfg(target_os = "android")]
            if let Ok(plugin) = &android_plugin {
                let handle = app.clone();
                let channel = tauri::ipc::Channel::<serde_json::Value>::new(move |body| {
                    if let tauri::ipc::InvokeResponseBody::Json(payload) = body {
                        if let Ok(event) = serde_json::from_str::<serde_json::Value>(&payload) {
                            let _ = handle.emit("native://unifiedpush", event);
                        }
                    }
                    Ok(())
                });
                plugin
                    .run_mobile_plugin::<()>(
                        "registerListener",
                        serde_json::json!({
                            "event": "unifiedpush", "handler": channel
                        }),
                    )
                    .map_err(|error| error.to_string())?;
            }
            #[cfg(not(target_os = "android"))]
            let _ = api;
            app.manage(Arc::new(NativeContext::new(
                app.clone(),
                #[cfg(target_os = "android")]
                android_plugin,
            )));
            Ok(())
        })
        .build()
}

#[tauri::command]
pub(crate) async fn native_reset_registration(
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    context.reset_registration().await
}

#[tauri::command]
pub(crate) async fn native_initial_state(
    context: State<'_, Arc<NativeContext>>,
) -> Result<InitialState, String> {
    let state = context.native_state().await?;
    Ok(InitialState {
        public_key: state.core.public_key(),
        device_name: state.device_name.clone(),
        language: state.language.clone(),
        can_scan_qr: state.can_scan_qr,
        mobile: cfg!(mobile),
        #[cfg(windows)]
        client_os: Some("windows"),
        #[cfg(target_os = "macos")]
        client_os: Some("macos"),
        #[cfg(target_os = "linux")]
        client_os: Some("linux"),
        #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
        client_os: None,
        can_setup_host: cfg!(any(windows, target_os = "linux", target_os = "macos")),
        can_close_to_exit: cfg!(windows),
        can_popout: cfg!(desktop),
        upload_session_id: context.upload_session_id.clone(),
        hosts: state.core.hosts().await?,
        active_host_key: state.core.active_host_key()?,
    })
}

#[tauri::command]
pub(crate) async fn native_save_host(
    host: HostInfo,
    select: bool,
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    context
        .native_state()
        .await?
        .core
        .save_host(host, select, context.as_ref())
        .await
}

#[tauri::command]
pub(crate) async fn native_connect(
    public_key: String,
    addresses: Vec<String>,
    relay: Option<RelaySettings>,
    app: AppHandle<Wry>,
    context: State<'_, Arc<NativeContext>>,
) -> Result<ConnectionResponse, String> {
    let state = context.native_state().await?;
    state
        .core
        .connect(
            public_key,
            addresses,
            relay,
            TauriEvents(app),
            state.clone(),
        )
        .await
}

#[tauri::command]
pub(crate) async fn native_request(
    connection_id: String,
    json: String,
    cancel_key: Option<String>,
    context: State<'_, Arc<NativeContext>>,
) -> Result<String, String> {
    context
        .native_state()
        .await?
        .core
        .request(connection_id, json, cancel_key)
        .await
}

#[tauri::command]
pub(crate) async fn native_subscribe(
    connection_id: String,
    json: String,
    cancel_key: Option<String>,
    app: AppHandle<Wry>,
    context: State<'_, Arc<NativeContext>>,
) -> Result<SubscriptionResponse, String> {
    context
        .native_state()
        .await?
        .core
        .subscribe(connection_id, json, cancel_key, TauriEvents(app))
        .await
}

#[tauri::command]
pub(crate) async fn native_cancel_stream(
    stream_id: String,
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    context
        .native_state()
        .await?
        .core
        .cancel_stream(stream_id)
        .await
}

#[tauri::command]
pub(crate) async fn native_disconnect(
    connection_id: String,
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    let state = context.native_state().await?;
    state.core.disconnect(connection_id, state.as_ref()).await
}

#[tauri::command]
pub(crate) async fn native_back_default(
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let plugin = context
            .android_plugin
            .as_ref()
            .map_err(|error| error.clone())?;
        let _: serde_json::Value = plugin
            .run_mobile_plugin_async("defaultBack", serde_json::json!({}))
            .await
            .map_err(|error| error.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = context;
        Ok(())
    }
}

/// Opens the on-screen keyboard for the focused text field (Android only).
#[tauri::command]
pub(crate) async fn native_show_keyboard(
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let plugin = context
            .android_plugin
            .as_ref()
            .map_err(|error| error.clone())?;
        let _: serde_json::Value = plugin
            .run_mobile_plugin_async("showKeyboard", serde_json::json!({}))
            .await
            .map_err(|error| error.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = context;
        Ok(())
    }
}

#[tauri::command]
pub(crate) async fn native_scan_qr(
    context: State<'_, Arc<NativeContext>>,
) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        #[derive(Deserialize)]
        struct ScanResponse {
            value: String,
        }
        let android_plugin = context
            .android_plugin
            .as_ref()
            .map_err(|error| error.clone())?;
        return android_plugin
            .run_mobile_plugin_async("scanQr", serde_json::json!({}))
            .await
            .map(|response: ScanResponse| response.value)
            .map_err(|error| error.to_string());
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = context;
        Err("QR scanning is available on Android only".to_owned())
    }
}

#[tauri::command]
pub(crate) async fn native_background_connection(
    enabled: bool,
    title: String,
    body: String,
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let plugin = context
            .android_plugin
            .as_ref()
            .map_err(|error| error.clone())?;
        let _: serde_json::Value = plugin
            .run_mobile_plugin_async(
                "backgroundConnection",
                serde_json::json!({ "enabled": enabled, "title": title, "body": body }),
            )
            .await
            .map_err(|error| error.to_string())?;
    }
    #[cfg(not(target_os = "android"))]
    let _ = (enabled, title, body, context);
    Ok(())
}

#[tauri::command]
pub(crate) async fn native_unifiedpush_distributors(
    context: State<'_, Arc<NativeContext>>,
) -> Result<serde_json::Value, String> {
    let value =
        android_native_call(&context, "unifiedPushDistributors", serde_json::json!({})).await?;
    Ok(value
        .get("distributors")
        .cloned()
        .unwrap_or_else(|| serde_json::json!([])))
}

#[tauri::command]
pub(crate) async fn native_unifiedpush_register(
    distributor: String,
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    android_native_call(
        &context,
        "unifiedPushRegister",
        serde_json::json!({ "distributor": distributor }),
    )
    .await?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn native_unifiedpush_unregister(
    context: State<'_, Arc<NativeContext>>,
) -> Result<(), String> {
    android_native_call(&context, "unifiedPushUnregister", serde_json::json!({})).await?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn native_unifiedpush_state(
    events: Option<bool>,
    context: State<'_, Arc<NativeContext>>,
) -> Result<serde_json::Value, String> {
    android_native_call(
        &context,
        "unifiedPushState",
        serde_json::json!({ "events": events }),
    )
    .await
}

pub(crate) async fn android_native_call(
    context: &NativeContext,
    command: &str,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        context
            .android_plugin
            .as_ref()
            .map_err(|error| error.clone())?
            .run_mobile_plugin_async(command, args)
            .await
            .map_err(|error| error.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (context, command, args);
        Ok(serde_json::json!({}))
    }
}

pub(crate) async fn notification_ready(app: &AppHandle) -> Result<(), String> {
    let context = app.state::<Arc<NativeContext>>();
    android_native_call(&context, "notificationReady", serde_json::json!({})).await?;
    Ok(())
}
