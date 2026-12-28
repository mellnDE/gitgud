mod commands;
mod git;
mod models;
mod repo_import;
mod store;
mod updater;
mod watcher;

use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, Instant};

use tauri::{Emitter, Manager};
use tokio::sync::{broadcast, RwLock};

use crate::commands::AppState;
use crate::git::operations;
use crate::git::runner::GitRunner;
use crate::models::CommandLogEntry;
use crate::store::ConfigStore;
use crate::watcher::RepoWatcher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let config_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("gitgud"));
            let store = Arc::new(ConfigStore::new(config_dir)?);
            let initial_cfg = store.load();
            let initial_zoom = initial_cfg.settings.ui_zoom.clamp(0.75, 1.50);
            let config = Arc::new(RwLock::new(initial_cfg));
            let (log_tx, mut log_rx) = broadcast::channel::<CommandLogEntry>(256);
            let (cancel_tx, _) = tokio::sync::watch::channel(0u64);
            let recent_logs = Arc::new(RwLock::new(VecDeque::<CommandLogEntry>::with_capacity(50)));

            let state = AppState {
                branch_switch_lock: tokio::sync::Mutex::new(()),
                config: Arc::clone(&config),
                store,
                log_tx: log_tx.clone(),
                recent_logs: Arc::clone(&recent_logs),
                watcher: RepoWatcher::new(),
                cancel_tx,
            };
            app.manage(state);

            if let Some(win) = app.get_webview_window("main") {
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = win.set_decorations(false);
                }
                if (initial_zoom - 1.0).abs() > 0.001 {
                    let _ = win.set_zoom(initial_zoom);
                }
                let _ = win.show();
            }

            repo_import::setup(app.handle());

            // Forward git command logs to frontend and keep bounded ring buffer for diagnostics
            let handle_for_logs = app.handle().clone();
            let logs_buf = Arc::clone(&recent_logs);
            tauri::async_runtime::spawn(async move {
                loop {
                    match log_rx.recv().await {
                        Ok(entry) => {
                            {
                                let mut buf = logs_buf.write().await;
                                if buf.len() >= 50 {
                                    buf.pop_front();
                                }
                                buf.push_back(entry.clone());
                            }
                            let _ = handle_for_logs.emit("git-command-log", &entry);
                        }
                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            });

            // Background auto-fetch scheduler
            let handle_for_fetch = app.handle().clone();
            let cfg_for_fetch = Arc::clone(&config);
            let tx_for_fetch = log_tx.clone();
            tauri::async_runtime::spawn(async move {
                let mut last_run = Instant::now();
                loop {
                    tokio::time::sleep(Duration::from_secs(15)).await;
                    let (
                        enabled,
                        interval_mins,
                        auto_fetch_ssh,
                        git_bin,
                        ssh_accept_new,
                        ssh_agent_sock,
                        repos,
                    ) = {
                        let guard = cfg_for_fetch.read().await;
                        (
                            guard.settings.auto_fetch_enabled,
                            guard.settings.auto_fetch_interval_minutes.max(1),
                            guard.settings.auto_fetch_ssh,
                            guard.settings.git_binary_path.clone(),
                            guard.settings.ssh_accept_new_hosts,
                            guard.settings.ssh_agent_socket.clone(),
                            guard.repos.clone(),
                        )
                    };
                    if !enabled || repos.is_empty() {
                        continue;
                    }
                    if last_run.elapsed() < Duration::from_secs(interval_mins * 60) {
                        continue;
                    }
                    last_run = Instant::now();
                    let runner = GitRunner::with_options(
                        git_bin,
                        Some(tx_for_fetch.clone()),
                        ssh_accept_new,
                        ssh_agent_sock,
                    )
                    .with_network_timeout(Duration::from_secs(30))
                    .with_non_interactive_credentials();
                    let mut fetched_any = false;
                    for repo in repos {
                        if !std::path::Path::new(&repo.path).exists() {
                            continue;
                        }
                        if let Ok(true) =
                            operations::fetch_repo_in_background(&runner, &repo, auto_fetch_ssh)
                                .await
                        {
                            fetched_any = true;
                        }
                    }
                    if fetched_any {
                        let _ = handle_for_fetch.emit("auto-fetch-completed", ());
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::update_settings,
            commands::list_repo_summaries,
            commands::add_repo,
            commands::remove_repo,
            commands::toggle_pin_repo,
            commands::rename_tracked_repo,
            commands::update_tracked_repo,
            commands::reorder_repos,
            commands::scan_directory,
            commands::clone_repository,
            repo_import::take_repo_import,
            commands::init_repository,
            commands::watch_repo,
            commands::get_working_tree,
            commands::get_file_diff,
            commands::stage_files,
            commands::stage_all,
            commands::unstage_files,
            commands::unstage_all,
            commands::discard_files,
            commands::apply_hunk_action,
            commands::append_gitignore,
            commands::commit_changes,
            commands::get_last_commit_message,
            commands::resolve_conflict,
            commands::continue_operation,
            commands::abort_operation,
            commands::fetch_repo,
            commands::fetch_all_repos,
            commands::cancel_active_operation,
            commands::pull_repo,
            commands::push_repo,
            commands::list_remotes,
            commands::add_remote,
            commands::set_remote_urls,
            commands::suggest_https_fetch_url,
            commands::test_https_fetch_url,
            commands::remove_remote,
            commands::list_branches,
            commands::checkout_branch,
            commands::switch_branch_and_restore,
            commands::has_saved_branch_changes,
            commands::restore_saved_branch_changes,
            commands::create_branch,
            commands::publish_branch,
            commands::compare_branches,
            commands::list_head_reflog,
            commands::list_worktrees,
            commands::add_worktree,
            commands::remove_worktree,
            commands::open_worktree_folder,
            commands::delete_branch,
            commands::rename_branch,
            commands::merge_branch,
            commands::rebase_branch,
            commands::list_tags,
            commands::create_tag,
            commands::delete_tag,
            commands::push_tag,
            commands::get_commit_graph,
            commands::get_commit_detail,
            commands::get_commit_file_diff,
            commands::cherry_pick,
            commands::revert_commit,
            commands::reset_to_commit,
            commands::undo_last_commit_info,
            commands::undo_last_commit,
            commands::list_stashes,
            commands::create_stash,
            commands::get_stash_diff,
            commands::apply_stash,
            commands::pop_stash,
            commands::drop_stash,
            commands::branch_from_stash,
            commands::list_tracked_files,
            commands::get_file_history,
            commands::get_file_blame,
            commands::get_repo_activity,
            commands::get_combined_activity,
            commands::get_repo_analytics,
            commands::run_custom_git_command,
            commands::get_repo_identity,
            commands::set_repo_identity,
            commands::test_ssh_connection,
            commands::detect_ssh_agents,
            commands::get_diagnostics,
            commands::detect_git_version,
            commands::open_repo_folder,
            commands::open_in_editor,
            commands::open_in_terminal,
            commands::browse_repo_files,
            commands::read_repo_file,
            commands::set_ui_zoom,
            commands::check_for_updates,
            commands::install_channel_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GitGud application");
}
