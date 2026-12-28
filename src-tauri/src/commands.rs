use std::collections::{HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::Utc;
use tauri::{AppHandle, Manager, State};
use tokio::sync::{broadcast, Mutex, RwLock};
use uuid::Uuid;

use crate::git::runner::GitRunner;
use crate::git::ssh_env;
use crate::git::{branch_tools, operations, switch_changes};
use crate::models::{
    ActivityData, AnalyticsData, AppConfig, AppError, AppSettings, BlameLine, BranchInfo,
    CommandLogEntry, CommitDetail, CommitEntry, CustomCommandResult, DiffResult, DiscoveredRepo,
    RemoteInfo, RepoBrowseOverview, RepoFileContent, RepoIdentity, RepoSummary, SshEnvironmentInfo,
    SshTestResult, StashEntry, TagInfo, TrackedRepo, UpdateCheckResult, WorkingTreeStatus,
};
use crate::store::ConfigStore;
use crate::updater;
use crate::watcher::RepoWatcher;

const REPO_PALETTE: &[&str] = &[
    "#3b82f6", "#22c55e", "#f59e0b", "#06b6d4", "#f97316", "#14b8a6", "#60a5fa", "#f43f5e",
];

pub struct AppState {
    pub config: Arc<RwLock<AppConfig>>,
    pub store: Arc<ConfigStore>,
    pub log_tx: broadcast::Sender<CommandLogEntry>,
    pub recent_logs: Arc<RwLock<VecDeque<CommandLogEntry>>>,
    pub watcher: RepoWatcher,
    pub branch_switch_lock: Mutex<()>,
    pub cancel_tx: tokio::sync::watch::Sender<u64>,
}

impl AppState {
    pub async fn runner(&self) -> GitRunner {
        let guard = self.config.read().await;
        GitRunner::with_options(
            guard.settings.git_binary_path.clone(),
            Some(self.log_tx.clone()),
            guard.settings.ssh_accept_new_hosts,
            guard.settings.ssh_agent_socket.clone(),
        )
        .with_cancel_rx(self.cancel_tx.subscribe())
    }

    pub async fn find_repo(&self, repo_id: &str) -> Result<TrackedRepo, AppError> {
        let cfg = self.config.read().await;
        cfg.repos
            .iter()
            .find(|r| r.id == repo_id)
            .cloned()
            .ok_or_else(|| AppError::RepoNotFound(repo_id.to_string()))
    }
}

#[tauri::command]
pub async fn get_config(state: State<'_, AppState>) -> Result<AppConfig, AppError> {
    Ok(state.config.read().await.clone())
}

#[tauri::command]
pub async fn update_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, AppError> {
    let mut cfg = state.config.write().await;
    cfg.settings = settings.clone();
    state.store.save(&cfg)?;
    Ok(settings)
}

#[tauri::command]
pub async fn list_repo_summaries(state: State<'_, AppState>) -> Result<Vec<RepoSummary>, AppError> {
    let repos = state.config.read().await.repos.clone();
    let runner = state.runner().await;
    let mut handles = Vec::with_capacity(repos.len());
    for repo in repos {
        let r = runner.clone();
        handles.push(tokio::spawn(async move {
            operations::get_repo_summary(&r, &repo).await
        }));
    }
    let mut summaries = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(summary) = h.await {
            summaries.push(summary);
        }
    }
    Ok(summaries)
}

