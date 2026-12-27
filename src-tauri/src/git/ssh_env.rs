use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;

use tokio::process::Command as TokioCommand;

use crate::models::{SshAgentCandidate, SshEnvironmentInfo};

#[derive(Debug, Clone, Default)]
pub struct LoginShellEnv {
    pub path: Option<String>,
    pub ssh_auth_sock: Option<String>,
    pub ssh_askpass: Option<String>,
    pub ssh_askpass_require: Option<String>,
    pub gnupghome: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ResolvedSshAgent {
    pub socket_path: Option<String>,
    pub label: String,
}

static LOGIN_SHELL_ENV: OnceLock<LoginShellEnv> = OnceLock::new();

pub fn get_login_shell_env() -> &'static LoginShellEnv {
    LOGIN_SHELL_ENV.get_or_init(probe_login_shell_env)
}

#[cfg(unix)]
fn probe_login_shell_env() -> LoginShellEnv {
    use std::io::Read;
    use std::process::Command;
    use std::time::Instant;

    let shell = std::env::var("SHELL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && Path::new(s).exists())
        .unwrap_or_else(|| {
            if cfg!(target_os = "macos") && Path::new("/bin/zsh").exists() {
                "/bin/zsh".to_string()
            } else {
                "/bin/sh".to_string()
            }
        });

    let script = "printf '__GITGUD_ENV_START__\\0'; env -0; printf '\\0__GITGUD_ENV_END__'";
    let mut cmd = Command::new(&shell);
    cmd.args(["-ilc", script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut env_info = LoginShellEnv::default();

    if let Ok(mut child) = cmd.spawn() {
        let stdout_handle = child.stdout.take().map(|mut stdout| {
            std::thread::spawn(move || {
                let mut buf = Vec::new();
                let _ = stdout.read_to_end(&mut buf);
                buf
            })
        });

        let deadline = Instant::now() + Duration::from_secs(2);
        let mut exited = false;
        while Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(_)) => {
                    exited = true;
                    break;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                Err(_) => break,
            }
        }
        if !exited {
            let _ = child.kill();
            let _ = child.wait();
        }

        if let Some(handle) = stdout_handle {
            if exited {
                if let Ok(raw) = handle.join() {
                    env_info = parse_login_env_bytes(&raw);
                }
            }
        }
    }

    // Ensure Homebrew / usr/local bins are present on macOS even if login shell timed out.
    #[cfg(target_os = "macos")]
    {
        let base_path = env_info
            .path
            .clone()
            .or_else(|| std::env::var("PATH").ok())
            .unwrap_or_default();
        let mut parts: Vec<String> = base_path
            .split(':')
            .filter(|p| !p.is_empty())
            .map(ToString::to_string)
            .collect();
        for extra in ["/opt/homebrew/bin", "/usr/local/bin"] {
            if Path::new(extra).is_dir() && !parts.iter().any(|p| p == extra) {
                parts.push(extra.to_string());
            }
        }
        if !parts.is_empty() {
            env_info.path = Some(parts.join(":"));
        }
    }

    env_info
}

#[cfg(not(unix))]
fn probe_login_shell_env() -> LoginShellEnv {
    LoginShellEnv::default()
}

#[cfg(any(unix, test))]
pub fn parse_login_env_bytes(raw: &[u8]) -> LoginShellEnv {
    let start_marker = b"__GITGUD_ENV_START__\0";
    let end_marker = b"\0__GITGUD_ENV_END__";
    let mut out = LoginShellEnv::default();

    let Some(s_idx) = raw
        .windows(start_marker.len())
        .position(|w| w == start_marker)
    else {
        return out;
    };
    let after_start = &raw[s_idx + start_marker.len()..];
    let payload = match after_start
        .windows(end_marker.len())
        .position(|w| w == end_marker)
    {
        Some(e_idx) => &after_start[..e_idx],
        None => after_start,
    };

    for entry in payload.split(|b| *b == 0) {
        if entry.is_empty() {
            continue;
        }
        let text = String::from_utf8_lossy(entry);
        let Some((k, v)) = text.split_once('=') else {
            continue;
        };
        let v = v.trim().to_string();
        if v.is_empty() {
            continue;
        }
        match k {
            "PATH" => out.path = Some(v),
            "SSH_AUTH_SOCK" => out.ssh_auth_sock = Some(v),
            "SSH_ASKPASS" => out.ssh_askpass = Some(v),
            "SSH_ASKPASS_REQUIRE" => out.ssh_askpass_require = Some(v),
            "GNUPGHOME" => out.gnupghome = Some(v),
            _ => {}
        }
    }
    out
}

pub fn user_home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty())
}

