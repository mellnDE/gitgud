use std::time::Duration;

use semver::Version;
use serde::Deserialize;

use crate::models::{AppError, UpdateInfo};

const RELEASES_API_URL: &str = "https://api.github.com/repos/mellnDE/gitgud/releases/latest";

#[derive(Deserialize)]
struct GithubReleaseResponse {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: String,
}

pub async fn check_for_updates() -> Result<UpdateInfo, AppError> {
    let current_str = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent(format!("GitGud/{current_str}"))
        .build()
        .map_err(|e| AppError::Network(e.to_string()))?;

    let resp = client
        .get(RELEASES_API_URL)
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo {
            current_version: current_str.clone(),
            latest_version: current_str,
            has_update: false,
            release_url: "https://github.com/mellnDE/gitgud/releases".to_string(),
            release_notes: String::new(),
        });
    }

    if !resp.status().is_success() {
        return Err(AppError::Network(format!(
            "GitHub API returned status {}",
            resp.status()
        )));
    }

    let release: GithubReleaseResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    let latest_clean = release.tag_name.trim().trim_start_matches('v').to_string();

    let has_update = match (Version::parse(&current_str), Version::parse(&latest_clean)) {
        (Ok(cur), Ok(lat)) => lat > cur,
        _ => false,
    };

    Ok(UpdateInfo {
        current_version: current_str,
        latest_version: latest_clean,
        has_update,
        release_url: release.html_url,
        release_notes: release.body,
    })
}
