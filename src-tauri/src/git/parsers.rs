use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use chrono::{DateTime, Datelike, Duration, NaiveDate, Weekday};

use crate::models::{
    ActivityCommitBrief, ActivityData, BlameLine, CommitEntry, DiffHunk, DiffLine, DiffResult,
    FileChange, HeatmapDay, RefBadge, TimelineBucket,
};

#[derive(Debug, Default)]
pub struct ParsedStatus {
    pub head_oid: Option<String>,
    pub branch: String,
    pub is_detached: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub staged: Vec<FileChange>,
    pub unstaged: Vec<FileChange>,
    pub conflicts: Vec<FileChange>,
}

/// Parses output of `git status --porcelain=v2 --branch -z`.
pub fn parse_status_porcelain_v2_z(raw: &str) -> ParsedStatus {
    let mut parsed = ParsedStatus {
        branch: "(unborn)".to_string(),
        ..Default::default()
    };

    let mut iter = raw.split('\0');
    while let Some(entry) = iter.next() {
        if entry.is_empty() {
            continue;
        }

        if let Some(rest) = entry.strip_prefix("# ") {
            if let Some(oid) = rest.strip_prefix("branch.oid ") {
                if oid != "(initial)" {
                    parsed.head_oid = Some(oid.to_string());
                }
            } else if let Some(head) = rest.strip_prefix("branch.head ") {
                if head == "(detached)" {
                    parsed.is_detached = true;
                    parsed.branch = parsed
                        .head_oid
                        .as_deref()
                        .map(|o| o.chars().take(7).collect())
                        .unwrap_or_else(|| "HEAD".to_string());
                } else {
                    parsed.branch = head.to_string();
                }
            } else if let Some(upstream) = rest.strip_prefix("branch.upstream ") {
                parsed.upstream = Some(upstream.to_string());
            } else if let Some(ab) = rest.strip_prefix("branch.ab ") {
                for token in ab.split_whitespace() {
                    if let Some(a) = token.strip_prefix('+') {
                        parsed.ahead = a.parse().unwrap_or(0);
                    } else if let Some(b) = token.strip_prefix('-') {
                        parsed.behind = b.parse().unwrap_or(0);
                    }
                }
            }
            continue;
        }

        let mut parts = entry.splitn(2, ' ');
        let kind = parts.next().unwrap_or("");
        match kind {
            "1" => {
                // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
                let fields: Vec<&str> = entry.splitn(9, ' ').collect();
                if fields.len() == 9 {
                    let xy = fields[1];
                    let path = fields[8].to_string();
                    let mut chars = xy.chars();
                    let x = chars.next().unwrap_or('.');
                    let y = chars.next().unwrap_or('.');
                    if x != '.' {
                        parsed.staged.push(FileChange {
                            path: path.clone(),
                            orig_path: None,
                            status: x.to_string(),
                            staged: true,
                            unstaged: false,
                            is_untracked: false,
                            is_conflict: false,
                        });
                    }
                    if y != '.' {
                        parsed.unstaged.push(FileChange {
                            path,
                            orig_path: None,
                            status: y.to_string(),
                            staged: false,
                            unstaged: true,
                            is_untracked: false,
                            is_conflict: false,
                        });
                    }
                }
            }
            "2" => {
                // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
                let fields: Vec<&str> = entry.splitn(10, ' ').collect();
                let orig_path = iter.next().map(|s| s.to_string());
                if fields.len() == 10 {
                    let xy = fields[1];
                    let path = fields[9].to_string();
                    let mut chars = xy.chars();
                    let x = chars.next().unwrap_or('.');
                    let y = chars.next().unwrap_or('.');
                    if x != '.' {
                        parsed.staged.push(FileChange {
                            path: path.clone(),
                            orig_path: orig_path.clone(),
                            status: x.to_string(),
                            staged: true,
                            unstaged: false,
                            is_untracked: false,
                            is_conflict: false,
                        });
                    }
                    if y != '.' {
                        parsed.unstaged.push(FileChange {
                            path,
                            orig_path,
                            status: y.to_string(),
                            staged: false,
                            unstaged: true,
                            is_untracked: false,
                            is_conflict: false,
                        });
                    }
                }
            }
            "u" => {
                // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
                let fields: Vec<&str> = entry.splitn(11, ' ').collect();
                if fields.len() == 11 {
                    parsed.conflicts.push(FileChange {
                        path: fields[10].to_string(),
                        orig_path: None,
                        status: fields[1].to_string(),
                        staged: false,
                        unstaged: true,
                        is_untracked: false,
                        is_conflict: true,
                    });
                }
            }
            "?" => {
                if let Some(path) = entry.strip_prefix("? ") {
                    parsed.unstaged.push(FileChange {
                        path: path.to_string(),
                        orig_path: None,
                        status: "?".to_string(),
                        staged: false,
                        unstaged: true,
                        is_untracked: true,
                        is_conflict: false,
                    });
                }
            }
            _ => {}
        }
    }

    parsed
}

