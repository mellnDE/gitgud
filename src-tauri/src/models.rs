use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Git error: {0}")]
    Git(String),
    #[error("Repository not found: {0}")]
    RepoNotFound(String),
    #[error("Invalid path: {0}")]
    InvalidPath(String),
    #[error("Invalid input: {0}")]
    InvalidInput(String),
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("Network error: {0}")]
    Network(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackedRepo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub pinned: bool,
    pub color: String,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSummary {
    pub id: String,
    pub name: String,
    pub path: String,
    pub exists: bool,
    pub branch: String,
    pub is_detached: bool,
    pub head_oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub staged_count: usize,
    pub unstaged_count: usize,
    pub untracked_count: usize,
    pub conflict_count: usize,
    pub last_commit_message: Option<String>,
    pub last_commit_author: Option<String>,
    pub last_commit_time: Option<i64>,
    pub merge_state: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    pub orig_path: Option<String>,
    pub status: String,
    pub staged: bool,
    pub unstaged: bool,
    pub is_untracked: bool,
    pub is_conflict: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingTreeStatus {
    pub repo_id: String,
    pub branch: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub merge_state: String,
    pub staged: Vec<FileChange>,
    pub unstaged: Vec<FileChange>,
    pub conflicts: Vec<FileChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: String,
    pub old_line_no: Option<u32>,
    pub new_line_no: Option<u32>,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub index: usize,
    pub header: String,
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffResult {
    pub file_path: String,
    pub is_binary: bool,
    pub hunks: Vec<DiffHunk>,
    pub raw_header: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RefBadge {
    pub name: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitEntry {
    pub sha: String,
    pub short_sha: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub timestamp: i64,
    pub subject: String,
    pub refs: Vec<RefBadge>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileStat {
    pub path: String,
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    pub sha: String,
    pub short_sha: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub timestamp: i64,
    pub subject: String,
    pub body: String,
    pub refs: Vec<RefBadge>,
    pub files: Vec<CommitFileStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub is_current: bool,
    pub is_remote: bool,
    pub remote_name: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub last_commit_sha: String,
    pub last_commit_subject: String,
    pub last_commit_time: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    pub name: String,
    pub fetch_url: String,
    pub push_url: String,
    pub explicit_push_urls: Vec<String>,
    pub web_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagInfo {
    pub name: String,
    pub target_sha: String,
    pub message: String,
    pub timestamp: i64,
    pub is_annotated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    pub index: usize,
    pub reference: String,
    pub branch: String,
    pub message: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeatmapDay {
    pub date: String,
    pub count: usize,
    pub repos: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineBucket {
    pub label: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityCommitBrief {
    pub sha: String,
    pub short_sha: String,
    pub repo_id: String,
    pub repo_name: String,
    pub author: String,
    pub subject: String,
    pub timestamp: i64,
    #[serde(default)]
    pub branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityData {
    pub total_commits: usize,
    pub current_streak: usize,
    pub longest_streak: usize,
    pub most_active_weekday: String,
    pub active_repos_count: usize,
    pub heatmap: Vec<HeatmapDay>,
    pub daily: Vec<TimelineBucket>,
    pub weekly: Vec<TimelineBucket>,
    pub monthly: Vec<TimelineBucket>,
    pub commits_by_date: HashMap<String, Vec<ActivityCommitBrief>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub line_number: usize,
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub timestamp: i64,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContributorStat {
    pub name: String,
    pub email: String,
    pub commits: usize,
    pub percentage: f64,
    pub first_commit: i64,
    pub last_commit: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageStat {
    pub language: String,
    pub color: String,
    pub files: usize,
    pub bytes: u64,
    pub percentage: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotspotStat {
    pub path: String,
    pub touches: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyticsData {
    pub contributors: Vec<ContributorStat>,
    pub languages: Vec<LanguageStat>,
    pub hotspots: Vec<HotspotStat>,
    pub total_tracked_files: usize,
    pub total_commits_sampled: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandLogEntry {
    pub id: String,
    pub timestamp: i64,
    pub repo_id: Option<String>,
    pub repo_name: Option<String>,
    pub command: String,
    pub exit_code: i32,
    pub duration_ms: u64,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleVisibility {
    pub graph: bool,
    pub activity: bool,
    pub branches: bool,
    pub stashes: bool,
    pub files: bool,
    pub analytics: bool,
    pub command_log: bool,
    pub dashboard_heatmap: bool,
    pub dashboard_ahead_behind: bool,
    pub dashboard_quick_actions: bool,
    pub dashboard_paths: bool,
}

impl Default for ModuleVisibility {
    fn default() -> Self {
        Self {
            graph: true,
            activity: true,
            branches: true,
            stashes: true,
            files: true,
            analytics: false,
            command_log: true,
            dashboard_heatmap: true,
            dashboard_ahead_behind: true,
            dashboard_quick_actions: true,
            dashboard_paths: true,
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_repo_sort() -> String {
    "custom".to_string()
}

fn default_ui_zoom() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdentityProfile {
    pub id: String,
    pub label: String,
    pub user_name: String,
    pub user_email: String,
    #[serde(default)]
    pub match_hosts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub theme: String,
    pub layout_preset: String,
    pub visibility: ModuleVisibility,
    pub auto_fetch_enabled: bool,
    pub auto_fetch_interval_minutes: u64,
    #[serde(default)]
    pub auto_fetch_ssh: bool,
    pub preferred_editor: String,
    pub git_binary_path: String,
    pub check_updates: bool,
    #[serde(default)]
    pub allow_canary_updates: bool,
    #[serde(default = "default_ui_zoom")]
    pub ui_zoom: f64,
    #[serde(default = "default_true")]
    pub ssh_accept_new_hosts: bool,
    #[serde(default)]
    pub ssh_agent_socket: String,
    #[serde(default)]
    pub identity_profiles: Vec<IdentityProfile>,
    #[serde(default = "default_repo_sort")]
    pub repo_sort: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "dark".to_string(),
            layout_preset: "standard".to_string(),
            visibility: ModuleVisibility::default(),
            auto_fetch_enabled: true,
            auto_fetch_interval_minutes: 5,
            auto_fetch_ssh: false,
            preferred_editor: String::new(),
            git_binary_path: "git".to_string(),
            check_updates: true,
            allow_canary_updates: false,
            ui_zoom: default_ui_zoom(),
            ssh_accept_new_hosts: true,
            ssh_agent_socket: String::new(),
            identity_profiles: Vec::new(),
            repo_sort: default_repo_sort(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub repos: Vec<TrackedRepo>,
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredRepo {
    pub path: String,
    pub name: String,
    pub branch: String,
    pub already_tracked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelUpdateInfo {
    pub channel: String,
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub can_switch: bool,
    pub release_url: String,
    pub release_notes: String,
    pub can_install_in_app: bool,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub current_channel: String,
    pub stable: ChannelUpdateInfo,
    pub canary: Option<ChannelUpdateInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub channel: String,
    pub phase: String,
    pub percent: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub last_commit_sha: Option<String>,
    pub last_commit_subject: Option<String>,
    pub last_commit_time: Option<i64>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoBrowseOverview {
    pub source: String,
    pub resolved_ref: String,
    pub remote_ref_available: bool,
    pub remote_branch_label: Option<String>,
    pub current_path: String,
    pub entries: Vec<RepoFileEntry>,
    pub readme_path: Option<String>,
    pub readme_content: Option<String>,
    pub description: String,
    pub web_url: Option<String>,
    pub branch_count: usize,
    pub tag_count: usize,
    pub file_count: usize,
    pub languages: Vec<LanguageStat>,
    pub ahead: u32,
    pub behind: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFileContent {
    pub path: String,
    pub source: String,
    pub resolved_ref: String,
    pub is_binary: bool,
    pub truncated: bool,
    pub size: u64,
    pub line_count: usize,
    pub language: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCommandResult {
    pub command: String,
    pub exit_code: i32,
    pub duration_ms: u64,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshAgentCandidate {
    pub id: String,
    pub label: String,
    pub socket_path: String,
    pub source: String,
    pub key_count: usize,
    pub key_labels: Vec<String>,
    pub status: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshEnvironmentInfo {
    pub active_socket: Option<String>,
    pub active_label: Option<String>,
    pub active_key_count: usize,
    pub configured_socket: String,
    pub agents: Vec<SshAgentCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoIdentity {
    pub user_name: Option<String>,
    pub user_email: Option<String>,
    pub user_name_scope: Option<String>,
    pub user_email_scope: Option<String>,
    pub remote_name: Option<String>,
    pub push_url: Option<String>,
    pub transport: String,
    pub remote_host: Option<String>,
    pub credential_helper: Option<String>,
    pub push_account: Option<String>,
    pub ssh_identity_file: Option<String>,
    pub ssh_agent_name: Option<String>,
    pub ssh_agent_key_count: Option<usize>,
    pub matched_profile_id: Option<String>,
    pub matched_profile_label: Option<String>,
    pub matched_profile_mismatch: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTestResult {
    pub host: String,
    pub ssh_user: String,
    pub authenticated: bool,
    pub account_name: Option<String>,
    pub message: String,
    pub host_key_issue: bool,
    pub agent_used: Option<String>,
    pub suggested_name: Option<String>,
    pub suggested_email: Option<String>,
}
