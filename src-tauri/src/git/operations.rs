use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::{Command as StdCommand, Stdio};
use std::time::Duration;

use chrono::Utc;
use tokio::process::Command as TokioCommand;

use crate::git::parsers::{
    build_single_hunk_patch, build_untracked_diff, compute_activity, detect_language,
    parse_blame_porcelain, parse_commit_log, parse_credential_fill_username,
    parse_ls_remote_default_branch, parse_remote_endpoint, parse_scoped_config,
    parse_ssh_auth_banner, parse_status_porcelain_v2_z, parse_unified_diff, remote_url_to_web_url,
};
use crate::git::runner::{parse_shell_args, GitRunner};
use crate::git::ssh_env;
use crate::models::{
    ActivityCommitBrief, ActivityData, AnalyticsData, AppError, AppSettings, BlameLine, BranchInfo,
    CommandLogEntry, CommitDetail, CommitEntry, CommitFileStat, ContributorStat,
    CustomCommandResult, DiffResult, DiscoveredRepo, HotspotStat, IdentityProfile, LanguageStat,
    RefBadge, RemoteInfo, RepoBrowseOverview, RepoFileContent, RepoFileEntry, RepoIdentity,
    RepoSummary, SshTestResult, StashEntry, TagInfo, TrackedRepo, WorkingTreeStatus,
};

pub fn strip_windows_verbatim_prefix(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.to_string()
    }
}

pub fn canonicalize_clean(path: &Path) -> PathBuf {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    PathBuf::from(strip_windows_verbatim_prefix(&canonical.to_string_lossy()))
}

pub fn ensure_safe_relative_path(repo_root: &Path, rel: &str) -> Result<PathBuf, AppError> {
    let p = Path::new(rel);
    if p.is_absolute() {
        return Err(AppError::InvalidPath(
            "Absolute paths are not allowed inside repository operations".to_string(),
        ));
    }
    for comp in p.components() {
        if matches!(comp, Component::ParentDir) {
            return Err(AppError::InvalidPath(
                "Parent traversal ('..') is not allowed".to_string(),
            ));
        }
    }
    Ok(repo_root.join(p))
}

pub fn detect_merge_state(repo_path: &Path) -> String {
    let git_dir = resolve_git_dir(repo_path);
    if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        "rebase".to_string()
    } else if git_dir.join("MERGE_HEAD").exists() {
        "merge".to_string()
    } else if git_dir.join("CHERRY_PICK_HEAD").exists() {
        "cherry-pick".to_string()
    } else if git_dir.join("REVERT_HEAD").exists() {
        "revert".to_string()
    } else {
        "none".to_string()
    }
}

pub fn resolve_git_dir(repo_path: &Path) -> PathBuf {
    let dot_git = repo_path.join(".git");
    if dot_git.is_file() {
        if let Ok(content) = fs::read_to_string(&dot_git) {
            if let Some(rest) = content.trim().strip_prefix("gitdir:") {
                let p = PathBuf::from(rest.trim());
                if p.is_absolute() {
                    return p;
                }
                return repo_path.join(p);
            }
        }
    }
    dot_git
}

pub async fn validate_repo(runner: &GitRunner, path: &Path) -> Result<String, AppError> {
    if !path.exists() || !path.is_dir() {
        return Err(AppError::InvalidPath(format!(
            "Directory does not exist: {}",
            path.display()
        )));
    }
    let out = runner
        .run(path, None, &["rev-parse", "--show-toplevel"], None)
        .await
        .map_err(|_| {
            AppError::InvalidPath("Selected folder is not a Git repository".to_string())
        })?;
    Ok(out.stdout.trim().to_string())
}

pub async fn scan_directory_for_repos(
    runner: &GitRunner,
    root: &Path,
    max_depth: usize,
    tracked_paths: &HashSet<String>,
) -> Result<Vec<DiscoveredRepo>, AppError> {
    if !root.exists() || !root.is_dir() {
        return Err(AppError::InvalidPath(format!(
            "Directory does not exist: {}",
            root.display()
        )));
    }

    let mut found_paths = Vec::new();
    collect_git_dirs(root, 0, max_depth, &mut found_paths);
    found_paths.sort();

    let mut repos = Vec::new();
    for p in found_paths {
        let canonical = canonicalize_clean(&p);
        let path_str = canonical.to_string_lossy().to_string();
        let name = canonical
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("repo")
            .to_string();
        let branch = runner
            .run_allow_codes(
                &canonical,
                None,
                &["symbolic-ref", "--short", "HEAD"],
                None,
                &[0, 128],
            )
            .await
            .ok()
            .and_then(|o| {
                let s = o.stdout.trim().to_string();
                if s.is_empty() {
                    None
                } else {
                    Some(s)
                }
            })
            .unwrap_or_else(|| "HEAD".to_string());

        let already_tracked = tracked_paths.contains(&path_str)
            || tracked_paths.contains(&p.to_string_lossy().to_string());

        repos.push(DiscoveredRepo {
            path: path_str,
            name,
            branch,
            already_tracked,
        });
    }

    Ok(repos)
}

fn collect_git_dirs(dir: &Path, depth: usize, max_depth: usize, out: &mut Vec<PathBuf>) {
    if depth > max_depth {
        return;
    }
    if dir.join(".git").exists() {
        out.push(dir.to_path_buf());
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(
            name.as_str(),
            ".git" | "node_modules" | "target" | ".next" | "dist" | "build" | ".venv" | "venv"
        ) || name.starts_with('.')
        {
            continue;
        }
        collect_git_dirs(&path, depth + 1, max_depth, out);
    }
}

pub async fn clone_repo(
    runner: &GitRunner,
    url: &str,
    dest_dir: &Path,
    push_url: Option<&str>,
) -> Result<String, AppError> {
    let url = url.trim();
    validate_remote_url(url)?;
    let push_url = push_url.map(str::trim).filter(|url| !url.is_empty());
    let dest_dir = std::path::absolute(dest_dir)?;
    let parent = dest_dir
        .parent()
        .ok_or_else(|| AppError::InvalidInput("Select a repository destination folder.".into()))?;
    let dest_str = dest_dir.to_string_lossy();
    let mut args = vec!["clone"];
    let push_config;
    if let Some(push_url) = push_url {
        validate_remote_url(push_url)?;
        push_config = format!("remote.origin.pushurl={push_url}");
        args.extend(["--origin", "origin", "--config", &push_config]);
    }
    args.extend(["--", url, &dest_str]);
    fs::create_dir_all(parent)?;
    runner.run(parent, None, &args, None).await?;
    let canonical = canonicalize_clean(&dest_dir);
    Ok(canonical.to_string_lossy().to_string())
}

pub async fn init_repo(
    runner: &GitRunner,
    path: &Path,
    default_branch: Option<&str>,
    remote_name: Option<&str>,
    remote_url: Option<&str>,
    pull_remote: bool,
) -> Result<String, AppError> {
    fs::create_dir_all(path)?;
    let branch = default_branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("main");

    if !path.join(".git").exists() {
        let init_res = runner
            .run_allow_codes(path, None, &["init", "-b", branch], None, &[0, 129])
            .await?;
        if init_res.exit_code != 0 {
            runner.run(path, None, &["init"], None).await?;
        }
    }

    let r_name = remote_name.map(str::trim).filter(|s| !s.is_empty());
    let r_url = remote_url.map(str::trim).filter(|s| !s.is_empty());

    if let (Some(name), Some(url)) = (r_name, r_url) {
        let existing = runner
            .run_allow_codes(path, None, &["remote", "get-url", name], None, &[0, 2])
            .await?;
        if existing.exit_code == 0 {
            runner
                .run(path, None, &["remote", "set-url", name, url], None)
                .await?;
        } else {
            runner
                .run(path, None, &["remote", "add", name, url], None)
                .await?;
        }

        if pull_remote {
            let ls_out = runner
                .run_allow_codes(
                    path,
                    None,
                    &["ls-remote", "--symref", "--", url, "HEAD"],
                    None,
                    &[0, 128],
                )
                .await?;
            let target_branch = parse_ls_remote_default_branch(&ls_out.stdout)
                .unwrap_or_else(|| branch.to_string());

            runner.run(path, None, &["fetch", name], None).await?;

            let remote_ref = format!("refs/remotes/{name}/{target_branch}");
            let has_ref = runner
                .run_allow_codes(
                    path,
                    None,
                    &["rev-parse", "--verify", "--quiet", &remote_ref],
                    None,
                    &[0, 1],
                )
                .await?;
            if has_ref.exit_code == 0 {
                let tracking = format!("{name}/{target_branch}");
                runner
                    .run(
                        path,
                        None,
                        &["checkout", "-B", &target_branch, "--track", &tracking],
                        None,
                    )
                    .await?;
            }
        }
    }

    let canonical = canonicalize_clean(path);
    Ok(canonical.to_string_lossy().to_string())
}

pub async fn get_repo_summary(runner: &GitRunner, repo: &TrackedRepo) -> RepoSummary {
    let clean_path = strip_windows_verbatim_prefix(&repo.path);
    let path = Path::new(&clean_path);
    if !path.exists() || !path.is_dir() {
        return RepoSummary {
            id: repo.id.clone(),
            name: repo.name.clone(),
            path: clean_path,
            exists: false,
            branch: "—".to_string(),
            is_detached: false,
            head_oid: None,
            upstream: None,
            ahead: 0,
            behind: 0,
            staged_count: 0,
            unstaged_count: 0,
            untracked_count: 0,
            conflict_count: 0,
            last_commit_message: None,
            last_commit_author: None,
            last_commit_time: None,
            merge_state: "none".to_string(),
            error: Some("Folder not found on disk".to_string()),
        };
    }

    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    let status_res = runner
        .run(
            path,
            meta,
            &["status", "--porcelain=v2", "--branch", "-z"],
            None,
        )
        .await;

    let parsed = match status_res {
        Ok(out) => parse_status_porcelain_v2_z(&out.stdout),
        Err(e) => {
            return RepoSummary {
                id: repo.id.clone(),
                name: repo.name.clone(),
                path: clean_path,
                exists: true,
                branch: "—".to_string(),
                is_detached: false,
                head_oid: None,
                upstream: None,
                ahead: 0,
                behind: 0,
                staged_count: 0,
                unstaged_count: 0,
                untracked_count: 0,
                conflict_count: 0,
                last_commit_message: None,
                last_commit_author: None,
                last_commit_time: None,
                merge_state: "none".to_string(),
                error: Some(e.to_string()),
            };
        }
    };

    let untracked_count = parsed.unstaged.iter().filter(|f| f.is_untracked).count();
    let unstaged_tracked_count = parsed.unstaged.len() - untracked_count;

    let (last_commit_message, last_commit_author, last_commit_time) = if parsed.head_oid.is_some() {
        match runner
            .run_allow_codes(
                path,
                None,
                &["log", "-n", "1", "--format=%s%x1f%an%x1f%at"],
                None,
                &[0, 128],
            )
            .await
        {
            Ok(out) if out.exit_code == 0 => {
                let parts: Vec<&str> = out.stdout.trim().split('\x1f').collect();
                if parts.len() == 3 {
                    (
                        Some(parts[0].to_string()),
                        Some(parts[1].to_string()),
                        parts[2].parse::<i64>().ok(),
                    )
                } else {
                    (None, None, None)
                }
            }
            _ => (None, None, None),
        }
    } else {
        (None, None, None)
    };

    let merge_state = detect_merge_state(path);

    RepoSummary {
        id: repo.id.clone(),
        name: repo.name.clone(),
        path: clean_path,
        exists: true,
        branch: parsed.branch,
        is_detached: parsed.is_detached,
        head_oid: parsed.head_oid,
        upstream: parsed.upstream,
        ahead: parsed.ahead,
        behind: parsed.behind,
        staged_count: parsed.staged.len(),
        unstaged_count: unstaged_tracked_count,
        untracked_count,
        conflict_count: parsed.conflicts.len(),
        last_commit_message,
        last_commit_author,
        last_commit_time,
        merge_state,
        error: None,
    }
}

pub async fn get_working_tree(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<WorkingTreeStatus, AppError> {
    let path = Path::new(&repo.path);
    let out = runner
        .run(
            path,
            Some((&repo.id, &repo.name)),
            &["status", "--porcelain=v2", "--branch", "-z"],
            None,
        )
        .await?;
    let parsed = parse_status_porcelain_v2_z(&out.stdout);
    Ok(WorkingTreeStatus {
        repo_id: repo.id.clone(),
        branch: parsed.branch,
        upstream: parsed.upstream,
        ahead: parsed.ahead,
        behind: parsed.behind,
        merge_state: detect_merge_state(path),
        staged: parsed.staged,
        unstaged: parsed.unstaged,
        conflicts: parsed.conflicts,
    })
}

pub async fn get_file_diff(
    runner: &GitRunner,
    repo: &TrackedRepo,
    file_path: &str,
    staged: bool,
    is_untracked: bool,
) -> Result<DiffResult, AppError> {
    let root = Path::new(&repo.path);
    let full = ensure_safe_relative_path(root, file_path)?;

    if is_untracked {
        if !full.exists() {
            return Ok(DiffResult {
                file_path: file_path.to_string(),
                is_binary: false,
                hunks: vec![],
                raw_header: String::new(),
            });
        }
        let bytes = fs::read(&full)?;
        return Ok(build_untracked_diff(file_path, &bytes));
    }

    let mut args = vec!["diff", "--no-ext-diff", "--unified=3"];
    if staged {
        args.push("--cached");
    }
    args.push("--");
    args.push(file_path);

    let out = runner.run(root, None, &args, None).await?;
    Ok(parse_unified_diff(&out.stdout, file_path))
}

pub async fn stage_files(
    runner: &GitRunner,
    repo: &TrackedRepo,
    paths: &[String],
) -> Result<(), AppError> {
    if paths.is_empty() {
        return Ok(());
    }
    let root = Path::new(&repo.path);
    let mut args: Vec<&str> = vec!["add", "--"];
    for p in paths {
        ensure_safe_relative_path(root, p)?;
        args.push(p.as_str());
    }
    runner
        .run(root, Some((&repo.id, &repo.name)), &args, None)
        .await?;
    Ok(())
}

pub async fn stage_all(runner: &GitRunner, repo: &TrackedRepo) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["add", "-A"],
            None,
        )
        .await?;
    Ok(())
}

