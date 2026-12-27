use std::path::Path;
use std::process::Stdio;
use std::time::Instant;

use chrono::Utc;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::models::{AppError, CommandLogEntry};

const MAX_LOG_OUTPUT_BYTES: usize = 8192;

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub duration_ms: u64,
}

#[derive(Clone)]
pub struct GitRunner {
    git_bin: String,
    log_tx: Option<broadcast::Sender<CommandLogEntry>>,
}

impl GitRunner {
    pub fn new(git_bin: String, log_tx: Option<broadcast::Sender<CommandLogEntry>>) -> Self {
        let bin = if git_bin.trim().is_empty() {
            "git".to_string()
        } else {
            git_bin.trim().to_string()
        };
        Self {
            git_bin: bin,
            log_tx,
        }
    }

    pub async fn run(
        &self,
        cwd: &Path,
        repo_meta: Option<(&str, &str)>,
        args: &[&str],
        stdin_data: Option<&[u8]>,
    ) -> Result<GitOutput, AppError> {
        self.run_allow_codes(cwd, repo_meta, args, stdin_data, &[0])
            .await
    }

    pub async fn run_allow_codes(
        &self,
        cwd: &Path,
        repo_meta: Option<(&str, &str)>,
        args: &[&str],
        stdin_data: Option<&[u8]>,
        allowed_codes: &[i32],
    ) -> Result<GitOutput, AppError> {
        let started = Instant::now();

        let mut cmd = Command::new(&self.git_bin);
        cmd.current_dir(cwd)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("LC_ALL", "C")
            .arg("-c")
            .arg("core.quotepath=false")
            .arg("-c")
            .arg("color.ui=never")
            .arg("-c")
            .arg("core.pager=cat")
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if stdin_data.is_some() {
            cmd.stdin(Stdio::piped());
        } else {
            cmd.stdin(Stdio::null());
        }

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| {
            AppError::Git(format!(
                "Failed to execute '{}': {}. Ensure git is installed and on PATH.",
                self.git_bin, e
            ))
        })?;

        if let Some(data) = stdin_data {
            if let Some(mut stdin) = child.stdin.take() {
                stdin.write_all(data).await?;
                stdin.shutdown().await?;
            }
        }

        let output = child.wait_with_output().await?;
        let duration_ms = started.elapsed().as_millis() as u64;
        let exit_code = output.status.code().unwrap_or(-1);
        let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
        let stderr = String::from_utf8_lossy(&output.stderr).into_owned();

        let display_cmd = format_command_display(args);
        if let Some(tx) = &self.log_tx {
            let entry = CommandLogEntry {
                id: Uuid::new_v4().to_string(),
                timestamp: Utc::now().timestamp(),
                repo_id: repo_meta.map(|(id, _)| id.to_string()),
                repo_name: repo_meta.map(|(_, name)| name.to_string()),
                command: display_cmd.clone(),
                exit_code,
                duration_ms,
                stdout: truncate_utf8(&stdout, MAX_LOG_OUTPUT_BYTES),
                stderr: truncate_utf8(&stderr, MAX_LOG_OUTPUT_BYTES),
            };
            let _ = tx.send(entry);
        }

        if !allowed_codes.contains(&exit_code) {
            let msg = if !stderr.trim().is_empty() {
                stderr.trim().to_string()
            } else if !stdout.trim().is_empty() {
                stdout.trim().to_string()
            } else {
                format!("Command exited with code {exit_code}: {display_cmd}")
            };
            return Err(AppError::Git(msg));
        }

        Ok(GitOutput {
            stdout,
            stderr,
            exit_code,
            duration_ms,
        })
    }
}

fn format_command_display(args: &[&str]) -> String {
    let mut parts = Vec::with_capacity(args.len() + 1);
    parts.push("git".to_string());
    for arg in args {
        if arg.contains(' ') || arg.contains('\t') {
            parts.push(format!("\"{}\"", arg.replace('"', "\\\"")));
        } else {
            parts.push((*arg).to_string());
        }
    }
    parts.join(" ")
}

fn truncate_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n… [output truncated]", &input[..end])
}

/// Tokenizes a user-entered git command string safely without invoking a shell.
pub fn parse_shell_args(input: &str) -> Result<Vec<String>, AppError> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut chars = input.chars().peekable();
    let mut in_single = false;
    let mut in_double = false;
    let mut has_token = false;

    while let Some(c) = chars.next() {
        match c {
            '\\' if !in_single => {
                if let Some(next) = chars.next() {
                    current.push(next);
                    has_token = true;
                } else {
                    return Err(AppError::InvalidInput(
                        "Trailing backslash in command".to_string(),
                    ));
                }
            }
            '\'' if !in_double => {
                in_single = !in_single;
                has_token = true;
            }
            '"' if !in_single => {
                in_double = !in_double;
                has_token = true;
            }
            ch if ch.is_whitespace() && !in_single && !in_double => {
                if has_token {
                    args.push(std::mem::take(&mut current));
                    has_token = false;
                }
            }
            _ => {
                current.push(c);
                has_token = true;
            }
        }
    }

    if in_single || in_double {
        return Err(AppError::InvalidInput(
            "Unclosed quote in command".to_string(),
        ));
    }
    if has_token {
        args.push(current);
    }

    if args.first().map(|s| s.as_str()) == Some("git") {
        args.remove(0);
    }

    Ok(args)
}