#[tauri::command]
pub async fn add_repo(
    state: State<'_, AppState>,
    path: String,
    custom_name: Option<String>,
) -> Result<TrackedRepo, AppError> {
    let runner = state.runner().await;
    let top = operations::validate_repo(&runner, std::path::Path::new(&path)).await?;
    let canonical = operations::canonicalize_clean(std::path::Path::new(&top));
    let path_str = canonical.to_string_lossy().to_string();

    let mut cfg = state.config.write().await;
    if let Some(existing) = cfg
        .repos
        .iter()
        .find(|r| operations::strip_windows_verbatim_prefix(&r.path) == path_str)
    {
        return Ok(existing.clone());
    }

    let name = custom_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            canonical
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("repository")
                .to_string()
        });

    let color = REPO_PALETTE[cfg.repos.len() % REPO_PALETTE.len()].to_string();
    let repo = TrackedRepo {
        id: Uuid::new_v4().to_string(),
        name,
        path: path_str,
        pinned: false,
        color,
        added_at: Utc::now().timestamp(),
    };
    cfg.repos.push(repo.clone());
    state.store.save(&cfg)?;
    Ok(repo)
}

#[tauri::command]
pub async fn remove_repo(state: State<'_, AppState>, repo_id: String) -> Result<(), AppError> {
    let mut cfg = state.config.write().await;
    cfg.repos.retain(|r| r.id != repo_id);
    state.store.save(&cfg)?;
    Ok(())
}

#[tauri::command]
pub async fn toggle_pin_repo(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<TrackedRepo, AppError> {
    let mut cfg = state.config.write().await;
    let repo = cfg
        .repos
        .iter_mut()
        .find(|r| r.id == repo_id)
        .ok_or(AppError::RepoNotFound(repo_id))?;
    repo.pinned = !repo.pinned;
    let cloned = repo.clone();
    state.store.save(&cfg)?;
    Ok(cloned)
}

#[tauri::command]
pub async fn rename_tracked_repo(
    state: State<'_, AppState>,
    repo_id: String,
    new_name: String,
) -> Result<TrackedRepo, AppError> {
    let name = new_name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput("Name cannot be empty".to_string()));
    }
    let mut cfg = state.config.write().await;
    let repo = cfg
        .repos
        .iter_mut()
        .find(|r| r.id == repo_id)
        .ok_or(AppError::RepoNotFound(repo_id))?;
    repo.name = name.to_string();
    let cloned = repo.clone();
    state.store.save(&cfg)?;
    Ok(cloned)
}

#[tauri::command]
pub async fn update_tracked_repo(
    state: State<'_, AppState>,
    repo_id: String,
    name: Option<String>,
    color: Option<String>,
) -> Result<TrackedRepo, AppError> {
    let clean_name = match name {
        Some(n) => {
            let trimmed = n.trim().to_string();
            if trimmed.is_empty() {
                return Err(AppError::InvalidInput("Name cannot be empty".to_string()));
            }
            Some(trimmed)
        }
        None => None,
    };
    let clean_color = match color {
        Some(c) => {
            let trimmed = c.trim().to_string();
            let valid_hex = trimmed.starts_with('#')
                && (trimmed.len() == 4 || trimmed.len() == 7)
                && trimmed[1..].bytes().all(|b| b.is_ascii_hexdigit());
            if !valid_hex {
                return Err(AppError::InvalidInput(
                    "Color must be a hex value like #3b82f6".to_string(),
                ));
            }
            Some(trimmed)
        }
        None => None,
    };

    let mut cfg = state.config.write().await;
    let repo = cfg
        .repos
        .iter_mut()
        .find(|r| r.id == repo_id)
        .ok_or(AppError::RepoNotFound(repo_id))?;
    if let Some(n) = clean_name {
        repo.name = n;
    }
    if let Some(c) = clean_color {
        repo.color = c;
    }
    let cloned = repo.clone();
    state.store.save(&cfg)?;
    Ok(cloned)
}

#[tauri::command]
pub async fn reorder_repos(
    state: State<'_, AppState>,
    repo_ids: Vec<String>,
) -> Result<Vec<TrackedRepo>, AppError> {
    let mut cfg = state.config.write().await;
    let mut remaining: std::collections::HashMap<String, TrackedRepo> =
        cfg.repos.drain(..).map(|r| (r.id.clone(), r)).collect();
    let mut ordered = Vec::with_capacity(remaining.len());
    for id in repo_ids {
        if let Some(repo) = remaining.remove(&id) {
            ordered.push(repo);
        }
    }
    for (_, repo) in remaining {
        ordered.push(repo);
    }
    cfg.repos = ordered;
    state.store.save(&cfg)?;
    Ok(cfg.repos.clone())
}