pub async fn unstage_files(
    runner: &GitRunner,
    repo: &TrackedRepo,
    paths: &[String],
) -> Result<(), AppError> {
    if paths.is_empty() {
        return Ok(());
    }
    let root = Path::new(&repo.path);
    for p in paths {
        ensure_safe_relative_path(root, p)?;
    }

    // Use `git reset -q HEAD --` when HEAD exists, otherwise `git rm --cached --`.
    let has_head = runner
        .run_allow_codes(
            root,
            None,
            &["rev-parse", "--verify", "HEAD"],
            None,
            &[0, 128],
        )
        .await?
        .exit_code
        == 0;

    let mut args: Vec<&str> = if has_head {
        vec!["reset", "-q", "HEAD", "--"]
    } else {
        vec!["rm", "--cached", "-f", "--"]
    };
    for p in paths {
        args.push(p.as_str());
    }
    runner
        .run(root, Some((&repo.id, &repo.name)), &args, None)
        .await?;
    Ok(())
}

pub async fn unstage_all(runner: &GitRunner, repo: &TrackedRepo) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    let has_head = runner
        .run_allow_codes(
            root,
            None,
            &["rev-parse", "--verify", "HEAD"],
            None,
            &[0, 128],
        )
        .await?
        .exit_code
        == 0;
    if has_head {
        runner
            .run(
                root,
                Some((&repo.id, &repo.name)),
                &["reset", "-q", "HEAD"],
                None,
            )
            .await?;
    } else {
        runner
            .run(
                root,
                Some((&repo.id, &repo.name)),
                &["rm", "--cached", "-r", "-f", "."],
                None,
            )
            .await?;
    }
    Ok(())
}

pub async fn discard_files(
    runner: &GitRunner,
    repo: &TrackedRepo,
    paths: &[String],
    is_untracked: bool,
) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    if is_untracked {
        for p in paths {
            let full = ensure_safe_relative_path(root, p)?;
            if full.is_dir() {
                fs::remove_dir_all(&full)?;
            } else if full.exists() {
                fs::remove_file(&full)?;
            }
        }
        return Ok(());
    }

    if paths.is_empty() {
        return Ok(());
    }
    let mut args = vec!["checkout", "--"];
    for p in paths {
        ensure_safe_relative_path(root, p)?;
        args.push(p.as_str());
    }
    runner
        .run(root, Some((&repo.id, &repo.name)), &args, None)
        .await?;
    Ok(())
}

pub async fn apply_hunk_action(
    runner: &GitRunner,
    repo: &TrackedRepo,
    file_path: &str,
    hunk_index: usize,
    mode: &str,
) -> Result<(), AppError> {
    let staged = mode == "unstage";
    let diff = get_file_diff(runner, repo, file_path, staged, false).await?;
    let patch = build_single_hunk_patch(&diff, hunk_index)
        .ok_or_else(|| AppError::InvalidInput(format!("Hunk {hunk_index} not found")))?;

    let args: Vec<&str> = match mode {
        "stage" => vec!["apply", "--cached", "--whitespace=nowarn", "-"],
        "unstage" => vec!["apply", "--cached", "--reverse", "--whitespace=nowarn", "-"],
        "discard" => vec!["apply", "--reverse", "--whitespace=nowarn", "-"],
        other => {
            return Err(AppError::InvalidInput(format!(
                "Invalid hunk action: {other}"
            )))
        }
    };

    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &args,
            Some(patch.as_bytes()),
        )
        .await?;
    Ok(())
}

pub fn append_gitignore(repo: &TrackedRepo, pattern: &str) -> Result<(), AppError> {
    let trimmed = pattern.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "Ignore pattern cannot be empty".to_string(),
        ));
    }
    let path = Path::new(&repo.path).join(".gitignore");
    let existing = fs::read_to_string(&path).unwrap_or_default();
    if existing.lines().any(|l| l.trim() == trimmed) {
        return Ok(());
    }
    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    if !existing.is_empty() && !existing.ends_with('\n') {
        writeln!(file)?;
    }
    writeln!(file, "{trimmed}")?;
    Ok(())
}

pub async fn commit_changes(
    runner: &GitRunner,
    repo: &TrackedRepo,
    message: &str,
    amend: bool,
) -> Result<String, AppError> {
    let msg = message.trim();
    if msg.is_empty() {
        return Err(AppError::InvalidInput(
            "Commit message cannot be empty".to_string(),
        ));
    }
    let mut args = vec!["commit"];
    if amend {
        args.push("--amend");
    }
    args.push("-m");
    args.push(msg);
    let out = runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &args,
            None,
        )
        .await?;
    Ok(out.stdout.trim().to_string())
}

pub async fn get_last_commit_message(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<String, AppError> {
    let out = runner
        .run_allow_codes(
            Path::new(&repo.path),
            None,
            &["log", "-n", "1", "--format=%B"],
            None,
            &[0, 128],
        )
        .await?;
    if out.exit_code != 0 {
        return Ok(String::new());
    }
    Ok(out.stdout.trim().to_string())
}

pub async fn resolve_conflict(
    runner: &GitRunner,
    repo: &TrackedRepo,
    file_path: &str,
    strategy: &str,
) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    ensure_safe_relative_path(root, file_path)?;
    let meta = Some((repo.id.as_str(), repo.name.as_str()));

    match strategy {
        "ours" => {
            runner
                .run(root, meta, &["checkout", "--ours", "--", file_path], None)
                .await?;
            runner
                .run(root, meta, &["add", "--", file_path], None)
                .await?;
        }
        "theirs" => {
            runner
                .run(root, meta, &["checkout", "--theirs", "--", file_path], None)
                .await?;
            runner
                .run(root, meta, &["add", "--", file_path], None)
                .await?;
        }
        "mark_resolved" => {
            runner
                .run(root, meta, &["add", "--", file_path], None)
                .await?;
        }
        other => {
            return Err(AppError::InvalidInput(format!(
                "Invalid conflict resolution strategy: {other}"
            )));
        }
    }
    Ok(())
}

pub async fn continue_operation(runner: &GitRunner, repo: &TrackedRepo) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    let state = detect_merge_state(root);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    match state.as_str() {
        "merge" => {
            runner
                .run(root, meta, &["commit", "--no-edit"], None)
                .await?;
        }
        "rebase" => {
            runner
                .run(
                    root,
                    meta,
                    &["-c", "core.editor=true", "rebase", "--continue"],
                    None,
                )
                .await?;
        }
        "cherry-pick" => {
            runner
                .run(
                    root,
                    meta,
                    &["-c", "core.editor=true", "cherry-pick", "--continue"],
                    None,
                )
                .await?;
        }
        "revert" => {
            runner
                .run(
                    root,
                    meta,
                    &["-c", "core.editor=true", "revert", "--continue"],
                    None,
                )
                .await?;
        }
        _ => {
            return Err(AppError::InvalidInput(
                "No merge, rebase, cherry-pick, or revert in progress".to_string(),
            ));
        }
    }
    Ok(())
}

pub async fn abort_operation(runner: &GitRunner, repo: &TrackedRepo) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    let state = detect_merge_state(root);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    match state.as_str() {
        "merge" => {
            runner.run(root, meta, &["merge", "--abort"], None).await?;
        }
        "rebase" => {
            runner.run(root, meta, &["rebase", "--abort"], None).await?;
        }
        "cherry-pick" => {
            runner
                .run(root, meta, &["cherry-pick", "--abort"], None)
                .await?;
        }
        "revert" => {
            runner.run(root, meta, &["revert", "--abort"], None).await?;
        }
        _ => {
            return Err(AppError::InvalidInput(
                "No merge, rebase, cherry-pick, or revert in progress".to_string(),
            ));
        }
    }
    Ok(())
}

fn remote_url_rows(output: &str) -> impl Iterator<Item = (&str, &str, bool)> {
    output.lines().filter_map(|line| {
        let (name, value) = line.split_once('\t')?;
        if let Some(url) = value.strip_suffix(" (fetch)") {
            Some((name, url, true))
        } else {
            value.strip_suffix(" (push)").map(|url| (name, url, false))
        }
    })
}

pub async fn fetch_repo_in_background(
    runner: &GitRunner,
    repo: &TrackedRepo,
    include_ssh: bool,
) -> Result<bool, AppError> {
    if include_ssh {
        fetch_repo(runner, repo).await?;
        return Ok(true);
    }

    let root = Path::new(&repo.path);
    let output = runner
        .run_silent(root, &["remote", "-v"], None, &[0])
        .await?;
    let mut skipped = Vec::new();
    let mut has_eligible_fetch = false;
    for (name, url, is_fetch) in remote_url_rows(&output.stdout) {
        if is_fetch {
            if parse_remote_endpoint(url).transport == "ssh" {
                skipped.push(format!("remote.{name}.skipDefaultUpdate=true"));
            } else {
                has_eligible_fetch = true;
            }
        }
    }
    if !has_eligible_fetch {
        return Ok(false);
    }

    // Let Git keep applying its own fetch-all exclusions and tag/refspec settings.
    let mut args = Vec::new();
    for config in &skipped {
        args.extend(["-c", config.as_str()]);
    }
    args.extend(["fetch", "--all", "--prune", "--tags"]);
    runner
        .run(root, Some((&repo.id, &repo.name)), &args, None)
        .await?;
    Ok(true)
}

pub async fn fetch_repo(runner: &GitRunner, repo: &TrackedRepo) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["fetch", "--all", "--prune", "--tags"],
            None,
        )
        .await?;
    Ok(())
}

pub async fn pull_repo(
    runner: &GitRunner,
    repo: &TrackedRepo,
    rebase: bool,
) -> Result<String, AppError> {
    let args = if rebase {
        vec!["pull", "--rebase"]
    } else {
        vec!["pull"]
    };
    let out = runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &args,
            None,
        )
        .await?;
    Ok(out.stdout.trim().to_string())
}

pub async fn push_repo(
    runner: &GitRunner,
    repo: &TrackedRepo,
    set_upstream: bool,
    force_with_lease: bool,
) -> Result<String, AppError> {
    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    let mut args = vec!["push"];
    let owned_branch: String;
    if set_upstream {
        let br = runner
            .run(root, None, &["symbolic-ref", "--short", "HEAD"], None)
            .await?;
        owned_branch = br.stdout.trim().to_string();
        args.push("--set-upstream");
        args.push("origin");
        args.push(&owned_branch);
    } else if force_with_lease {
        args.push("--force-with-lease");
    }
    let out = runner.run(root, meta, &args, None).await?;
    let combined = if out.stdout.trim().is_empty() {
        out.stderr.trim().to_string()
    } else {
        out.stdout.trim().to_string()
    };
    Ok(combined)
}

pub async fn list_remotes(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<Vec<RemoteInfo>, AppError> {
    let root = Path::new(&repo.path);
    let out = runner
        .run_silent(root, &["remote", "-v"], None, &[0])
        .await?;
    let mut map: HashMap<String, RemoteInfo> = HashMap::new();
    for (name, url, is_fetch) in remote_url_rows(&out.stdout) {
        let entry = map.entry(name.to_string()).or_insert_with(|| RemoteInfo {
            name: name.to_string(),
            fetch_url: String::new(),
            push_url: String::new(),
            explicit_push_urls: Vec::new(),
            web_url: None,
        });
        if is_fetch && entry.fetch_url.is_empty() {
            entry.fetch_url = url.to_string();
            entry.web_url = remote_url_to_web_url(url);
        } else if !is_fetch && entry.push_url.is_empty() {
            entry.push_url = url.to_string();
        }
    }
    let push_config = runner
        .run_silent(
            root,
            &["config", "--null", "--get-regexp", r"^remote\..*\.pushurl$"],
            None,
            &[0, 1],
        )
        .await?;
    for (key, value) in push_config
        .stdout
        .split('\0')
        .filter_map(|entry| entry.split_once('\n'))
    {
        if let Some(remote) = key
            .strip_prefix("remote.")
            .and_then(|name| name.strip_suffix(".pushurl"))
            .and_then(|name| map.get_mut(name))
        {
            remote.explicit_push_urls.push(value.to_string());
        }
    }
    let mut remotes: Vec<RemoteInfo> = map.into_values().collect();
    remotes.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(remotes)
}

fn validate_remote_url(url: &str) -> Result<(), AppError> {
    if url.trim().is_empty() || url.chars().any(|c| c.is_control()) {
        return Err(AppError::InvalidInput(
            "Enter a non-empty remote URL on one line.".into(),
        ));
    }
    Ok(())
}

async fn configured_push_urls(
    runner: &GitRunner,
    root: &Path,
    key: &str,
    local_only: bool,
) -> Result<Vec<String>, AppError> {
    let mut args = vec!["config"];
    if local_only {
        args.extend(["--local", "--no-includes"]);
    }
    args.extend(["--null", "--get-all", key]);
    let result = runner.run_silent(root, &args, None, &[0, 1]).await?;
    Ok(result
        .stdout
        .split_terminator('\0')
        .map(str::to_owned)
        .collect())
}

async fn write_push_url(
    runner: &GitRunner,
    root: &Path,
    key: &str,
    value: &str,
) -> Result<(), AppError> {
    if value.is_empty() {
        runner
            .run_silent(root, &["config", "--local", "--unset-all", key], None, &[0])
            .await?;
    } else {
        runner
            .run_silent(
                root,
                &["config", "--local", "--replace-all", key, value],
                None,
                &[0],
            )
            .await?;
    }
    Ok(())
}

pub async fn add_remote(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    url: &str,
    push_url: Option<&str>,
) -> Result<(), AppError> {
    let name = name.trim();
    let url = url.trim();
    let push_url = push_url.map(str::trim).filter(|url| !url.is_empty());
    validate_remote_url(url)?;
    if let Some(push_url) = push_url {
        validate_remote_url(push_url)?;
    }

    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    runner
        .run(root, meta, &["remote", "add", "--", name, url], None)
        .await?;
    if let Some(push_url) = push_url {
        if let Err(error) =
            write_push_url(runner, root, &format!("remote.{name}.pushurl"), push_url).await
        {
            if runner
                .run(root, meta, &["remote", "remove", "--", name], None)
                .await
                .is_err()
            {
                return Err(AppError::Git("Could not save the Push URL or remove the partially added remote. Review the remote settings and try again.".into()));
            }
            return Err(error);
        }
    }
    Ok(())
}

pub async fn set_remote_urls(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    fetch_url: Option<&str>,
    push_url: Option<&str>,
) -> Result<(), AppError> {
    let fetch_url = fetch_url.map(str::trim);
    if let Some(url) = fetch_url {
        validate_remote_url(url)?;
    }
    let push_url = push_url.map(str::trim);
    if let Some(url) = push_url.filter(|url| !url.is_empty()) {
        validate_remote_url(url)?;
    }

    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    runner
        .run_silent(root, &["remote", "get-url", "--", name], None, &[0])
        .await?;
    let key = format!("remote.{name}.pushurl");
    let mut previous_push = None;
    if let Some(url) = push_url {
        let existing = configured_push_urls(runner, root, &key, false).await?;
        if existing.len() > 1 || existing != configured_push_urls(runner, root, &key, true).await? {
            return Err(AppError::InvalidInput(
                "This remote has multiple Push URLs or gets them from another Git config. Edit those URLs in Git.".into(),
            ));
        }
        let old_url = existing.first().map_or("", String::as_str);
        if url != old_url {
            write_push_url(runner, root, &key, url).await?;
            previous_push = Some(old_url.to_string());
        }
    }
    if let Some(url) = fetch_url {
        if let Err(error) = runner
            .run(root, meta, &["remote", "set-url", "--", name, url], None)
            .await
        {
            if let Some(previous) = previous_push {
                if write_push_url(runner, root, &key, &previous).await.is_err() {
                    return Err(AppError::Git("Could not save the Fetch URL or restore the previous Push URL. Review the remote settings and try again.".into()));
                }
            }
            return Err(error);
        }
    }
    Ok(())
}

fn is_https_probe_url(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
    })
}

