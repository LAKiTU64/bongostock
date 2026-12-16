//! Only the focused control's password flag is queried, never its value or label.
use super::{DeviceEvent, DeviceEventKind, IS_LISTENING, MAIN_WINDOW_LABEL};
use rdev::Key;
use serde_json::json;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Runtime};

static PROTECTED: AtomicBool = AtomicBool::new(true);
const POLL: Duration = Duration::from_millis(150);

pub(super) fn sync_state<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit_to(
        MAIN_WINDOW_LABEL,
        "device-changed",
        DeviceEvent {
            kind: DeviceEventKind::SecureInput,
            value: json!(PROTECTED.load(Ordering::Acquire)),
        },
    );
}

// Do not block the system input hook on another application's accessibility service.
// Poll even when the OS withholds keyboard events, and recheck before dispatching
// each key so a focus change between polls cannot expose the first keystroke.
pub(super) fn start<R: Runtime>(app: AppHandle<R>) -> impl Fn(Key, bool) + Send + 'static {
    let (tx, rx) = mpsc::sync_channel::<(Instant, Key, bool)>(16);
    PROTECTED.store(true, Ordering::Release);
    let overflow = std::sync::Arc::new(AtomicBool::new(false));
    let dropped = overflow.clone();
    thread::spawn(move || {
        let focus = platform::Focus::new();
        let mut last = None;
        let mut pending = None;
        while IS_LISTENING.load(Ordering::Acquire) {
            // A dropped release must not leave a key stuck. Discard the whole
            // backlog and reset the visual state before accepting fresh input.
            let protected = dropped.swap(false, Ordering::AcqRel) || focus.secure().unwrap_or(true);
            if protected {
                PROTECTED.store(true, Ordering::Release);
                while rx.try_recv().is_ok() {}
            }
            if last != Some(protected) {
                PROTECTED.store(protected, Ordering::Release);
                sync_state(&app);
                last = Some(protected);
            }
            if let Some((when, key, down)) = pending.take()
                && let Some(event) = key_event(protected, when, key, down)
            {
                let _ = app.emit_to(MAIN_WINDOW_LABEL, "device-changed", event);
            }
            match rx.recv_timeout(POLL) {
                Ok(event) => pending = Some(event),
                Err(mpsc::RecvTimeoutError::Timeout) => (),
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
    move |key, down| {
        if !PROTECTED.load(Ordering::Acquire) && tx.try_send((Instant::now(), key, down)).is_err() {
            overflow.store(true, Ordering::Release);
        }
    }
}

fn key_event(protected: bool, when: Instant, key: Key, down: bool) -> Option<DeviceEvent> {
    // Never replay a stale press after an unresponsive application recovers.
    if protected || (down && when.elapsed() > POLL) {
        return None;
    }
    Some(DeviceEvent {
        kind: if down {
            DeviceEventKind::KeyboardPress
        } else {
            DeviceEventKind::KeyboardRelease
        },
        value: json!(format!("{key:?}")),
    })
}

#[cfg(target_os = "macos")]
mod platform {
    use core_foundation::{
        base::{CFType, CFTypeID, CFTypeRef, TCFType},
        string::{CFString, CFStringRef},
    };

    #[link(name = "Carbon", kind = "framework")]
    unsafe extern "C" {
        fn IsSecureEventInputEnabled() -> u8;
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn AXUIElementCreateSystemWide() -> CFTypeRef;
        fn AXUIElementGetTypeID() -> CFTypeID;
        fn AXUIElementSetMessagingTimeout(element: CFTypeRef, seconds: f32) -> i32;
        fn AXUIElementCopyAttributeValue(
            element: CFTypeRef,
            name: CFStringRef,
            result: *mut CFTypeRef,
        ) -> i32;
    }

    pub struct Focus {
        system: CFType,
        focused: CFString,
        subrole: CFString,
        password: CFString,
    }

    impl Focus {
        pub fn new() -> Self {
            // SAFETY: the Create rule transfers ownership to the CFType wrapper.
            let system = unsafe { CFType::wrap_under_create_rule(AXUIElementCreateSystemWide()) };
            unsafe { AXUIElementSetMessagingTimeout(system.as_CFTypeRef(), 0.04) };
            Self {
                system,
                focused: CFString::from_static_string("AXFocusedUIElement"),
                subrole: CFString::from_static_string("AXSubrole"),
                password: CFString::from_static_string("AXSecureTextField"),
            }
        }

        pub fn secure(&self) -> Option<bool> {
            if unsafe { IsSecureEventInputEnabled() } != 0 {
                return Some(true);
            }
            let Some(element) = attribute(&self.system, &self.focused)? else {
                return Some(false);
            };
            if element.type_of() != unsafe { AXUIElementGetTypeID() } {
                return None;
            }
            let role = attribute(&element, &self.subrole)?;
            Some(
                role.and_then(|value| value.downcast_into::<CFString>())
                    .as_ref()
                    == Some(&self.password),
            )
        }
    }

    // Missing attributes are normal (e.g. the desktop); a timeout is not evidence
    // that the field is safe. Fail closed until the next successful focus probe.
    fn attribute(element: &CFType, name: &CFString) -> Option<Option<CFType>> {
        let mut value = std::ptr::null();
        // SAFETY: both inputs are live AX objects / strings. Copy returns a retained CF value.
        match unsafe {
            AXUIElementCopyAttributeValue(
                element.as_CFTypeRef(),
                name.as_concrete_TypeRef(),
                &mut value,
            )
        } {
            0 if !value.is_null() => Some(Some(unsafe { CFType::wrap_under_create_rule(value) })),
            -25205 | -25212 => Some(None), // attributeUnsupported, noValue
            _ => None,
        }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use windows::Win32::{
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
            CoUninitialize,
        },
        UI::Accessibility::{CUIAutomation8, IUIAutomation2},
    };

    pub struct Focus {
        automation: Option<IUIAutomation2>,
        initialized: bool,
    }

    impl Focus {
        pub fn new() -> Self {
            // UI Automation lives entirely on this dedicated MTA thread.
            unsafe {
                let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
                let automation: Option<IUIAutomation2> = if initialized {
                    CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).ok()
                } else {
                    None
                };
                if let Some(client) = &automation {
                    let _ = client.SetConnectionTimeout(100);
                    let _ = client.SetTransactionTimeout(100);
                }
                Self {
                    automation,
                    initialized,
                }
            }
        }

        pub fn secure(&self) -> Option<bool> {
            let client = self.automation.as_ref()?;
            unsafe {
                Some(
                    client
                        .GetFocusedElement()
                        .ok()?
                        .CurrentIsPassword()
                        .ok()?
                        .as_bool(),
                )
            }
        }
    }

    impl Drop for Focus {
        fn drop(&mut self) {
            drop(self.automation.take());
            if self.initialized {
                unsafe { CoUninitialize() };
            }
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    pub struct Focus;
    impl Focus {
        pub fn new() -> Self {
            Self
        }
        pub fn secure(&self) -> Option<bool> {
            Some(false)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sensitive_keys_never_cross_the_webview_boundary() {
        for down in [true, false] {
            assert!(key_event(true, Instant::now(), Key::KeyA, down).is_none());
            let public = key_event(false, Instant::now(), Key::KeyA, down).unwrap();
            assert_eq!(public.value, "KeyA");
            assert_eq!(matches!(public.kind, DeviceEventKind::KeyboardPress), down);
        }
        assert!(key_event(false, Instant::now() - POLL * 2, Key::KeyA, true).is_none());
    }
}