#[tauri::command]
pub async fn scan_directory(
    state: State<'_, AppState>,
    root_path: String,
    max_depth: Option<usize>,
) -> Result<Vec<DiscoveredRepo>, AppError> {
    let runner = state.runner().await;
    let tracked: HashSet<String> = state
        .config
        .read()
        .await
        .repos
        .iter()
        .map(|r| r.path.clone())
        .collect();
    operations::scan_directory_for_repos(
        &runner,
        std::path::Path::new(&root_path),
        max_depth.unwrap_or(3).min(5),
        &tracked,
    )
    .await
}

#[tauri::command]
pub async fn clone_repository(
    state: State<'_, AppState>,
    url: String,
    dest_path: String,
    custom_name: Option<String>,
    push_url: Option<String>,
) -> Result<TrackedRepo, AppError> {
    let runner = state.runner().await;
    let dest = std::path::Path::new(&dest_path);
    if let Some(existing) = {
        let canonical = operations::canonicalize_clean(dest);
        let path = canonical.to_string_lossy();
        let cfg = state.config.read().await;
        cfg.repos
            .iter()
            .find(|repo| operations::strip_windows_verbatim_prefix(&repo.path) == path)
            .cloned()
    } {
        if dest.is_dir() {
            operations::validate_repo(&runner, dest).await?;
            return Ok(existing);
        }
    }
    let cloned_path = operations::clone_repo(&runner, &url, dest, push_url.as_deref()).await?;
    let profiles = state.config.read().await.settings.identity_profiles.clone();
    let _ = operations::apply_matching_host_profile(
        &runner,
        std::path::Path::new(&cloned_path),
        &profiles,
    )
    .await;
    add_repo(state, cloned_path, custom_name).await
}

#[tauri::command]
pub async fn init_repository(
    state: State<'_, AppState>,
    path: String,
    default_branch: Option<String>,
    remote_name: Option<String>,
    remote_url: Option<String>,
    pull_remote: Option<bool>,
    custom_name: Option<String>,
) -> Result<TrackedRepo, AppError> {
    let runner = state.runner().await;
    let created = operations::init_repo(
        &runner,
        std::path::Path::new(&path),
        default_branch.as_deref(),
        remote_name.as_deref(),
        remote_url.as_deref(),
        pull_remote.unwrap_or(false),
    )
    .await?;
    let profiles = state.config.read().await.settings.identity_profiles.clone();
    let _ =
        operations::apply_matching_host_profile(&runner, std::path::Path::new(&created), &profiles)
            .await;
    add_repo(state, created, custom_name).await
}

#[tauri::command]
pub async fn watch_repo(
    app: AppHandle,
    state: State<'_, AppState>,
    repo_id: Option<String>,
) -> Result<(), AppError> {
    match repo_id {
        Some(id) => {
            let repo = state.find_repo(&id).await?;
            state.watcher.watch(app, repo.id, PathBuf::from(repo.path));
        }
        None => state.watcher.clear(),
    }
    Ok(())
}

#[tauri::command]
pub async fn get_working_tree(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<WorkingTreeStatus, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_working_tree(&runner, &repo).await
}

#[tauri::command]
pub async fn get_file_diff(
    state: State<'_, AppState>,
    repo_id: String,
    file_path: String,
    staged: bool,
    is_untracked: bool,
) -> Result<DiffResult, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_file_diff(&runner, &repo, &file_path, staged, is_untracked).await
}

#[tauri::command]
pub async fn stage_files(
    state: State<'_, AppState>,
    repo_id: String,
    paths: Vec<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::stage_files(&runner, &repo, &paths).await
}

