use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
const OPT_IN_FILE: &str = "run-as-admin";

#[tauri::command]
pub fn manual_admin_launch(window: WebviewWindow, enabled: Option<bool>) -> Result<bool, String> {
    if window.label() != "preference" {
        return Err("Only settings can change administrator launch".into());
    }
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        let root = window
            .path()
            .app_data_dir()
            .map_err(|error| error.to_string())?;
        let path = root.join(OPT_IN_FILE);
        match enabled {
            Some(true) => {
                std::fs::create_dir_all(root).map_err(|error| error.to_string())?;
                std::fs::write(path, b"1\n").map_err(|error| error.to_string())?;
            }
            Some(false) => match std::fs::remove_file(path) {
                Ok(()) => (),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                Err(error) => return Err(error.to_string()),
            },
            None => return Ok(path.is_file()),
        }
        Ok(enabled.unwrap_or_default())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
        Ok(false)
    }
}

#[cfg(target_os = "windows")]
pub fn request_elevated_launch(identifier: &str) -> bool {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        core::{PCWSTR, w},
    };

    // Startup registration, an already elevated process, or a declined prompt
    // opens normally instead of prompting again.
    if std::env::args_os()
        .skip(1)
        .any(|arg| arg == "--autostart" || arg == "--admin-launch")
        || tauri_plugin_admin_status::is_running_as_administrator().unwrap_or(true)
    {
        return false;
    }
    let Some(root) = std::env::var_os("APPDATA") else {
        return false;
    };
    if !std::path::PathBuf::from(root)
        .join(identifier)
        .join(OPT_IN_FILE)
        .is_file()
    {
        return false;
    }
    let Ok(executable) = std::env::current_exe() else {
        return false;
    };
    let path: Vec<_> = executable.as_os_str().encode_wide().chain([0]).collect();
    // The executable and argument are fixed. Windows presents its normal UAC
    // consent dialog. Return to the standard launch path if the user declines.
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("runas"),
            PCWSTR(path.as_ptr()),
            w!("--admin-launch"),
            None,
            SW_SHOWNORMAL,
        )
    };
    result.0 as isize > 32
}