/// Parses a single-file unified diff output into structured hunks and lines.
pub fn parse_unified_diff(raw: &str, file_path: &str) -> DiffResult {
    let mut is_binary = false;
    let mut header_lines: Vec<String> = Vec::new();
    let mut hunks: Vec<DiffHunk> = Vec::new();
    let mut current_hunk: Option<DiffHunk> = None;
    let mut old_ln: u32 = 0;
    let mut new_ln: u32 = 0;

    for line in raw.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.starts_with("Binary files ") || line == "GIT binary patch" {
            is_binary = true;
            if current_hunk.is_none() {
                header_lines.push(line.to_string());
            }
            continue;
        }

        if line.starts_with("@@ ") {
            if let Some(h) = current_hunk.take() {
                hunks.push(h);
            }
            let (old_start, old_lines, new_start, new_lines) = parse_hunk_header(line);
            old_ln = old_start;
            new_ln = new_start;
            current_hunk = Some(DiffHunk {
                index: hunks.len(),
                header: line.to_string(),
                old_start,
                old_lines,
                new_start,
                new_lines,
                lines: Vec::new(),
            });
            continue;
        }

        if let Some(hunk) = current_hunk.as_mut() {
            if let Some(rest) = line.strip_prefix('+') {
                hunk.lines.push(DiffLine {
                    kind: "add".to_string(),
                    old_line_no: None,
                    new_line_no: Some(new_ln),
                    content: rest.to_string(),
                });
                new_ln += 1;
            } else if let Some(rest) = line.strip_prefix('-') {
                hunk.lines.push(DiffLine {
                    kind: "del".to_string(),
                    old_line_no: Some(old_ln),
                    new_line_no: None,
                    content: rest.to_string(),
                });
                old_ln += 1;
            } else if let Some(rest) = line.strip_prefix(' ') {
                hunk.lines.push(DiffLine {
                    kind: "context".to_string(),
                    old_line_no: Some(old_ln),
                    new_line_no: Some(new_ln),
                    content: rest.to_string(),
                });
                old_ln += 1;
                new_ln += 1;
            } else if line.starts_with('\\') {
                hunk.lines.push(DiffLine {
                    kind: "meta".to_string(),
                    old_line_no: None,
                    new_line_no: None,
                    content: line.to_string(),
                });
            }
        } else if !line.is_empty() {
            header_lines.push(line.to_string());
        }
    }

    if let Some(h) = current_hunk.take() {
        hunks.push(h);
    }

    DiffResult {
        file_path: file_path.to_string(),
        is_binary,
        hunks,
        raw_header: header_lines.join("\n"),
    }
}

fn parse_hunk_header(header: &str) -> (u32, u32, u32, u32) {
    // @@ -old_start,old_lines +new_start,new_lines @@ optional context
    let mut old_start = 0u32;
    let mut old_lines = 1u32;
    let mut new_start = 0u32;
    let mut new_lines = 1u32;

    let parts: Vec<&str> = header.split_whitespace().collect();
    if parts.len() >= 3 {
        if let Some(old_part) = parts[1].strip_prefix('-') {
            let mut nums = old_part.split(',');
            old_start = nums.next().and_then(|n| n.parse().ok()).unwrap_or(0);
            old_lines = nums.next().and_then(|n| n.parse().ok()).unwrap_or(1);
        }
        if let Some(new_part) = parts[2].strip_prefix('+') {
            let mut nums = new_part.split(',');
            new_start = nums.next().and_then(|n| n.parse().ok()).unwrap_or(0);
            new_lines = nums.next().and_then(|n| n.parse().ok()).unwrap_or(1);
        }
    }
    (old_start, old_lines, new_start, new_lines)
}

