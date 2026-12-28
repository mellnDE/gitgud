import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { getInitialMockLogs, mockInvoke, setMockLogListener } from './mockBackend';
import type {
  ActivityData,
  AnalyticsData,
  AppConfig,
  AppSettings,
  BlameLine,
  BranchComparison,
  BranchInfo,
  CommandLogEntry,
  CommitDetail,
  CommitEntry,
  CustomCommandResult,
  DiffResult,
  DiscoveredRepo,
  ReflogEntry,
  RemoteInfo,
  RepoBrowseOverview,
  RepoFileContent,
  RepoIdentity,
  RepoSummary,
  SshEnvironmentInfo,
  SshTestResult,
  StashEntry,
  TagInfo,
  TrackedRepo,
  UpdateCheckResult,
  WorkingTreeStatus,
  WorktreeInfo,
  UndoLastCommitInfo,
} from '../types/git';

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export type AppPlatform = 'macos' | 'windows' | 'linux';

export function detectPlatform(): AppPlatform {
  if (typeof navigator === 'undefined') return 'linux';
  const ua = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase();
  if (ua.includes('mac')) return 'macos';
  if (ua.includes('win')) return 'windows';
  return 'linux';
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauri()) {
    return invoke<T>(cmd, args);
  }
  return mockInvoke<T>(cmd, args);
}

