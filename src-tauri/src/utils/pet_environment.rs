use serde::Serialize;
#[cfg(target_os = "macos")]
use tauri::Manager;
use tauri::WebviewWindow;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PetEnvironment {
    fullscreen: bool,
    audio_active: bool,
}

#[tauri::command]
pub async fn pet_environment(
    window: WebviewWindow,
    check_fullscreen: bool,
    check_audio: bool,
) -> Result<PetEnvironment, String> {
    if window.label() != "main" {
        return Err("Only the pet window observes the desktop".into());
    }
    Ok(PetEnvironment {
        fullscreen: check_fullscreen && platform::fullscreen(),
        audio_active: check_audio && platform::audio_active(),
    })
}

#[tauri::command]
pub fn set_fullscreen_overlay(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the pet can overlay fullscreen apps".into());
    }
    #[cfg(target_os = "macos")]
    return tauri_plugin_custom_window::set_pet_fullscreen_overlay(window.app_handle(), enabled);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = enabled;
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use core_foundation::{
        base::{CFType, TCFType},
        dictionary::CFDictionary,
        number::CFNumber,
        string::CFString,
    };
    use core_graphics::{display::CGDisplay, geometry::CGRect, window};
    use tauri_nspanel::objc2_app_kit::NSWorkspace;

    pub use super::super::audio_output::pet_audio_active as audio_active;

    pub fn fullscreen() -> bool {
        tauri_nspanel::objc2::rc::autoreleasepool(|_| {
            let Some(app) = NSWorkspace::sharedWorkspace().frontmostApplication() else {
                return false;
            };
            let pid = app.processIdentifier();
            if pid == std::process::id() as i32
                || app
                    .bundleIdentifier()
                    .is_some_and(|bundle| bundle.to_string() == "com.apple.finder")
            {
                return false;
            }
            let displays: Vec<_> = CGDisplay::active_displays()
                .unwrap_or_default()
                .into_iter()
                .map(|id| CGDisplay::new(id).bounds())
                .collect();
            let Some(windows) = window::copy_window_info(
                window::kCGWindowListOptionOnScreenOnly
                    | window::kCGWindowListExcludeDesktopElements,
                window::kCGNullWindowID,
            ) else {
                return false;
            };
            let owner = CFString::new("kCGWindowOwnerPID");
            let layer = CFString::new("kCGWindowLayer");
            let alpha = CFString::new("kCGWindowAlpha");
            let bounds = CFString::new("kCGWindowBounds");
            windows.iter().any(|item| {
                // Quartz returns an array of window dictionaries with CFString keys.
                let entry = unsafe { CFType::wrap_under_get_rule(*item) };
                let Some(info) = entry.downcast::<CFDictionary>() else {
                    return false;
                };
                let info = unsafe {
                    CFDictionary::<CFString, CFType>::wrap_under_get_rule(
                        info.as_concrete_TypeRef(),
                    )
                };
                let number = |key| {
                    info.find(key)
                        .and_then(|value| value.downcast::<CFNumber>())
                };
                if number(&owner).and_then(|value| value.to_i32()) != Some(pid)
                    || number(&layer)
                        .and_then(|value| value.to_i32())
                        .unwrap_or(-1)
                        < 0
                    || number(&alpha)
                        .and_then(|value| value.to_f64())
                        .unwrap_or(1.0)
                        <= 0.0
                {
                    return false;
                }
                let rect = info.find(&bounds).and_then(|value| {
                    let dictionary = value.downcast::<CFDictionary>()?;
                    CGRect::from_dict_representation(&dictionary)
                });
                rect.is_some_and(|rect| displays.iter().any(|display| covers(rect, *display)))
            })
        })
    }

    fn covers(rect: CGRect, display: CGRect) -> bool {
        const TOLERANCE: f64 = 2.0;
        rect.origin.x <= display.origin.x + TOLERANCE
            && rect.origin.y <= display.origin.y + TOLERANCE
            && rect.origin.x + rect.size.width >= display.origin.x + display.size.width - TOLERANCE
            && rect.origin.y + rect.size.height
                >= display.origin.y + display.size.height - TOLERANCE
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use windows::Win32::{
        Foundation::RECT,
        Graphics::Gdi::{
            GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow,
        },
        Media::Audio::{
            Endpoints::IAudioMeterInformation, IMMDeviceEnumerator, MMDeviceEnumerator,
            eMultimedia, eRender,
        },
        System::Com::{
            CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
        },
        UI::WindowsAndMessaging::{
            GetForegroundWindow, GetShellWindow, GetWindowRect, GetWindowThreadProcessId,
        },
    };

    pub fn fullscreen() -> bool {
        unsafe {
            let window = GetForegroundWindow();
            if window.is_invalid() || window == GetShellWindow() {
                return false;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(window, Some(&mut pid));
            if pid == std::process::id() {
                return false;
            }
            let mut rect = RECT::default();
            let mut monitor = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            GetWindowRect(window, &mut rect).is_ok()
                && GetMonitorInfoW(
                    MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST),
                    &mut monitor,
                )
                .as_bool()
                && rect.left <= monitor.rcMonitor.left + 2
                && rect.top <= monitor.rcMonitor.top + 2
                && rect.right >= monitor.rcMonitor.right - 2
                && rect.bottom >= monitor.rcMonitor.bottom - 2
        }
    }

    pub fn audio_active() -> bool {
        unsafe {
            if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
                return false;
            }
            let result = (|| -> windows::core::Result<bool> {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
                let meter: IAudioMeterInformation = device.Activate(CLSCTX_ALL, None)?;
                Ok(meter.GetPeakValue()? >= 0.01)
            })();
            CoUninitialize();
            result.unwrap_or(false)
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::process::Command;

    pub fn fullscreen() -> bool {
        if std::env::var_os("DISPLAY").is_none() {
            return false;
        }
        let Some(active) = Command::new("xprop")
            .args(["-root", "_NET_ACTIVE_WINDOW"])
            .output()
            .ok()
        else {
            return false;
        };
        let text = String::from_utf8_lossy(&active.stdout);
        let Some((_, id)) = text.rsplit_once(' ') else {
            return false;
        };
        let id = id.trim();
        if !id
            .strip_prefix("0x")
            .is_some_and(|value| !value.is_empty() && value.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            return false;
        }
        Command::new("xprop")
            .args(["-id", id, "_NET_WM_STATE"])
            .output()
            .is_ok_and(|info| {
                String::from_utf8_lossy(&info.stdout).contains("_NET_WM_STATE_FULLSCREEN")
            })
    }

    pub fn audio_active() -> bool {
        Command::new("pactl")
            .args(["-f", "json", "list", "sink-inputs"])
            .output()
            .ok()
            .and_then(|output| {
                serde_json::from_slice::<Vec<serde_json::Value>>(&output.stdout).ok()
            })
            .is_some_and(|streams| {
                streams.iter().any(|stream| {
                    stream["corked"].as_bool() == Some(false)
                        && stream["mute"].as_bool() == Some(false)
                })
            })
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
mod platform {
    pub fn fullscreen() -> bool {
        false
    }
    pub fn audio_active() -> bool {
        false
    }
}