pub async fn test_https_fetch_url(
    runner: GitRunner,
    repo: &TrackedRepo,
    url: &str,
) -> Result<(), AppError> {
    let url = url.trim();
    if !is_https_probe_url(url) {
        return Err(AppError::InvalidInput(
            "Enter an HTTPS clone URL without embedded credentials or query parameters.".into(),
        ));
    }
    let root = Path::new(&repo.path);
    let runner = runner
        .with_non_interactive_credentials()
        .with_network_timeout(Duration::from_secs(20));
    let resolved = runner
        .run_silent(root, &["ls-remote", "--get-url", "--", url], None, &[0])
        .await
        .map_err(|_| AppError::Git("Could not resolve the Fetch URL.".into()))?;
    if !is_https_probe_url(resolved.stdout.trim()) {
        return Err(AppError::InvalidInput("Git rewrites this URL to a non-HTTPS URL or adds embedded credentials. Review your Git URL rewrite settings.".into()));
    }
    runner.run_silent(root, &["ls-remote", "--", url, "HEAD"], None, &[0]).await
        .map_err(|_| AppError::Git("HTTPS read failed. Check the clone URL, network and Git credential helper. Private repositories need HTTPS read access.".into()))?;
    Ok(())
}

pub async fn remove_remote(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["remote", "remove", name],
            None,
        )
        .await?;
    Ok(())
}

pub async fn list_branches(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<Vec<BranchInfo>, AppError> {
    let fmt = "%(HEAD)%1f%(refname:lstrip=2)%1f%(refname)%1f%(upstream:short)%1f%(upstream:track)%1f%(objectname:short)%1f%(contents:subject)%1f%(committerdate:unix)%1f%(symref)";
    let out = runner
        .run(
            Path::new(&repo.path),
            None,
            &[
                "for-each-ref",
                &format!("--format={fmt}"),
                "refs/heads",
                "refs/remotes",
            ],
            None,
        )
        .await?;

    let mut branches = Vec::new();
    for line in out.stdout.lines() {
        if line.is_empty() {
            continue;
        }
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 9 {
            continue;
        }
        let is_current = parts[0].trim() == "*";
        let short_name = parts[1].to_string();
        let full_ref = parts[2];
        let is_remote = full_ref.starts_with("refs/remotes/");
        if is_remote && !parts[8].is_empty() {
            continue;
        }
        let remote_name = if is_remote {
            short_name.split('/').next().map(|s| s.to_string())
        } else {
            None
        };
        let upstream = if parts[3].is_empty() {
            None
        } else {
            Some(parts[3].to_string())
        };
        let (ahead, behind) = parse_track_counts(parts[4]);

        branches.push(BranchInfo {
            name: short_name,
            is_current,
            is_remote,
            remote_name,
            upstream,
            ahead,
            behind,
            last_commit_sha: parts[5].to_string(),
            last_commit_subject: parts[6].to_string(),
            last_commit_time: parts[7].parse().unwrap_or(0),
        });
    }

    branches.sort_by(|a, b| {
        b.is_current
            .cmp(&a.is_current)
            .then_with(|| a.is_remote.cmp(&b.is_remote))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(branches)
}

fn parse_track_counts(track: &str) -> (u32, u32) {
    let mut ahead = 0u32;
    let mut behind = 0u32;
    let clean = track.trim().trim_matches(|c| c == '[' || c == ']');
    for part in clean.split(',') {
        let p = part.trim();
        if let Some(rest) = p.strip_prefix("ahead ") {
            ahead = rest.trim().parse().unwrap_or(0);
        } else if let Some(rest) = p.strip_prefix("behind ") {
            behind = rest.trim().parse().unwrap_or(0);
        }
    }
    (ahead, behind)
}

pub async fn checkout_branch(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    track_remote: Option<&str>,
) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    if let Some(remote_ref) = track_remote {
        runner
            .run(
                root,
                meta,
                &["checkout", "-b", name, "--track", remote_ref],
                None,
            )
            .await?;
    } else {
        runner.run(root, meta, &["checkout", name], None).await?;
    }
    Ok(())
}

pub async fn create_branch(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    start_point: Option<&str>,
    checkout: bool,
) -> Result<(), AppError> {
    let name = name.trim();
    if name.is_empty() || name.starts_with('-') || name == "HEAD" {
        return Err(AppError::InvalidInput("Enter a valid branch name.".into()));
    }
    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    let reference = format!("refs/heads/{name}");
    runner
        .run_silent(root, &["check-ref-format", &reference], None, &[0])
        .await?;
    let mut args = if checkout {
        vec!["checkout", "-b", name]
    } else {
        vec!["branch", name]
    };
    if let Some(sp) = start_point.map(str::trim).filter(|s| !s.is_empty()) {
        if sp.starts_with('-') || sp.chars().any(|c| c.is_control()) {
            return Err(AppError::InvalidInput(
                "Choose a valid starting branch or commit.".into(),
            ));
        }
        args.push(sp);
    }
    runner.run(root, meta, &args, None).await?;
    Ok(())
}

pub async fn delete_branch(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    force: bool,
    is_remote: bool,
    remote_name: Option<&str>,
) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    if is_remote {
        let remote = remote_name.ok_or_else(|| {
            AppError::InvalidInput("Select a remote before deleting a remote branch.".into())
        })?;
        let branch = name.strip_prefix(&format!("{remote}/")).ok_or_else(|| {
            AppError::InvalidInput("The branch does not belong to the selected remote.".into())
        })?;
        let branch_ref = format!("refs/heads/{branch}");
        runner
            .run(root, meta, &["check-ref-format", &branch_ref], None)
            .await?;

        let tracking_ref = format!("refs/remotes/{name}");
        let refspecs = runner
            .run_allow_codes(
                root,
                meta,
                &["config", "--get-all", &format!("remote.{remote}.fetch")],
                None,
                &[0, 1],
            )
            .await?;
        let sources: std::collections::HashSet<_> = refspecs
            .stdout
            .lines()
            .filter_map(|refspec| {
                let (source, destination) = refspec.trim_start_matches('+').split_once(':')?;
                if destination == tracking_ref {
                    return Some(source.to_owned());
                }
                let (before, after) = destination.split_once('*')?;
                let matched = tracking_ref.strip_prefix(before)?.strip_suffix(after)?;
                Some(source.replace('*', matched))
            })
            .collect();
        if sources.len() != 1 || !sources.contains(&branch_ref) {
            return Err(AppError::InvalidInput(format!(
                "The fetch configuration does not map '{name}' uniquely to '{branch_ref}'."
            )));
        }

        // A remote can have separate fetch and push URLs, or more than one push URL.
        // Inspect the HEAD of every repository the push will affect.
        let push_urls = runner
            .run_silent(
                root,
                &["remote", "get-url", "--push", "--all", "--", remote],
                None,
                &[0],
            )
            .await?;
        let urls = push_urls.stdout.trim_end();
        if urls.is_empty() {
            return Err(AppError::InvalidInput(format!(
                "Remote '{remote}' has no push URL."
            )));
        }
        for url in urls.lines() {
            let head = runner
                .run_silent(root, &["ls-remote", "--symref", "--", url, "HEAD"], None, &[0])
                .await
                .map_err(|error| match error {
                    AppError::Git(message) if message.starts_with("Cancelled:") => {
                        AppError::Git(format!("Cancelled: default branch check on remote '{remote}'"))
                    }
                    _ => AppError::Git(format!(
                        "Could not check the default branch on remote '{remote}'. Check the remote connection and permissions."
                    )),
                })?;
            if parse_ls_remote_default_branch(&head.stdout).as_deref() == Some(branch) {
                return Err(AppError::InvalidInput(format!(
                    "Cannot delete '{name}' because it is the default branch on a push destination."
                )));
            }
        }
        runner
            .run(
                root,
                meta,
                &["push", "--delete", "--", remote, &branch_ref],
                None,
            )
            .await?;
    } else {
        let flag = if force { "-D" } else { "-d" };
        runner
            .run(root, meta, &["branch", flag, "--", name], None)
            .await?;
    }
    Ok(())
}

pub async fn rename_branch(
    runner: &GitRunner,
    repo: &TrackedRepo,
    old_name: &str,
    new_name: &str,
) -> Result<(), AppError> {
    let new_name = new_name.trim();
    if new_name.is_empty() || new_name.starts_with('-') {
        return Err(AppError::InvalidInput(
            "Enter a branch name that does not start with a dash.".to_string(),
        ));
    }
    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    if runner
        .run_allow_codes(
            root,
            meta,
            &["check-ref-format", &format!("refs/heads/{new_name}")],
            None,
            &[0, 1],
        )
        .await?
        .exit_code
        != 0
    {
        return Err(AppError::InvalidInput(
            "Git does not allow that branch name.".into(),
        ));
    }
    runner
        .run(
            root,
            meta,
            &["branch", "-m", "--", old_name, new_name],
            None,
        )
        .await?;
    Ok(())
}

pub async fn merge_branch(
    runner: &GitRunner,
    repo: &TrackedRepo,
    source: &str,
    expected_target: &str,
) -> Result<String, AppError> {
    let root = Path::new(&repo.path);
    let head = runner
        .run_allow_codes(
            root,
            None,
            &["symbolic-ref", "--quiet", "HEAD"],
            None,
            &[0, 1],
        )
        .await?;
    if head.stdout.trim() != format!("refs/heads/{expected_target}") {
        return Err(AppError::InvalidInput(
            "The checked-out branch changed. Refresh the branch list and try again.".into(),
        ));
    }
    let out = runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["merge", "--no-edit", "--", source],
            None,
        )
        .await?;
    Ok(out.stdout.trim().to_string())
}

pub async fn rebase_branch(
    runner: &GitRunner,
    repo: &TrackedRepo,
    onto: &str,
) -> Result<String, AppError> {
    let out = runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["rebase", onto],
            None,
        )
        .await?;
    Ok(out.stdout.trim().to_string())
}

pub async fn list_tags(runner: &GitRunner, repo: &TrackedRepo) -> Result<Vec<TagInfo>, AppError> {
    let fmt = "%(refname:short)%1f%(objecttype)%1f%(objectname:short)%1f%(*objectname:short)%1f%(contents:subject)%1f%(creatordate:unix)";
    let out = runner
        .run(
            Path::new(&repo.path),
            None,
            &[
                "for-each-ref",
                "--sort=-creatordate",
                &format!("--format={fmt}"),
                "refs/tags",
            ],
            None,
        )
        .await?;

    let mut tags = Vec::new();
    for line in out.stdout.lines() {
        if line.is_empty() {
            continue;
        }
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 6 {
            continue;
        }
        let is_annotated = parts[1] == "tag";
        let target_sha = if is_annotated && !parts[3].is_empty() {
            parts[3].to_string()
        } else {
            parts[2].to_string()
        };
        tags.push(TagInfo {
            name: parts[0].to_string(),
            target_sha,
            message: parts[4].to_string(),
            timestamp: parts[5].parse().unwrap_or(0),
            is_annotated,
        });
    }
    Ok(tags)
}

pub async fn create_tag(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    target: Option<&str>,
    message: Option<&str>,
) -> Result<(), AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput(
            "Tag name cannot be empty".to_string(),
        ));
    }
    let mut args = vec!["tag"];
    let msg = message.map(str::trim).unwrap_or("");
    if !msg.is_empty() {
        args.push("-a");
        args.push(name);
        args.push("-m");
        args.push(msg);
    } else {
        args.push(name);
    }
    if let Some(t) = target.map(str::trim).filter(|s| !s.is_empty()) {
        args.push(t);
    }
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &args,
            None,
        )
        .await?;
    Ok(())
}

pub async fn delete_tag(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    delete_remote: bool,
) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    runner.run(root, meta, &["tag", "-d", name], None).await?;
    if delete_remote {
        let _ = runner
            .run(root, meta, &["push", "origin", "--delete", name], None)
            .await;
    }
    Ok(())
}

pub async fn push_tag(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    remote: &str,
) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["push", remote, name],
            None,
        )
        .await?;
    Ok(())
}

