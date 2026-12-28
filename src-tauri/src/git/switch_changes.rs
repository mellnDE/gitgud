use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use uuid::Uuid;

use crate::git::{operations, runner::GitRunner};
use crate::models::{AppError, TrackedRepo};

struct SavedChanges {
    reference: String,
    oid: String,
    message: String,
}

struct Worktree<'a> {
    runner: &'a GitRunner,
    repo: &'a TrackedRepo,
    root: &'a Path,
    scope_file: PathBuf,
    scope: Option<Uuid>,
}

impl<'a> Worktree<'a> {
    async fn open(runner: &'a GitRunner, repo: &'a TrackedRepo) -> Result<Self, AppError> {
        let root = Path::new(&repo.path);
        let git_dir = runner
            .run_silent(root, &["rev-parse", "--absolute-git-dir"], None, &[0])
            .await?;
        let scope_file =
            Path::new(git_dir.stdout.trim_end_matches(['\r', '\n'])).join("gitgud-worktree-id");
        let scope = match fs::read_to_string(&scope_file) {
            Ok(id) => Some(Uuid::parse_str(id.trim()).map_err(|_| {
                AppError::Git("The GitGud worktree identifier could not be read.".into())
            })?),
            Err(error) if error.kind() == ErrorKind::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            runner,
            repo,
            root,
            scope_file,
            scope,
        })
    }

    fn ensure_scope(&mut self) -> Result<Uuid, AppError> {
        if let Some(scope) = self.scope {
            return Ok(scope);
        }
        let scope = Uuid::new_v4();
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&self.scope_file)?;
        writeln!(file, "{scope}")?;
        file.sync_all()?;
        self.scope = Some(scope);
        Ok(scope)
    }

    async fn current_branch(&self) -> Result<Option<String>, AppError> {
        let out = self
            .runner
            .run_silent(self.root, &["symbolic-ref", "-q", "HEAD"], None, &[0, 1])
            .await?;
        Ok(out
            .stdout
            .trim()
            .strip_prefix("refs/heads/")
            .map(str::to_owned))
    }

    async fn has_changes(&self) -> Result<bool, AppError> {
        let out = self
            .runner
            .run_silent(
                self.root,
                &[
                    "status",
                    "--porcelain",
                    "--untracked-files=normal",
                    "--ignore-submodules=none",
                ],
                None,
                &[0],
            )
            .await?;
        Ok(!out.stdout.is_empty())
    }

    async fn run(&self, args: &[&str]) -> Result<(), AppError> {
        self.runner
            .run(
                self.root,
                Some((&self.repo.id, &self.repo.name)),
                args,
                None,
            )
            .await?;
        Ok(())
    }

    async fn saved_changes(&self, branch: &str) -> Result<Option<SavedChanges>, AppError> {
        let Some(scope) = self.scope else {
            return Ok(None);
        };
        let prefix = format!("On {branch}: GitGud switch {scope} ");
        let list = self
            .runner
            .run_silent(
                self.root,
                &["stash", "list", "--format=%gd%x00%H%x00%gs"],
                None,
                &[0],
            )
            .await?;
        Ok(list.stdout.lines().find_map(|line| {
            let mut fields = line.splitn(3, '\0');
            let reference = fields.next()?;
            let oid = fields.next()?;
            let message = fields.next()?;
            Uuid::parse_str(message.strip_prefix(&prefix)?).ok()?;
            Some(SavedChanges {
                reference: reference.to_owned(),
                oid: oid.to_owned(),
                message: message.to_owned(),
            })
        }))
    }

    async fn restore(&self, branch: &str, saved: &SavedChanges) -> Result<(), AppError> {
        if self.current_branch().await?.as_deref() != Some(branch) {
            return Err(AppError::Git("The checked-out branch changed.".into()));
        }
        if self.has_changes().await? || operations::detect_merge_state(self.root) != "none" {
            return Err(AppError::Git(
                "Finish the operation in progress and commit or stash existing changes before retrying.".into(),
            ));
        }
        self.run(&["stash", "apply", "--index", &saved.oid]).await?;

        // Other stash operations can move the saved entry while it is being applied.
        let entry = self
            .saved_changes(branch)
            .await?
            .filter(|entry| entry.oid == saved.oid && entry.message == saved.message);
        if let Some(entry) = entry {
            self.run(&["stash", "drop", &entry.reference]).await?;
        }
        Ok(())
    }
}

