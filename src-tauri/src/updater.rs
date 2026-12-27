use std::time::Duration;

use semver::Version;
use serde::Deserialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

use crate::models::{AppError, ChannelUpdateInfo, UpdateCheckResult, UpdateProgressEvent};

const STABLE_MANIFEST_URL: &str =
    "https://github.com/mellnDE/gitgud/releases/latest/download/latest.json";
const CANARY_MANIFEST_URL: &str =
    "https://github.com/mellnDE/gitgud/releases/download/canary/latest.json";
const RELEASES_LATEST_API_URL: &str = "https://api.github.com/repos/mellnDE/gitgud/releases/latest";
const RELEASES_LIST_API_URL: &str =
    "https://api.github.com/repos/mellnDE/gitgud/releases?per_page=30";

#[derive(Deserialize)]
struct GithubReleaseResponse {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

pub fn detect_channel(version: &str) -> &'static str {
    let clean = version.trim().trim_start_matches('v');
    if let Ok(parsed) = Version::parse(clean) {
        if !parsed.pre.is_empty() {
            return "canary";
        }
    }
    if clean.to_ascii_lowercase().contains("-canary") {
        "canary"
    } else {
        "stable"
    }
}

pub fn build_channel_info(
    channel: &str,
    current_version: &str,
    latest_version: &str,
    release_url: String,
    release_notes: String,
    can_install_in_app: bool,
    available: bool,
) -> ChannelUpdateInfo {
    let cur_clean = current_version.trim().trim_start_matches('v');
    let lat_clean = latest_version.trim().trim_start_matches('v');
    let has_update = if available {
        match (Version::parse(cur_clean), Version::parse(lat_clean)) {
            (Ok(cur), Ok(lat)) => lat > cur,
            _ => false,
        }
    } else {
        false
    };
    let can_switch = available && !lat_clean.is_empty() && lat_clean != cur_clean;

    ChannelUpdateInfo {
        channel: channel.to_string(),
        current_version: cur_clean.to_string(),
        latest_version: lat_clean.to_string(),
        has_update,
        can_switch,
        release_url,
        release_notes,
        can_install_in_app,
        available,
    }
}

fn manifest_url_for_channel(channel: &str) -> Result<tauri::Url, AppError> {
    let raw = match channel {
        "stable" => STABLE_MANIFEST_URL,
        "canary" => CANARY_MANIFEST_URL,
        other => {
            return Err(AppError::InvalidInput(format!(
                "Unknown update channel: {other}"
            )))
        }
    };
    tauri::Url::parse(raw).map_err(|e| AppError::Network(format!("Invalid updater URL: {e}")))
}

fn release_url_for_channel(_channel: &str, version: &str) -> String {
    let clean = version.trim().trim_start_matches('v');
    if clean.is_empty() {
        "https://github.com/mellnDE/gitgud/releases".to_string()
    } else {
        format!("https://github.com/mellnDE/gitgud/releases/tag/v{clean}")
    }
}

fn unavailable_channel(channel: &str, current_version: &str) -> ChannelUpdateInfo {
    ChannelUpdateInfo {
        channel: channel.to_string(),
        current_version: current_version.to_string(),
        latest_version: String::new(),
        has_update: false,
        can_switch: false,
        release_url: "https://github.com/mellnDE/gitgud/releases".to_string(),
        release_notes: String::new(),
        can_install_in_app: false,
        available: false,
    }
}

async fn probe_signed_manifest(
    app: &AppHandle,
    channel: &str,
    current_version: &str,
) -> Option<ChannelUpdateInfo> {
    let endpoint = manifest_url_for_channel(channel).ok()?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .ok()?
        .timeout(Duration::from_secs(10))
        .version_comparator(|_, _| true)
        .build()
        .ok()?;

    let update = updater.check().await.ok()??;
    let latest_clean = update.version.trim().trim_start_matches('v').to_string();
    let notes = update.body.unwrap_or_default();

    Some(build_channel_info(
        channel,
        current_version,
        &latest_clean,
        release_url_for_channel(channel, &latest_clean),
        notes,
        true,
        true,
    ))
}

async fn fallback_stable_api(current_version: &str) -> Result<ChannelUpdateInfo, AppError> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent(format!("GitGud/{current_version}"))
        .build()
        .map_err(|e| AppError::Network(e.to_string()))?;

    let resp = client
        .get(RELEASES_LATEST_API_URL)
        .send()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;

    if resp.status().as_u16() == 404 {
        return Ok(unavailable_channel("stable", current_version));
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

    Ok(build_channel_info(
        "stable",
        current_version,
        &latest_clean,
        release.html_url,
        release.body,
        false,
        true,
    ))
}

