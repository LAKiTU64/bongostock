use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::PathBuf;

use serde::Serialize;
use tauri::{Manager, WebviewWindow};

#[tauri::command]
pub fn skin_mcp_node(window: WebviewWindow) -> Result<Option<String>, String> {
    if window.label() != "preference" {
        return Err("Only settings can request the MCP configuration".into());
    }
    let mut directories: Vec<_> =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    #[cfg(unix)]
    {
        if let Ok(home) = window.path().home_dir() {
            directories.push(home.join(".local/bin"));
        }
        for path in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
            directories.push(PathBuf::from(path));
        }
    }
    #[cfg(windows)]
    if let Some(program_files) = std::env::var_os("ProgramFiles") {
        directories.push(PathBuf::from(program_files).join("nodejs"));
    }
    let filename = if cfg!(windows) { "node.exe" } else { "node" };
    Ok(directories
        .into_iter()
        .filter(|directory| directory.is_absolute())
        .map(|directory| directory.join(filename))
        .find(|path| {
            let Ok(metadata) = path.metadata() else {
                return false;
            };
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
            }
            #[cfg(not(unix))]
            metadata.is_file()
        })
        .and_then(|path| path.into_os_string().into_string().ok()))
}

const MAX_REQUEST_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Serialize)]
pub struct PendingSkin {
    id: String,
    body: String,
}

fn request_id(id: &str) -> bool {
    let Some((time, uuid)) = id.split_once('-') else {
        return false;
    };
    time.len() == 13
        && time.bytes().all(|byte| byte.is_ascii_digit())
        && uuid.len() == 36
        && uuid
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
}

fn inbox(window: &WebviewWindow) -> Result<PathBuf, String> {
    if window.label() != "main" {
        return Err("Only the pet window processes MCP requests".into());
    }
    window
        .path()
        .app_data_dir()
        .map(|root| root.join("kurocat").join("mcp"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn next_skin_request(window: WebviewWindow) -> Result<Option<PendingSkin>, String> {
    let root = inbox(&window)?;
    let requests = match fs::read_dir(root.join("pending")) {
        Ok(files) => files,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let mut names: Vec<_> = requests
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let id = name.strip_suffix(".json")?;
            (entry.file_type().ok()?.is_file() && request_id(id))
                .then_some((id.to_owned(), entry.path()))
        })
        .collect();
    names.sort_unstable_by(|left, right| left.0.cmp(&right.0));
    for (id, path) in names {
        if root.join("receipts").join(format!("{id}.json")).exists() {
            let _ = fs::remove_file(path);
            continue;
        }
        let mut bytes = Vec::new();
        let read = File::open(&path)
            .and_then(|file| file.take(MAX_REQUEST_BYTES + 1).read_to_end(&mut bytes));
        if matches!(&read, Err(error) if error.kind() == io::ErrorKind::NotFound) {
            continue;
        }
        let body = if read.is_ok() && bytes.len() as u64 <= MAX_REQUEST_BYTES {
            String::from_utf8(bytes).unwrap_or_default()
        } else {
            String::new()
        };
        return Ok(Some(PendingSkin { id, body }));
    }
    Ok(None)
}

#[tauri::command]
pub async fn finish_skin_request(
    window: WebviewWindow,
    id: String,
    skin_id: Option<String>,
    error: Option<String>,
) -> Result<(), String> {
    if !request_id(&id) || (skin_id.is_some() == error.is_some()) {
        return Err("Invalid MCP receipt".into());
    }
    let root = inbox(&window)?;
    let receipts = root.join("receipts");
    let pending = root.join("pending").join(format!("{id}.json"));
    fs::create_dir_all(&receipts).map_err(|error| error.to_string())?;
    let receipt = serde_json::json!({
        "status": if skin_id.is_some() { "applied" } else { "rejected" },
        "skinId": skin_id,
        "error": error.map(|value| value.chars().take(200).collect::<String>()),
    });
    let mut temporary =
        tempfile::NamedTempFile::new_in(&receipts).map_err(|error| error.to_string())?;
    temporary
        .write_all(receipt.to_string().as_bytes())
        .map_err(|error| error.to_string())?;
    match temporary.persist_noclobber(receipts.join(format!("{id}.json"))) {
        Ok(_) => (),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error.error.to_string()),
    }
    match fs::remove_file(pending) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}
