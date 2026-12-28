mod browser_preview;
mod external_editor;
mod file_saves;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod fonts;
mod host_setup;
mod native;
mod notifications;
#[cfg(desktop)]
mod popout;
mod port_forward;
mod terminal;
mod updates;
#[cfg(desktop)]
mod web_setup;
#[cfg(windows)]
mod windows_chrome;
#[cfg(windows)]
mod windows_notifications;
#[cfg(any(windows, test))]
mod windows_webview;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    if host_setup::ssh::askpass::run() {
        return;
    }
    let builder = tauri::Builder::default().manage(browser_preview::Streams::default());
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    let builder = builder.manage(host_setup::ssh::State::default());
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(tauri_plugin_apk_installer::init())
        .plugin(tauri_plugin_clipboard_image::init());
    // Register first: URL activation forwards to the existing Client process.
    #[cfg(windows)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if argv.len() == 1 {
                windows_notifications::show_window(app);
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(windows_chrome::init());
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::default()
            .with_state_flags(
                tauri_plugin_window_state::StateFlags::SIZE
                    | tauri_plugin_window_state::StateFlags::POSITION
                    | tauri_plugin_window_state::StateFlags::MAXIMIZED,
            )
            .build(),
    );
    #[cfg(desktop)]
    let builder = builder.manage(popout::PopoutState::default());
    builder
        .plugin(native::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(file_saves::FileSaves::default())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // Restore geometry before showing; never restore a hidden tray window.
            #[cfg(windows)]
            {
                use tauri::Manager;
                if let Some(window) = app.get_webview_window("main") {
                    configure_desktop_window(app.handle(), &window)?;
                    window.show()?;
                }
            }
            notifications::setup(app.handle())?;
            #[cfg(any(desktop, target_os = "android"))]
            updates::setup(app.handle());
            Ok(())
        })
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            external_editor::native_external_editors_list,
            external_editor::native_external_editor_open,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            fonts::native_font_families,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            host_setup::ssh::native_ssh_candidates,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            host_setup::ssh::native_ssh_connect,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            host_setup::ssh::native_ssh_uninstall_result,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            host_setup::ssh::native_ssh_install,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            host_setup::ssh::native_ssh_client,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            host_setup::ssh::native_ssh_cancel,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            host_setup::ssh::native_ssh_answer,
            host_setup::native_host_setup_status,
            host_setup::native_host_uninstall_result,
            host_setup::native_host_setup_install,
            host_setup::native_host_setup_invite,
            host_setup::native_host_firewall,
            host_setup::native_host_firewall_status,
            #[cfg(desktop)]
            web_setup::native_web_setup_status,
            #[cfg(desktop)]
            web_setup::native_web_setup_verify_public_url,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_targets_list,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_target_remove,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_target_update_destination,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_ssh_connect,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_ssh_disconnect,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_ssh_check_env,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_ssh_tailscale_status,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_ssh_install,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_ssh_register,
            #[cfg(desktop)]
            web_setup::remote::native_web_setup_ssh_action,
            #[cfg(desktop)]
            web_setup::native_web_setup_tailscale_status,
            #[cfg(desktop)]
            web_setup::native_web_setup_install,
            #[cfg(desktop)]
            web_setup::native_web_setup_update,
            #[cfg(desktop)]
            web_setup::native_web_setup_start,
            #[cfg(desktop)]
            web_setup::native_web_setup_stop,
            #[cfg(desktop)]
            web_setup::native_web_setup_restart,
            #[cfg(desktop)]
            web_setup::native_web_setup_change_url,
            #[cfg(desktop)]
            web_setup::native_web_setup_uninstall,
            #[cfg(desktop)]
            web_setup::native_web_setup_verify_url,
            #[cfg(desktop)]
            web_setup::native_web_setup_invite_create,
            #[cfg(desktop)]
            web_setup::native_web_setup_invite_status,
            #[cfg(desktop)]
            web_setup::native_web_setup_invite_cancel,
            #[cfg(desktop)]
            web_setup::native_web_setup_browsers_list,
            #[cfg(desktop)]
            web_setup::native_web_setup_browsers_revoke,
            #[cfg(desktop)]
            web_setup::native_web_setup_add_local_host,
            updates::native_update_options,
            updates::native_update_check,
            updates::native_update_download,
            updates::native_update_install,
            updates::native_update_resume_installation,
            notifications::native_client_options,
            notifications::native_notification_permission,
            notifications::native_notification_request_permission,
            notifications::native_notify,
            notifications::native_clear_repeated_output,
            notifications::native_take_notifications,
            native::native_background_connection,
            native::native_unifiedpush_distributors,
            native::native_unifiedpush_register,
            native::native_unifiedpush_unregister,
            native::native_unifiedpush_state,
            file_saves::native_file_save_begin,
            file_saves::native_file_save_write,
            file_saves::native_file_save_finish,
            file_saves::native_file_save_cancel,
            native::native_initial_state,
            native::native_reset_registration,
            native::native_save_host,
            native::native_load_view,
            native::native_save_view,
            native::native_load_workspace_layout,
            native::native_save_workspace_layout,
            native::native_load_client_preferences,
            native::native_save_client_preferences,
            native::native_connect,
            native::native_request,
            native::native_subscribe,
            native::native_cancel_stream,
            native::native_disconnect,
            port_forward::native_port_forward_start,
            port_forward::native_port_forward_stop,
            port_forward::native_port_forward_list,
            native::native_scan_qr,
            browser_preview::browser_preview_open,
            browser_preview::browser_preview_send,
            browser_preview::browser_preview_close,
            terminal::native_terminal_open,
            terminal::native_terminal_write,
            terminal::native_terminal_acknowledge,
            terminal::native_terminal_detach,
            terminal::native_clipboard_read,
            terminal::native_clipboard_content,
            terminal::native_clipboard_write,
            terminal::native_open_url,
            terminal::native_reveal_in_file_manager,
            terminal::native_open_windows_optional_features,
            #[cfg(desktop)]
            popout::native_popout_open,
            #[cfg(desktop)]
            popout::native_popout_focus,
            #[cfg(desktop)]
            popout::native_popout_close,
            #[cfg(desktop)]
            popout::native_popout_get_payload,
            #[cfg(desktop)]
            popout::native_popout_emit,
            native::native_back_default,
            native::native_show_keyboard
        ])
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                browser_preview::window_destroyed(window);
            }
            #[cfg(desktop)]
            desktop_window_event(window, event);
            #[cfg(mobile)]
            {
                use tauri::{Emitter, WindowEvent};

                let foreground = match event {
                    WindowEvent::Suspended => Some(false),
                    WindowEvent::Resumed => Some(true),
                    _ => None,
                };
                if let Some(foreground) = foreground {
                    let _ = window.emit(
                        "native://foreground",
                        serde_json::json!({ "foreground": foreground }),
                    );
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build iori client")
        .run(|_app_handle, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } = _event
            {
                use tauri::Manager;
                if let Some(window) = _app_handle.get_webview_window("main") {
                    // A visible popout counts as a visible window while the
                    // main window itself is hidden.
                    if !has_visible_windows || !window.is_visible().unwrap_or(true) {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                        emit_main_foreground(_app_handle, true);
                    }
                }
            }
        });
}