async fn load_refs_map(runner: &GitRunner, root: &Path) -> HashMap<String, Vec<RefBadge>> {
    let mut map: HashMap<String, Vec<RefBadge>> = HashMap::new();

    if let Ok(head_out) = runner
        .run_allow_codes(root, None, &["rev-parse", "HEAD"], None, &[0, 128])
        .await
    {
        if head_out.exit_code == 0 {
            let head_sha = head_out.stdout.trim().to_string();
            let head_branch = runner
                .run_allow_codes(
                    root,
                    None,
                    &["symbolic-ref", "--short", "HEAD"],
                    None,
                    &[0, 128],
                )
                .await
                .ok()
                .and_then(|o| {
                    if o.exit_code == 0 {
                        Some(o.stdout.trim().to_string())
                    } else {
                        None
                    }
                });
            let label = match head_branch {
                Some(b) => format!("HEAD -> {b}"),
                None => "HEAD".to_string(),
            };
            map.entry(head_sha).or_default().push(RefBadge {
                name: label,
                kind: "head".to_string(),
            });
        }
    }

    if let Ok(out) = runner
        .run_allow_codes(root, None, &["show-ref", "--dereference"], None, &[0, 1])
        .await
    {
        let mut peeled_tags: HashSet<String> = HashSet::new();
        let lines: Vec<&str> = out.stdout.lines().collect();
        for line in &lines {
            if let Some((_, r)) = line.split_once(' ') {
                if r.starts_with("refs/tags/") && r.ends_with("^{}") {
                    peeled_tags.insert(r.trim_end_matches("^{}").to_string());
                }
            }
        }
        for line in lines {
            let Some((sha, refname)) = line.split_once(' ') else {
                continue;
            };
            if let Some(name) = refname.strip_prefix("refs/heads/") {
                map.entry(sha.to_string()).or_default().push(RefBadge {
                    name: name.to_string(),
                    kind: "local".to_string(),
                });
            } else if let Some(name) = refname.strip_prefix("refs/remotes/") {
                if !name.ends_with("/HEAD") {
                    map.entry(sha.to_string()).or_default().push(RefBadge {
                        name: name.to_string(),
                        kind: "remote".to_string(),
                    });
                }
            } else if let Some(name) = refname.strip_prefix("refs/tags/") {
                if let Some(tag_name) = name.strip_suffix("^{}") {
                    map.entry(sha.to_string()).or_default().push(RefBadge {
                        name: tag_name.to_string(),
                        kind: "tag".to_string(),
                    });
                } else if !peeled_tags.contains(refname) {
                    map.entry(sha.to_string()).or_default().push(RefBadge {
                        name: name.to_string(),
                        kind: "tag".to_string(),
                    });
                }
            }
        }
    }

    map
}

pub async fn get_commit_graph(
    runner: &GitRunner,
    repo: &TrackedRepo,
    limit: usize,
    skip: usize,
    branch_filter: Option<&str>,
    search: Option<&str>,
) -> Result<Vec<CommitEntry>, AppError> {
    let root = Path::new(&repo.path);
    let refs_map = load_refs_map(runner, root).await;
    let limit_str = limit.to_string();
    let skip_str = skip.to_string();
    let mut args = vec!["log", "--date-order"];
    if let Some(b) = branch_filter
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "__all__")
    {
        args.push(b);
    } else {
        args.push("--all");
    }
    let grep_owned: String;
    if let Some(q) = search.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("-i");
        grep_owned = format!("--grep={q}");
        args.push(&grep_owned);
    }
    args.push("-n");
    args.push(&limit_str);
    args.push("--skip");
    args.push(&skip_str);
    args.push("--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s");

    let out = runner
        .run_allow_codes(root, None, &args, None, &[0, 128])
        .await?;
    if out.exit_code != 0 {
        return Ok(vec![]);
    }
    Ok(parse_commit_log(&out.stdout, &refs_map))
}

pub async fn get_commit_detail(
    runner: &GitRunner,
    repo: &TrackedRepo,
    sha: &str,
) -> Result<CommitDetail, AppError> {
    let root = Path::new(&repo.path);
    let refs_map = load_refs_map(runner, root).await;
    let header_out = runner
        .run(
            root,
            None,
            &[
                "show",
                "--no-patch",
                "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%b",
                sha,
            ],
            None,
        )
        .await?;
    let fields: Vec<&str> = header_out.stdout.splitn(7, '\x1f').collect();
    if fields.len() < 7 {
        return Err(AppError::Git("Failed to parse commit details".to_string()));
    }
    let full_sha = fields[0].trim().to_string();
    let parents = if fields[1].trim().is_empty() {
        Vec::new()
    } else {
        fields[1]
            .split_whitespace()
            .map(|s| s.to_string())
            .collect()
    };

    // File statuses
    let status_out = runner
        .run(
            root,
            None,
            &[
                "diff-tree",
                "--no-commit-id",
                "--name-status",
                "-r",
                "--root",
                sha,
            ],
            None,
        )
        .await?;
    let mut status_by_path: HashMap<String, String> = HashMap::new();
    for line in status_out.stdout.lines() {
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() >= 2 {
            let st = cols[0].chars().next().unwrap_or('M').to_string();
            let path = cols.last().copied().unwrap_or("").to_string();
            status_by_path.insert(path, st);
        }
    }

    // Numstat
    let numstat_out = runner
        .run(
            root,
            None,
            &[
                "diff-tree",
                "--no-commit-id",
                "--numstat",
                "-r",
                "--root",
                sha,
            ],
            None,
        )
        .await?;
    let mut files = Vec::new();
    for line in numstat_out.stdout.lines() {
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 3 {
            continue;
        }
        let additions = cols[0].parse().unwrap_or(0);
        let deletions = cols[1].parse().unwrap_or(0);
        let path = cols[2].to_string();
        let status = status_by_path
            .remove(&path)
            .unwrap_or_else(|| "M".to_string());
        files.push(CommitFileStat {
            path,
            status,
            additions,
            deletions,
        });
    }

    Ok(CommitDetail {
        short_sha: full_sha.chars().take(7).collect(),
        refs: refs_map.get(&full_sha).cloned().unwrap_or_default(),
        sha: full_sha,
        parents,
        author_name: fields[2].to_string(),
        author_email: fields[3].to_string(),
        timestamp: fields[4].trim().parse().unwrap_or(0),
        subject: fields[5].to_string(),
        body: fields[6].trim().to_string(),
        files,
    })
}

pub async fn get_commit_file_diff(
    runner: &GitRunner,
    repo: &TrackedRepo,
    sha: &str,
    file_path: &str,
) -> Result<DiffResult, AppError> {
    let out = runner
        .run(
            Path::new(&repo.path),
            None,
            &[
                "show",
                "--no-ext-diff",
                "--format=",
                "--unified=3",
                sha,
                "--",
                file_path,
            ],
            None,
        )
        .await?;
    Ok(parse_unified_diff(&out.stdout, file_path))
}

pub async fn cherry_pick(
    runner: &GitRunner,
    repo: &TrackedRepo,
    sha: &str,
) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["cherry-pick", sha],
            None,
        )
        .await?;
    Ok(())
}

pub async fn revert_commit(
    runner: &GitRunner,
    repo: &TrackedRepo,
    sha: &str,
) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["revert", "--no-edit", sha],
            None,
        )
        .await?;
    Ok(())
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoLastCommit {
    pub branch: String,
    pub head: String,
    pub target: String,
    pub subject: String,
    pub published: bool,
}

pub async fn undo_last_commit_info(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<UndoLastCommit, AppError> {
    let root = Path::new(&repo.path);
    let branch = runner
        .run_silent(root, &["symbolic-ref", "--quiet", "HEAD"], None, &[0, 1])
        .await?;
    if branch.exit_code != 0 {
        return Err(AppError::InvalidInput(
            "Check out a branch before undoing a commit.".into(),
        ));
    }
    let head = runner
        .run_silent(
            root,
            &["rev-parse", "--verify", "--quiet", "HEAD"],
            None,
            &[0, 1],
        )
        .await?;
    if head.exit_code != 0 {
        return Err(AppError::InvalidInput(
            "This branch has no commits to undo.".into(),
        ));
    }
    let parent = runner
        .run_silent(
            root,
            &["rev-parse", "--verify", "--quiet", "HEAD^1"],
            None,
            &[0, 1],
        )
        .await?;
    if parent.exit_code != 0 {
        return Err(AppError::InvalidInput(
            "This commit has no available parent. The initial commit cannot be undone.".into(),
        ));
    }
    let head = head.stdout.trim();
    let target = parent.stdout.trim();
    let subject = runner
        .run_silent(
            root,
            &["show", "-s", "--format=%s", target, "--"],
            None,
            &[0],
        )
        .await?;
    let remotes = runner
        .run_silent(
            root,
            &[
                "for-each-ref",
                "--count=1",
                "--format=%(refname)",
                "--contains",
                head,
                "refs/remotes/",
            ],
            None,
            &[0],
        )
        .await?;
    Ok(UndoLastCommit {
        branch: branch
            .stdout
            .trim_end()
            .strip_prefix("refs/heads/")
            .ok_or_else(|| {
                AppError::InvalidInput("Check out a local branch before undoing a commit.".into())
            })?
            .to_owned(),
        head: head.to_owned(),
        target: target.to_owned(),
        subject: subject.stdout.trim_end().to_owned(),
        published: !remotes.stdout.trim().is_empty(),
    })
}

pub async fn undo_last_commit(
    runner: &GitRunner,
    repo: &TrackedRepo,
    branch: &str,
    head: &str,
    target: &str,
) -> Result<(), AppError> {
    let current = undo_last_commit_info(runner, repo).await?;
    if current.branch != branch || current.head != head || current.target != target {
        return Err(AppError::InvalidInput(
            "The checked-out branch or commit changed. Open Undo Last Commit again.".into(),
        ));
    }
    reset_to_commit(runner, repo, "HEAD^1", "soft").await
}

pub async fn reset_to_commit(
    runner: &GitRunner,
    repo: &TrackedRepo,
    sha: &str,
    mode: &str,
) -> Result<(), AppError> {
    let flag = match mode {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        other => {
            return Err(AppError::InvalidInput(format!(
                "Invalid reset mode: {other}"
            )))
        }
    };
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["reset", flag, sha, "--"],
            None,
        )
        .await?;
    Ok(())
}

pub async fn list_stashes(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<Vec<StashEntry>, AppError> {
    let out = runner
        .run(
            Path::new(&repo.path),
            None,
            &["stash", "list", "--format=%gd%x1f%at%x1f%gs"],
            None,
        )
        .await?;
    let mut entries = Vec::new();
    for (idx, line) in out.stdout.lines().enumerate() {
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 3 {
            continue;
        }
        let subject = parts[2];
        let (branch, message) = if let Some((_, rest)) = subject.split_once("WIP on ") {
            if let Some((b, m)) = rest.split_once(": ") {
                (b.to_string(), m.to_string())
            } else {
                (rest.to_string(), subject.to_string())
            }
        } else if let Some((_, rest)) = subject.split_once("On ") {
            if let Some((b, m)) = rest.split_once(": ") {
                (b.to_string(), m.to_string())
            } else {
                (rest.to_string(), subject.to_string())
            }
        } else {
            ("—".to_string(), subject.to_string())
        };
        entries.push(StashEntry {
            index: idx,
            reference: parts[0].to_string(),
            branch,
            message,
            timestamp: parts[1].parse().unwrap_or(0),
        });
    }
    Ok(entries)
}

pub async fn create_stash(
    runner: &GitRunner,
    repo: &TrackedRepo,
    message: Option<&str>,
    include_untracked: bool,
) -> Result<(), AppError> {
    let mut args = vec!["stash", "push"];
    if include_untracked {
        args.push("--include-untracked");
    }
    if let Some(m) = message.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("-m");
        args.push(m);
    }
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &args,
            None,
        )
        .await?;
    Ok(())
}

pub async fn get_stash_diff(
    runner: &GitRunner,
    repo: &TrackedRepo,
    stash_ref: &str,
) -> Result<DiffResult, AppError> {
    let out = runner
        .run(
            Path::new(&repo.path),
            None,
            &[
                "stash",
                "show",
                "-p",
                "--no-ext-diff",
                "--include-untracked",
                stash_ref,
            ],
            None,
        )
        .await?;
    Ok(parse_unified_diff(&out.stdout, stash_ref))
}

pub async fn apply_stash(
    runner: &GitRunner,
    repo: &TrackedRepo,
    stash_ref: &str,
) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["stash", "apply", stash_ref],
            None,
        )
        .await?;
    Ok(())
}

pub async fn pop_stash(
    runner: &GitRunner,
    repo: &TrackedRepo,
    stash_ref: &str,
) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["stash", "pop", stash_ref],
            None,
        )
        .await?;
    Ok(())
}

pub async fn drop_stash(
    runner: &GitRunner,
    repo: &TrackedRepo,
    stash_ref: &str,
) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["stash", "drop", stash_ref],
            None,
        )
        .await?;
    Ok(())
}

pub async fn branch_from_stash(
    runner: &GitRunner,
    repo: &TrackedRepo,
    stash_ref: &str,
    branch_name: &str,
) -> Result<(), AppError> {
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["stash", "branch", branch_name.trim(), stash_ref],
            None,
        )
        .await?;
    Ok(())
}

