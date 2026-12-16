// Compiled instead of secret.rs for local previews. Never look up the release item.
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager, command};

pub const IS_PREVIEW: bool = true;

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join("preview").join("gateway-token"))
        .map_err(|e| e.to_string())
}

fn save(file: &Path, token: &str) -> Result<(), String> {
    let token = token.trim();
    if token.is_empty() {
        return Err("Token 不能为空".into());
    }
    let dir = file.parent().ok_or("测试凭据目录无效")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // NamedTempFile creates a private file (0600 on Unix); replace atomically.
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    tmp.write_all(token.as_bytes()).map_err(|e| e.to_string())?;
    tmp.persist(file).map_err(|e| e.error.to_string())?;
    Ok(())
}

#[command]
pub fn save_gateway_token(app: AppHandle, token: String) -> Result<(), String> {
    save(&path(&app)?, &token)
}

#[command]
pub fn load_gateway_token(app: AppHandle) -> Result<Option<String>, String> {
    match fs::read_to_string(path(&app)?) {
        Ok(token) => Ok(Some(token.trim().to_owned()).filter(|v| !v.is_empty())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn clear_gateway_token(app: AppHandle) -> Result<(), String> {
    match fs::remove_file(path(&app)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private_preview_token() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("preview/gateway-token");
        save(&file, "first").unwrap();
        save(&file, " second ").unwrap();
        assert!(save(&file, " ").is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "second");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(file).unwrap().permissions().mode() & 0o077, 0);
        }
    }
}