#[tauri::command]
pub async fn stage_all(state: State<'_, AppState>, repo_id: String) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::stage_all(&runner, &repo).await
}

#[tauri::command]
pub async fn unstage_files(
    state: State<'_, AppState>,
    repo_id: String,
    paths: Vec<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::unstage_files(&runner, &repo, &paths).await
}

#[tauri::command]
pub async fn unstage_all(state: State<'_, AppState>, repo_id: String) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::unstage_all(&runner, &repo).await
}

#[tauri::command]
pub async fn discard_files(
    state: State<'_, AppState>,
    repo_id: String,
    paths: Vec<String>,
    is_untracked: bool,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::discard_files(&runner, &repo, &paths, is_untracked).await
}

#[tauri::command]
pub async fn apply_hunk_action(
    state: State<'_, AppState>,
    repo_id: String,
    file_path: String,
    hunk_index: usize,
    mode: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::apply_hunk_action(&runner, &repo, &file_path, hunk_index, &mode).await
}

#[tauri::command]
pub async fn append_gitignore(
    state: State<'_, AppState>,
    repo_id: String,
    pattern: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    operations::append_gitignore(&repo, &pattern)
}

#[tauri::command]
pub async fn commit_changes(
    state: State<'_, AppState>,
    repo_id: String,
    message: String,
    amend: bool,
) -> Result<String, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::commit_changes(&runner, &repo, &message, amend).await
}

#[tauri::command]
pub async fn get_last_commit_message(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<String, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_last_commit_message(&runner, &repo).await
}

#[tauri::command]
pub async fn resolve_conflict(
    state: State<'_, AppState>,
    repo_id: String,
    file_path: String,
    strategy: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::resolve_conflict(&runner, &repo, &file_path, &strategy).await
}

#[tauri::command]
pub async fn continue_operation(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::continue_operation(&runner, &repo).await
}

#[tauri::command]
pub async fn abort_operation(state: State<'_, AppState>, repo_id: String) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::abort_operation(&runner, &repo).await
}

#[tauri::command]
pub async fn fetch_repo(state: State<'_, AppState>, repo_id: String) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::fetch_repo(&runner, &repo).await
}

#[tauri::command]
pub async fn fetch_all_repos(state: State<'_, AppState>) -> Result<Vec<String>, AppError> {
    let repos = state.config.read().await.repos.clone();
    let runner = state.runner().await;
    let mut errors = Vec::new();
    for repo in repos {
        if !std::path::Path::new(&repo.path).exists() {
            continue;
        }
        if let Err(e) = operations::fetch_repo(&runner, &repo).await {
            if e.to_string().contains("Cancelled:") {
                return Err(e);
            }
            errors.push(format!("{}: {}", repo.name, e));
        }
    }
    Ok(errors)
}

#[tauri::command]
pub async fn cancel_active_operation(state: State<'_, AppState>) -> Result<(), AppError> {
    state.cancel_tx.send_modify(|g| *g = g.wrapping_add(1));
    Ok(())
}

#[tauri::command]
pub async fn pull_repo(
    state: State<'_, AppState>,
    repo_id: String,
    rebase: bool,
) -> Result<String, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::pull_repo(&runner, &repo, rebase).await
}

#[tauri::command]
pub async fn push_repo(
    state: State<'_, AppState>,
    repo_id: String,
    set_upstream: bool,
    force_with_lease: bool,
) -> Result<String, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::push_repo(&runner, &repo, set_upstream, force_with_lease).await
}

#[tauri::command]
pub async fn list_remotes(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Vec<RemoteInfo>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::list_remotes(&runner, &repo).await
}

#[tauri::command]
pub async fn add_remote(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    url: String,
    push_url: Option<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::add_remote(&runner, &repo, &name, &url, push_url.as_deref()).await
}

#[tauri::command]
pub async fn set_remote_urls(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    fetch_url: Option<String>,
    push_url: Option<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::set_remote_urls(
        &runner,
        &repo,
        &name,
        fetch_url.as_deref(),
        push_url.as_deref(),
    )
    .await
}

