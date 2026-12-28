export interface TrackedRepo {
  id: string;
  name: string;
  path: string;
  pinned: boolean;
  color: string;
  addedAt: number;
}

export interface RepoSummary {
  id: string;
  name: string;
  path: string;
  exists: boolean;
  branch: string;
  isDetached: boolean;
  headOid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  conflictCount: number;
  lastCommitMessage: string | null;
  lastCommitAuthor: string | null;
  lastCommitTime: number | null;
  mergeState: 'none' | 'merge' | 'rebase' | 'cherry-pick' | 'revert' | string;
  error: string | null;
}

export interface FileChange {
  path: string;
  origPath: string | null;
  status: string;
  staged: boolean;
  unstaged: boolean;
  isUntracked: boolean;
  isConflict: boolean;
}

export interface WorkingTreeStatus {
  repoId: string;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  mergeState: string;
  staged: FileChange[];
  unstaged: FileChange[];
  conflicts: FileChange[];
}

export interface DiffLine {
  kind: 'context' | 'add' | 'del' | 'meta' | string;
  oldLineNo: number | null;
  newLineNo: number | null;
  content: string;
}

export interface DiffHunk {
  index: number;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffResult {
  filePath: string;
  isBinary: boolean;
  hunks: DiffHunk[];
  rawHeader: string;
}

export interface RefBadge {
  name: string;
  kind: 'head' | 'local' | 'remote' | 'tag' | string;
}

export interface CommitEntry {
  sha: string;
  shortSha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  timestamp: number;
  subject: string;
  refs: RefBadge[];
}

export interface CommitFileStat {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface CommitDetail {
  sha: string;
  shortSha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  timestamp: number;
  subject: string;
  body: string;
  refs: RefBadge[];
  files: CommitFileStat[];
}

export interface BranchInfo {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  remoteName: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  lastCommitSha: string;
  lastCommitSubject: string;
  lastCommitTime: number;
}

export interface BranchComparison {
  baseOnly: number;
  headOnly: number;
  commits: { sha: string; subject: string }[];
}

export interface ReflogEntry {
  sha: string;
  selector: string;
  message: string;
}

export interface UndoLastCommitInfo {
  branch: string;
  head: string;
  target: string;
  subject: string;
  published: boolean;
}

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  head: string | null;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
  isMain: boolean;
  isCurrent: boolean;
}

export interface RemoteInfo {
  name: string;
  fetchUrl: string;
  pushUrl: string;
  explicitPushUrls: string[];
  webUrl: string | null;
}

export interface TagInfo {
  name: string;
  targetSha: string;
  message: string;
  timestamp: number;
  isAnnotated: boolean;
}

export interface StashEntry {
  index: number;
  reference: string;
  branch: string;
  message: string;
  timestamp: number;
}

export interface HeatmapDay {
  date: string;
  count: number;
  repos: string[];
}

export interface TimelineBucket {
  label: string;
  count: number;
}

export interface ActivityCommitBrief {
  sha: string;
  shortSha: string;
  repoId: string;
  repoName: string;
  author: string;
  subject: string;
  timestamp: number;
  branch?: string | null;
}

export interface ActivityData {
  totalCommits: number;
  currentStreak: number;
  longestStreak: number;
  mostActiveWeekday: string;
  activeReposCount: number;
  heatmap: HeatmapDay[];
  daily: TimelineBucket[];
  weekly: TimelineBucket[];
  monthly: TimelineBucket[];
  commitsByDate: Record<string, ActivityCommitBrief[]>;
}

export interface BlameLine {
  lineNumber: number;
  sha: string;
  shortSha: string;
  author: string;
  timestamp: number;
  content: string;
}

export interface ContributorStat {
  name: string;
  email: string;
  commits: number;
  percentage: number;
  firstCommit: number;
  lastCommit: number;
}

export interface LanguageStat {
  language: string;
  color: string;
  files: number;
  bytes: number;
  percentage: number;
}

export interface HotspotStat {
  path: string;
  touches: number;
}

export interface AnalyticsData {
  contributors: ContributorStat[];
  languages: LanguageStat[];
  hotspots: HotspotStat[];
  totalTrackedFiles: number;
  totalCommitsSampled: number;
}

export interface CommandLogEntry {
  id: string;
  timestamp: number;
  repoId: string | null;
  repoName: string | null;
  command: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
}

export interface ModuleVisibility {
  graph: boolean;
  activity: boolean;
  branches: boolean;
  stashes: boolean;
  files: boolean;
  analytics: boolean;
  commandLog: boolean;
  dashboardHeatmap: boolean;
  dashboardAheadBehind: boolean;
  dashboardQuickActions: boolean;
  dashboardPaths: boolean;
}

export type ThemeMode = 'dark' | 'light' | 'system';
export type LayoutPreset = 'minimal' | 'standard' | 'power' | 'custom';
export type RepoSortMode = 'custom' | 'name' | 'recent' | 'changes' | 'behind';
export type RepoTab =
  | 'changes'
  | 'graph'
  | 'activity'
  | 'branches'
  | 'stashes'
  | 'files'
  | 'analytics';

export interface IdentityProfile {
  id: string;
  label: string;
  userName: string;
  userEmail: string;
  matchHosts: string[];
}

export interface AppSettings {
  theme: ThemeMode;
  layoutPreset: LayoutPreset;
  visibility: ModuleVisibility;
  autoFetchEnabled: boolean;
  autoFetchIntervalMinutes: number;
  autoFetchSsh: boolean;
  preferredEditor: string;
  gitBinaryPath: string;
  checkUpdates: boolean;
  allowCanaryUpdates: boolean;
  uiZoom: number;
  sshAcceptNewHosts: boolean;
  sshAgentSocket: string;
  identityProfiles: IdentityProfile[];
  repoSort: RepoSortMode;
}

export interface AppConfig {
  repos: TrackedRepo[];
  settings: AppSettings;
}

export interface DiscoveredRepo {
  path: string;
  name: string;
  branch: string;
  alreadyTracked: boolean;
}

export interface ChannelUpdateInfo {
  channel: 'stable' | 'canary' | string;
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  canSwitch: boolean;
  releaseUrl: string;
  releaseNotes: string;
  canInstallInApp: boolean;
  available: boolean;
}

export interface UpdateCheckResult {
  currentVersion: string;
  currentChannel: 'stable' | 'canary' | string;
  stable: ChannelUpdateInfo;
  canary: ChannelUpdateInfo | null;
}

export interface UpdateProgressEvent {
  channel: 'stable' | 'canary' | string;
  phase: 'downloading' | 'installing' | 'restarting' | string;
  percent: number | null;
}

export interface RepoFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  lastCommitSha: string | null;
  lastCommitSubject: string | null;
  lastCommitTime: number | null;
  status: string | null;
}

