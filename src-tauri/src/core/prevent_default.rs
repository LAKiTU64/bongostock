pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_prevent_default::with_flags(tauri_plugin_prevent_default::Flags::all())
}