export async function pickDirectory(title = 'Select Repository Folder'): Promise<string | null> {
  if (isTauri()) {
    const selected = await openDialog({ directory: true, multiple: false, title });
    return typeof selected === 'string' ? selected : null;
  }
  return window.prompt(title, '/Users/dev/projects/my-repo');
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    await openUrl(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export async function subscribeEvents(handlers: {
  onLog: (entry: CommandLogEntry) => void;
  onRepoFsChanged: (repoId: string) => void;
  onAutoFetchCompleted: () => void;
}): Promise<() => void> {
  if (!isTauri()) {
    getInitialMockLogs().forEach(handlers.onLog);
    setMockLogListener(handlers.onLog);
    return () => setMockLogListener(null);
  }
  const unlisteners: UnlistenFn[] = [];
  unlisteners.push(
    await listen<CommandLogEntry>('git-command-log', (e) => handlers.onLog(e.payload)),
  );
  unlisteners.push(
    await listen<{ repoId: string }>('repo-fs-changed', (e) =>
      handlers.onRepoFsChanged(e.payload.repoId),
    ),
  );
  unlisteners.push(await listen('auto-fetch-completed', () => handlers.onAutoFetchCompleted()));
  return () => unlisteners.forEach((u) => u());
}

export interface RepoImport {
  fetchUrl: string;
  pushUrl: string | null;
  homeDir: string | null;
}

export async function subscribeRepoImports(
  onImport: (request: RepoImport) => void,
  signal: AbortSignal,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  const take = async () => {
    if (signal.aborted) return;
    const request = await invoke<RepoImport | null>('take_repo_import');
    if (request) onImport(request);
  };
  const unlisten = await listen('repo-import-pending', () => {
    void take().catch(console.error);
  });
  try {
    await take();
    return unlisten;
  } catch (error) {
    unlisten();
    throw error;
  }
}

export const api = {
  getConfig: () => call<AppConfig>('get_config'),
  updateSettings: (settings: AppSettings) => call<AppSettings>('update_settings', { settings }),
  listRepoSummaries: () => call<RepoSummary[]>('list_repo_summaries'),
  addRepo: (path: string, customName?: string) => call<TrackedRepo>('add_repo', { path, customName }),
  removeRepo: (repoId: string) => call<void>('remove_repo', { repoId }),
  togglePinRepo: (repoId: string) => call<TrackedRepo>('toggle_pin_repo', { repoId }),
  renameTrackedRepo: (repoId: string, newName: string) =>
    call<TrackedRepo>('rename_tracked_repo', { repoId, newName }),
  updateTrackedRepo: (repoId: string, name?: string, color?: string) =>
    call<TrackedRepo>('update_tracked_repo', { repoId, name, color }),
  reorderRepos: (repoIds: string[]) => call<TrackedRepo[]>('reorder_repos', { repoIds }),
  scanDirectory: (rootPath: string, maxDepth = 3) =>
    call<DiscoveredRepo[]>('scan_directory', { rootPath, maxDepth }),
  cloneRepository: (url: string, destPath: string, customName?: string, pushUrl?: string) =>
    call<TrackedRepo>('clone_repository', { url, destPath, customName, pushUrl }),
  initRepository: (params: {
    path: string;
    defaultBranch?: string;
    remoteName?: string;
    remoteUrl?: string;
    pullRemote?: boolean;
    customName?: string;
  }) => call<TrackedRepo>('init_repository', params),
  watchRepo: (repoId: string | null) => call<void>('watch_repo', { repoId }),
  getWorkingTree: (repoId: string) => call<WorkingTreeStatus>('get_working_tree', { repoId }),
  getFileDiff: (repoId: string, filePath: string, staged: boolean, isUntracked: boolean) =>
    call<DiffResult>('get_file_diff', { repoId, filePath, staged, isUntracked }),
  stageFiles: (repoId: string, paths: string[]) => call<void>('stage_files', { repoId, paths }),
  stageAll: (repoId: string) => call<void>('stage_all', { repoId }),
  unstageFiles: (repoId: string, paths: string[]) => call<void>('unstage_files', { repoId, paths }),
  unstageAll: (repoId: string) => call<void>('unstage_all', { repoId }),
  discardFiles: (repoId: string, paths: string[], isUntracked: boolean) =>
    call<void>('discard_files', { repoId, paths, isUntracked }),
  applyHunkAction: (
    repoId: string,
    filePath: string,
    hunkIndex: number,
    mode: 'stage' | 'unstage' | 'discard',
  ) => call<void>('apply_hunk_action', { repoId, filePath, hunkIndex, mode }),
  appendGitignore: (repoId: string, pattern: string) =>
    call<void>('append_gitignore', { repoId, pattern }),
  commitChanges: (repoId: string, message: string, amend: boolean) =>
    call<string>('commit_changes', { repoId, message, amend }),
  getLastCommitMessage: (repoId: string) => call<string>('get_last_commit_message', { repoId }),
  resolveConflict: (
    repoId: string,
    filePath: string,
    strategy: 'ours' | 'theirs' | 'mark_resolved',
  ) => call<void>('resolve_conflict', { repoId, filePath, strategy }),
  continueOperation: (repoId: string) => call<void>('continue_operation', { repoId }),
  abortOperation: (repoId: string) => call<void>('abort_operation', { repoId }),
  fetchRepo: (repoId: string) => call<void>('fetch_repo', { repoId }),
  fetchAllRepos: () => call<string[]>('fetch_all_repos'),
  cancelActiveOperation: () => call<void>('cancel_active_operation'),
  pullRepo: (repoId: string, rebase = false) => call<string>('pull_repo', { repoId, rebase }),
  pushRepo: (repoId: string, setUpstream = false, forceWithLease = false) =>
    call<string>('push_repo', { repoId, setUpstream, forceWithLease }),
  listRemotes: (repoId: string) => call<RemoteInfo[]>('list_remotes', { repoId }),
  addRemote: (repoId: string, name: string, url: string, pushUrl?: string) =>
    call<void>('add_remote', { repoId, name, url, pushUrl }),
  setRemoteUrls: (repoId: string, name: string, fetchUrl?: string, pushUrl?: string) =>
    call<void>('set_remote_urls', { repoId, name, fetchUrl, pushUrl }),
  suggestHttpsFetchUrl: (sshUrl: string) =>
    call<string | null>('suggest_https_fetch_url', { sshUrl }),
  testHttpsFetchUrl: (repoId: string, url: string) =>
    call<void>('test_https_fetch_url', { repoId, url }),
  removeRemote: (repoId: string, name: string) => call<void>('remove_remote', { repoId, name }),
  listBranches: (repoId: string) => call<BranchInfo[]>('list_branches', { repoId }),
  checkoutBranch: (repoId: string, name: string, trackRemote?: string) =>
    call<void>('checkout_branch', { repoId, name, trackRemote }),
  createBranch: (repoId: string, name: string, startPoint?: string, checkout = true) =>
    call<void>('create_branch', { repoId, name, startPoint, checkout }),
  publishBranch: (repoId: string, name: string, remote: string, startPoint?: string, checkout = false) =>
    call<void>('publish_branch', { repoId, name, remote, startPoint, checkout }),
  compareBranches: (repoId: string, base: string, head: string) =>
    call<BranchComparison>('compare_branches', { repoId, base, head }),
  listHeadReflog: (repoId: string) => call<ReflogEntry[]>('list_head_reflog', { repoId }),
  switchBranchAndRestore: (repoId: string, name: string) =>
    call<void>('switch_branch_and_restore', { repoId, name }),
  hasSavedBranchChanges: (repoId: string) => call<boolean>('has_saved_branch_changes', { repoId }),
  restoreSavedBranchChanges: (repoId: string) => call<void>('restore_saved_branch_changes', { repoId }),
  listWorktrees: (repoId: string) => call<WorktreeInfo[]>('list_worktrees', { repoId }),
  removeWorktree: (repoId: string, path: string) => call<void>('remove_worktree', { repoId, path }),
  addWorktree: (repoId: string, path: string, startPoint: string, newBranch?: string) =>
    call<void>('add_worktree', { repoId, path, startPoint, newBranch }),
  openWorktreeFolder: (repoId: string, path: string) =>
    call<void>('open_worktree_folder', { repoId, path }),
  deleteBranch: (
    repoId: string,
    name: string,
    force = false,
    isRemote = false,
    remoteName?: string,
  ) => call<void>('delete_branch', { repoId, name, force, isRemote, remoteName }),
  renameBranch: (repoId: string, oldName: string, newName: string) =>
    call<void>('rename_branch', { repoId, oldName, newName }),
  mergeBranch: (repoId: string, source: string, expectedTarget: string) =>
    call<string>('merge_branch', { repoId, source, expectedTarget }),
  rebaseBranch: (repoId: string, onto: string) => call<string>('rebase_branch', { repoId, onto }),
  listTags: (repoId: string) => call<TagInfo[]>('list_tags', { repoId }),
  createTag: (repoId: string, name: string, target?: string, message?: string) =>
    call<void>('create_tag', { repoId, name, target, message }),
  deleteTag: (repoId: string, name: string, deleteRemote = false) =>
    call<void>('delete_tag', { repoId, name, deleteRemote }),
  pushTag: (repoId: string, name: string, remote = 'origin') =>
    call<void>('push_tag', { repoId, name, remote }),
  getCommitGraph: (
    repoId: string,
    limit = 100,
    skip = 0,
    branchFilter?: string,
    search?: string,
  ) => call<CommitEntry[]>('get_commit_graph', { repoId, limit, skip, branchFilter, search }),
  getCommitDetail: (repoId: string, sha: string) =>
    call<CommitDetail>('get_commit_detail', { repoId, sha }),
  getCommitFileDiff: (repoId: string, sha: string, filePath: string) =>
    call<DiffResult>('get_commit_file_diff', { repoId, sha, filePath }),
  cherryPick: (repoId: string, sha: string) => call<void>('cherry_pick', { repoId, sha }),
  revertCommit: (repoId: string, sha: string) => call<void>('revert_commit', { repoId, sha }),
  undoLastCommitInfo: (repoId: string) => call<UndoLastCommitInfo>('undo_last_commit_info', { repoId }),
  undoLastCommit: (repoId: string, { branch, head, target }: UndoLastCommitInfo) =>
    call<void>('undo_last_commit', { repoId, branch, head, target }),
  resetToCommit: (repoId: string, sha: string, mode: 'soft' | 'mixed' | 'hard', branch: string | null) =>
    call<void>('reset_to_commit', { repoId, sha, mode, branch }),
  listStashes: (repoId: string) => call<StashEntry[]>('list_stashes', { repoId }),
  createStash: (repoId: string, message?: string, includeUntracked = true) =>
    call<void>('create_stash', { repoId, message, includeUntracked }),
  getStashDiff: (repoId: string, stashRef: string) =>
    call<DiffResult>('get_stash_diff', { repoId, stashRef }),
  applyStash: (repoId: string, stashRef: string) =>
    call<void>('apply_stash', { repoId, stashRef }),
  popStash: (repoId: string, stashRef: string) => call<void>('pop_stash', { repoId, stashRef }),
  dropStash: (repoId: string, stashRef: string) => call<void>('drop_stash', { repoId, stashRef }),
  branchFromStash: (repoId: string, stashRef: string, branchName: string) =>
    call<void>('branch_from_stash', { repoId, stashRef, branchName }),
  listTrackedFiles: (repoId: string) => call<string[]>('list_tracked_files', { repoId }),
  getFileHistory: (repoId: string, filePath: string, limit = 80) =>
    call<CommitEntry[]>('get_file_history', { repoId, filePath, limit }),
  getFileBlame: (repoId: string, filePath: string) =>
    call<BlameLine[]>('get_file_blame', { repoId, filePath }),
  getRepoActivity: (repoId: string) => call<ActivityData>('get_repo_activity', { repoId }),
  getCombinedActivity: () => call<ActivityData>('get_combined_activity'),
  getRepoAnalytics: (repoId: string) => call<AnalyticsData>('get_repo_analytics', { repoId }),
  runCustomGitCommand: (repoId: string, rawArgs: string) =>
    call<CustomCommandResult>('run_custom_git_command', { repoId, rawArgs }),
  getRepoIdentity: (repoId: string) => call<RepoIdentity>('get_repo_identity', { repoId }),
  setRepoIdentity: (repoId: string, userName: string, userEmail: string, scope: 'local' | 'global') =>
    call<RepoIdentity>('set_repo_identity', { repoId, userName, userEmail, scope }),
  testSshConnection: (remoteUrl: string) => call<SshTestResult>('test_ssh_connection', { remoteUrl }),
  detectSshAgents: (probeKeys = false) =>
    call<SshEnvironmentInfo>('detect_ssh_agents', { probeKeys }),
  getDiagnostics: () => call<string>('get_diagnostics'),
  detectGitVersion: () => call<string>('detect_git_version'),
  openRepoFolder: (repoId: string) => call<void>('open_repo_folder', { repoId }),
  openInEditor: (repoId: string, filePath?: string) => call<void>('open_in_editor', { repoId, filePath }),
  openInTerminal: (path: string) => call<void>('open_in_terminal', { path }),
  browseRepoFiles: (repoId: string, source: 'local' | 'remote', subpath = '') =>
    call<RepoBrowseOverview>('browse_repo_files', { repoId, source, subpath }),
  readRepoFile: (repoId: string, source: 'local' | 'remote', filePath: string) =>
    call<RepoFileContent>('read_repo_file', { repoId, source, filePath }),
  setUiZoom: (scale: number) => {
    if (isTauri()) {
      return call<void>('set_ui_zoom', { scale });
    }
    if (typeof document !== 'undefined') {
      document.documentElement.style.zoom = String(scale);
    }
    return Promise.resolve();
  },
  checkForUpdates: (includeCanary = false) =>
    call<UpdateCheckResult>('check_for_updates', { includeCanary }),
  installChannelUpdate: (channel: 'stable' | 'canary') =>
    call<void>('install_channel_update', { channel }),
};