pub fn expand_tilde(path: &str) -> String {
    let trimmed = path.trim();
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Some(home) = user_home_dir() {
            return home.join(rest).to_string_lossy().to_string();
        }
    } else if trimmed == "~" {
        if let Some(home) = user_home_dir() {
            return home.to_string_lossy().to_string();
        }
    }
    trimmed.to_string()
}

pub fn mask_home_path(path: &str) -> String {
    if let Some(home) = user_home_dir() {
        let home_str = home.to_string_lossy();
        return mask_home_path_with_home(path, &home_str);
    }
    path.to_string()
}

pub fn mask_home_path_with_home(path: &str, home: &str) -> String {
    let trimmed_home = home.trim_end_matches(['/', '\\']);
    if !trimmed_home.is_empty() {
        if let Some(rest) = path.strip_prefix(trimmed_home) {
            if rest.is_empty() {
                return "~".to_string();
            }
            if rest.starts_with('/') || rest.starts_with('\\') {
                return format!("~{rest}");
            }
        }
    }
    path.to_string()
}

pub fn preferred_ssh_binary() -> String {
    #[cfg(target_os = "windows")]
    {
        let sys_ssh = r"C:\Windows\System32\OpenSSH\ssh.exe";
        if Path::new(sys_ssh).exists() {
            return "C:/Windows/System32/OpenSSH/ssh.exe".to_string();
        }
    }
    "ssh".to_string()
}

fn preferred_ssh_add_binary() -> String {
    #[cfg(target_os = "windows")]
    {
        let sys_ssh_add = r"C:\Windows\System32\OpenSSH\ssh-add.exe";
        if Path::new(sys_ssh_add).exists() {
            return sys_ssh_add.to_string();
        }
    }
    "ssh-add".to_string()
}

pub fn classify_agent_label(socket_path: &str, fallback: &str) -> String {
    let lower = socket_path.to_ascii_lowercase();
    if lower.contains("bitwarden") {
        if lower.contains("containers/com.bitwarden.desktop") {
            "Bitwarden SSH Agent (App Store)".to_string()
        } else if lower.contains("snap/bitwarden") {
            "Bitwarden SSH Agent (Snap)".to_string()
        } else if lower.contains(".var/app/com.bitwarden.desktop") {
            "Bitwarden SSH Agent (Flatpak)".to_string()
        } else {
            "Bitwarden SSH Agent".to_string()
        }
    } else if lower.contains("1password") {
        "1Password SSH Agent".to_string()
    } else if lower.contains("secretive") {
        "Secretive SSH Agent".to_string()
    } else if lower.contains("gpg-agent") || lower.contains("gnupg") {
        "GPG SSH Agent".to_string()
    } else if lower.contains("gcr/ssh") || lower.contains("gnome-keyring") {
        "GNOME Keyring SSH Agent".to_string()
    } else if lower.contains("openssh-ssh-agent") {
        "Windows OpenSSH Agent (Bitwarden / 1Password / System)".to_string()
    } else {
        fallback.to_string()
    }
}

fn is_password_manager_agent(socket_path: &str) -> bool {
    let lower = socket_path.to_ascii_lowercase();
    lower.contains("bitwarden") || lower.contains("1password") || lower.contains("secretive")
}