/// What every desktop window needs before it is shown.
#[cfg(desktop)]
pub(crate) fn configure_desktop_window(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
) -> tauri::Result<()> {
    #[cfg(windows)]
    {
        #[cfg(not(debug_assertions))]
        window.with_webview(|webview| {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
            use windows::core::Interface;

            // WebView2 browser shortcuts take precedence over terminal input.
            let result = unsafe {
                webview.controller().CoreWebView2().and_then(|view| {
                    view.Settings().and_then(|settings| {
                        settings
                            .cast::<ICoreWebView2Settings3>()
                            .and_then(|settings| {
                                settings.SetAreBrowserAcceleratorKeysEnabled(false)
                            })
                    })
                })
            };
            if let Err(error) = result {
                eprintln!("failed to disable WebView2 browser shortcuts: {error}");
            }
        })?;
        if let Err(error) = windows_webview::install(app, window) {
            eprintln!("failed to watch WebView2 process failures: {error}");
        }
    }
    #[cfg(not(windows))]
    let _ = (app, window);
    Ok(())
}

/// Closing the main window hides it instead of ending the Client.
#[cfg(desktop)]
fn main_window_hides_on_close(window: &tauri::Window) -> bool {
    #[cfg(windows)]
    {
        use std::sync::atomic::Ordering;
        use tauri::Manager;

        !window
            .state::<notifications::ClientOptions>()
            .close_to_exit
            .load(Ordering::Relaxed)
    }
    #[cfg(target_os = "macos")]
    {
        let _ = window;
        true
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = window;
        false
    }
}

/// Only the main window reports the foreground state. An event to every
/// window would also stop the popout's watches when the main window hides,
/// and nothing would resume them.
#[cfg(desktop)]
fn emit_main_foreground(app: &tauri::AppHandle, foreground: bool) {
    use tauri::{Emitter, EventTarget};

    let _ = app.emit_to(
        EventTarget::webview_window(popout::MAIN_LABEL),
        "native://foreground",
        serde_json::json!({ "foreground": foreground }),
    );
}

/// Only the main window hides on close. The Files popout closes normally and
/// tells the main window when it is gone.
#[cfg(desktop)]
fn desktop_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    use tauri::{Emitter, EventTarget, Manager, WindowEvent};

    match event {
        WindowEvent::CloseRequested { api, .. } if window.label() == popout::MAIN_LABEL => {
            if main_window_hides_on_close(window) {
                api.prevent_close();
                let _ = window.hide();
                emit_main_foreground(window.app_handle(), false);
            } else if let Some(files) = window.app_handle().get_webview_window(popout::FILES_LABEL)
            {
                // The Client ends with the main window; a popout left open
                // would keep the process alive. Closing, not destroying, lets
                // its page save first.
                let _ = files.close();
            }
        }
        #[cfg(any(windows, target_os = "macos"))]
        WindowEvent::Focused(true) if window.label() == popout::MAIN_LABEL => {
            emit_main_foreground(window.app_handle(), true);
        }
        WindowEvent::Destroyed if window.label() == popout::FILES_LABEL => {
            popout::clear_popout_payload(window.app_handle(), popout::FILES_LABEL);
            let _ = window.app_handle().emit_to(
                EventTarget::webview_window(popout::MAIN_LABEL),
                "native://popout-closed",
                popout::FILES_LABEL,
            );
        }
        _ => {}
    }
}