pub async fn list_tracked_files(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<Vec<String>, AppError> {
    let out = runner
        .run(Path::new(&repo.path), None, &["ls-files", "-z"], None)
        .await?;
    let mut files: Vec<String> = out
        .stdout
        .split('\0')
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    files.sort();
    Ok(files)
}

pub async fn get_file_history(
    runner: &GitRunner,
    repo: &TrackedRepo,
    file_path: &str,
    limit: usize,
) -> Result<Vec<CommitEntry>, AppError> {
    let root = Path::new(&repo.path);
    ensure_safe_relative_path(root, file_path)?;
    let limit_str = limit.to_string();
    let out = runner
        .run_allow_codes(
            root,
            None,
            &[
                "log",
                "--follow",
                "-n",
                &limit_str,
                "--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s",
                "--",
                file_path,
            ],
            None,
            &[0, 128],
        )
        .await?;
    if out.exit_code != 0 {
        return Ok(vec![]);
    }
    Ok(parse_commit_log(&out.stdout, &HashMap::new()))
}

pub async fn get_file_blame(
    runner: &GitRunner,
    repo: &TrackedRepo,
    file_path: &str,
) -> Result<Vec<BlameLine>, AppError> {
    let root = Path::new(&repo.path);
    ensure_safe_relative_path(root, file_path)?;
    let out = runner
        .run(
            root,
            None,
            &["blame", "--line-porcelain", "--", file_path],
            None,
        )
        .await?;
    Ok(parse_blame_porcelain(&out.stdout))
}

fn extract_branch_from_decorations(decorations: &str) -> Option<String> {
    if decorations.trim().is_empty() {
        return None;
    }
    let mut fallback: Option<String> = None;
    for raw in decorations.split(',') {
        let token = raw.trim();
        if token.is_empty() || token.starts_with("tag:") || token.ends_with("/HEAD") {
            continue;
        }
        if let Some(rest) = token.strip_prefix("HEAD -> ") {
            let b = rest.trim();
            if !b.is_empty() {
                return Some(b.to_string());
            }
        }
        if fallback.is_none() && token != "HEAD" {
            fallback = Some(token.to_string());
        }
    }
    fallback
}

async fn collect_repo_activity_commits(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Vec<ActivityCommitBrief> {
    let root = Path::new(&repo.path);
    if !root.exists() {
        return Vec::new();
    }
    let default_branch = runner
        .run_allow_codes(
            root,
            None,
            &["rev-parse", "--abbrev-ref", "HEAD"],
            None,
            &[0, 128],
        )
        .await
        .ok()
        .filter(|o| o.exit_code == 0)
        .map(|o| o.stdout.trim().to_string())
        .filter(|s| !s.is_empty() && s != "HEAD");

    let out = runner
        .run_allow_codes(
            root,
            None,
            &[
                "log",
                "--all",
                "--since=366 days ago",
                "--format=%x1e%H%x1f%an%x1f%at%x1f%s%x1f%D",
            ],
            None,
            &[0, 128],
        )
        .await;
    let Ok(out) = out else {
        return Vec::new();
    };
    if out.exit_code != 0 {
        return Vec::new();
    }
    let mut commits = Vec::new();
    for rec in out.stdout.split('\x1e') {
        let trimmed = rec.trim_matches(|c| c == '\n' || c == '\r');
        if trimmed.is_empty() {
            continue;
        }
        let parts: Vec<&str> = trimmed.split('\x1f').collect();
        if parts.len() < 4 {
            continue;
        }
        let sha = parts[0].to_string();
        let branch = parts
            .get(4)
            .and_then(|d| extract_branch_from_decorations(d))
            .or_else(|| default_branch.clone());
        commits.push(ActivityCommitBrief {
            short_sha: sha.chars().take(7).collect(),
            sha,
            repo_id: repo.id.clone(),
            repo_name: repo.name.clone(),
            author: parts[1].to_string(),
            timestamp: parts[2].parse().unwrap_or(0),
            subject: parts[3].to_string(),
            branch,
        });
    }
    commits
}

pub async fn get_repo_activity(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<ActivityData, AppError> {
    let commits = collect_repo_activity_commits(runner, repo).await;
    Ok(compute_activity(commits, Utc::now().date_naive()))
}

pub async fn get_combined_activity(
    runner: &GitRunner,
    repos: &[TrackedRepo],
) -> Result<ActivityData, AppError> {
    let mut all = Vec::new();
    for repo in repos {
        all.extend(collect_repo_activity_commits(runner, repo).await);
    }
    Ok(compute_activity(all, Utc::now().date_naive()))
}

pub async fn get_repo_analytics(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<AnalyticsData, AppError> {
    let root = Path::new(&repo.path);

    // 1. Contributors
    let log_out = runner
        .run_allow_codes(
            root,
            None,
            &["log", "--all", "-n", "1000", "--format=%an%x1f%ae%x1f%at"],
            None,
            &[0, 128],
        )
        .await?;
    let mut contrib_map: HashMap<String, (String, String, usize, i64, i64)> = HashMap::new();
    let mut total_commits_sampled = 0usize;
    if log_out.exit_code == 0 {
        for line in log_out.stdout.lines() {
            let parts: Vec<&str> = line.split('\x1f').collect();
            if parts.len() < 3 {
                continue;
            }
            let name = parts[0].to_string();
            let email = parts[1].to_string();
            let ts = parts[2].parse::<i64>().unwrap_or(0);
            let key = email.to_ascii_lowercase();
            total_commits_sampled += 1;
            let entry = contrib_map
                .entry(key)
                .or_insert_with(|| (name, email, 0, ts, ts));
            entry.2 += 1;
            if ts > 0 && (entry.3 == 0 || ts < entry.3) {
                entry.3 = ts;
            }
            if ts > entry.4 {
                entry.4 = ts;
            }
        }
    }
    let mut contributors: Vec<ContributorStat> = contrib_map
        .into_values()
        .map(|(name, email, commits, first_commit, last_commit)| {
            let pct = if total_commits_sampled > 0 {
                (commits as f64 / total_commits_sampled as f64) * 100.0
            } else {
                0.0
            };
            ContributorStat {
                name,
                email,
                commits,
                percentage: (pct * 10.0).round() / 10.0,
                first_commit,
                last_commit,
            }
        })
        .collect();
    contributors.sort_by_key(|a| std::cmp::Reverse(a.commits));
    contributors.truncate(15);

    // 2. Language distribution from tracked files
    let files = list_tracked_files(runner, repo).await?;
    let total_tracked_files = files.len();
    let mut lang_map: HashMap<&'static str, (&'static str, usize, u64)> = HashMap::new();
    let mut total_bytes = 0u64;
    for rel in &files {
        if let Some((lang, color)) = detect_language(rel) {
            let full = root.join(rel);
            let bytes = fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
            total_bytes += bytes;
            let entry = lang_map.entry(lang).or_insert((color, 0, 0));
            entry.1 += 1;
            entry.2 += bytes;
        }
    }
    let mut languages: Vec<LanguageStat> = lang_map
        .into_iter()
        .map(|(lang, (color, files, bytes))| {
            let pct = if total_bytes > 0 {
                (bytes as f64 / total_bytes as f64) * 100.0
            } else {
                0.0
            };
            LanguageStat {
                language: lang.to_string(),
                color: color.to_string(),
                files,
                bytes,
                percentage: (pct * 10.0).round() / 10.0,
            }
        })
        .collect();
    languages.sort_by_key(|a| std::cmp::Reverse(a.bytes));
    languages.truncate(10);

    // 3. File hotspots from last 400 commits
    let churn_out = runner
        .run_allow_codes(
            root,
            None,
            &["log", "-n", "400", "--name-only", "--format="],
            None,
            &[0, 128],
        )
        .await?;
    let mut touches: HashMap<String, usize> = HashMap::new();
    if churn_out.exit_code == 0 {
        for line in churn_out.stdout.lines() {
            let p = line.trim();
            if !p.is_empty() {
                *touches.entry(p.to_string()).or_insert(0) += 1;
            }
        }
    }
    let mut hotspots: Vec<HotspotStat> = touches
        .into_iter()
        .map(|(path, touches)| HotspotStat { path, touches })
        .collect();
    hotspots.sort_by_key(|a| std::cmp::Reverse(a.touches));
    hotspots.truncate(12);

    Ok(AnalyticsData {
        contributors,
        languages,
        hotspots,
        total_tracked_files,
        total_commits_sampled,
    })
}

pub async fn run_custom_git_command(
    runner: &GitRunner,
    repo: &TrackedRepo,
    raw_args: &str,
) -> Result<CustomCommandResult, AppError> {
    let parsed = parse_shell_args(raw_args)?;
    if parsed.is_empty() {
        return Err(AppError::InvalidInput(
            "Enter a git subcommand, e.g. status -sb".to_string(),
        ));
    }
    let refs: Vec<&str> = parsed.iter().map(String::as_str).collect();
    let display = format!("git {}", refs.join(" "));
    // Allow any exit code so the user sees the real output inside the mini console.
    let codes: Vec<i32> = (0..=255).collect();
    let out = runner
        .run_allow_codes(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &refs,
            None,
            &codes,
        )
        .await?;
    Ok(CustomCommandResult {
        command: display,
        exit_code: out.exit_code,
        duration_ms: out.duration_ms,
        stdout: out.stdout,
        stderr: out.stderr,
    })
}

pub async fn detect_git_version(runner: &GitRunner) -> Result<String, AppError> {
    let out = runner
        .run(Path::new("."), None, &["--version"], None)
        .await?;
    Ok(out.stdout.trim().to_string())
}

pub fn open_in_editor(path: &str, preferred_editor: &str) -> Result<(), AppError> {
    let editor = preferred_editor.trim();
    let mut cmd = StdCommand::new(editor);
    cmd.arg(path);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.spawn()
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                AppError::InvalidInput(format!(
                    "Editor '{editor}' was not found. In Settings → External Editor Executable, enter the full path to its executable or clear the setting to use the system default."
                ))
            } else {
                AppError::InvalidInput(format!("Could not open '{editor}': {error}"))
            }
        })?;
    Ok(())
}

pub fn open_in_terminal(path: &str) -> Result<(), AppError> {
    #[cfg(target_os = "macos")]
    {
        StdCommand::new("open")
            .args(["-a", "Terminal", path])
            .spawn()
            .map_err(|e| AppError::Io(e))?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        let res = StdCommand::new("wt").args(["-d", path]).spawn();
        if res.is_err() {
            StdCommand::new("cmd")
                .args(["/C", "start", "cmd.exe", "/K", &format!("cd /d {path}")])
                .spawn()
                .map_err(|e| AppError::Io(e))?;
        }
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        for (bin, args) in [
            ("x-terminal-emulator", vec!["--working-directory", path]),
            ("gnome-terminal", vec!["--working-directory", path]),
            ("konsole", vec!["--workdir", path]),
            ("kitty", vec!["--directory", path]),
            ("alacritty", vec!["--working-directory", path]),
            (
                "xterm",
                vec!["-e", "sh", "-c", &format!("cd '{path}' && exec $SHELL")],
            ),
        ] {
            if StdCommand::new(bin).args(args).spawn().is_ok() {
                return Ok(());
            }
        }
        Err(AppError::InvalidInput(
            "No supported terminal emulator found on PATH".to_string(),
        ))
    }
}

async fn resolve_active_push_remote(runner: &GitRunner, root: &Path) -> Option<(String, String)> {
    let branch = runner
        .run_silent(root, &["symbolic-ref", "--short", "HEAD"], None, &[0, 128])
        .await
        .ok()
        .and_then(|o| {
            let s = o.stdout.trim().to_string();
            (o.exit_code == 0 && !s.is_empty()).then_some(s)
        });

    let mut candidate_remote: Option<String> = None;
    if let Some(b) = &branch {
        for key in [
            format!("branch.{b}.pushRemote"),
            format!("branch.{b}.remote"),
        ] {
            if let Ok(o) = runner
                .run_silent(root, &["config", "--get", &key], None, &[0, 1])
                .await
            {
                let val = o.stdout.trim().to_string();
                if o.exit_code == 0 && !val.is_empty() && val != "." {
                    candidate_remote = Some(val);
                    break;
                }
            }
        }
    }

    let remotes_out = runner
        .run_silent(root, &["remote"], None, &[0, 128])
        .await
        .ok()?;
    let remotes: Vec<String> = remotes_out
        .stdout
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    if remotes.is_empty() {
        return None;
    }

    let chosen = candidate_remote
        .filter(|c| remotes.iter().any(|r| r == c))
        .or_else(|| remotes.iter().find(|r| r.as_str() == "origin").cloned())
        .unwrap_or_else(|| remotes[0].clone());

    let url_out = runner
        .run_silent(
            root,
            &["remote", "get-url", "--push", &chosen],
            None,
            &[0, 2],
        )
        .await
        .ok()?;
    let url = url_out.stdout.trim().to_string();
    if url_out.exit_code != 0 || url.is_empty() {
        return None;
    }
    Some((chosen, url))
}

fn expand_tilde(path_str: &str) -> PathBuf {
    if let Some(rest) = path_str.strip_prefix("~/") {
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(path_str)
}

async fn detect_ssh_identity_file(host: &str, configured_socket: &str) -> Option<String> {
    let mut cmd = TokioCommand::new(ssh_env::preferred_ssh_binary());
    cmd.args(["-G", host])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if let Some(path) = ssh_env::get_login_shell_env().path.as_deref() {
        cmd.env("PATH", path);
    }
    if let Some(sock) = ssh_env::resolve_ssh_auth_sock_sync(configured_socket) {
        cmd.env("SSH_AUTH_SOCK", sock);
    }
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = tokio::time::timeout(Duration::from_secs(2), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut first_candidate: Option<String> = None;
    for line in text.lines() {
        if let Some(val) = line.strip_prefix("identityfile ") {
            let trimmed = val.trim();
            if trimmed.is_empty() {
                continue;
            }
            if first_candidate.is_none() {
                first_candidate = Some(trimmed.to_string());
            }
            if expand_tilde(trimmed).exists() {
                return Some(trimmed.to_string());
            }
        }
    }
    first_candidate
}

pub fn find_matching_profile<'a>(
    profiles: &'a [IdentityProfile],
    host: Option<&str>,
) -> Option<&'a IdentityProfile> {
    let raw_host = host?.trim().to_ascii_lowercase();
    if raw_host.is_empty() {
        return None;
    }
    let normalized = raw_host
        .split(':')
        .next()
        .unwrap_or(raw_host.as_str())
        .trim();
    profiles.iter().find(|p| {
        p.match_hosts.iter().any(|h| {
            let candidate = h.trim().to_ascii_lowercase();
            !candidate.is_empty() && (candidate == raw_host || candidate == normalized)
        })
    })
}

pub async fn apply_matching_host_profile(
    runner: &GitRunner,
    repo_path: &Path,
    profiles: &[IdentityProfile],
) -> Option<String> {
    if profiles.is_empty() {
        return None;
    }
    let local_email = runner
        .run_silent(
            repo_path,
            &["config", "--local", "--get", "user.email"],
            None,
            &[0, 1],
        )
        .await
        .ok()?;
    if local_email.exit_code == 0 && !local_email.stdout.trim().is_empty() {
        return None;
    }
    let (_, push_url) = resolve_active_push_remote(runner, repo_path).await?;
    let endpoint = parse_remote_endpoint(&push_url);
    let profile = find_matching_profile(profiles, endpoint.host.as_deref())?;
    let name = profile.user_name.trim();
    let email = profile.user_email.trim();
    if name.is_empty() || email.is_empty() {
        return None;
    }
    let _ = runner
        .run(
            repo_path,
            None,
            &["config", "--local", "user.name", name],
            None,
        )
        .await;
    let _ = runner
        .run(
            repo_path,
            None,
            &["config", "--local", "user.email", email],
            None,
        )
        .await;
    Some(profile.label.clone())
}