/// Parses `ssh-add -l` lines like:
/// `256 SHA256:xxxx github (ED25519)` -> `"ED25519 · github"`.
/// Never emits private keys or raw key blobs.
pub fn parse_ssh_add_list(raw: &str) -> Vec<String> {
    let mut keys = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower.contains("no identities")
            || lower.contains("could not open a connection")
            || lower.contains("error fetching identities")
        {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(_bits) = parts.next() else {
            continue;
        };
        let Some(_fingerprint) = parts.next() else {
            continue;
        };
        let rest: Vec<&str> = parts.collect();
        if rest.is_empty() {
            keys.push("SSH key".to_string());
            continue;
        }
        let last = rest[rest.len() - 1];
        if last.starts_with('(') && last.ends_with(')') && last.len() > 2 {
            let key_type = &last[1..last.len() - 1];
            let comment = rest[..rest.len() - 1].join(" ");
            if comment.is_empty() || comment == "no comment" {
                keys.push(key_type.to_string());
            } else {
                keys.push(format!("{key_type} · {comment}"));
            }
        } else {
            keys.push(rest.join(" "));
        }
    }
    keys
}

#[cfg(unix)]
fn is_unix_socket(path: &str) -> bool {
    use std::os::unix::fs::FileTypeExt;
    std::fs::symlink_metadata(path)
        .map(|meta| meta.file_type().is_socket())
        .unwrap_or(false)
}

#[cfg(unix)]
fn collect_candidate_sockets(configured_socket: &str) -> Vec<(String, String, String)> {
    let mut candidates: Vec<(String, String, String)> = Vec::new();

    let cfg_trimmed = configured_socket.trim();
    if !cfg_trimmed.is_empty() && cfg_trimmed != "auto" {
        let expanded = expand_tilde(cfg_trimmed);
        let label = classify_agent_label(&expanded, "Custom SSH Agent");
        candidates.push((expanded, label, "custom".to_string()));
    }

    let mut push_unique = |path: String, fallback_label: &str, source: &str| {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return;
        }
        let expanded = expand_tilde(trimmed);
        if candidates.iter().any(|(p, _, _)| p == &expanded) {
            return;
        }
        if is_unix_socket(&expanded) {
            let label = classify_agent_label(&expanded, fallback_label);
            candidates.push((expanded, label, source.to_string()));
        }
    };

    let login_env = get_login_shell_env();
    if let Some(sock) = &login_env.ssh_auth_sock {
        push_unique(sock.clone(), "Login Shell SSH Agent", "login_shell");
    }

    if let Ok(proc_sock) = std::env::var("SSH_AUTH_SOCK") {
        push_unique(proc_sock, "System SSH Agent", "process");
    }

    if let Some(home) = user_home_dir() {
        let well_known = [
            (
                home.join(".bitwarden-ssh-agent.sock"),
                "Bitwarden SSH Agent",
            ),
            (
                home.join(
                    "Library/Containers/com.bitwarden.desktop/Data/.bitwarden-ssh-agent.sock",
                ),
                "Bitwarden SSH Agent (App Store)",
            ),
            (
                home.join("snap/bitwarden/current/.bitwarden-ssh-agent.sock"),
                "Bitwarden SSH Agent (Snap)",
            ),
            (
                home.join(".var/app/com.bitwarden.desktop/data/.bitwarden-ssh-agent.sock"),
                "Bitwarden SSH Agent (Flatpak)",
            ),
            (
                home.join("Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock"),
                "1Password SSH Agent",
            ),
            (home.join(".1password/agent.sock"), "1Password SSH Agent"),
            (
                home.join(
                    "Library/Containers/com.maxgoedjen.Secretive.SecretAgent/Data/socket.ssh",
                ),
                "Secretive SSH Agent",
            ),
            (home.join(".gnupg/S.gpg-agent.ssh"), "GPG SSH Agent"),
        ];
        for (p, label) in well_known {
            push_unique(p.to_string_lossy().to_string(), label, "detected");
        }
    }

    if let Ok(runtime_dir) = std::env::var("XDG_RUNTIME_DIR") {
        let rt = PathBuf::from(runtime_dir);
        push_unique(
            rt.join("gcr/ssh").to_string_lossy().to_string(),
            "GNOME Keyring SSH Agent",
            "detected",
        );
        push_unique(
            rt.join("gnupg/S.gpg-agent.ssh")
                .to_string_lossy()
                .to_string(),
            "GPG SSH Agent",
            "detected",
        );
    }

    candidates
}