#[tauri::command]
pub fn suggest_https_fetch_url(ssh_url: String) -> Option<String> {
    crate::git::parsers::suggest_https_fetch_url(&ssh_url)
}

#[tauri::command]
pub async fn test_https_fetch_url(
    state: State<'_, AppState>,
    repo_id: String,
    url: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    operations::test_https_fetch_url(state.runner().await, &repo, &url).await
}

#[tauri::command]
pub async fn remove_remote(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::remove_remote(&runner, &repo, &name).await
}

#[tauri::command]
pub async fn list_branches(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Vec<BranchInfo>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::list_branches(&runner, &repo).await
}

#[tauri::command]
pub async fn checkout_branch(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    track_remote: Option<String>,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::checkout_branch(&runner, &repo, &name, track_remote.as_deref()).await
}

#[tauri::command]
pub async fn switch_branch_and_restore(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    switch_changes::switch_and_restore(&state.runner().await, &repo, &name).await
}

#[tauri::command]
pub async fn has_saved_branch_changes(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<bool, AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    switch_changes::has_saved_changes(&state.runner().await, &repo).await
}

#[tauri::command]
pub async fn restore_saved_branch_changes(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    switch_changes::restore_saved_changes(&state.runner().await, &repo).await
}

#[tauri::command]
pub async fn create_branch(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    start_point: Option<String>,
    checkout: bool,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::create_branch(&runner, &repo, &name, start_point.as_deref(), checkout).await
}

#[tauri::command]
pub async fn publish_branch(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    remote: String,
    start_point: Option<String>,
    checkout: bool,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    branch_tools::publish_branch(
        &runner,
        &repo,
        &name,
        &remote,
        start_point.as_deref(),
        checkout,
    )
    .await
}

#[tauri::command]
pub async fn compare_branches(
    state: State<'_, AppState>,
    repo_id: String,
    base: String,
    head: String,
) -> Result<branch_tools::BranchComparison, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    branch_tools::compare_branches(&state.runner().await, &repo, &base, &head).await
}

#[tauri::command]
pub async fn list_head_reflog(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Vec<branch_tools::ReflogEntry>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    branch_tools::list_head_reflog(&state.runner().await, &repo).await
}

#[tauri::command]
pub async fn list_worktrees(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Vec<branch_tools::WorktreeInfo>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    branch_tools::list_worktrees(&state.runner().await, &repo).await
}

#[tauri::command]
pub async fn remove_worktree(
    state: State<'_, AppState>,
    repo_id: String,
    path: String,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    branch_tools::remove_worktree(&state.runner().await, &repo, &path).await
}

