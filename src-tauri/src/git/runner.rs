use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

use chrono::Utc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{broadcast, watch};
use uuid::Uuid;

use crate::git::ssh_env;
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
    ssh_accept_new_hosts: bool,
    ssh_agent_socket: String,
    cancel_rx: Option<watch::Receiver<u64>>,
    network_timeout_override: Option<Duration>,
    non_interactive_credentials: bool,
}

enum WaitOutcome {
    Exited(std::io::Result<std::process::ExitStatus>),
    TimedOut,
    Cancelled,
}

impl GitRunner {
    pub fn with_options(
        git_bin: String,
        log_tx: Option<broadcast::Sender<CommandLogEntry>>,
        ssh_accept_new_hosts: bool,
        ssh_agent_socket: String,
    ) -> Self {
        let bin = if git_bin.trim().is_empty() {
            "git".to_string()
        } else {
            git_bin.trim().to_string()
        };
        Self {
            git_bin: bin,
            log_tx,
            ssh_accept_new_hosts,
            ssh_agent_socket,
            cancel_rx: None,
            network_timeout_override: None,
            non_interactive_credentials: false,
        }
    }

    pub fn with_cancel_rx(mut self, cancel_rx: watch::Receiver<u64>) -> Self {
        self.cancel_rx = Some(cancel_rx);
        self
    }

    pub fn with_network_timeout(mut self, timeout: Duration) -> Self {
        self.network_timeout_override = Some(timeout);
        self
    }

    pub fn with_non_interactive_credentials(mut self) -> Self {
        self.non_interactive_credentials = true;
        self
    }

    pub fn ssh_agent_socket(&self) -> &str {
        &self.ssh_agent_socket
    }

    fn command_timeout(&self, args: &[&str]) -> Duration {
        if is_network_git_cmd(args) {
            if let Some(override_dur) = self.network_timeout_override {
                return override_dur;
            }
            match git_subcommand(args) {
                Some("clone") => Duration::from_secs(300),
                Some("pull" | "push") => Duration::from_secs(90),
                _ => Duration::from_secs(45),
            }
        } else {
            Duration::from_secs(120)
        }
    }