async fn probe_agent_socket(socket_path: Option<&str>) -> (String, Vec<String>) {
    let mut cmd = TokioCommand::new(preferred_ssh_add_binary());
    cmd.arg("-l")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    if let Some(path) = get_login_shell_env().path.as_deref() {
        cmd.env("PATH", path);
    }
    if let Some(sock) = socket_path {
        cmd.env("SSH_AUTH_SOCK", sock);
    }
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = match tokio::time::timeout(Duration::from_millis(1500), cmd.output()).await {
        Ok(Ok(out)) => out,
        _ => return ("locked_or_unavailable".to_string(), Vec::new()),
    };

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined_lower = format!("{stdout}\n{stderr}").to_ascii_lowercase();
    let code = output.status.code().unwrap_or(-1);

    if code == 0 {
        let keys = parse_ssh_add_list(&stdout);
        let status = if keys.is_empty() { "empty" } else { "ready" };
        (status.to_string(), keys)
    } else if code == 1 && combined_lower.contains("no identities") {
        ("empty".to_string(), Vec::new())
    } else {
        ("locked_or_unavailable".to_string(), Vec::new())
    }
}

#[cfg(unix)]
struct ProbedAgent {
    path: String,
    label: String,
    source: String,
    status: String,
    key_count: usize,
    keys: Vec<String>,
}

pub async fn detect_ssh_agents(configured_socket: &str, probe_keys: bool) -> SshEnvironmentInfo {
    let cfg = configured_socket.trim().to_string();

    #[cfg(unix)]
    {
        let raw_candidates = collect_candidate_sockets(&cfg);
        let mut probed = Vec::with_capacity(raw_candidates.len());
        for (path, label, source) in raw_candidates {
            let (status, keys) = if probe_keys {
                probe_agent_socket(Some(&path)).await
            } else {
                ("detected".to_string(), Vec::new())
            };
            let key_count = keys.len();
            probed.push(ProbedAgent {
                path,
                label,
                source,
                status,
                key_count,
                keys,
            });
        }

        let active_idx = pick_active_candidate_index(&cfg, &probed);
        let mut agents = Vec::with_capacity(probed.len());
        let (mut active_socket, mut active_label, mut active_key_count) = (None, None, 0usize);

        for (i, item) in probed.into_iter().enumerate() {
            let is_active = active_idx == Some(i);
            if is_active {
                active_socket = Some(mask_home_path(&item.path));
                active_label = Some(item.label.clone());
                active_key_count = item.key_count;
            }
            agents.push(SshAgentCandidate {
                id: item.path.clone(),
                label: item.label,
                socket_path: mask_home_path(&item.path),
                source: item.source,
                key_count: item.key_count,
                key_labels: item.keys,
                status: item.status,
                is_active,
            });
        }

        SshEnvironmentInfo {
            active_socket,
            active_label,
            active_key_count,
            configured_socket: cfg,
            agents,
        }
    }

    #[cfg(windows)]
    {
        let pipe = r"\\.\pipe\openssh-ssh-agent".to_string();
        let (status, keys) = if probe_keys {
            probe_agent_socket(None).await
        } else {
            ("detected".to_string(), Vec::new())
        };
        let key_count = keys.len();
        let label = "Windows OpenSSH Agent (Bitwarden / 1Password / System)".to_string();
        let candidate = SshAgentCandidate {
            id: pipe.clone(),
            label: label.clone(),
            socket_path: pipe.clone(),
            source: "system".to_string(),
            key_count,
            key_labels: keys,
            status,
            is_active: true,
        };
        SshEnvironmentInfo {
            active_socket: Some(pipe),
            active_label: Some(label),
            active_key_count: key_count,
            configured_socket: cfg,
            agents: vec![candidate],
        }
    }
}