#[tauri::command]
pub async fn add_worktree(
    state: State<'_, AppState>,
    repo_id: String,
    path: String,
    start_point: String,
    new_branch: Option<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    branch_tools::add_worktree(
        &state.runner().await,
        &repo,
        &path,
        &start_point,
        new_branch.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn open_worktree_folder(
    state: State<'_, AppState>,
    repo_id: String,
    path: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let worktrees = branch_tools::list_worktrees(&state.runner().await, &repo).await?;
    let target = Path::new(&path);
    if !worktrees.iter().any(|entry| entry.path == path) || !target.is_dir() {
        return Err(AppError::InvalidPath(
            "This worktree folder is unavailable.".into(),
        ));
    }
    open_with_system(target)
}

#[tauri::command]
pub async fn delete_branch(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    force: bool,
    is_remote: bool,
    remote_name: Option<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::delete_branch(
        &runner,
        &repo,
        &name,
        force,
        is_remote,
        remote_name.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn rename_branch(
    state: State<'_, AppState>,
    repo_id: String,
    old_name: String,
    new_name: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::rename_branch(&runner, &repo, &old_name, &new_name).await
}

#[tauri::command]
pub async fn merge_branch(
    state: State<'_, AppState>,
    repo_id: String,
    source: String,
    expected_target: String,
) -> Result<String, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::merge_branch(&runner, &repo, &source, &expected_target).await
}

#[tauri::command]
pub async fn rebase_branch(
    state: State<'_, AppState>,
    repo_id: String,
    onto: String,
) -> Result<String, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::rebase_branch(&runner, &repo, &onto).await
}

#[tauri::command]
pub async fn list_tags(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Vec<TagInfo>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::list_tags(&runner, &repo).await
}

#[tauri::command]
pub async fn create_tag(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    target: Option<String>,
    message: Option<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::create_tag(&runner, &repo, &name, target.as_deref(), message.as_deref()).await
}

#[tauri::command]
pub async fn delete_tag(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    delete_remote: bool,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::delete_tag(&runner, &repo, &name, delete_remote).await
}

#[tauri::command]
pub async fn push_tag(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    remote: Option<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::push_tag(&runner, &repo, &name, remote.as_deref().unwrap_or("origin")).await
}

#[tauri::command]
pub async fn get_commit_graph(
    state: State<'_, AppState>,
    repo_id: String,
    limit: Option<usize>,
    skip: Option<usize>,
    branch_filter: Option<String>,
    search: Option<String>,
) -> Result<Vec<CommitEntry>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_commit_graph(
        &runner,
        &repo,
        limit.unwrap_or(100),
        skip.unwrap_or(0),
        branch_filter.as_deref(),
        search.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn get_commit_detail(
    state: State<'_, AppState>,
    repo_id: String,
    sha: String,
) -> Result<CommitDetail, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_commit_detail(&runner, &repo, &sha).await
}

#[tauri::command]
pub async fn get_commit_file_diff(
    state: State<'_, AppState>,
    repo_id: String,
    sha: String,
    file_path: String,
) -> Result<DiffResult, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_commit_file_diff(&runner, &repo, &sha, &file_path).await
}

#[tauri::command]
pub async fn cherry_pick(
    state: State<'_, AppState>,
    repo_id: String,
    sha: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::cherry_pick(&runner, &repo, &sha).await
}

#[tauri::command]
pub async fn revert_commit(
    state: State<'_, AppState>,
    repo_id: String,
    sha: String,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::revert_commit(&runner, &repo, &sha).await
}

#[tauri::command]
pub async fn undo_last_commit_info(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<operations::UndoLastCommit, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    operations::undo_last_commit_info(&state.runner().await, &repo).await
}

#[tauri::command]
pub async fn undo_last_commit(
    state: State<'_, AppState>,
    repo_id: String,
    branch: String,
    head: String,
    target: String,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    operations::undo_last_commit(&state.runner().await, &repo, &branch, &head, &target).await
}

#[tauri::command]
pub async fn reset_to_commit(
    state: State<'_, AppState>,
    repo_id: String,
    sha: String,
    mode: String,
    branch: Option<String>,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    let output = runner
        .run_silent(
            Path::new(&repo.path),
            &["symbolic-ref", "-q", "HEAD"],
            None,
            &[0, 1],
        )
        .await?;
    if output.stdout.trim().strip_prefix("refs/heads/") != branch.as_deref() {
        return Err(AppError::InvalidInput(
            "The checked-out branch changed. Open Reset again.".into(),
        ));
    }
    operations::reset_to_commit(&runner, &repo, &sha, &mode).await
}

#[tauri::command]
pub async fn list_stashes(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Vec<StashEntry>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::list_stashes(&runner, &repo).await
}

#[tauri::command]
pub async fn create_stash(
    state: State<'_, AppState>,
    repo_id: String,
    message: Option<String>,
    include_untracked: bool,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::create_stash(&runner, &repo, message.as_deref(), include_untracked).await
}

#[tauri::command]
pub async fn get_stash_diff(
    state: State<'_, AppState>,
    repo_id: String,
    stash_ref: String,
) -> Result<DiffResult, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_stash_diff(&runner, &repo, &stash_ref).await
}