/// Reconstructs a valid unified diff patch containing only the selected hunk.
pub fn build_single_hunk_patch(diff: &DiffResult, hunk_index: usize) -> Option<String> {
    let hunk = diff.hunks.iter().find(|h| h.index == hunk_index)?;
    let mut out = String::new();

    if !diff.raw_header.is_empty() {
        out.push_str(&diff.raw_header);
        out.push('\n');
    } else {
        out.push_str(&format!("diff --git a/{0} b/{0}\n", diff.file_path));
        out.push_str(&format!("--- a/{}\n", diff.file_path));
        out.push_str(&format!("+++ b/{}\n", diff.file_path));
    }

    out.push_str(&hunk.header);
    out.push('\n');
    for line in &hunk.lines {
        match line.kind.as_str() {
            "add" => {
                out.push('+');
                out.push_str(&line.content);
            }
            "del" => {
                out.push('-');
                out.push_str(&line.content);
            }
            "context" => {
                out.push(' ');
                out.push_str(&line.content);
            }
            _ => {
                out.push_str(&line.content);
            }
        }
        out.push('\n');
    }

    Some(out)
}

/// Synthesizes an all-additions DiffResult for an untracked text file.
pub fn build_untracked_diff(file_path: &str, bytes: &[u8]) -> DiffResult {
    if bytes.iter().take(8192).any(|&b| b == 0) {
        return DiffResult {
            file_path: file_path.to_string(),
            is_binary: true,
            hunks: vec![],
            raw_header: format!(
                "diff --git a/{0} b/{0}\nnew file mode 100644\nBinary files /dev/null and b/{0} differ",
                file_path
            ),
        };
    }

    let text = String::from_utf8_lossy(bytes);
    let raw_lines: Vec<&str> = if text.is_empty() {
        Vec::new()
    } else {
        let trimmed = text.strip_suffix('\n').unwrap_or(&text);
        trimmed.split('\n').collect()
    };

    let count = raw_lines.len() as u32;
    let lines = raw_lines
        .into_iter()
        .enumerate()
        .map(|(i, content)| DiffLine {
            kind: "add".to_string(),
            old_line_no: None,
            new_line_no: Some((i as u32) + 1),
            content: content.strip_suffix('\r').unwrap_or(content).to_string(),
        })
        .collect();

    DiffResult {
        file_path: file_path.to_string(),
        is_binary: false,
        hunks: if count == 0 {
            vec![]
        } else {
            vec![DiffHunk {
                index: 0,
                header: format!("@@ -0,0 +1,{count} @@"),
                old_start: 0,
                old_lines: 0,
                new_start: 1,
                new_lines: count,
                lines,
            }]
        },
        raw_header: format!(
            "diff --git a/{0} b/{0}\nnew file mode 100644\n--- /dev/null\n+++ b/{0}",
            file_path
        ),
    }
}

/// Parses `git log` output delimited by `\x1e` (records) and `\x1f` (fields).
/// Expected format string: `%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s`
pub fn parse_commit_log(raw: &str, refs_map: &HashMap<String, Vec<RefBadge>>) -> Vec<CommitEntry> {
    let mut commits = Vec::new();
    for record in raw.split('\x1e') {
        let trimmed = record.trim_matches(|c| c == '\n' || c == '\r');
        if trimmed.is_empty() {
            continue;
        }
        let fields: Vec<&str> = trimmed.split('\x1f').collect();
        if fields.len() < 6 {
            continue;
        }
        let sha = fields[0].to_string();
        let short_sha = sha.chars().take(7).collect();
        let parents = if fields[1].trim().is_empty() {
            Vec::new()
        } else {
            fields[1]
                .split_whitespace()
                .map(|p| p.to_string())
                .collect()
        };
        let timestamp = fields[4].trim().parse::<i64>().unwrap_or(0);
        let refs = refs_map.get(&sha).cloned().unwrap_or_default();

        commits.push(CommitEntry {
            sha,
            short_sha,
            parents,
            author_name: fields[2].to_string(),
            author_email: fields[3].to_string(),
            timestamp,
            subject: fields[5].to_string(),
            refs,
        });
    }
    commits
}

