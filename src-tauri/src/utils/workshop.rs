use std::sync::LazyLock;
use std::time::Duration;

use tauri::{WebviewWindow, ipc::Response};

const WORKSHOP_ORIGIN: &str = "https://workshop.kurocat.cc";
const MAX_ASSET_BYTES: usize = 6 * 1024 * 1024;
static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .expect("workshop HTTP client")
});

fn community_path(path: &str) -> bool {
    let Some(path) = path.strip_prefix('/') else {
        return false;
    };
    if path.len() > 240 {
        return false;
    }
    let mut parts = path.split('/');
    if !matches!(
        parts.next(),
        Some("community" | "community-keyboards" | "community-accessories")
    ) {
        return false;
    }
    match (parts.next(), parts.next(), parts.next()) {
        (Some("index.json"), None, None) => true,
        (Some(slug), Some(file), None) => {
            !slug.is_empty()
                && slug
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
                && matches!(
                    file,
                    "skin.kurocat"
                        | "keyboard.json"
                        | "accessory.png"
                        | "preview.png"
                        | "preview.gif"
                        | "preview.webp"
                        | "preview.jpg"
                        | "preview.jpeg"
                )
        }
        _ => false,
    }
}

#[tauri::command]
pub async fn workshop_asset(window: WebviewWindow, path: String) -> Result<Response, String> {
    if window.label() != "preference" || !community_path(&path) {
        return Err("Unsupported workshop asset".into());
    }
    let mut response = CLIENT
        .get(format!("{WORKSHOP_ORIGIN}{path}"))
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("Workshop HTTP {}", response.status()));
    }
    if response.content_length().unwrap_or(0) > MAX_ASSET_BYTES as u64 {
        return Err("Workshop asset too large".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        if bytes.len() + chunk.len() > MAX_ASSET_BYTES {
            return Err("Workshop asset too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::community_path;

    #[test]
    fn only_workshop_catalogs_and_assets_are_allowed() {
        for path in [
            "/community/index.json",
            "/community/foo-bar/skin.kurocat",
            "/community-keyboards/cloud_65/keyboard.json",
            "/community-accessories/hat/accessory.png",
        ] {
            assert!(community_path(path), "{path}");
        }
        for path in [
            "//example.org/foo",
            "/community/../index.json",
            "/community/%2f/foo.json",
            "/community/foo/../../skin.kurocat",
            "/community/a/index.json",
            "/robots.txt",
        ] {
            assert!(!community_path(path), "{path}");
        }
    }
}