export interface RepoBrowseOverview {
  source: 'local' | 'remote' | string;
  resolvedRef: string;
  remoteRefAvailable: boolean;
  remoteBranchLabel: string | null;
  currentPath: string;
  entries: RepoFileEntry[];
  readmePath: string | null;
  readmeContent: string | null;
  description: string;
  webUrl: string | null;
  branchCount: number;
  tagCount: number;
  fileCount: number;
  languages: LanguageStat[];
  ahead: number;
  behind: number;
}

export interface RepoFileContent {
  path: string;
  source: 'local' | 'remote' | string;
  resolvedRef: string;
  isBinary: boolean;
  truncated: boolean;
  size: number;
  lineCount: number;
  language: string;
  content: string;
}

export interface CustomCommandResult {
  command: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
}

export interface SshAgentCandidate {
  id: string;
  label: string;
  socketPath: string;
  source: string;
  keyCount: number;
  keyLabels: string[];
  status: 'ready' | 'empty' | 'detected' | 'locked_or_unavailable' | string;
  isActive: boolean;
}

export interface SshEnvironmentInfo {
  activeSocket: string | null;
  activeLabel: string | null;
  activeKeyCount: number;
  configuredSocket: string;
  agents: SshAgentCandidate[];
}

export interface RepoIdentity {
  userName: string | null;
  userEmail: string | null;
  userNameScope: string | null;
  userEmailScope: string | null;
  remoteName: string | null;
  pushUrl: string | null;
  transport: 'https' | 'http' | 'ssh' | 'local' | 'none' | string;
  remoteHost: string | null;
  credentialHelper: string | null;
  pushAccount: string | null;
  sshIdentityFile: string | null;
  sshAgentName: string | null;
  sshAgentKeyCount: number | null;
  matchedProfileId: string | null;
  matchedProfileLabel: string | null;
  matchedProfileMismatch: boolean;
  warnings: string[];
}

export interface SshTestResult {
  host: string;
  sshUser: string;
  authenticated: boolean;
  accountName: string | null;
  message: string;
  hostKeyIssue: boolean;
  agentUsed: string | null;
  suggestedName: string | null;
  suggestedEmail: string | null;
}