#[tauri::command]
pub async fn apply_stash(
    state: State<'_, AppState>,
    repo_id: String,
    stash_ref: String,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::apply_stash(&runner, &repo, &stash_ref).await
}

#[tauri::command]
pub async fn pop_stash(
    state: State<'_, AppState>,
    repo_id: String,
    stash_ref: String,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::pop_stash(&runner, &repo, &stash_ref).await
}

#[tauri::command]
pub async fn drop_stash(
    state: State<'_, AppState>,
    repo_id: String,
    stash_ref: String,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::drop_stash(&runner, &repo, &stash_ref).await
}

#[tauri::command]
pub async fn branch_from_stash(
    state: State<'_, AppState>,
    repo_id: String,
    stash_ref: String,
    branch_name: String,
) -> Result<(), AppError> {
    let _guard = state.branch_switch_lock.lock().await;
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::branch_from_stash(&runner, &repo, &stash_ref, &branch_name).await
}

#[tauri::command]
pub async fn list_tracked_files(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Vec<String>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::list_tracked_files(&runner, &repo).await
}

#[tauri::command]
pub async fn get_file_history(
    state: State<'_, AppState>,
    repo_id: String,
    file_path: String,
    limit: Option<usize>,
) -> Result<Vec<CommitEntry>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_file_history(&runner, &repo, &file_path, limit.unwrap_or(80)).await
}

#[tauri::command]
pub async fn get_file_blame(
    state: State<'_, AppState>,
    repo_id: String,
    file_path: String,
) -> Result<Vec<BlameLine>, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_file_blame(&runner, &repo, &file_path).await
}

#[tauri::command]
pub async fn get_repo_activity(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<ActivityData, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_repo_activity(&runner, &repo).await
}

#[tauri::command]
pub async fn get_combined_activity(state: State<'_, AppState>) -> Result<ActivityData, AppError> {
    let repos = state.config.read().await.repos.clone();
    let runner = state.runner().await;
    operations::get_combined_activity(&runner, &repos).await
}

#[tauri::command]
pub async fn get_repo_analytics(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<AnalyticsData, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::get_repo_analytics(&runner, &repo).await
}

#[tauri::command]
pub async fn run_custom_git_command(
    state: State<'_, AppState>,
    repo_id: String,
    raw_args: String,
) -> Result<CustomCommandResult, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::run_custom_git_command(&runner, &repo, &raw_args).await
}

#[tauri::command]
pub async fn detect_git_version(state: State<'_, AppState>) -> Result<String, AppError> {
    let runner = state.runner().await;
    operations::detect_git_version(&runner).await
}

fn open_with_system(path: &Path) -> Result<(), AppError> {
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|error| {
        AppError::InvalidInput(format!("Could not open with the system default: {error}"))
    })
}

#[tauri::command]
pub async fn open_repo_folder(state: State<'_, AppState>, repo_id: String) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let root = Path::new(&repo.path);
    if !root.is_dir() {
        return Err(AppError::InvalidPath(format!(
            "Repository folder '{}' is unavailable.",
            repo.path
        )));
    }
    open_with_system(root)
}

#[tauri::command]
pub async fn open_in_editor(
    state: State<'_, AppState>,
    repo_id: String,
    file_path: Option<String>,
) -> Result<(), AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let root = Path::new(&repo.path);
    let path = if let Some(file_path) = file_path {
        let path = operations::ensure_safe_relative_path(root, &file_path)?.canonicalize()?;
        if !path.starts_with(root.canonicalize()?) || !path.is_file() {
            return Err(AppError::InvalidPath(
                "Select a file inside the repository.".into(),
            ));
        }
        PathBuf::from(operations::strip_windows_verbatim_prefix(
            &path.to_string_lossy(),
        ))
    } else {
        if !root.is_dir() {
            return Err(AppError::InvalidPath(format!(
                "Repository folder '{}' is unavailable.",
                repo.path
            )));
        }
        root.to_path_buf()
    };
    let editor = state.config.read().await.settings.preferred_editor.clone();
    if editor.trim().is_empty() {
        open_with_system(&path)
    } else {
        operations::open_in_editor(&path.to_string_lossy(), &editor)
    }
}

