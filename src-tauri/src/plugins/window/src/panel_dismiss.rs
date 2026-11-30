use std::{cell::RefCell, ptr::NonNull};

use block2::RcBlock;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime};
use tauri_nspanel::{
    NSWindow,
    objc2::{
        rc::Retained,
        runtime::{AnyObject, ProtocolObject},
    },
    objc2_app_kit::{NSApplicationDidResignActiveNotification, NSEvent, NSEventMask},
    objc2_foundation::{NSNotification, NSNotificationCenter, NSObjectProtocol},
};

use crate::{MAIN_WINDOW_LABEL, STOCK_PANEL_WINDOW_LABEL};

#[derive(Default)]
struct Observers {
    local: Option<Retained<AnyObject>>,
    global: Option<Retained<AnyObject>>,
    deactivation: Option<Retained<ProtocolObject<dyn NSObjectProtocol>>>,
}

thread_local! {
    static OBSERVERS: RefCell<Observers> = const { RefCell::new(Observers {
        local: None,
        global: None,
        deactivation: None,
    }) };
}

// Tauri and AppKit both invoke these callbacks on the app's main thread.
fn native_window<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<Retained<NSWindow>> {
    let window = app.get_webview_window(label)?;
    // SAFETY: Tauri supplies the live AppKit window. Retain it on the main thread.
    unsafe { Retained::retain(window.ns_window().ok()?.cast::<NSWindow>()) }
}

fn dismiss_visible_panel<R: Runtime>(app: &AppHandle<R>, local_window: Option<isize>) {
    let Some(panel) = native_window(app, STOCK_PANEL_WINDOW_LABEL) else {
        return;
    };
    if !panel.isVisible() || panel.isMiniaturized() {
        return;
    }
    if let Some(number) = local_window {
        // The pet handles its own hit testing and toggle in WebKit.
        if number == panel.windowNumber()
            || native_window(app, MAIN_WINDOW_LABEL).is_some_and(|pet| number == pet.windowNumber())
        {
            return;
        }
    }
    let _ = app.emit_to(
        EventTarget::webview_window(STOCK_PANEL_WINDOW_LABEL),
        "stock-panel-dismiss-unpinned",
        (),
    );
}

pub fn observe<R: Runtime>(app: &AppHandle<R>) {
    stop();
    // Down comes before WebKit's opening click. Its matching release must
    // never be interpreted as a separate outside gesture.
    let mask =
        NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown | NSEventMask::OtherMouseDown;
    let local_app = app.clone();
    let local = RcBlock::new(move |event: NonNull<NSEvent>| {
        // SAFETY: AppKit lends the event for this callback.
        let number = unsafe { event.as_ref() }.windowNumber();
        dismiss_visible_panel(&local_app, Some(number));
        event.as_ptr()
    });
    let global_app = app.clone();
    let global = RcBlock::new(move |_: NonNull<NSEvent>| {
        dismiss_visible_panel(&global_app, None);
    });
    let deactivation_app = app.clone();
    let deactivation = RcBlock::new(move |_: NonNull<NSNotification>| {
        // Preserve dismissal when switching apps with the keyboard.
        dismiss_visible_panel(&deactivation_app, None);
    });
    // SAFETY: The local callback returns the original live event, and the
    // app deactivation notification is posted on the main thread.
    let observers = unsafe {
        Observers {
            local: NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &local),
            global: NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &global),
            deactivation: Some(
                NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                    Some(NSApplicationDidResignActiveNotification),
                    None,
                    None,
                    &deactivation,
                ),
            ),
        }
    };
    OBSERVERS.with(|slot| *slot.borrow_mut() = observers);
}

pub fn stop() {
    let Observers {
        local,
        global,
        deactivation,
    } = OBSERVERS.with(|slot| slot.take());
    for monitor in [local, global].into_iter().flatten() {
        // SAFETY: These are monitor tokens returned by AppKit.
        unsafe { NSEvent::removeMonitor(&monitor) };
    }
    if let Some(observer) = deactivation {
        // SAFETY: The observer belongs to this notification center.
        unsafe { NSNotificationCenter::defaultCenter().removeObserver(observer.as_ref()) };
    }
}
