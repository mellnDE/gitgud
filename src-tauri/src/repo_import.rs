use std::sync::Mutex;

use reqwest::Url;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoImport {
    fetch_url: String,
    push_url: Option<String>,
    home_dir: Option<String>,
}

#[derive(Default)]
pub struct PendingRepoImport(Mutex<Option<RepoImport>>);

fn is_valid_remote(raw: &str, ssh_only: bool) -> bool {
    if raw.is_empty() || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }

    if let Some((user, host_path)) = raw.split_once('@') {
        if let Some((host, path)) = host_path.split_once(':') {
            let valid_segment = |s: &str| {
                !s.is_empty()
                    && !s.starts_with('-')
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
            };
            if valid_segment(user) && valid_segment(host) && !path.is_empty() {
                return !path.contains(':');
            }
        }
    }

    Url::parse(raw).is_ok_and(|url| {
        let ssh = raw.starts_with("ssh://") && url.scheme() == "ssh";
        let https = raw.starts_with("https://") && url.scheme() == "https";
        (ssh || (!ssh_only && https && url.username().is_empty()))
            && url.host_str().is_some_and(|host| !host.starts_with('-'))
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && !url.path().trim_matches('/').is_empty()
    })
}

fn parse_import(url: &Url) -> Option<RepoImport> {
    if url.scheme() != "gitgud"
        || url.host_str() != Some("import")
        || url.path() != "/v1"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.as_str().len() > 8192
    {
        return None;
    }
    let mut fetch_url = None;
    let mut push_url = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "fetch" if fetch_url.is_none() && is_valid_remote(&value, false) => {
                fetch_url = Some(value.into_owned());
            }
            "push" if push_url.is_none() && is_valid_remote(&value, true) => {
                push_url = Some(value.into_owned());
            }
            _ => return None,
        }
    }
    Some(RepoImport {
        fetch_url: fetch_url?,
        push_url,
        home_dir: None,
    })
}

fn receive(app: &AppHandle, urls: &[Url]) {
    let Some(mut import) = urls.iter().rev().find_map(parse_import) else {
        return;
    };
    import.home_dir = app
        .path()
        .home_dir()
        .ok()
        .map(|p| p.to_string_lossy().into_owned());

    app.state::<PendingRepoImport>()
        .0
        .lock()
        .unwrap()
        .replace(import);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let _ = app.emit("repo-import-pending", ());
}

pub fn setup(app: &AppHandle) {
    app.manage(PendingRepoImport::default());
    let handle = app.clone();
    app.deep_link()
        .on_open_url(move |event| receive(&handle, &event.urls()));
    if let Ok(Some(urls)) = app.deep_link().get_current() {
        receive(app, &urls);
    }

    // AppImages and local development builds may not have a desktop entry yet.
    #[cfg(target_os = "linux")]
    if let Err(error) = app.deep_link().register_all() {
        eprintln!("Could not register the GitGud URL protocol: {error}");
    }
}

#[tauri::command]
pub fn take_repo_import(pending: State<'_, PendingRepoImport>) -> Option<RepoImport> {
    pending.0.lock().unwrap().take()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_preserves_the_two_gitea_addresses() {
        let mut link = Url::parse("gitgud://import/v1").unwrap();
        let https = "https://forge.example/gitea/team/name.git";
        let ssh = "ssh://git@git.example:2222/team/name.git";
        link.query_pairs_mut()
            .append_pair("fetch", https)
            .append_pair("push", ssh);
        let import = parse_import(&link).unwrap();
        assert_eq!(import.fetch_url, https);
        assert_eq!(import.push_url.as_deref(), Some(ssh));
    }

    #[test]
    fn import_accepts_ssh_alone_and_rejects_unsafe_or_ambiguous_values() {
        let parse = |s: &str| parse_import(&Url::parse(s).unwrap());
        assert!(parse("gitgud://import/v1?fetch=git%40forge.example%3Ateam%2Fname.git").is_some());
        for link in [
            "gitgud://import/v1?fetch=file:///tmp/repo",
            "gitgud://import/v1?fetch=ext::anything",
            "gitgud://import/v1?fetch=https://user:token@forge.example/team/repo.git",
            "gitgud://import/v1?fetch=https://forge.example/team/repo.git%0A",
            "gitgud://import/v1?fetch=https://forge.example/a&fetch=https://forge.example/b",
            "gitgud://import/v1?fetch=https://forge.example/a&push=https://forge.example/b",
            "gitgud://import/v1?fetch=https://forge.example/a&path=/tmp/a",
        ] {
            assert!(parse(link).is_none());
        }
    }
}