    fn apply_env(&self, cmd: &mut Command) {
        let login = ssh_env::get_login_shell_env();
        if let Some(path) = login.path.as_deref() {
            cmd.env("PATH", path);
        }
        if let Some(askpass) = login.ssh_askpass.as_deref() {
            if std::env::var_os("SSH_ASKPASS").is_none() {
                cmd.env("SSH_ASKPASS", askpass);
            }
        }
        if let Some(req) = login.ssh_askpass_require.as_deref() {
            if std::env::var_os("SSH_ASKPASS_REQUIRE").is_none() {
                cmd.env("SSH_ASKPASS_REQUIRE", req);
            }
        }
        if let Some(gnupg) = login.gnupghome.as_deref() {
            if std::env::var_os("GNUPGHOME").is_none() {
                cmd.env("GNUPGHOME", gnupg);
            }
        }
        if let Some(sock) = ssh_env::resolve_ssh_auth_sock_sync(&self.ssh_agent_socket) {
            cmd.env("SSH_AUTH_SOCK", sock);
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
        self.exec_internal(cwd, repo_meta, args, stdin_data, allowed_codes, true)
            .await
    }

    /// Runs git without emitting to the live command log broadcast channel.
    /// Must be used for sensitive helpers such as `git credential fill`.
    pub async fn run_silent(
        &self,
        cwd: &Path,
        args: &[&str],
        stdin_data: Option<&[u8]>,
        allowed_codes: &[i32],
    ) -> Result<GitOutput, AppError> {
        self.exec_internal(cwd, None, args, stdin_data, allowed_codes, false)
            .await
    }

    async fn has_custom_ssh_command(&self, cwd: &Path) -> bool {
        if std::env::var_os("GIT_SSH_COMMAND").is_some() || std::env::var_os("GIT_SSH").is_some() {
            return true;
        }
        let mut cmd = Command::new(&self.git_bin);
        self.apply_env(&mut cmd);
        cmd.current_dir(cwd)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("LC_ALL", "C")
            .args(["config", "--get", "core.sshCommand"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        match tokio::time::timeout(Duration::from_secs(5), cmd.output()).await {
            Ok(Ok(out)) => {
                out.status.success() && !String::from_utf8_lossy(&out.stdout).trim().is_empty()
            }
            _ => false,
        }
    }

    async fn exec_internal(
        &self,
        cwd: &Path,
        repo_meta: Option<(&str, &str)>,
        args: &[&str],
        stdin_data: Option<&[u8]>,
        allowed_codes: &[i32],
        emit_log: bool,
    ) -> Result<GitOutput, AppError> {
        let started = Instant::now();
        let is_network = is_network_git_cmd(args);
        let timeout = self.command_timeout(args);
        let inject_ssh_opts = is_network && !self.has_custom_ssh_command(cwd).await;

        let mut cmd = Command::new(&self.git_bin);
        self.apply_env(&mut cmd);
        cmd.current_dir(cwd)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("LC_ALL", "C")
            .arg("-c")
            .arg("core.quotepath=false")
            .arg("-c")
            .arg("color.ui=never")
            .arg("-c")
            .arg("core.pager=cat");

        if self.non_interactive_credentials {
            cmd.env("GCM_INTERACTIVE", "never");
        }

        if inject_ssh_opts {
            let ssh_bin = ssh_env::preferred_ssh_binary();
            let mut ssh_cmd = format!(
                "{ssh_bin} -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=2"
            );
            if self.ssh_accept_new_hosts {
                ssh_cmd.push_str(" -o StrictHostKeyChecking=accept-new");
            }
            cmd.arg("-c").arg(format!("core.sshCommand={ssh_cmd}"));
        }

        cmd.args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        if stdin_data.is_some() {
            cmd.stdin(Stdio::piped());
        } else {
            cmd.stdin(Stdio::null());
        }

        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.as_std_mut().process_group(0);
        }

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut cancel_rx = if is_network {
            self.cancel_rx.clone()
        } else {
            None
        };
        if let Some(ref mut rx) = cancel_rx {
            let _ = rx.borrow_and_update();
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

        let stdout_pipe = child.stdout.take();
        let stderr_pipe = child.stderr.take();

        let mut stdout_task = tokio::spawn(async move {
            let mut buf = Vec::new();
            if let Some(mut out) = stdout_pipe {
                let _ = out.read_to_end(&mut buf).await;
            }
            buf
        });
        let mut stderr_task = tokio::spawn(async move {
            let mut buf = Vec::new();
            if let Some(mut err) = stderr_pipe {
                let _ = err.read_to_end(&mut buf).await;
            }
            buf
        });

        let wait_outcome = tokio::select! {
            status = child.wait() => WaitOutcome::Exited(status),
            _ = tokio::time::sleep(timeout) => WaitOutcome::TimedOut,
            _ = async {
                match cancel_rx.as_mut() {
                    Some(rx) => {
                        if rx.changed().await.is_err() {
                            std::future::pending::<()>().await;
                        }
                    }
                    None => std::future::pending::<()>().await,
                }
            } => WaitOutcome::Cancelled,
        };

        let display_cmd = format_command_display(args);

        let status = match wait_outcome {
            WaitOutcome::Exited(res) => res?,
            WaitOutcome::TimedOut | WaitOutcome::Cancelled => {
                kill_process_tree(&mut child).await;
                let stdout_bytes = match tokio::time::timeout(
                    Duration::from_millis(200),
                    &mut stdout_task,
                )
                .await
                {
                    Ok(Ok(b)) => b,
                    _ => {
                        stdout_task.abort();
                        Vec::new()
                    }
                };
                let stderr_bytes = match tokio::time::timeout(
                    Duration::from_millis(200),
                    &mut stderr_task,
                )
                .await
                {
                    Ok(Ok(b)) => b,
                    _ => {
                        stderr_task.abort();
                        Vec::new()
                    }
                };
                let stdout = String::from_utf8_lossy(&stdout_bytes).into_owned();
                let mut stderr = String::from_utf8_lossy(&stderr_bytes).into_owned();
                let duration_ms = started.elapsed().as_millis() as u64;

                let msg = if matches!(wait_outcome, WaitOutcome::Cancelled) {
                    format!("Cancelled: {display_cmd}")
                } else {
                    let mut m = format!(
                        "Command timed out after {}s: {display_cmd}",
                        timeout.as_secs()
                    );
                    if is_network {
                        m.push_str(
                            "\n\nHint: If using Bitwarden, 1Password, or another SSH agent, check whether a vault unlock or key approval prompt is waiting in the background (or restart the SSH agent if it stopped responding after sleep). Otherwise check your network/VPN connection.",
                        );
                    }
                    m
                };

                if emit_log {
                    if let Some(tx) = &self.log_tx {
                        if !stderr.trim().is_empty() {
                            stderr.push('\n');
                        }
                        stderr.push_str(&msg);
                        let entry = CommandLogEntry {
                            id: Uuid::new_v4().to_string(),
                            timestamp: Utc::now().timestamp(),
                            repo_id: repo_meta.map(|(id, _)| id.to_string()),
                            repo_name: repo_meta.map(|(_, name)| name.to_string()),
                            command: display_cmd,
                            exit_code: -1,
                            duration_ms,
                            stdout: truncate_utf8(&stdout, MAX_LOG_OUTPUT_BYTES),
                            stderr: truncate_utf8(&stderr, MAX_LOG_OUTPUT_BYTES),
                        };
                        let _ = tx.send(entry);
                    }
                }

                return if is_network && matches!(wait_outcome, WaitOutcome::TimedOut) {
                    Err(AppError::Network(msg))
                } else {
                    Err(AppError::Git(msg))
                };
            }
        };

        let stdout_bytes =
            match tokio::time::timeout(Duration::from_secs(5), &mut stdout_task).await {
                Ok(Ok(b)) => b,
                _ => {
                    stdout_task.abort();
                    Vec::new()
                }
            };
        let stderr_bytes =
            match tokio::time::timeout(Duration::from_secs(5), &mut stderr_task).await {
                Ok(Ok(b)) => b,
                _ => {
                    stderr_task.abort();
                    Vec::new()
                }
            };

        let duration_ms = started.elapsed().as_millis() as u64;
        let exit_code = status.code().unwrap_or(-1);
        let stdout = String::from_utf8_lossy(&stdout_bytes).into_owned();
        let stderr = String::from_utf8_lossy(&stderr_bytes).into_owned();

        if emit_log {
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
        }

        if !allowed_codes.contains(&exit_code) {
            let mut msg = if !stderr.trim().is_empty() {
                stderr.trim().to_string()
            } else if !stdout.trim().is_empty() {
                stdout.trim().to_string()
            } else {
                format!("Command exited with code {exit_code}: {display_cmd}")
            };
            if msg.contains("Host key verification failed") {
                msg.push_str(
                    "\n\nHint: Run \"ssh -T git@<host>\" in Terminal or use \"Test SSH\" in GitGud. If the server key changed, remove the old entry from ~/.ssh/known_hosts.",
                );
            } else if msg.contains("Permission denied (publickey)") {
                msg.push_str(
                    "\n\nHint: Verify your SSH agent is unlocked (e.g. Bitwarden / 1Password / ssh-agent), check Settings → SSH Agent, or run \"Test SSH\".",
                );
            }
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

async fn kill_process_tree(child: &mut tokio::process::Child) {
    #[cfg(unix)]
    {
        if let Some(pid) = child.id() {
            if pid > 0 && pid <= i32::MAX as u32 {
                extern "C" {
                    fn kill(pid: std::ffi::c_int, sig: std::ffi::c_int) -> std::ffi::c_int;
                }
                unsafe {
                    kill(-(pid as std::ffi::c_int), 9);
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(pid) = child.id() {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let mut kill_cmd = Command::new("taskkill");
            kill_cmd
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            let _ = tokio::time::timeout(Duration::from_secs(3), kill_cmd.status()).await;
        }
    }

    let _ = child.start_kill();
    let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
}

fn git_subcommand<'a>(mut args: &[&'a str]) -> Option<&'a str> {
    while let ["-c", _, rest @ ..] = args {
        args = rest;
    }
    args.first().copied()
}

fn is_network_git_cmd(args: &[&str]) -> bool {
    matches!(
        git_subcommand(args),
        Some("clone" | "fetch" | "pull" | "push" | "ls-remote")
    )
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