/// Parses `git blame --line-porcelain` output into per-line blame entries.
pub fn parse_blame_porcelain(raw: &str) -> Vec<BlameLine> {
    let mut result = Vec::new();
    let mut author_cache: HashMap<String, (String, i64)> = HashMap::new();

    let mut current_sha = String::new();
    let mut current_line_no: usize = 0;
    let mut current_author: Option<String> = None;
    let mut current_time: Option<i64> = None;

    for line in raw.split('\n') {
        if let Some(content) = line.strip_prefix('\t') {
            if !current_sha.is_empty() {
                if let (Some(a), Some(t)) = (current_author.clone(), current_time) {
                    author_cache.insert(current_sha.clone(), (a, t));
                }
                let (author, timestamp) = author_cache
                    .get(&current_sha)
                    .cloned()
                    .unwrap_or_else(|| ("Unknown".to_string(), 0));
                result.push(BlameLine {
                    line_number: current_line_no,
                    short_sha: current_sha.chars().take(7).collect(),
                    sha: current_sha.clone(),
                    author,
                    timestamp,
                    content: content.strip_suffix('\r').unwrap_or(content).to_string(),
                });
            }
            current_sha.clear();
            current_author = None;
            current_time = None;
            continue;
        }

        if current_sha.is_empty() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 3 && parts[0].len() == 40 {
                current_sha = parts[0].to_string();
                current_line_no = parts[2].parse().unwrap_or(result.len() + 1);
            }
        } else if let Some(a) = line.strip_prefix("author ") {
            current_author = Some(a.to_string());
        } else if let Some(t) = line.strip_prefix("author-time ") {
            current_time = t.parse().ok();
        }
    }

    result
}

/// Converts SSH/HTTPS Git remote URLs into clickable browser URLs.
pub fn remote_url_to_web_url(url: &str) -> Option<String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return None;
    }

    let normalized = if let Some(rest) = trimmed.strip_prefix("git@") {
        let (host, path) = rest.split_once(':')?;
        format!("https://{host}/{path}")
    } else if let Some(rest) = trimmed.strip_prefix("ssh://") {
        let without_user = rest.split_once('@').map(|(_, r)| r).unwrap_or(rest);
        format!("https://{without_user}")
    } else if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        trimmed.to_string()
    } else {
        return None;
    };

    Some(
        normalized
            .strip_suffix(".git")
            .unwrap_or(&normalized)
            .to_string(),
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteEndpoint {
    pub transport: String,
    pub host: Option<String>,
    pub path: Option<String>,
    pub ssh_user: Option<String>,
    pub port: Option<u16>,
}

/// Parses a Git remote URL into transport, host, path, SSH user, and optional port.
pub fn parse_remote_endpoint(url: &str) -> RemoteEndpoint {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return RemoteEndpoint {
            transport: "none".to_string(),
            host: None,
            path: None,
            ssh_user: None,
            port: None,
        };
    }

    if let Some(rest) = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
    {
        let transport = if trimmed.starts_with("https://") {
            "https"
        } else {
            "http"
        };
        let (host_part, path_part) = match rest.split_once('/') {
            Some((h, p)) => (h, Some(p.to_string())),
            None => (rest, None),
        };
        let host = host_part
            .rsplit_once('@')
            .map(|(_, h)| h)
            .unwrap_or(host_part);
        return RemoteEndpoint {
            transport: transport.to_string(),
            host: (!host.is_empty()).then(|| host.to_string()),
            path: path_part,
            ssh_user: None,
            port: None,
        };
    }

    if ["ssh://", "git+ssh://", "ssh+git://"]
        .iter()
        .any(|prefix| trimmed.starts_with(prefix))
    {
        let parsed = reqwest::Url::parse(trimmed).ok();
        return RemoteEndpoint {
            transport: "ssh".to_string(),
            host: parsed
                .as_ref()
                .and_then(|url| url.host_str().map(str::to_owned)),
            path: parsed
                .as_ref()
                .and_then(|url| url.path().strip_prefix('/').map(str::to_owned)),
            ssh_user: parsed.as_ref().map(|url| {
                if url.username().is_empty() {
                    "git".to_string()
                } else {
                    url.username().to_string()
                }
            }),
            port: parsed.as_ref().and_then(reqwest::Url::port),
        };
    }

    // Git treats a colon before any slash as SCP syntax, including SSH aliases without a user.
    if !trimmed.contains("://") && (!trimmed.contains("::") || trimmed.contains("]:")) {
        let separator = if let Some(bracket) = trimmed.find('[') {
            let authority = &trimmed[..bracket];
            if authority.is_empty() || authority.ends_with('@') {
                trimmed[bracket..]
                    .find("]:")
                    .map(|index| bracket + index + 1)
            } else {
                trimmed.find(':')
            }
        } else {
            trimmed.find(':')
        };
        if let Some(separator) = separator {
            let authority = &trimmed[..separator];
            let path = &trimmed[separator + 1..];
            let windows_drive = authority.len() == 1
                && authority.as_bytes()[0].is_ascii_alphabetic()
                && (cfg!(windows) || path.starts_with(['/', '\\']));
            if !windows_drive && !authority.is_empty() && !authority.contains(['/', '\\']) {
                let (ssh_user, host) = authority
                    .rsplit_once('@')
                    .map(|(user, host)| (Some(user.to_string()), host))
                    .unwrap_or((None, authority));
                return RemoteEndpoint {
                    transport: "ssh".to_string(),
                    host: (!host.is_empty()).then(|| host.to_string()),
                    path: (!path.is_empty()).then(|| path.to_string()),
                    ssh_user,
                    port: None,
                };
            }
        }
    }

    RemoteEndpoint {
        transport: "local".to_string(),
        host: None,
        path: Some(trimmed.to_string()),
        ssh_user: None,
        port: None,
    }
}