async fn fallback_canary_api(current_version: &str) -> ChannelUpdateInfo {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent(format!("GitGud/{current_version}"))
        .build()
    else {
        return unavailable_channel("canary", current_version);
    };

    let Ok(resp) = client.get(RELEASES_LIST_API_URL).send().await else {
        return unavailable_channel("canary", current_version);
    };
    if !resp.status().is_success() {
        return unavailable_channel("canary", current_version);
    }

    let Ok(releases) = resp.json::<Vec<GithubReleaseResponse>>().await else {
        return unavailable_channel("canary", current_version);
    };

    let mut best: Option<(Version, GithubReleaseResponse)> = None;
    for rel in releases {
        if rel.draft || !rel.prerelease {
            continue;
        }
        let clean = rel.tag_name.trim().trim_start_matches('v');
        if !clean.to_ascii_lowercase().contains("-canary") {
            continue;
        }
        if let Ok(ver) = Version::parse(clean) {
            match &best {
                Some((best_ver, _)) if ver <= *best_ver => {}
                _ => best = Some((ver, rel)),
            }
        }
    }

    if let Some((ver, rel)) = best {
        build_channel_info(
            "canary",
            current_version,
            &ver.to_string(),
            rel.html_url,
            rel.body,
            false,
            true,
        )
    } else {
        unavailable_channel("canary", current_version)
    }
}

pub async fn check_channel_updates(
    app: &AppHandle,
    include_canary: bool,
) -> Result<UpdateCheckResult, AppError> {
    let current_str = env!("CARGO_PKG_VERSION").to_string();
    let current_channel = detect_channel(&current_str).to_string();

    let stable = match probe_signed_manifest(app, "stable", &current_str).await {
        Some(info) => info,
        None => fallback_stable_api(&current_str)
            .await
            .unwrap_or_else(|_| unavailable_channel("stable", &current_str)),
    };

    let canary = if include_canary {
        Some(
            match probe_signed_manifest(app, "canary", &current_str).await {
                Some(info) => info,
                None => fallback_canary_api(&current_str).await,
            },
        )
    } else {
        None
    };

    Ok(UpdateCheckResult {
        current_version: current_str,
        current_channel,
        stable,
        canary,
    })
}

pub async fn install_channel_update(app: &AppHandle, channel: &str) -> Result<(), AppError> {
    let endpoint = manifest_url_for_channel(channel)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| AppError::Network(e.to_string()))?
        .timeout(Duration::from_secs(120))
        .version_comparator(|current, remote| remote.version != current)
        .build()
        .map_err(|e| AppError::Network(e.to_string()))?;

    let update = updater
        .check()
        .await
        .map_err(|e| AppError::Network(format!("Failed to fetch {channel} update: {e}")))?
        .ok_or_else(|| {
            AppError::Network(format!(
                "No different {channel} build is available to install."
            ))
        })?;

    let app_for_progress = app.clone();
    let channel_for_progress = channel.to_string();
    let mut downloaded: usize = 0;

    let app_for_finish = app.clone();
    let channel_for_finish = channel.to_string();

    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            channel: channel.to_string(),
            phase: "downloading".to_string(),
            percent: Some(0),
        },
    );

    update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded = downloaded.saturating_add(chunk_length);
                let pct = content_length.and_then(|total| {
                    (downloaded as u64 * 100)
                        .checked_div(total)
                        .map(|v| v.min(100) as u8)
                });
                let _ = app_for_progress.emit(
                    "update-progress",
                    UpdateProgressEvent {
                        channel: channel_for_progress.clone(),
                        phase: "downloading".to_string(),
                        percent: pct,
                    },
                );
            },
            move || {
                let _ = app_for_finish.emit(
                    "update-progress",
                    UpdateProgressEvent {
                        channel: channel_for_finish.clone(),
                        phase: "installing".to_string(),
                        percent: Some(100),
                    },
                );
            },
        )
        .await
        .map_err(|e| AppError::Network(format!("Failed to install {channel} update: {e}")))?;

    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            channel: channel.to_string(),
            phase: "restarting".to_string(),
            percent: Some(100),
        },
    );

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_channel() {
        assert_eq!(detect_channel("0.1.5"), "stable");
        assert_eq!(detect_channel("v0.1.5"), "stable");
        assert_eq!(detect_channel("0.1.6-canary.12"), "canary");
        assert_eq!(detect_channel("v0.2.0-canary.1"), "canary");
    }

    #[test]
    fn test_build_channel_info_upgrade_and_switch() {
        // Stable user sees newer canary
        let canary = build_channel_info(
            "canary",
            "0.1.5",
            "0.1.6-canary.3",
            "https://example.com".to_string(),
            String::new(),
            true,
            true,
        );
        assert!(canary.has_update);
        assert!(canary.can_switch);

        // Canary user sees stable 0.1.5 (downgrade/switch allowed, has_update false)
        let stable_from_canary = build_channel_info(
            "stable",
            "0.1.6-canary.3",
            "0.1.5",
            "https://example.com".to_string(),
            String::new(),
            true,
            true,
        );
        assert!(!stable_from_canary.has_update);
        assert!(stable_from_canary.can_switch);

        // Same version -> neither update nor switch
        let same = build_channel_info(
            "stable",
            "0.1.5",
            "0.1.5",
            "https://example.com".to_string(),
            String::new(),
            true,
            true,
        );
        assert!(!same.has_update);
        assert!(!same.can_switch);

        // Unavailable channel
        let unavail = unavailable_channel("canary", "0.1.5");
        assert!(!unavail.available);
        assert!(!unavail.has_update);
        assert!(!unavail.can_switch);
    }
}