async fn lookup_github_noreply(username: &str) -> (Option<String>, String) {
    let fallback_email = format!("{username}@users.noreply.github.com");
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .user_agent(format!("GitGud/{}", env!("CARGO_PKG_VERSION")))
        .build()
    {
        Ok(c) => c,
        Err(_) => return (Some(username.to_string()), fallback_email),
    };
    let url = format!("https://api.github.com/users/{username}");
    let resp = match client.get(&url).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => return (Some(username.to_string()), fallback_email),
    };
    let Ok(val) = resp.json::<serde_json::Value>().await else {
        return (Some(username.to_string()), fallback_email);
    };
    let login = val
        .get("login")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(username);
    let name = val
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| Some(login.to_string()));
    let email = match val.get("id").and_then(|v| v.as_u64()) {
        Some(id) => format!("{id}+{login}@users.noreply.github.com"),
        None => format!("{login}@users.noreply.github.com"),
    };
    (name, email)
}

pub async fn get_repo_identity(
    runner: &GitRunner,
    repo: &TrackedRepo,
    profiles: &[IdentityProfile],
) -> Result<RepoIdentity, AppError> {
    let root = Path::new(&repo.path);
    let name_out = runner
        .run_silent(
            root,
            &["config", "--show-scope", "--get", "user.name"],
            None,
            &[0, 1],
        )
        .await?;
    let email_out = runner
        .run_silent(
            root,
            &["config", "--show-scope", "--get", "user.email"],
            None,
            &[0, 1],
        )
        .await?;

    let (user_name_scope, user_name) = if name_out.exit_code == 0 {
        parse_scoped_config(&name_out.stdout)
    } else {
        (None, None)
    };
    let (user_email_scope, user_email) = if email_out.exit_code == 0 {
        parse_scoped_config(&email_out.stdout)
    } else {
        (None, None)
    };

    let (remote_name, push_url) = match resolve_active_push_remote(runner, root).await {
        Some((n, u)) => (Some(n), Some(u)),
        None => (None, None),
    };

    let endpoint = push_url
        .as_deref()
        .map(parse_remote_endpoint)
        .unwrap_or_else(|| parse_remote_endpoint(""));

    let mut credential_helper: Option<String> = None;
    let mut push_account: Option<String> = None;
    let mut ssh_identity_file: Option<String> = None;
    let mut ssh_agent_name: Option<String> = None;
    let ssh_agent_key_count: Option<usize> = None;

    if endpoint.transport == "https" || endpoint.transport == "http" {
        if let Ok(helper_out) = runner
            .run_silent(
                root,
                &["config", "--get-all", "credential.helper"],
                None,
                &[0, 1],
            )
            .await
        {
            if helper_out.exit_code == 0 {
                credential_helper = helper_out
                    .stdout
                    .lines()
                    .map(str::trim)
                    .rfind(|s| !s.is_empty())
                    .map(|s| s.to_string());
            }
        }
        if let Some(host) = &endpoint.host {
            let mut req = format!("protocol={}\nhost={host}\n", endpoint.transport);
            if let Some(path) = &endpoint.path {
                req.push_str(&format!("path={path}\n"));
            }
            req.push('\n');

            if let Ok(Ok(cred_out)) = tokio::time::timeout(
                Duration::from_secs(3),
                runner.run_silent(
                    root,
                    &["credential", "fill"],
                    Some(req.as_bytes()),
                    &[0, 1, 128],
                ),
            )
            .await
            {
                if cred_out.exit_code == 0 {
                    push_account = parse_credential_fill_username(&cred_out.stdout);
                }
            }
        }
    } else if endpoint.transport == "ssh" {
        if let Some(host) = &endpoint.host {
            ssh_identity_file = detect_ssh_identity_file(host, runner.ssh_agent_socket()).await;
        }
        // Passive zero-IPC lookup so repo switching never triggers Bitwarden unlock prompts.
        let agent = ssh_env::resolve_ssh_agent_passive(runner.ssh_agent_socket());
        ssh_agent_name = Some(agent.label);
    }

    let matched = find_matching_profile(profiles, endpoint.host.as_deref());
    let matched_profile_id = matched.map(|p| p.id.clone());
    let matched_profile_label = matched.map(|p| p.label.clone());
    let matched_profile_mismatch = matched
        .map(|p| {
            let email_diff = user_email
                .as_deref()
                .map(|e| !e.eq_ignore_ascii_case(p.user_email.trim()))
                .unwrap_or(true);
            let name_diff = user_name
                .as_deref()
                .map(|n| n.trim() != p.user_name.trim())
                .unwrap_or(true);
            email_diff || name_diff
        })
        .unwrap_or(false);

    let mut warnings = Vec::new();
    if user_email.is_none() {
        warnings.push(
            "No Git commit email is configured. Commits may fail or miss your profile.".to_string(),
        );
    } else if let Some(email) = &user_email {
        let lower = email.to_ascii_lowercase();
        if lower.ends_with(".local") || lower.ends_with(".lan") {
            warnings.push(format!(
                "Commit email \"{email}\" looks like a local machine address. Git hosts link commits by email, so it may not appear under your online account."
            ));
        }
    }
    if user_name.is_none() {
        warnings.push("No Git commit author name is configured.".to_string());
    }
    if let (Some(acct), Some(name), Some(email)) = (&push_account, &user_name, &user_email) {
        let acct_l = acct.to_ascii_lowercase();
        if acct_l != "x-access-token"
            && acct_l != "git"
            && acct_l != "oauth2"
            && !name.to_ascii_lowercase().contains(&acct_l)
            && !email.to_ascii_lowercase().contains(&acct_l)
        {
            warnings.push(format!(
                "HTTPS push account \"{acct}\" differs from commit author \"{name} <{email}>\". Commits are attributed by email on Git hosts."
            ));
        }
    }

    Ok(RepoIdentity {
        user_name,
        user_email,
        user_name_scope,
        user_email_scope,
        remote_name,
        push_url,
        transport: endpoint.transport,
        remote_host: endpoint.host,
        credential_helper,
        push_account,
        ssh_identity_file,
        ssh_agent_name,
        ssh_agent_key_count,
        matched_profile_id,
        matched_profile_label,
        matched_profile_mismatch,
        warnings,
    })
}

pub async fn set_repo_identity(
    runner: &GitRunner,
    repo: &TrackedRepo,
    user_name: &str,
    user_email: &str,
    scope: &str,
    profiles: &[IdentityProfile],
) -> Result<RepoIdentity, AppError> {
    let scope = scope.trim();
    if scope != "local" && scope != "global" {
        return Err(AppError::InvalidInput(
            "Scope must be 'local' or 'global'".to_string(),
        ));
    }

    let root = Path::new(&repo.path);
    let name = user_name.trim();
    let email = user_email.trim();
    let scope_flag = if scope == "global" {
        "--global"
    } else {
        "--local"
    };

    if scope == "global" && (name.is_empty() || email.is_empty()) {
        return Err(AppError::InvalidInput(
            "Global author name and email cannot be empty".to_string(),
        ));
    }

    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    for (key, val) in [("user.name", name), ("user.email", email)] {
        if val.is_empty() {
            // Unset local override (exit code 5 means key was not present)
            runner
                .run_allow_codes(
                    root,
                    meta,
                    &["config", scope_flag, "--unset", key],
                    None,
                    &[0, 5],
                )
                .await?;
        } else {
            runner
                .run(root, meta, &["config", scope_flag, key, val], None)
                .await?;
        }
    }

    get_repo_identity(runner, repo, profiles).await
}

pub async fn test_ssh_connection(
    remote_url: &str,
    accept_new_hosts: bool,
    configured_agent_socket: &str,
) -> Result<SshTestResult, AppError> {
    let trimmed = remote_url.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "Enter an SSH remote URL or host first".to_string(),
        ));
    }

    let ep = parse_remote_endpoint(trimmed);
    let (ssh_user, host, port) = if ep.transport == "ssh" {
        (
            ep.ssh_user.unwrap_or_else(|| "git".to_string()),
            ep.host.ok_or_else(|| {
                AppError::InvalidInput("Could not parse SSH host from remote URL".to_string())
            })?,
            ep.port,
        )
    } else if !trimmed.contains("://") && !trimmed.contains('/') && !trimmed.contains(' ') {
        if let Some((u, h)) = trimmed.split_once('@') {
            (u.to_string(), h.to_string(), None)
        } else {
            ("git".to_string(), trimmed.to_string(), None)
        }
    } else {
        return Err(AppError::InvalidInput(
            "Remote URL does not use SSH (expected git@host:user/repo.git or ssh://...)"
                .to_string(),
        ));
    };

    // Resolve passively so Test SSH never sends an extra ssh-add -l prompt before ssh -T.
    let agent = ssh_env::resolve_ssh_agent_passive(configured_agent_socket);
    let target = format!("{ssh_user}@{host}");
    let mut cmd = TokioCommand::new(ssh_env::preferred_ssh_binary());
    if let Some(path) = ssh_env::get_login_shell_env().path.as_deref() {
        cmd.env("PATH", path);
    }
    if let Some(sock) = &agent.socket_path {
        cmd.env("SSH_AUTH_SOCK", sock);
    }
    cmd.args([
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=15",
        "-o",
        "ServerAliveInterval=10",
        "-o",
        "ServerAliveCountMax=2",
    ]);
    if accept_new_hosts {
        cmd.args(["-o", "StrictHostKeyChecking=accept-new"]);
    }
    if let Some(p) = port {
        cmd.args(["-p", &p.to_string()]);
    }
    cmd.arg(&target)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = tokio::time::timeout(Duration::from_secs(30), cmd.output())
        .await
        .map_err(|_| AppError::Network(format!("SSH connection to {target} timed out")))?
        .map_err(|e| AppError::Git(format!("Failed to execute ssh: {e}")))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined = format!("{stdout}\n{stderr}").trim().to_string();

    let (authenticated, account_name) = parse_ssh_auth_banner(&combined);
    let host_key_issue = combined.contains("Host key verification failed");
    let first_line = combined
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("Warning: Permanently added"))
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .to_string();

    let mut message = if !first_line.is_empty() {
        first_line
    } else if authenticated {
        "SSH authentication succeeded.".to_string()
    } else {
        format!(
            "SSH exited with code {}",
            output.status.code().unwrap_or(-1)
        )
    };

    if !authenticated && combined.contains("Permission denied (publickey)") {
        message.push_str(&format!(
            " (Active SSH agent: {}. Check Settings → SSH Agent → Check Keys or unlock your vault.)",
            agent.label
        ));
    }

    let (suggested_name, suggested_email) = if authenticated {
        if let Some(ref acct) = account_name {
            if host.eq_ignore_ascii_case("github.com") {
                let (name, email) = lookup_github_noreply(acct).await;
                (name, Some(email))
            } else {
                (Some(acct.clone()), None)
            }
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };

    Ok(SshTestResult {
        host,
        ssh_user,
        authenticated,
        account_name,
        message,
        host_key_issue,
        agent_used: Some(agent.label),
        suggested_name,
        suggested_email,
    })
}

/// Generates a sanitized plain-text diagnostics report without private keys, tokens,
/// stdout/stderr payloads, or local repository paths.
pub async fn get_diagnostics(
    runner: &GitRunner,
    settings: &AppSettings,
    recent_logs: &[CommandLogEntry],
) -> String {
    let git_ver = detect_git_version(runner)
        .await
        .unwrap_or_else(|e| format!("unavailable ({e})"));
    let ssh_env_info = ssh_env::detect_ssh_agents(&settings.ssh_agent_socket, false).await;

    let mut lines = vec![
        format!("GitGud v{}", env!("CARGO_PKG_VERSION")),
        format!("OS: {} ({})", std::env::consts::OS, std::env::consts::ARCH),
        format!("Git: {git_ver}"),
        format!(
            "Auto-fetch: enabled={} (interval={}m, include_ssh={})",
            settings.auto_fetch_enabled,
            settings.auto_fetch_interval_minutes,
            settings.auto_fetch_ssh
        ),
        format!("SSH accept-new: {}", settings.ssh_accept_new_hosts),
        format!(
            "SSH agent mode: {}",
            if settings.ssh_agent_socket.trim().is_empty() {
                "auto".to_string()
            } else {
                ssh_env::mask_home_path(&settings.ssh_agent_socket)
            }
        ),
        format!(
            "Active SSH agent: {}",
            ssh_env_info.active_label.as_deref().unwrap_or("none"),
        ),
        format!("Identity profiles: {}", settings.identity_profiles.len()),
    ];

    if !ssh_env_info.agents.is_empty() {
        lines.push("Detected SSH agents:".to_string());
        for a in &ssh_env_info.agents {
            lines.push(format!(
                "  - {} [{}] {} ({})",
                a.label,
                if a.is_active { "active" } else { "idle" },
                a.socket_path,
                a.status
            ));
        }
    }

    lines.push("Recent Git commands (command, exit code, duration):".to_string());
    if recent_logs.is_empty() {
        lines.push("  (none recorded)".to_string());
    } else {
        for entry in recent_logs.iter().rev().take(10).rev() {
            lines.push(format!(
                "  - {} [exit {} · {}ms]",
                entry.command, entry.exit_code, entry.duration_ms
            ));
        }
    }

    lines.join("\n")
}

const README_CANDIDATES: &[&str] = &[
    "README.md",
    "readme.md",
    "Readme.md",
    "README.markdown",
    "README.txt",
    "README",
];
const MAX_README_BYTES: usize = 256 * 1024;
const MAX_FILE_VIEW_BYTES: usize = 512 * 1024;

pub fn sanitize_repo_subpath(subpath: &str) -> Result<String, AppError> {
    let trimmed = subpath.trim().replace('\\', "/");
    let stripped = trimmed.trim_matches('/');
    if stripped.is_empty() {
        return Ok(String::new());
    }
    let mut parts = Vec::new();
    for seg in stripped.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || seg.contains('\0') {
            return Err(AppError::InvalidPath(format!(
                "Invalid repository path segment in '{subpath}'"
            )));
        }
        parts.push(seg);
    }
    Ok(parts.join("/"))
}

