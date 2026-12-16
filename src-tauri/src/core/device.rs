use rdev::{Event, EventType, listen};
use serde::Serialize;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime, command};
use tauri_plugin_custom_window::MAIN_WINDOW_LABEL;

mod privacy;

#[derive(Debug, Clone, Serialize)]
pub enum DeviceEventKind {
    MousePress,
    MouseRelease,
    MouseMove,
    KeyboardPress,
    KeyboardRelease,
    SecureInput,
}

#[derive(Debug, Clone, Serialize)]
pub struct DeviceEvent {
    kind: DeviceEventKind,
    value: Value,
}

static IS_LISTENING: AtomicBool = AtomicBool::new(false);
static MOUSE_MOVE_ENABLED: AtomicBool = AtomicBool::new(false);
static TRACK_POINTER: AtomicBool = AtomicBool::new(false);
static HAS_RECEIVED_EVENT: AtomicBool = AtomicBool::new(false);

#[command]
pub fn set_mouse_move_enabled(enabled: bool, track_pointer: Option<bool>) {
    MOUSE_MOVE_ENABLED.store(enabled, Ordering::Relaxed);
    TRACK_POINTER.store(track_pointer.unwrap_or(false), Ordering::Relaxed);
}

// kIOHIDRequestTypeListenEvent
#[cfg(target_os = "macos")]
const IOHID_REQUEST_TYPE_LISTEN_EVENT: u32 = 1;

#[cfg(target_os = "macos")]
#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOHIDRequestAccess(request_type: u32) -> bool;
}

/// Ask macOS for Input Monitoring access.
///
/// Opening the Privacy pane does not register the app there; only
/// `IOHIDRequestAccess` adds it to the list and shows the system prompt.
#[command]
pub async fn request_input_monitoring_access() -> bool {
    #[cfg(target_os = "macos")]
    {
        let granted = unsafe { IOHIDRequestAccess(IOHID_REQUEST_TYPE_LISTEN_EVENT) };

        tauri_plugin_log::log::info!(
            "[device] IOHIDRequestAccess(ListenEvent) returned: {granted}"
        );

        granted
    }

    #[cfg(not(target_os = "macos"))]
    true
}

#[command]
pub async fn start_device_listening<R: Runtime>(app_handle: AppHandle<R>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let accessibility_authorized =
            tauri_plugin_macos_permissions::check_accessibility_permission().await;
        let input_monitoring_authorized =
            tauri_plugin_macos_permissions::check_input_monitoring_permission().await;

        tauri_plugin_log::log::info!(
            "[device] Rust Accessibility authorized: {accessibility_authorized}; Input Monitoring authorized: {input_monitoring_authorized}"
        );

        if !accessibility_authorized || !input_monitoring_authorized {
            return Err(
                "macOS Accessibility and Input Monitoring permissions are required".to_string(),
            );
        }
    }

    if IS_LISTENING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        privacy::sync_state(&app_handle);
        tauri_plugin_log::log::info!("[device] Native input listener already running");
        return Ok(());
    }

    HAS_RECEIVED_EVENT.store(false, Ordering::SeqCst);
    tauri_plugin_log::log::info!("[device] Entering rdev input listener");

    let latest_pointer = Arc::new(Mutex::new(None));
    let (notify_pointer, pointer_updates) = mpsc::sync_channel(1);
    let pointer_slot = Arc::clone(&latest_pointer);
    let pointer_app = app_handle.clone();
    // Keep the last sample of a fast movement so cursor pass-through stays
    // correct when the pointer stops just inside or outside the pet.
    thread::spawn(move || {
        while pointer_updates.recv().is_ok() {
            let point = pointer_slot.lock().unwrap().take();
            if let Some((x, y)) = point
                && TRACK_POINTER.load(Ordering::Relaxed)
                && !MOUSE_MOVE_ENABLED.load(Ordering::Relaxed)
            {
                let _ = pointer_app.emit_to(
                    MAIN_WINDOW_LABEL,
                    "device-changed",
                    DeviceEvent {
                        kind: DeviceEventKind::MouseMove,
                        value: json!({ "x": x, "y": y }),
                    },
                );
                thread::sleep(Duration::from_millis(16));
            }
        }
    });

    let keyboard = privacy::start(app_handle.clone());
    let callback = move |event: Event| {
        if !HAS_RECEIVED_EVENT.swap(true, Ordering::SeqCst) {
            tauri_plugin_log::log::info!("[device] Received first native input event");
        }

        let device_event = match event.event_type {
            EventType::ButtonPress(button) => DeviceEvent {
                kind: DeviceEventKind::MousePress,
                value: json!(format!("{:?}", button)),
            },
            EventType::ButtonRelease(button) => DeviceEvent {
                kind: DeviceEventKind::MouseRelease,
                value: json!(format!("{:?}", button)),
            },
            EventType::MouseMove { x, y } => {
                if !MOUSE_MOVE_ENABLED.load(Ordering::Relaxed) {
                    if TRACK_POINTER.load(Ordering::Relaxed) {
                        *latest_pointer.lock().unwrap() = Some((x, y));
                        let _ = notify_pointer.try_send(());
                    }
                    return;
                }

                DeviceEvent {
                    kind: DeviceEventKind::MouseMove,
                    value: json!({ "x": x, "y": y }),
                }
            }
            EventType::KeyPress(key) => return keyboard(key, true),
            EventType::KeyRelease(key) => return keyboard(key, false),
            _ => return,
        };

        let _ = app_handle.emit_to(MAIN_WINDOW_LABEL, "device-changed", device_event);
    };

    let result = listen(callback).map_err(|err| format!("Failed to listen device: {:?}", err));
    finish_listen_call(&IS_LISTENING, &result);

    if let Err(error) = &result {
        tauri_plugin_log::log::error!("[device] Native input listener stopped: {error}");
    } else if cfg!(target_os = "macos") {
        tauri_plugin_log::log::info!("[device] Input callback registered on the main run loop");
    }

    result
}

fn finish_listen_call(listening: &AtomicBool, result: &Result<(), String>) {
    // rdev installs the event tap on CFRunLoopGetMain(), but CFRunLoopRun()
    // runs on the calling Tauri worker. It can return immediately with Ok
    // while the main loop still owns the callback and its keyboard sender.
    if result.is_err() || !cfg!(target_os = "macos") {
        listening.store(false, Ordering::Release);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn successful_registration_keeps_the_macos_keyboard_worker_and_single_listener_guard() {
        let listening = AtomicBool::new(true);
        finish_listen_call(&listening, &Ok(()));
        assert_eq!(listening.load(Ordering::Acquire), cfg!(target_os = "macos"));
    }

    #[test]
    fn failed_registration_allows_retry() {
        let listening = AtomicBool::new(true);
        finish_listen_call(&listening, &Err("registration failed".into()));
        assert!(!listening.load(Ordering::Acquire));
    }
}