fn restore_error(branch: &str, failure: AppError) -> AppError {
    AppError::Git(format!(
        "Checked out: {branch}. GitGud kept the saved changes for {branch}. Use Restore Saved Changes in the branch menu after resolving any conflicts. {failure}"
    ))
}

pub async fn has_saved_changes(runner: &GitRunner, repo: &TrackedRepo) -> Result<bool, AppError> {
    let tree = Worktree::open(runner, repo).await?;
    match tree.current_branch().await? {
        Some(branch) => Ok(tree.saved_changes(&branch).await?.is_some()),
        None => Ok(false),
    }
}

pub async fn restore_saved_changes(runner: &GitRunner, repo: &TrackedRepo) -> Result<(), AppError> {
    let tree = Worktree::open(runner, repo).await?;
    let branch = tree.current_branch().await?.ok_or_else(|| {
        AppError::InvalidInput("Check out a local branch to restore its saved changes.".into())
    })?;
    if let Some(saved) = tree.saved_changes(&branch).await? {
        tree.restore(&branch, &saved)
            .await
            .map_err(|err| restore_error(&branch, err))?;
    }
    Ok(())
}

pub async fn switch_and_restore(
    runner: &GitRunner,
    repo: &TrackedRepo,
    target: &str,
) -> Result<(), AppError> {
    let mut tree = Worktree::open(runner, repo).await?;
    let source = tree.current_branch().await?.ok_or_else(|| {
        AppError::InvalidInput(
            "Check out a local branch before using Switch & Restore Changes.".into(),
        )
    })?;
    if source == target {
        return Ok(());
    }
    let status = operations::get_working_tree(runner, repo).await?;
    if !status.conflicts.is_empty() || status.merge_state != "none" {
        return Err(AppError::InvalidInput(
            "Finish the Git operation or resolve conflicts before switching branches.".into(),
        ));
    }
    if target.starts_with('-') {
        return Err(AppError::InvalidInput("Choose a local branch.".into()));
    }
    let target_ref = format!("refs/heads/{target}");
    runner
        .run_silent(
            tree.root,
            &["show-ref", "--verify", &target_ref],
            None,
            &[0],
        )
        .await?;

    let mut saved_source = None;
    if tree.has_changes().await? {
        if tree.saved_changes(&source).await?.is_some() {
            return Err(AppError::InvalidInput(format!(
                "{source} already has saved changes. Commit or stash the current changes, then use Restore Saved Changes."
            )));
        }
        let scope = tree.ensure_scope()?;
        let message = format!("GitGud switch {scope} {}", Uuid::new_v4());
        tree.run(&[
            "stash",
            "push",
            "--include-untracked",
            "--message",
            &message,
        ])
        .await?;
        saved_source = tree.saved_changes(&source).await?;
        if saved_source.is_none() || tree.has_changes().await? {
            return Err(AppError::Git(format!(
                "Checked out: {source}. Some changes could not be saved. If a snapshot was created, Restore Saved Changes is available in the branch menu."
            )));
        }
    }

    if let Err(failure) = tree
        .run(&["checkout", "--no-overwrite-ignore", target, "--"])
        .await
    {
        // A post-checkout hook can fail after HEAD has changed.
        if tree.current_branch().await?.as_deref() == Some(target) {
            let _ = tree
                .run(&["checkout", "--no-overwrite-ignore", &source, "--"])
                .await;
        }
        let current = tree.current_branch().await?;
        if current.as_deref() == Some(&source) {
            if let Some(saved) = saved_source {
                tree.restore(&source, &saved)
                    .await
                    .map_err(|err| restore_error(&source, err))?;
            }
        }
        let current = current.as_deref().unwrap_or("Detached HEAD");
        return Err(AppError::Git(format!(
            "Could not switch to {target}. Checked out: {current}. {failure}"
        )));
    }

    restore_saved_changes(runner, repo).await
}