/// An editable guess. SSH ports and login names do not describe the HTTPS endpoint.
pub fn suggest_https_fetch_url(ssh_url: &str) -> Option<String> {
    let endpoint = parse_remote_endpoint(ssh_url);
    if endpoint.transport != "ssh" {
        return None;
    }
    let host = endpoint.host?;
    let path = endpoint.path?;
    let path = path.trim_start_matches('/');
    if path.is_empty() || path.starts_with('~') || path.contains(['?', '#', '\\']) {
        return None;
    }
    let mut url = reqwest::Url::parse(&format!("https://{host}/")).ok()?;
    if url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    url.set_path(&format!("/{path}"));
    Some(url.into())
}

/// Parses output of `git config --show-scope --get <key>` into `(scope, value)`.
pub fn parse_scoped_config(raw: &str) -> (Option<String>, Option<String>) {
    let trimmed = raw.trim_end_matches(&['\r', '\n'][..]);
    if trimmed.is_empty() {
        return (None, None);
    }
    if let Some((scope, val)) = trimmed.split_once('\t') {
        let v = val.trim();
        let s = scope.trim();
        return (
            (!s.is_empty()).then(|| s.to_string()),
            (!v.is_empty()).then(|| v.to_string()),
        );
    }
    (None, Some(trimmed.trim().to_string()))
}