fn first_readme_paragraph(readme: &str) -> String {
    let mut in_code_fence = false;
    let mut para_lines: Vec<&str> = Vec::new();
    for raw in readme.lines() {
        let line = raw.trim();
        if line.starts_with("```") {
            in_code_fence = !in_code_fence;
            continue;
        }
        if in_code_fence {
            continue;
        }
        if line.is_empty() {
            if !para_lines.is_empty() {
                break;
            }
            continue;
        }
        // Skip headings, badges, images, horizontal rules, and raw HTML blocks
        if line.starts_with('#')
            || line.starts_with("![")
            || line.starts_with("[![")
            || line.starts_with('<')
            || line.starts_with("---")
            || line.starts_with("***")
        {
            if !para_lines.is_empty() {
                break;
            }
            continue;
        }
        para_lines.push(line);
        if para_lines.len() >= 3 {
            break;
        }
    }
    let joined = para_lines.join(" ");
    if joined.len() > 260 {
        format!("{}…", joined.chars().take(257).collect::<String>())
    } else {
        joined
    }
}

fn extract_description_from_package_json(raw: &str) -> Option<String> {
    let val: serde_json::Value = serde_json::from_str(raw).ok()?;
    let desc = val.get("description")?.as_str()?.trim();
    (!desc.is_empty()).then(|| desc.to_string())
}

