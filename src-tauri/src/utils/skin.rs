use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, command};

const MAX_ASSET_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSkin {
    id: String,
    raw: String,
}

fn asset_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|path| path.join("kurocat"))
        .map_err(|error| error.to_string())
}

fn read_asset(path: &Path) -> io::Result<String> {
    if !fs::metadata(path)?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Expected a file",
        ));
    }
    let mut bytes = Vec::new();
    File::open(path)?
        .take(MAX_ASSET_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_ASSET_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "File exceeds 2 MiB",
        ));
    }
    String::from_utf8(bytes).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

fn asset_file(id: &str) -> Option<&Path> {
    let (hash, extension) = id.split_once('.')?;
    (hash.len() == 64
        && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
        && matches!(extension, "kurocat" | "kurokb"))
    .then(|| Path::new(id))
}

#[command]
pub async fn read_skin_file(source_path: String) -> Result<String, String> {
    let source = Path::new(&source_path);
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    if !matches!(
        extension.to_ascii_lowercase().as_str(),
        "kurocat" | "kurokb" | "json"
    ) {
        return Err("Unsupported skin file".into());
    }
    read_asset(source).map_err(|error| error.to_string())
}

#[command]
pub async fn install_skin(
    app: AppHandle,
    extension: String,
    raw: String,
) -> Result<String, String> {
    if !matches!(extension.as_str(), "kurocat" | "kurokb") || raw.len() as u64 > MAX_ASSET_BYTES {
        return Err("Unsupported skin file".into());
    }
    if !serde_json::from_str::<serde_json::Value>(&raw).is_ok_and(|value| value.is_object()) {
        return Err("Expected a JSON object".into());
    }
    let id = format!("{:x}.{extension}", Sha256::digest(raw.as_bytes()));
    let root = asset_root(&app)?;
    let destination = root.join(&id);
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    if destination.is_file() {
        return Ok(id);
    }
    let mut staging = tempfile::NamedTempFile::new_in(&root).map_err(|error| error.to_string())?;
    staging
        .write_all(raw.as_bytes())
        .map_err(|error| error.to_string())?;
    staging
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    match staging.persist_noclobber(destination) {
        Ok(_) => Ok(id),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => Ok(id),
        Err(error) => Err(error.error.to_string()),
    }
}

#[command]
pub async fn list_skins(app: AppHandle) -> Result<Vec<StoredSkin>, String> {
    let files = match fs::read_dir(asset_root(&app)?) {
        Ok(files) => files,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut skins: Vec<_> = files
        .flatten()
        .filter_map(|entry| {
            let id = entry.file_name().into_string().ok()?;
            asset_file(&id)?;
            if !entry.file_type().ok()?.is_file() {
                return None;
            }
            Some(StoredSkin {
                id,
                raw: read_asset(&entry.path()).ok()?,
            })
        })
        .collect();
    skins.sort_by(|left, right| left.id.cmp(&right.id));
    Ok(skins)
}

#[command]
pub async fn delete_skin(app: AppHandle, id: String) -> Result<(), String> {
    let file = asset_file(&id).ok_or("Invalid skin ID")?;
    match fs::remove_file(asset_root(&app)?.join(file)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::asset_file;

    #[test]
    fn installed_asset_ids_cannot_address_legacy_or_external_files() {
        let hash = "a".repeat(64);
        assert!(asset_file(&format!("{hash}.kurocat")).is_some());
        assert!(asset_file(&format!("{hash}.kurokb")).is_some());
        assert!(asset_file(&format!("../{hash}.kurocat")).is_none());
        assert!(asset_file(&format!("{hash}.png")).is_none());
    }
}