#[tauri::command]
pub async fn open_in_terminal(path: String) -> Result<(), AppError> {
    operations::open_in_terminal(&path)
}

#[tauri::command]
pub async fn get_repo_identity(
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<RepoIdentity, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let profiles = state.config.read().await.settings.identity_profiles.clone();
    let runner = state.runner().await;
    operations::get_repo_identity(&runner, &repo, &profiles).await
}

#[tauri::command]
pub async fn set_repo_identity(
    state: State<'_, AppState>,
    repo_id: String,
    user_name: String,
    user_email: String,
    scope: String,
) -> Result<RepoIdentity, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let profiles = state.config.read().await.settings.identity_profiles.clone();
    let runner = state.runner().await;
    operations::set_repo_identity(&runner, &repo, &user_name, &user_email, &scope, &profiles).await
}

#[tauri::command]
pub async fn test_ssh_connection(
    state: State<'_, AppState>,
    remote_url: String,
) -> Result<SshTestResult, AppError> {
    let (accept_new, agent_socket) = {
        let guard = state.config.read().await;
        (
            guard.settings.ssh_accept_new_hosts,
            guard.settings.ssh_agent_socket.clone(),
        )
    };
    operations::test_ssh_connection(&remote_url, accept_new, &agent_socket).await
}

#[tauri::command]
pub async fn detect_ssh_agents(
    state: State<'_, AppState>,
    probe_keys: Option<bool>,
) -> Result<SshEnvironmentInfo, AppError> {
    let agent_socket = state.config.read().await.settings.ssh_agent_socket.clone();
    Ok(ssh_env::detect_ssh_agents(&agent_socket, probe_keys.unwrap_or(false)).await)
}

#[tauri::command]
pub async fn get_diagnostics(state: State<'_, AppState>) -> Result<String, AppError> {
    let runner = state.runner().await;
    let settings = state.config.read().await.settings.clone();
    let logs: Vec<CommandLogEntry> = state.recent_logs.read().await.iter().cloned().collect();
    Ok(operations::get_diagnostics(&runner, &settings, &logs).await)
}

#[tauri::command]
pub async fn browse_repo_files(
    state: State<'_, AppState>,
    repo_id: String,
    source: String,
    subpath: Option<String>,
) -> Result<RepoBrowseOverview, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::browse_repo_files(&runner, &repo, &source, subpath.as_deref().unwrap_or("")).await
}

#[tauri::command]
pub async fn read_repo_file(
    state: State<'_, AppState>,
    repo_id: String,
    source: String,
    file_path: String,
) -> Result<RepoFileContent, AppError> {
    let repo = state.find_repo(&repo_id).await?;
    let runner = state.runner().await;
    operations::read_repo_file(&runner, &repo, &source, &file_path).await
}

#[tauri::command]
pub async fn set_ui_zoom(app: AppHandle, scale: f64) -> Result<(), AppError> {
    let clamped = scale.clamp(0.75, 1.50);
    if let Some(win) = app.get_webview_window("main") {
        win.set_zoom(clamped)
            .map_err(|e| AppError::InvalidInput(format!("Failed to set UI zoom: {e}")))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn check_for_updates(
    app: AppHandle,
    include_canary: Option<bool>,
) -> Result<UpdateCheckResult, AppError> {
    updater::check_channel_updates(&app, include_canary.unwrap_or(false)).await
}

#[tauri::command]
pub async fn install_channel_update(app: AppHandle, channel: String) -> Result<(), AppError> {
    updater::install_channel_update(&app, &channel).await
}
