use std::path::Path;

use serde::Serialize;

use crate::git::operations::create_branch;
use crate::git::runner::GitRunner;
use crate::models::{AppError, TrackedRepo};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareCommit {
    sha: String,
    subject: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchComparison {
    base_only: u32,
    head_only: u32,
    commits: Vec<CompareCommit>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReflogEntry {
    sha: String,
    selector: String,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    branch: Option<String>,
    head: Option<String>,
    bare: bool,
    locked: bool,
    prunable: bool,
    is_main: bool,
    is_current: bool,
}

async fn commit_for_ref(
    runner: &GitRunner,
    root: &Path,
    revision: &str,
) -> Result<String, AppError> {
    let revision = revision.trim();
    if revision.is_empty() || revision.chars().any(|c| c.is_control()) {
        return Err(AppError::InvalidInput("Choose a branch or commit.".into()));
    }
    let spec = format!("{revision}^{{commit}}");
    let result = runner
        .run_silent(
            root,
            &["rev-parse", "--verify", "--end-of-options", &spec],
            None,
            &[0],
        )
        .await?;
    Ok(result.stdout.trim().to_owned())
}

async fn branch_ref(runner: &GitRunner, root: &Path, name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() || name.starts_with('-') || name == "HEAD" {
        return Err(AppError::InvalidInput("Enter a valid branch name.".into()));
    }
    let reference = format!("refs/heads/{name}");
    runner
        .run_silent(root, &["check-ref-format", &reference], None, &[0])
        .await?;
    Ok(reference)
}

pub async fn publish_branch(
    runner: &GitRunner,
    repo: &TrackedRepo,
    name: &str,
    remote: &str,
    start_point: Option<&str>,
    checkout: bool,
) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    let name = name.trim();
    let reference = branch_ref(runner, root, name).await?;
    let urls = runner
        .run_silent(
            root,
            &["remote", "get-url", "--push", "--all", "--", remote],
            None,
            &[0],
        )
        .await?;
    if urls.stdout.lines().count() != 1 {
        return Err(AppError::InvalidInput(
            "Select a remote with one Push URL.".into(),
        ));
    }
    if let Some(start_point) = start_point {
        let start = commit_for_ref(runner, root, start_point).await?;
        create_branch(runner, repo, name, Some(&start), checkout).await?;
    }

    // An empty expected value allows creating a ref only when it does not exist.
    // Git reports an identical already-published tip as up to date on retry.
    let lease = format!("--force-with-lease={reference}:");
    let refspec = format!("{reference}:{reference}");
    runner
        .run(
            root,
            meta,
            &[
                "push",
                "--set-upstream",
                "--no-follow-tags",
                "--recurse-submodules=no",
                &lease,
                "--",
                remote,
                &refspec,
            ],
            None,
        )
        .await
        .map_err(|error| {
            if start_point.is_some() {
                AppError::Git(format!(
                    "Local branch '{name}' was created. Retry Publish from Local Branches. {error}"
                ))
            } else {
                error
            }
        })?;
    Ok(())
}

pub async fn compare_branches(
    runner: &GitRunner,
    repo: &TrackedRepo,
    base: &str,
    head: &str,
) -> Result<BranchComparison, AppError> {
    let root = Path::new(&repo.path);
    let base = commit_for_ref(runner, root, base).await?;
    let head = commit_for_ref(runner, root, head).await?;
    let range = format!("{base}...{head}");
    let counts = runner
        .run_silent(
            root,
            &["rev-list", "--left-right", "--count", &range],
            None,
            &[0],
        )
        .await?;
    let mut parts = counts.stdout.split_whitespace().map(str::parse::<u32>);
    let (Some(Ok(base_only)), Some(Ok(head_only))) = (parts.next(), parts.next()) else {
        return Err(AppError::Git(
            "Git did not return valid branch counts.".into(),
        ));
    };
    let range = format!("{base}..{head}");
    let log = runner
        .run_silent(
            root,
            &["log", "--max-count=30", "--format=%H%x00%s", &range, "--"],
            None,
            &[0],
        )
        .await?;
    let commits = log
        .stdout
        .lines()
        .filter_map(|line| {
            let (sha, subject) = line.split_once('\0')?;
            Some(CompareCommit {
                sha: sha.to_owned(),
                subject: subject.to_owned(),
            })
        })
        .collect();
    Ok(BranchComparison {
        base_only,
        head_only,
        commits,
    })
}

pub async fn list_head_reflog(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<Vec<ReflogEntry>, AppError> {
    let root = Path::new(&repo.path);
    let log = runner
        .run_silent(
            root,
            &[
                "reflog",
                "show",
                "--max-count=75",
                "--format=%H%x00%gD%x00%gs",
                "HEAD",
            ],
            None,
            &[0],
        )
        .await?;
    Ok(log
        .stdout
        .lines()
        .filter_map(|line| {
            let mut fields = line.splitn(3, '\0');
            Some(ReflogEntry {
                sha: fields.next()?.to_owned(),
                selector: fields.next()?.to_owned(),
                message: fields.next()?.to_owned(),
            })
        })
        .collect())
}

pub async fn list_worktrees(
    runner: &GitRunner,
    repo: &TrackedRepo,
) -> Result<Vec<WorktreeInfo>, AppError> {
    let result = runner
        .run_silent(
            Path::new(&repo.path),
            &["worktree", "list", "--porcelain", "-z"],
            None,
            &[0],
        )
        .await?;
    let current = Path::new(&repo.path).canonicalize()?;
    Ok(result
        .stdout
        .split("\0\0")
        .enumerate()
        .filter_map(|(index, item)| {
            let path = item.split('\0').next()?.strip_prefix("worktree ")?;
            let mut entry = WorktreeInfo {
                path: path.to_owned(),
                branch: None,
                head: None,
                bare: false,
                locked: false,
                prunable: false,
                is_main: index == 0,
                is_current: Path::new(path)
                    .canonicalize()
                    .is_ok_and(|path| path == current),
            };
            for field in item.split('\0').skip(1) {
                match field.split_once(' ').unwrap_or((field, "")) {
                    ("branch", name) => {
                        entry.branch = name.strip_prefix("refs/heads/").map(str::to_owned)
                    }
                    ("HEAD", sha) => entry.head = Some(sha.to_owned()),
                    ("bare", _) => entry.bare = true,
                    ("locked", _) => entry.locked = true,
                    ("prunable", _) => entry.prunable = true,
                    _ => {}
                }
            }
            Some(entry)
        })
        .collect())
}

pub async fn add_worktree(
    runner: &GitRunner,
    repo: &TrackedRepo,
    path: &str,
    start_point: &str,
    new_branch: Option<&str>,
) -> Result<(), AppError> {
    let root = Path::new(&repo.path);
    let path = path.trim();
    if !Path::new(path).is_absolute() || path.chars().any(|c| c.is_control()) {
        return Err(AppError::InvalidPath(
            "Choose an absolute worktree folder path.".into(),
        ));
    }
    let meta = Some((repo.id.as_str(), repo.name.as_str()));
    if let Some(branch) = new_branch {
        branch_ref(runner, root, branch).await?;
        let start = commit_for_ref(runner, root, start_point).await?;
        runner
            .run(
                root,
                meta,
                &["worktree", "add", "-b", branch.trim(), "--", path, &start],
                None,
            )
            .await?;
    } else {
        let branch = start_point.trim();
        let reference = branch_ref(runner, root, branch).await?;
        runner
            .run_silent(root, &["show-ref", "--verify", &reference], None, &[0])
            .await?;
        runner
            .run(root, meta, &["worktree", "add", "--", path, branch], None)
            .await?;
    }
    Ok(())
}

pub async fn remove_worktree(
    runner: &GitRunner,
    repo: &TrackedRepo,
    path: &str,
) -> Result<(), AppError> {
    let entry = list_worktrees(runner, repo)
        .await?
        .into_iter()
        .find(|entry| entry.path == path)
        .ok_or_else(|| AppError::InvalidPath("Choose a listed worktree.".into()))?;
    if entry.is_main || entry.is_current {
        return Err(AppError::InvalidInput(
            "The main worktree and the open worktree are protected.".into(),
        ));
    }
    runner
        .run(
            Path::new(&repo.path),
            Some((&repo.id, &repo.name)),
            &["worktree", "remove", "--", path],
            None,
        )
        .await?;
    Ok(())
}