/// Extracts ONLY the `username=` field from `git credential fill` output.
/// Passwords and tokens are intentionally discarded.
pub fn parse_credential_fill_username(raw: &str) -> Option<String> {
    for line in raw.lines() {
        if let Some(val) = line.strip_prefix("username=") {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

/// Parses standard SSH greeting banners from GitHub, GitLab, Gitea/Forgejo, and Bitbucket.
pub fn parse_ssh_auth_banner(output: &str) -> (bool, Option<String>) {
    let lower = output.to_ascii_lowercase();
    for line in output.lines() {
        let t = line.trim();
        // Gitea / Forgejo: "Hi there, mellnDE! You've successfully authenticated..."
        if let Some(rest) = t.strip_prefix("Hi there, ") {
            if let Some(user) = rest.split('!').next() {
                let u = user.trim();
                if !u.is_empty() {
                    return (true, Some(u.to_string()));
                }
            }
        }
        // GitHub: "Hi mellnDE! You've successfully authenticated, ..."
        if let Some(rest) = t.strip_prefix("Hi ") {
            if let Some(user) = rest.split('!').next() {
                let u = user.trim();
                if !u.is_empty() && !u.eq_ignore_ascii_case("there") {
                    return (true, Some(u.to_string()));
                }
            }
        }
        // GitLab: "Welcome to GitLab, @mellnDE!"
        if let Some(rest) = t.strip_prefix("Welcome to GitLab, ") {
            if let Some(user) = rest.split('!').next() {
                let u = user.trim().trim_start_matches('@');
                if !u.is_empty() {
                    return (true, Some(u.to_string()));
                }
            }
        }
        // Bitbucket: "authenticated via ssh key." / "logged in as <user>."
        if let Some(rest) = t.strip_prefix("logged in as ") {
            let u = rest.trim().trim_end_matches('.');
            if !u.is_empty() {
                return (true, Some(u.to_string()));
            }
        }
    }

    if lower.contains("successfully authenticated") || lower.contains("authenticated via ssh key") {
        return (true, None);
    }
    (false, None)
}

/// Extracts the remote default branch name from `git ls-remote --symref <url> HEAD`.
pub fn parse_ls_remote_default_branch(stdout: &str) -> Option<String> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        let Some(rest) = trimmed.strip_prefix("ref:") else {
            continue;
        };
        let mut parts = rest.split_whitespace();
        let Some(ref_name) = parts.next() else {
            continue;
        };
        let Some(target) = parts.next() else {
            continue;
        };
        if target == "HEAD" {
            if let Some(branch) = ref_name.strip_prefix("refs/heads/") {
                let b = branch.trim();
                if !b.is_empty() {
                    return Some(b.to_string());
                }
            }
        }
    }
    None
}

/// Detects programming/config language name and chart color from a file path.
pub fn detect_language(path: &str) -> Option<(&'static str, &'static str)> {
    let p = Path::new(path);
    let file_name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if file_name.eq_ignore_ascii_case("Dockerfile") {
        return Some(("Dockerfile", "#38bdf8"));
    }
    if file_name.eq_ignore_ascii_case("Makefile") {
        return Some(("Makefile", "#94a3b8"));
    }
    if matches!(
        file_name,
        "pnpm-lock.yaml" | "package-lock.json" | "yarn.lock" | "Cargo.lock"
    ) {
        return None;
    }

    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())?;

    match ext.as_str() {
        "rs" => Some(("Rust", "#f97316")),
        "ts" | "tsx" | "mts" | "cts" => Some(("TypeScript", "#3b82f6")),
        "js" | "jsx" | "mjs" | "cjs" => Some(("JavaScript", "#eab308")),
        "py" | "pyi" => Some(("Python", "#22c55e")),
        "go" => Some(("Go", "#06b6d4")),
        "java" => Some(("Java", "#ea580c")),
        "kt" | "kts" => Some(("Kotlin", "#14b8a6")),
        "c" | "h" => Some(("C", "#64748b")),
        "cpp" | "cc" | "cxx" | "hpp" => Some(("C++", "#0284c7")),
        "cs" => Some(("C#", "#10b981")),
        "swift" => Some(("Swift", "#fb7185")),
        "rb" => Some(("Ruby", "#ef4444")),
        "php" => Some(("PHP", "#6366f1")),
        "html" | "htm" => Some(("HTML", "#e34c26")),
        "css" | "scss" | "sass" | "less" => Some(("CSS", "#38bdf8")),
        "json" | "jsonc" => Some(("JSON", "#94a3b8")),
        "toml" | "yaml" | "yml" | "ini" => Some(("Config", "#a3e635")),
        "md" | "mdx" => Some(("Markdown", "#60a5fa")),
        "sh" | "bash" | "zsh" | "fish" | "ps1" => Some(("Shell", "#4ade80")),
        "sql" => Some(("SQL", "#f59e0b")),
        "vue" | "svelte" => Some(("Frontend", "#2dd4bf")),
        _ => None,
    }
}

