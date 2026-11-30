use tauri::WebviewWindow;

#[tauri::command]
pub async fn sample_widget_color(window: WebviewWindow) -> Result<Option<String>, String> {
    if window.label() != "preference" {
        return Err("Screen color sampling is only available in Preferences".into());
    }

    #[cfg(target_os = "macos")]
    {
        use block2::RcBlock;
        use tauri_nspanel::objc2_app_kit::{NSColor, NSColorSampler, NSColorSpace};

        let (send, mut receive) = tauri::async_runtime::channel(1);
        window
            .run_on_main_thread(move || {
                let handler = RcBlock::new(move |color: *mut NSColor| {
                    // AppKit keeps the selected color alive for this callback.
                    let hex = unsafe { color.as_ref() }
                        .and_then(|color| {
                            color.colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())
                        })
                        .map(|color| {
                            let byte = |value: f64| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
                            format!(
                                "#{:02x}{:02x}{:02x}",
                                byte(color.redComponent()),
                                byte(color.greenComponent()),
                                byte(color.blueComponent()),
                            )
                        });
                    let _ = send.try_send(hex);
                });
                // AppKit retains the sampler and copies the block for the session.
                unsafe { NSColorSampler::new().showSamplerWithSelectionHandler(&handler) };
            })
            .map_err(|error| error.to_string())?;

        receive
            .recv()
            .await
            .ok_or_else(|| "Screen color sampler closed without notifying the app".into())
    }

    #[cfg(not(target_os = "macos"))]
    Ok(None)
}
