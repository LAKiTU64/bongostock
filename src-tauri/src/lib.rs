mod core;
mod utils;

#[cfg(target_os = "macos")]
use core::shortcut_hid::set_shortcut_hid_keys;

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn set_shortcut_hid_keys(keys: Vec<String>, recording: bool) -> &'static str {
    let _ = (keys, recording);
    "unavailable"
}

use core::{
    device::{request_input_monitoring_access, set_mouse_move_enabled, start_device_listening},
    prevent_default, setup,
};
use tauri::{Manager, WindowEvent, generate_handler};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_custom_window::{MAIN_WINDOW_LABEL, MainWindowRequest, request_main_window};
use utils::admin_launch::manual_admin_launch;
use utils::audio_output::{
    get_audio_output_state, get_bluetooth_authorization, init_audio_output, shutdown_audio_output,
};
use utils::color_sampler::sample_widget_color;
use utils::market::market_request;
use utils::pet_environment::{pet_environment, set_fullscreen_overlay};
use utils::secret::{clear_gateway_token, load_gateway_token, save_gateway_token};
use utils::skin::{delete_skin, install_skin, list_skins, read_skin_file};
use utils::skin_mcp::{finish_skin_request, next_skin_request, skin_mcp_node};
use utils::workshop::workshop_asset;

#[tauri::command]
fn preview_credentials() -> bool {
    cfg!(any(debug_assertions, feature = "preview"))
}

#[tauri::command]
fn open_macos_accessibility_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .spawn()
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}

#[tauri::command]
fn open_macos_bluetooth_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth")
        .spawn()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(target_os = "windows")]
    if utils::admin_launch::request_elevated_launch(&context.config().identifier) {
        return;
    }

    let app = tauri::Builder::default()
        .setup(|app| {
            let app_handle = app.handle();
            init_audio_output(app_handle);

            let main_window = app.get_webview_window(MAIN_WINDOW_LABEL).unwrap();

            setup::default(&app_handle, main_window.clone());

            Ok(())
        })
        .invoke_handler(generate_handler![
            get_audio_output_state,
            get_bluetooth_authorization,
            sample_widget_color,
            open_macos_bluetooth_settings,
            manual_admin_launch,
            market_request,
            read_skin_file,
            install_skin,
            list_skins,
            delete_skin,
            workshop_asset,
            pet_environment,
            set_fullscreen_overlay,
            skin_mcp_node,
            next_skin_request,
            finish_skin_request,
            start_device_listening,
            request_input_monitoring_access,
            set_mouse_move_enabled,
            set_shortcut_hid_keys,
            open_macos_accessibility_settings,
            preview_credentials,
            save_gateway_token,
            load_gateway_token,
            clear_gateway_token
        ])
        .plugin(tauri_plugin_admin_status::init())
        .plugin(tauri_plugin_custom_window::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_pinia::init())
        .plugin(prevent_default::init())
        .plugin(tauri_plugin_single_instance::init(
            |app_handle, _argv, _cwd| {
                if let Err(error) = request_main_window(app_handle, MainWindowRequest::Reopen) {
                    tauri_plugin_log::log::error!("window recovery request failed: {error}");
                }
            },
        ))
        .plugin(
            tauri_plugin_log::Builder::new()
                .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_macos_permissions::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_locale::init())
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let _ = window.hide();

                api.prevent_close();
            }
            _ => {}
        })
        .build(context)
        .expect("error while running tauri application");

    app.run(|app_handle, event| match event {
        tauri::RunEvent::Exit => shutdown_audio_output(),
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            if let Err(error) = request_main_window(app_handle, MainWindowRequest::Reopen) {
                tauri_plugin_log::log::error!("window recovery request failed: {error}");
            }
        }
        _ => {
            let _ = app_handle;
        }
    });
}
