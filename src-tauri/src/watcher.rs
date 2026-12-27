use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, Debouncer};
use tauri::{AppHandle, Emitter};

pub struct RepoWatcher {
    inner: Mutex<Option<(String, Debouncer<notify::RecommendedWatcher>)>>,
}

impl RepoWatcher {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }

    pub fn watch(&self, app: AppHandle, repo_id: String, repo_path: PathBuf) {
        if !repo_path.exists() {
            return;
        }
        let mut guard = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if let Some((current_id, _)) = guard.as_ref() {
            if current_id == &repo_id {
                return;
            }
        }

        let id_clone = repo_id.clone();
        let debouncer_res = new_debouncer(
            Duration::from_millis(450),
            move |res: DebounceEventResult| {
                let Ok(events) = res else {
                    return;
                };
                let relevant = events.iter().any(|ev| is_relevant_path(&ev.path));
                if relevant {
                    let _ = app.emit("repo-fs-changed", serde_json::json!({ "repoId": id_clone }));
                }
            },
        );

        if let Ok(mut debouncer) = debouncer_res {
            let _ = debouncer
                .watcher()
                .watch(&repo_path, RecursiveMode::Recursive);
            *guard = Some((repo_id, debouncer));
        }
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = None;
        }
    }
}

impl Default for RepoWatcher {
    fn default() -> Self {
        Self::new()
    }
}

fn is_relevant_path(path: &Path) -> bool {
    let s = path.to_string_lossy();
    !(s.contains("node_modules")
        || s.contains("/target/")
        || s.contains("\\target\\")
        || s.contains("/.next/")
        || s.contains("/dist/")
        || s.contains("/.git/objects")
        || s.contains("\\.git\\objects")
        || s.contains("/.git/logs")
        || s.contains("\\.git\\logs"))
}