fn extract_description_from_cargo_toml(raw: &str) -> Option<String> {
    let mut in_package = false;
    for line in raw.lines() {
        let t = line.trim();
        if t.starts_with('[') && t.ends_with(']') {
            in_package = t == "[package]";
            continue;
        }
        if !in_package {
            continue;
        }
        if let Some(rest) = t.strip_prefix("description") {
            let rest = rest.trim_start();
            if let Some(after_eq) = rest.strip_prefix('=') {
                let val = after_eq.trim().trim_matches('"').trim_matches('\'').trim();
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

async fn resolve_remote_browse_ref(
    runner: &GitRunner,
    root: &Path,
    current_branch: &str,
) -> Option<(String, String)> {
    // 1. Upstream tracking branch
    if let Ok(out) = runner
        .run_allow_codes(
            root,
            None,
            &[
                "rev-parse",
                "--abbrev-ref",
                "--symbolic-full-name",
                "@{upstream}",
            ],
            None,
            &[0, 128],
        )
        .await
    {
        if out.exit_code == 0 {
            let label = out.stdout.trim().to_string();
            if !label.is_empty() {
                return Some((format!("refs/remotes/{label}"), label));
            }
        }
    }

    // 2. origin/<current_branch>
    if !current_branch.is_empty() && current_branch != "HEAD" {
        let full = format!("refs/remotes/origin/{current_branch}");
        if let Ok(out) = runner
            .run_allow_codes(
                root,
                None,
                &["show-ref", "--verify", "--quiet", &full],
                None,
                &[0, 1, 128],
            )
            .await
        {
            if out.exit_code == 0 {
                return Some((full, format!("origin/{current_branch}")));
            }
        }
    }

    // 3. origin/HEAD symbolic ref
    if let Ok(out) = runner
        .run_allow_codes(
            root,
            None,
            &[
                "symbolic-ref",
                "--quiet",
                "--short",
                "refs/remotes/origin/HEAD",
            ],
            None,
            &[0, 1, 128],
        )
        .await
    {
        if out.exit_code == 0 {
            let label = out.stdout.trim().to_string();
            if !label.is_empty() {
                return Some((format!("refs/remotes/{label}"), label));
            }
        }
    }

    // 4. First available remote-tracking branch
    if let Ok(out) = runner
        .run_allow_codes(
            root,
            None,
            &[
                "for-each-ref",
                "--format=%(refname)\t%(refname:short)",
                "refs/remotes",
            ],
            None,
            &[0, 128],
        )
        .await
    {
        if out.exit_code == 0 {
            for line in out.stdout.lines() {
                let Some((full, short)) = line.split_once('\t') else {
                    continue;
                };
                if full.ends_with("/HEAD") || short.ends_with("/HEAD") {
                    continue;
                }
                if !full.is_empty() && !short.is_empty() {
                    return Some((full.to_string(), short.to_string()));
                }
            }
        }
    }

    None
}

fn read_local_text_capped(path: &Path, max_bytes: usize) -> Option<(String, bool)> {
    let bytes = fs::read(path).ok()?;
    let check_len = bytes.len().min(8192);
    if bytes[..check_len].contains(&0) {
        return None;
    }
    let truncated = bytes.len() > max_bytes;
    let slice = if truncated {
        &bytes[..max_bytes]
    } else {
        &bytes[..]
    };
    Some((String::from_utf8_lossy(slice).into_owned(), truncated))
}

async fn read_git_object_text_capped(
    runner: &GitRunner,
    root: &Path,
    spec: &str,
    max_bytes: usize,
) -> Option<(String, bool, u64)> {
    let out = runner
        .run_allow_codes(root, None, &["show", spec], None, &[0, 128])
        .await
        .ok()?;
    if out.exit_code != 0 {
        return None;
    }
    let raw = out.stdout;
    let size = raw.len() as u64;
    if raw.as_bytes()[..raw.len().min(8192)].contains(&0) {
        return None;
    }
    if raw.len() > max_bytes {
        let mut end = max_bytes;
        while end > 0 && !raw.is_char_boundary(end) {
            end -= 1;
        }
        Some((raw[..end].to_string(), true, size))
    } else {
        Some((raw, false, size))
    }
}

async fn collect_entry_last_commits(
    runner: &GitRunner,
    root: &Path,
    git_ref: &str,
    subpath: &str,
) -> HashMap<String, (String, String, i64)> {
    let mut map: HashMap<String, (String, String, i64)> = HashMap::new();
    let mut args: Vec<String> = vec![
        "log".to_string(),
        git_ref.to_string(),
        "-n".to_string(),
        "200".to_string(),
        "--format=%x1e%H%x1f%at%x1f%s".to_string(),
        "--name-only".to_string(),
    ];
    if !subpath.is_empty() {
        args.push("--".to_string());
        args.push(subpath.to_string());
    }
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let Ok(out) = runner
        .run_allow_codes(root, None, &arg_refs, None, &[0, 128])
        .await
    else {
        return map;
    };
    if out.exit_code != 0 {
        return map;
    }

    let prefix = if subpath.is_empty() {
        String::new()
    } else {
        format!("{subpath}/")
    };

    for rec in out.stdout.split('\x1e') {
        let trimmed = rec.trim_matches(|c| c == '\n' || c == '\r');
        if trimmed.is_empty() {
            continue;
        }
        let mut lines = trimmed.lines();
        let Some(header) = lines.next() else {
            continue;
        };
        let parts: Vec<&str> = header.split('\x1f').collect();
        if parts.len() < 3 {
            continue;
        }
        let sha: String = parts[0].chars().take(7).collect();
        let ts: i64 = parts[1].parse().unwrap_or(0);
        let subject = parts[2].to_string();

        for file_line in lines {
            let f = file_line.trim().replace('\\', "/");
            if f.is_empty() {
                continue;
            }
            let rel = if prefix.is_empty() {
                f.as_str()
            } else if let Some(stripped) = f.strip_prefix(&prefix) {
                stripped
            } else {
                continue;
            };
            let entry_name = rel.split('/').next().unwrap_or("");
            if !entry_name.is_empty() {
                map.entry(entry_name.to_string())
                    .or_insert_with(|| (sha.clone(), subject.clone(), ts));
            }
        }
    }
    map
}

async fn collect_ref_languages_and_count(
    runner: &GitRunner,
    root: &Path,
    git_ref: &str,
) -> (usize, Vec<LanguageStat>) {
    let Ok(out) = runner
        .run_allow_codes(
            root,
            None,
            &["ls-tree", "-r", "-l", git_ref],
            None,
            &[0, 128],
        )
        .await
    else {
        return (0, Vec::new());
    };
    if out.exit_code != 0 {
        return (0, Vec::new());
    }

    let mut file_count = 0usize;
    let mut lang_map: HashMap<String, (String, usize, u64)> = HashMap::new();
    let mut total_bytes = 0u64;

    for line in out.stdout.lines() {
        let Some((meta, path)) = line.split_once('\t') else {
            continue;
        };
        let meta_parts: Vec<&str> = meta.split_whitespace().collect();
        if meta_parts.len() < 4 || meta_parts[1] != "blob" {
            continue;
        }
        let size = meta_parts[3].parse::<u64>().unwrap_or(0);
        file_count += 1;
        let (lang, color) = detect_language(path).unwrap_or(("Other", "#94a3b8"));
        let entry = lang_map
            .entry(lang.to_string())
            .or_insert_with(|| (color.to_string(), 0, 0));
        entry.1 += 1;
        entry.2 += size;
        total_bytes += size;
    }

    let denom = total_bytes.max(1) as f64;
    let mut languages: Vec<LanguageStat> = lang_map
        .into_iter()
        .map(|(language, (color, files, bytes))| LanguageStat {
            language,
            color,
            files,
            bytes,
            percentage: ((bytes as f64 / denom) * 1000.0).round() / 10.0,
        })
        .collect();
    languages.sort_by_key(|a| std::cmp::Reverse(a.bytes));
    languages.truncate(8);
    (file_count, languages)
}

async fn read_repo_meta(
    runner: &GitRunner,
    root: &Path,
    source: &str,
    git_ref: Option<&str>,
    rel: &str,
) -> Option<String> {
    if source == "remote" {
        let r = git_ref?;
        read_git_object_text_capped(runner, root, &format!("{r}:{rel}"), 32 * 1024)
            .await
            .map(|(t, _, _)| t)
    } else {
        read_local_text_capped(&root.join(rel), 32 * 1024).map(|(t, _)| t)
    }
}

async fn resolve_repo_description(
    runner: &GitRunner,
    root: &Path,
    source: &str,
    git_ref: Option<&str>,
    root_readme: Option<&str>,
) -> String {
    let git_desc_path = root.join(".git").join("description");
    if let Ok(raw) = fs::read_to_string(git_desc_path) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && !trimmed.starts_with("Unnamed repository;") {
            return trimmed.to_string();
        }
    }

    if let Some(pkg) = read_repo_meta(runner, root, source, git_ref, "package.json").await {
        if let Some(desc) = extract_description_from_package_json(&pkg) {
            return desc;
        }
    }
    if let Some(cargo) = read_repo_meta(runner, root, source, git_ref, "Cargo.toml").await {
        if let Some(desc) = extract_description_from_cargo_toml(&cargo) {
            return desc;
        }
    }
    if let Some(readme) = root_readme {
        let para = first_readme_paragraph(readme);
        if !para.is_empty() {
            return para;
        }
    }
    String::new()
}

pub async fn browse_repo_files(
    runner: &GitRunner,
    repo: &TrackedRepo,
    source: &str,
    subpath: &str,
) -> Result<RepoBrowseOverview, AppError> {
    let root = Path::new(&repo.path);
    if !root.exists() {
        return Err(AppError::RepoNotFound(repo.path.clone()));
    }
    let clean_subpath = sanitize_repo_subpath(subpath)?;
    let source_mode = if source.eq_ignore_ascii_case("remote") {
        "remote"
    } else {
        "local"
    };

    let current_branch = runner
        .run_allow_codes(
            root,
            None,
            &["rev-parse", "--abbrev-ref", "HEAD"],
            None,
            &[0, 128],
        )
        .await
        .ok()
        .filter(|o| o.exit_code == 0)
        .map(|o| o.stdout.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "HEAD".to_string());

    let remote_ref_info = resolve_remote_browse_ref(runner, root, &current_branch).await;
    let remote_ref_available = remote_ref_info.is_some();
    let remote_branch_label = remote_ref_info.as_ref().map(|(_, label)| label.clone());

    let remotes = list_remotes(runner, repo).await.unwrap_or_default();
    let web_url = remotes
        .iter()
        .find(|r| r.name == "origin")
        .or_else(|| remotes.first())
        .and_then(|r| r.web_url.clone());

    let branch_count = runner
        .run_allow_codes(
            root,
            None,
            &["for-each-ref", "--format=%(refname)", "refs/heads"],
            None,
            &[0, 128],
        )
        .await
        .ok()
        .filter(|o| o.exit_code == 0)
        .map(|o| o.stdout.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0);

    let tag_count = runner
        .run_allow_codes(
            root,
            None,
            &["for-each-ref", "--format=%(refname)", "refs/tags"],
            None,
            &[0, 128],
        )
        .await
        .ok()
        .filter(|o| o.exit_code == 0)
        .map(|o| o.stdout.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0);

    let (ahead, behind) = if let Some((ref full_remote, _)) = remote_ref_info {
        let range = format!("HEAD...{full_remote}");
        runner
            .run_allow_codes(
                root,
                None,
                &["rev-list", "--left-right", "--count", &range],
                None,
                &[0, 128],
            )
            .await
            .ok()
            .filter(|o| o.exit_code == 0)
            .map(|o| {
                let mut parts = o.stdout.split_whitespace();
                let a = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
                let b = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
                (a, b)
            })
            .unwrap_or((0, 0))
    } else {
        (0, 0)
    };

    if source_mode == "remote" && !remote_ref_available {
        let (file_count, languages) = collect_ref_languages_and_count(runner, root, "HEAD").await;
        let description = resolve_repo_description(runner, root, "local", None, None).await;
        return Ok(RepoBrowseOverview {
            source: "remote".to_string(),
            resolved_ref: String::new(),
            remote_ref_available: false,
            remote_branch_label: None,
            current_path: clean_subpath,
            entries: Vec::new(),
            readme_path: None,
            readme_content: None,
            description,
            web_url,
            branch_count,
            tag_count,
            file_count,
            languages,
            ahead,
            behind,
        });
    }

    let mut entries: Vec<RepoFileEntry> = Vec::new();
    let mut readme_path: Option<String> = None;
    let mut readme_content: Option<String> = None;
    let resolved_ref: String;
    let git_ref_for_meta: String;

    if source_mode == "remote" {
        let (full_remote, label) = remote_ref_info.unwrap();
        resolved_ref = label;
        git_ref_for_meta = full_remote.clone();

        let tree_spec = if clean_subpath.is_empty() {
            full_remote.clone()
        } else {
            format!("{full_remote}:{clean_subpath}")
        };

        let out = runner
            .run_allow_codes(root, None, &["ls-tree", "-l", &tree_spec], None, &[0, 128])
            .await?;
        let last_commits =
            collect_entry_last_commits(runner, root, &full_remote, &clean_subpath).await;

        if out.exit_code == 0 {
            for line in out.stdout.lines() {
                let Some((meta, name)) = line.split_once('\t') else {
                    continue;
                };
                let parts: Vec<&str> = meta.split_whitespace().collect();
                if parts.len() < 4 {
                    continue;
                }
                let is_dir = parts[1] == "tree";
                let size = if is_dir {
                    0
                } else {
                    parts[3].parse::<u64>().unwrap_or(0)
                };
                let rel_path = if clean_subpath.is_empty() {
                    name.to_string()
                } else {
                    format!("{clean_subpath}/{name}")
                };
                let lc = last_commits.get(name);
                entries.push(RepoFileEntry {
                    name: name.to_string(),
                    path: rel_path,
                    is_dir,
                    size,
                    last_commit_sha: lc.map(|x| x.0.clone()),
                    last_commit_subject: lc.map(|x| x.1.clone()),
                    last_commit_time: lc.map(|x| x.2),
                    status: None,
                });
            }
        }

        for cand in README_CANDIDATES {
            if let Some(found) = entries
                .iter()
                .find(|e| !e.is_dir && e.name.eq_ignore_ascii_case(cand))
            {
                let spec = format!("{full_remote}:{}", found.path);
                if let Some((text, _, _)) =
                    read_git_object_text_capped(runner, root, &spec, MAX_README_BYTES).await
                {
                    readme_path = Some(found.path.clone());
                    readme_content = Some(text);
                }
                break;
            }
        }
    } else {
        resolved_ref = current_branch.clone();
        git_ref_for_meta = "HEAD".to_string();

        let target_dir = if clean_subpath.is_empty() {
            root.to_path_buf()
        } else {
            ensure_safe_relative_path(root, &clean_subpath)?
        };
        if !target_dir.exists() || !target_dir.is_dir() {
            return Err(AppError::InvalidPath(format!(
                "Directory not found: {clean_subpath}"
            )));
        }

        // Collect working-tree status overlay
        let mut status_map: HashMap<String, String> = HashMap::new();
        if let Ok(st_out) = runner
            .run_allow_codes(
                root,
                None,
                &["status", "--porcelain=v1", "-uall"],
                None,
                &[0, 128],
            )
            .await
        {
            if st_out.exit_code == 0 {
                let prefix = if clean_subpath.is_empty() {
                    String::new()
                } else {
                    format!("{clean_subpath}/")
                };
                for line in st_out.stdout.lines() {
                    if line.len() < 4 {
                        continue;
                    }
                    let code = line[..2].trim().to_string();
                    let raw_path = line[3..].trim();
                    let file_path = raw_path
                        .split(" -> ")
                        .last()
                        .unwrap_or(raw_path)
                        .trim_matches('"')
                        .replace('\\', "/");
                    let rel = if prefix.is_empty() {
                        file_path.as_str()
                    } else if let Some(s) = file_path.strip_prefix(&prefix) {
                        s
                    } else {
                        continue;
                    };
                    let seg = rel.split('/').next().unwrap_or("");
                    if !seg.is_empty() {
                        let badge = if code == "??" {
                            "?".to_string()
                        } else if code.contains('U') {
                            "U".to_string()
                        } else if code.contains('A') {
                            "A".to_string()
                        } else if code.contains('D') {
                            "D".to_string()
                        } else {
                            "M".to_string()
                        };
                        status_map.entry(seg.to_string()).or_insert(badge);
                    }
                }
            }
        }

        let last_commits = collect_entry_last_commits(runner, root, "HEAD", &clean_subpath).await;

        let rd = fs::read_dir(&target_dir)?;
        for item in rd.flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            if name == ".git" {
                continue;
            }
            let Ok(meta) = item.metadata() else {
                continue;
            };
            let is_dir = meta.is_dir();
            let size = if is_dir { 0 } else { meta.len() };
            let rel_path = if clean_subpath.is_empty() {
                name.clone()
            } else {
                format!("{clean_subpath}/{name}")
            };
            let lc = last_commits.get(&name);
            let status = status_map.get(&name).cloned();
            entries.push(RepoFileEntry {
                name,
                path: rel_path,
                is_dir,
                size,
                last_commit_sha: lc.map(|x| x.0.clone()),
                last_commit_subject: lc.map(|x| x.1.clone()),
                last_commit_time: lc.map(|x| x.2),
                status,
            });
        }

        for cand in README_CANDIDATES {
            if let Some(found) = entries
                .iter()
                .find(|e| !e.is_dir && e.name.eq_ignore_ascii_case(cand))
            {
                if let Some((text, _)) =
                    read_local_text_capped(&root.join(&found.path), MAX_README_BYTES)
                {
                    readme_path = Some(found.path.clone());
                    readme_content = Some(text);
                }
                break;
            }
        }
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let (file_count, languages) =
        collect_ref_languages_and_count(runner, root, &git_ref_for_meta).await;

    let root_readme_for_desc = if clean_subpath.is_empty() {
        readme_content.clone()
    } else if source_mode == "remote" {
        let mut found_text = None;
        for cand in README_CANDIDATES {
            if let Some((text, _, _)) = read_git_object_text_capped(
                runner,
                root,
                &format!("{git_ref_for_meta}:{cand}"),
                32 * 1024,
            )
            .await
            {
                found_text = Some(text);
                break;
            }
        }
        found_text
    } else {
        README_CANDIDATES
            .iter()
            .find_map(|c| read_local_text_capped(&root.join(c), 32 * 1024).map(|(t, _)| t))
    };

    let description = resolve_repo_description(
        runner,
        root,
        source_mode,
        (source_mode == "remote").then_some(git_ref_for_meta.as_str()),
        root_readme_for_desc.as_deref(),
    )
    .await;

    Ok(RepoBrowseOverview {
        source: source_mode.to_string(),
        resolved_ref,
        remote_ref_available,
        remote_branch_label,
        current_path: clean_subpath,
        entries,
        readme_path,
        readme_content,
        description,
        web_url,
        branch_count,
        tag_count,
        file_count,
        languages,
        ahead,
        behind,
    })
}

pub async fn read_repo_file(
    runner: &GitRunner,
    repo: &TrackedRepo,
    source: &str,
    file_path: &str,
) -> Result<RepoFileContent, AppError> {
    let root = Path::new(&repo.path);
    if !root.exists() {
        return Err(AppError::RepoNotFound(repo.path.clone()));
    }
    let clean_path = sanitize_repo_subpath(file_path)?;
    if clean_path.is_empty() {
        return Err(AppError::InvalidPath(
            "File path cannot be empty".to_string(),
        ));
    }
    let source_mode = if source.eq_ignore_ascii_case("remote") {
        "remote"
    } else {
        "local"
    };
    let (language, _) = detect_language(&clean_path).unwrap_or(("Text", "#94a3b8"));

    if source_mode == "remote" {
        let current_branch = runner
            .run_allow_codes(
                root,
                None,
                &["rev-parse", "--abbrev-ref", "HEAD"],
                None,
                &[0, 128],
            )
            .await
            .ok()
            .filter(|o| o.exit_code == 0)
            .map(|o| o.stdout.trim().to_string())
            .unwrap_or_else(|| "HEAD".to_string());
        let Some((full_remote, label)) =
            resolve_remote_browse_ref(runner, root, &current_branch).await
        else {
            return Err(AppError::Git(
                "No fetched remote tracking branch is available yet. Click Fetch first."
                    .to_string(),
            ));
        };
        let spec = format!("{full_remote}:{clean_path}");
        let out = runner
            .run_allow_codes(root, None, &["show", &spec], None, &[0, 128])
            .await?;
        if out.exit_code != 0 {
            return Err(AppError::InvalidPath(format!(
                "File not found on {label}: {clean_path}"
            )));
        }
        let raw = out.stdout;
        let size = raw.len() as u64;
        if raw.as_bytes()[..raw.len().min(8192)].contains(&0) {
            return Ok(RepoFileContent {
                path: clean_path,
                source: "remote".to_string(),
                resolved_ref: label,
                is_binary: true,
                truncated: false,
                size,
                line_count: 0,
                language: language.to_string(),
                content: String::new(),
            });
        }
        let truncated = raw.len() > MAX_FILE_VIEW_BYTES;
        let content = if truncated {
            let mut end = MAX_FILE_VIEW_BYTES;
            while end > 0 && !raw.is_char_boundary(end) {
                end -= 1;
            }
            raw[..end].to_string()
        } else {
            raw
        };
        let line_count = content.lines().count();
        return Ok(RepoFileContent {
            path: clean_path,
            source: "remote".to_string(),
            resolved_ref: label,
            is_binary: false,
            truncated,
            size,
            line_count,
            language: language.to_string(),
            content,
        });
    }

    let abs = ensure_safe_relative_path(root, &clean_path)?;
    if !abs.exists() || !abs.is_file() {
        return Err(AppError::InvalidPath(format!(
            "File not found: {clean_path}"
        )));
    }
    let bytes = fs::read(&abs)?;
    let size = bytes.len() as u64;
    let resolved_ref = runner
        .run_allow_codes(
            root,
            None,
            &["rev-parse", "--abbrev-ref", "HEAD"],
            None,
            &[0, 128],
        )
        .await
        .ok()
        .filter(|o| o.exit_code == 0)
        .map(|o| o.stdout.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "HEAD".to_string());

    if bytes[..bytes.len().min(8192)].contains(&0) {
        return Ok(RepoFileContent {
            path: clean_path,
            source: "local".to_string(),
            resolved_ref,
            is_binary: true,
            truncated: false,
            size,
            line_count: 0,
            language: language.to_string(),
            content: String::new(),
        });
    }
    let truncated = bytes.len() > MAX_FILE_VIEW_BYTES;
    let slice = if truncated {
        &bytes[..MAX_FILE_VIEW_BYTES]
    } else {
        &bytes[..]
    };
    let content = String::from_utf8_lossy(slice).into_owned();
    let line_count = content.lines().count();
    Ok(RepoFileContent {
        path: clean_path,
        source: "local".to_string(),
        resolved_ref,
        is_binary: false,
        truncated,
        size,
        line_count,
        language: language.to_string(),
        content,
    })
}

#[cfg(test)]
mod browser_tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn test_sanitize_repo_subpath() {
        assert_eq!(sanitize_repo_subpath("").unwrap(), "");
        assert_eq!(sanitize_repo_subpath("/src/lib/").unwrap(), "src/lib");
        assert_eq!(sanitize_repo_subpath("src\\views").unwrap(), "src/views");
        assert!(sanitize_repo_subpath("../secret").is_err());
        assert!(sanitize_repo_subpath("src/../../etc/passwd").is_err());
    }

    #[test]
    fn test_extract_branch_from_decorations() {
        assert_eq!(
            extract_branch_from_decorations("HEAD -> main, origin/main, tag: v0.1.0"),
            Some("main".to_string())
        );
        assert_eq!(
            extract_branch_from_decorations("origin/canary"),
            Some("origin/canary".to_string())
        );
        assert_eq!(extract_branch_from_decorations("tag: v1.0.0"), None);
    }

    #[test]
    fn test_description_extractors() {
        assert_eq!(
            extract_description_from_package_json(r#"{"name":"app","description":"Demo app"}"#),
            Some("Demo app".to_string())
        );
        assert_eq!(
            extract_description_from_cargo_toml(
                "[package]\nname = \"demo\"\ndescription = \"Rust tool\"\n"
            ),
            Some("Rust tool".to_string())
        );
        assert_eq!(
            first_readme_paragraph(
                "# Title\n\n![badge](https://example.com)\n\nA clean desktop Git client.\n"
            ),
            "A clean desktop Git client."
        );
    }

    #[tokio::test]
    async fn test_browse_local_and_remote_files() {
        let tmp = TempDir::new().unwrap();
        let bare = tmp.path().join("remote.git");
        let work = tmp.path().join("work");
        fs::create_dir_all(&work).unwrap();
        fs::create_dir_all(work.join("src")).unwrap();

        let runner = GitRunner::with_options("git".to_string(), None, true, String::new());
        runner
            .run(tmp.path(), None, &["init", "--bare", "remote.git"], None)
            .await
            .unwrap();
        runner
            .run(&work, None, &["init", "-b", "main"], None)
            .await
            .unwrap();
        runner
            .run(&work, None, &["config", "user.name", "Test User"], None)
            .await
            .unwrap();
        runner
            .run(
                &work,
                None,
                &["config", "user.email", "test@example.com"],
                None,
            )
            .await
            .unwrap();

        fs::write(work.join("README.md"), "# Demo\n\nRemote version.\n").unwrap();
        fs::write(work.join("src/main.rs"), "fn main() {}\n").unwrap();
        runner.run(&work, None, &["add", "."], None).await.unwrap();
        runner
            .run(&work, None, &["commit", "-m", "initial commit"], None)
            .await
            .unwrap();
        runner
            .run(
                &work,
                None,
                &["remote", "add", "origin", bare.to_str().unwrap()],
                None,
            )
            .await
            .unwrap();
        runner
            .run(&work, None, &["push", "-u", "origin", "main"], None)
            .await
            .unwrap();

        // Modify locally only so local and remote views differ
        fs::write(work.join("README.md"), "# Demo\n\nLocal draft.\n").unwrap();
        fs::write(work.join("notes.txt"), "untracked").unwrap();

        let repo = TrackedRepo {
            id: "test-repo".to_string(),
            name: "demo".to_string(),
            path: work.to_string_lossy().into_owned(),
            pinned: false,
            color: "#3b82f6".to_string(),
            added_at: 0,
        };

        let local = browse_repo_files(&runner, &repo, "local", "")
            .await
            .unwrap();
        assert_eq!(local.source, "local");
        assert!(local.remote_ref_available);
        assert!(local.entries.iter().any(|e| e.name == "notes.txt"));
        assert!(local
            .readme_content
            .as_deref()
            .unwrap()
            .contains("Local draft."));

        let remote = browse_repo_files(&runner, &repo, "remote", "")
            .await
            .unwrap();
        assert_eq!(remote.source, "remote");
        assert_eq!(remote.resolved_ref, "origin/main");
        assert!(!remote.entries.iter().any(|e| e.name == "notes.txt"));
        assert!(remote
            .readme_content
            .as_deref()
            .unwrap()
            .contains("Remote version."));

        let sub = browse_repo_files(&runner, &repo, "remote", "src")
            .await
            .unwrap();
        assert_eq!(sub.entries.len(), 1);
        assert_eq!(sub.entries[0].name, "main.rs");

        let file = read_repo_file(&runner, &repo, "remote", "src/main.rs")
            .await
            .unwrap();
        assert_eq!(file.language, "Rust");
        assert!(file.content.contains("fn main()"));
    }
}