/// Computes heatmap grid (365 days), timeline buckets, streaks, and weekday stats.
pub fn compute_activity(commits: Vec<ActivityCommitBrief>, today: NaiveDate) -> ActivityData {
    let start_date = today - Duration::days(364);
    let mut counts: BTreeMap<NaiveDate, usize> = BTreeMap::new();
    let mut repos_by_day: HashMap<NaiveDate, HashSet<String>> = HashMap::new();
    let mut commits_by_date: HashMap<String, Vec<ActivityCommitBrief>> = HashMap::new();
    let mut weekday_counts = [0usize; 7];
    let mut active_repos: HashSet<String> = HashSet::new();

    for c in commits {
        let Some(dt) = DateTime::from_timestamp(c.timestamp, 0) else {
            continue;
        };
        let d = dt.date_naive();
        if d < start_date || d > today {
            continue;
        }
        *counts.entry(d).or_insert(0) += 1;
        repos_by_day
            .entry(d)
            .or_default()
            .insert(c.repo_name.clone());
        active_repos.insert(c.repo_id.clone());

        let idx = d.weekday().num_days_from_monday() as usize;
        weekday_counts[idx] += 1;

        let key = d.format("%Y-%m-%d").to_string();
        let list = commits_by_date.entry(key).or_default();
        if list.len() < 40 {
            list.push(c);
        }
    }

    for list in commits_by_date.values_mut() {
        list.sort_by_key(|a| std::cmp::Reverse(a.timestamp));
    }

    let mut heatmap = Vec::with_capacity(365);
    let mut total_commits = 0usize;
    let mut longest_streak = 0usize;
    let mut running = 0usize;

    for offset in 0..365 {
        let d = start_date + Duration::days(offset);
        let count = counts.get(&d).copied().unwrap_or(0);
        total_commits += count;
        if count > 0 {
            running += 1;
            if running > longest_streak {
                longest_streak = running;
            }
        } else {
            running = 0;
        }
        let mut repos: Vec<String> = repos_by_day
            .get(&d)
            .map(|s| s.iter().cloned().collect())
            .unwrap_or_default();
        repos.sort();

        heatmap.push(HeatmapDay {
            date: d.format("%Y-%m-%d").to_string(),
            count,
            repos,
        });
    }

    // Current streak: allow today to be 0 if yesterday had commits.
    let mut current_streak = 0usize;
    let mut cursor = if counts.get(&today).copied().unwrap_or(0) > 0 {
        today
    } else {
        today - Duration::days(1)
    };
    while cursor >= start_date && counts.get(&cursor).copied().unwrap_or(0) > 0 {
        current_streak += 1;
        cursor -= Duration::days(1);
    }

    // Daily (last 30 days)
    let daily: Vec<TimelineBucket> = (0..30)
        .rev()
        .map(|ago| {
            let d = today - Duration::days(ago);
            TimelineBucket {
                label: d.format("%b %d").to_string(),
                count: counts.get(&d).copied().unwrap_or(0),
            }
        })
        .collect();

    // Weekly (last 16 weeks)
    let weekly: Vec<TimelineBucket> = (0..16)
        .rev()
        .map(|w_ago| {
            let week_end = today - Duration::days(w_ago * 7);
            let week_start = week_end - Duration::days(6);
            let sum: usize = (0..7)
                .map(|d| {
                    counts
                        .get(&(week_start + Duration::days(d)))
                        .copied()
                        .unwrap_or(0)
                })
                .sum();
            TimelineBucket {
                label: week_start.format("%b %d").to_string(),
                count: sum,
            }
        })
        .collect();

    // Monthly (last 12 months)
    let mut month_map: BTreeMap<(i32, u32), usize> = BTreeMap::new();
    for (&d, &cnt) in &counts {
        *month_map.entry((d.year(), d.month())).or_insert(0) += cnt;
    }
    let mut monthly = Vec::with_capacity(12);
    let mut y = today.year();
    let mut m = today.month();
    for _ in 0..12 {
        let count = month_map.get(&(y, m)).copied().unwrap_or(0);
        let label_date = NaiveDate::from_ymd_opt(y, m, 1).unwrap_or(today);
        monthly.push(TimelineBucket {
            label: label_date.format("%b %y").to_string(),
            count,
        });
        if m == 1 {
            m = 12;
            y -= 1;
        } else {
            m -= 1;
        }
    }
    monthly.reverse();

    let (best_idx, best_val) = weekday_counts
        .iter()
        .enumerate()
        .max_by_key(|(_, &v)| v)
        .unwrap_or((0, &0));
    let most_active_weekday = if *best_val == 0 {
        "—".to_string()
    } else {
        match Weekday::try_from(best_idx as u8).unwrap_or(Weekday::Mon) {
            Weekday::Mon => "Monday",
            Weekday::Tue => "Tuesday",
            Weekday::Wed => "Wednesday",
            Weekday::Thu => "Thursday",
            Weekday::Fri => "Friday",
            Weekday::Sat => "Saturday",
            Weekday::Sun => "Sunday",
        }
        .to_string()
    };

    ActivityData {
        total_commits,
        current_streak,
        longest_streak,
        most_active_weekday,
        active_repos_count: active_repos.len(),
        heatmap,
        daily,
        weekly,
        monthly,
        commits_by_date,
    }
}