#[cfg(unix)]
fn pick_active_candidate_index(configured_socket: &str, probed: &[ProbedAgent]) -> Option<usize> {
    if probed.is_empty() {
        return None;
    }
    let cfg = configured_socket.trim();
    if !cfg.is_empty() && cfg != "auto" {
        let expanded = expand_tilde(cfg);
        return probed.iter().position(|a| a.path == expanded);
    }

    // 1. Prefer login-shell SSH_AUTH_SOCK if it exists and is usable.
    if let Some(login_sock) = get_login_shell_env().ssh_auth_sock.as_deref() {
        if let Some(idx) = probed.iter().position(|a| a.path == login_sock) {
            return Some(idx);
        }
    }

    // 2. Otherwise prefer a detected password-manager agent that has keys (or if system agent has 0 keys).
    let sys_idx = probed.iter().position(|a| a.source == "process");
    let sys_has_keys = sys_idx.map(|i| probed[i].key_count > 0).unwrap_or(false);

    if let Some(pm_ready_idx) = probed
        .iter()
        .position(|a| is_password_manager_agent(&a.path) && a.key_count > 0)
    {
        if !sys_has_keys {
            return Some(pm_ready_idx);
        }
    }

    if let Some(i) = sys_idx {
        if probed[i].key_count > 0 {
            return Some(i);
        }
    }

    if let Some(pm_any_idx) = probed
        .iter()
        .position(|a| is_password_manager_agent(&a.path))
    {
        return Some(pm_any_idx);
    }

    sys_idx.or(Some(0))
}

/// Fast synchronous resolution for Git subprocesses (`GitRunner::exec_internal`).
/// Never spawns `ssh-add` on every git call — relies on cached login-shell env and socket checks.
pub fn resolve_ssh_auth_sock_sync(configured_socket: &str) -> Option<String> {
    #[cfg(unix)]
    {
        let cfg = configured_socket.trim();
        if !cfg.is_empty() && cfg != "auto" {
            return Some(expand_tilde(cfg));
        }
        if let Some(sock) = get_login_shell_env().ssh_auth_sock.as_deref() {
            if is_unix_socket(sock) {
                return Some(sock.to_string());
            }
        }
        if let Ok(proc_sock) = std::env::var("SSH_AUTH_SOCK") {
            let trimmed = proc_sock.trim();
            if !trimmed.is_empty() && is_unix_socket(trimmed) {
                // Only override an existing process socket with a known password-manager socket if it isn't one already.
                if is_password_manager_agent(trimmed) {
                    return Some(trimmed.to_string());
                }
            }
        }
        if let Some(home) = user_home_dir() {
            for rel in [
                ".bitwarden-ssh-agent.sock",
                "Library/Containers/com.bitwarden.desktop/Data/.bitwarden-ssh-agent.sock",
                "snap/bitwarden/current/.bitwarden-ssh-agent.sock",
                ".var/app/com.bitwarden.desktop/data/.bitwarden-ssh-agent.sock",
                "Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock",
                ".1password/agent.sock",
                "Library/Containers/com.maxgoedjen.Secretive.SecretAgent/Data/socket.ssh",
            ] {
                let candidate = home.join(rel);
                let s = candidate.to_string_lossy().to_string();
                if is_unix_socket(&s) {
                    return Some(s);
                }
            }
        }
        std::env::var("SSH_AUTH_SOCK")
            .ok()
            .filter(|s| !s.trim().is_empty())
    }

    #[cfg(not(unix))]
    {
        let _ = configured_socket;
        None
    }
}

/// Synchronous, zero-IPC resolution of the active SSH agent label & socket path.
/// Never invokes `ssh-add -l`, so it can never trigger password-manager unlock prompts.
pub fn resolve_ssh_agent_passive(configured_socket: &str) -> ResolvedSshAgent {
    #[cfg(unix)]
    {
        let sock = resolve_ssh_auth_sock_sync(configured_socket);
        if let Some(ref s) = sock {
            return ResolvedSshAgent {
                label: classify_agent_label(s, "SSH Agent"),
                socket_path: sock,
            };
        }
        let cfg = configured_socket.trim();
        if !cfg.is_empty() && cfg != "auto" {
            let expanded = expand_tilde(cfg);
            return ResolvedSshAgent {
                label: classify_agent_label(&expanded, "Custom SSH Agent"),
                socket_path: Some(expanded),
            };
        }
        ResolvedSshAgent {
            socket_path: None,
            label: "None detected".to_string(),
        }
    }

    #[cfg(windows)]
    {
        let _ = configured_socket;
        ResolvedSshAgent {
            socket_path: None,
            label: "Windows OpenSSH Agent (Bitwarden / 1Password / System)".to_string(),
        }
    }
}
