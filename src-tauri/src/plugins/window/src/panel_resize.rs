//! Tao cannot initiate a corner resize on macOS. Track only a press inside a
//! panel corner and apply each AppKit frame atomically, keeping the opposite
//! corner fixed even when the cursor leaves the window.
use std::{cell::Cell, ptr::NonNull};

use block2::RcBlock;
use tauri::{Runtime, Webview};
use tauri_nspanel::{
    NSPoint, NSRect, NSSize, NSWindow,
    objc2::{rc::Retained, runtime::AnyObject},
    objc2_app_kit::{NSEvent, NSEventMask, NSEventType},
};

thread_local! {
    static MONITOR: Cell<Option<Retained<AnyObject>>> = const { Cell::new(None) };
}

#[derive(Clone, Copy)]
struct Drag {
    frame: NSRect,
    cursor: NSPoint,
    left: bool,
    bottom: bool,
}

impl Drag {
    fn start(frame: NSRect, local: NSPoint, cursor: NSPoint) -> Option<Self> {
        // Match the webview's 12-point corner hit areas.
        let edge = |p: f64, length: f64| {
            if (0.0..12.0).contains(&p) {
                Some(true)
            } else if p > length - 12.0 && p <= length {
                Some(false)
            } else {
                None
            }
        };
        let dx = local.x.min(frame.size.width - local.x);
        let dy = local.y.min(frame.size.height - local.y);
        if dx >= 6.0 && dy >= 6.0 {
            return None; // The inner quadrant belongs to the toolbar/content.
        }
        Some(Self {
            frame,
            cursor,
            left: edge(local.x, frame.size.width)?,
            bottom: edge(local.y, frame.size.height)?,
        })
    }

    fn resize(&self, cursor: NSPoint, min: NSSize, max: NSSize) -> NSRect {
        let axis = |origin: f64, length: f64, delta: f64, low: f64, high: f64, leading: bool| {
            let size = (length + if leading { -delta } else { delta })
                .round()
                .clamp(low, high);
            (
                if leading {
                    origin + length - size
                } else {
                    origin
                },
                size,
            )
        };
        let (x, width) = axis(
            self.frame.origin.x,
            self.frame.size.width,
            cursor.x - self.cursor.x,
            min.width,
            max.width,
            self.left,
        );
        let (y, height) = axis(
            self.frame.origin.y,
            self.frame.size.height,
            cursor.y - self.cursor.y,
            min.height,
            max.height,
            self.bottom,
        );
        NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))
    }
}

// Called on the AppKit thread when this webview is destroyed.
pub fn stop() {
    if let Some(token) = MONITOR.with(Cell::take) {
        // SAFETY: The token came from the matching local event monitor.
        unsafe { NSEvent::removeMonitor(&token) };
    }
}

fn handle_mouse(window: &NSWindow, active: &Cell<Option<Drag>>, event: &NSEvent) -> bool {
    let kind = event.r#type();
    if kind == NSEventType::LeftMouseDown {
        active.set(None);
        if event.windowNumber() != window.windowNumber() || !window.isVisible() {
            return false;
        }
        let local = event.locationInWindow();
        let drag = Drag::start(window.frame(), local, window.convertPointToScreen(local));
        active.set(drag);
        return drag.is_some();
    }
    let Some(drag) = active.get() else {
        return false;
    };
    if kind == NSEventType::LeftMouseUp {
        active.set(None);
    }
    if !window.isVisible() {
        active.set(None);
        return false;
    }
    let cursor = if event.windowNumber() == window.windowNumber() {
        window.convertPointToScreen(event.locationInWindow())
    } else {
        // A captured drag can continue outside of this window.
        NSEvent::mouseLocation()
    };
    let frame = drag.resize(cursor, window.minSize(), window.maxSize());
    if frame != window.frame() {
        window.setFrame_display(frame, true);
    }
    true
}

pub fn install<R: Runtime>(webview: &Webview<R>) -> tauri::Result<()> {
    webview.with_webview(|native| {
        stop();
        // SAFETY: Tauri lends a live NSWindow on the main thread. Retain it
        // until the webview's Destroyed hook removes the monitor.
        let Some(window) = (unsafe { Retained::retain(native.ns_window().cast::<NSWindow>()) })
        else {
            return;
        };
        let drag = Cell::new(None);
        let block = RcBlock::new(move |event: NonNull<NSEvent>| {
            // SAFETY: The callback only borrows the event supplied by AppKit.
            if handle_mouse(&window, &drag, unsafe { event.as_ref() }) {
                std::ptr::null_mut()
            } else {
                event.as_ptr()
            }
        });
        let mask =
            NSEventMask::LeftMouseDown | NSEventMask::LeftMouseDragged | NSEventMask::LeftMouseUp;
        // SAFETY: AppKit retains this main-thread block until the monitor is removed.
        MONITOR.with(|slot| {
            slot.set(unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &block) })
        });
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_corners_keep_the_opposite_corner_fixed_and_obey_limits() {
        let frame = NSRect::new(NSPoint::new(-750.0, 170.0), NSSize::new(410.0, 350.0));
        for left in [false, true] {
            for bottom in [false, true] {
                let local = NSPoint::new(
                    if left { 4.0 } else { 406.0 },
                    if bottom { 4.0 } else { 346.0 },
                );
                let cursor = NSPoint::new(frame.origin.x + local.x, frame.origin.y + local.y);
                let drag = Drag::start(frame, local, cursor).unwrap();
                for (delta, width, height) in [
                    (20.0, 430.0, 370.0),
                    (1000.0, 800.0, 600.0),
                    (-1000.0, 296.0, 225.0),
                ] {
                    let to = NSPoint::new(
                        cursor.x + if left { -delta } else { delta },
                        cursor.y + if bottom { -delta } else { delta },
                    );
                    let rect =
                        drag.resize(to, NSSize::new(296.0, 225.0), NSSize::new(800.0, 600.0));
                    assert_eq!(rect.size, NSSize::new(width, height));
                    assert_eq!(
                        rect.origin.x,
                        frame.origin.x + if left { 410.0 - width } else { 0.0 }
                    );
                    assert_eq!(
                        rect.origin.y,
                        frame.origin.y + if bottom { 350.0 - height } else { 0.0 }
                    );
                }
            }
        }
        assert!(Drag::start(frame, NSPoint::new(7.0, 7.0), NSPoint::default()).is_none());
        assert!(Drag::start(frame, NSPoint::new(10.0, 80.0), NSPoint::default()).is_none());
    }
}
