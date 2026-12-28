import type {
  ActivityCommitBrief,
  ActivityData,
  AnalyticsData,
  AppConfig,
  AppSettings,
  BlameLine,
  BranchInfo,
  CommandLogEntry,
  CommitDetail,
  CommitEntry,
  CustomCommandResult,
  DiffResult,
  DiscoveredRepo,
  HeatmapDay,
  RemoteInfo,
  RepoBrowseOverview,
  RepoFileContent,
  RepoFileEntry,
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
} from '../types/git';
import { PRESET_VISIBILITY } from './presets';

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86400;

let mockConfig: AppConfig = {
  repos: [
    {
      id: 'repo-gitgud',
      name: 'gitgud',
      path: '/Users/dev/projects/gitgud',
      pinned: true,
      color: '#3b82f6',
      addedAt: NOW - DAY * 45,
    },
    {
      id: 'repo-api',
      name: 'cloud-api',
      path: '/Users/dev/projects/cloud-api',
      pinned: true,
      color: '#22c55e',
      addedAt: NOW - DAY * 90,
    },
    {
      id: 'repo-docs',
      name: 'design-system',
      path: '/Users/dev/projects/design-system',
      pinned: false,
      color: '#f59e0b',
      addedAt: NOW - DAY * 120,
    },
    {
      id: 'repo-cli',
      name: 'ship-cli',
      path: '/Users/dev/projects/ship-cli',
      pinned: false,
      color: '#06b6d4',
      addedAt: NOW - DAY * 18,
    },
  ],
  settings: {
    theme: 'dark',
    layoutPreset: 'standard',
    visibility: { ...PRESET_VISIBILITY.standard },
    autoFetchEnabled: true,
    autoFetchIntervalMinutes: 5,
    autoFetchSsh: false,
    preferredEditor: '',
    gitBinaryPath: 'git',
    checkUpdates: true,
    allowCanaryUpdates: false,
    uiZoom: 1.0,
    sshAcceptNewHosts: true,
    sshAgentSocket: '',
    repoSort: 'custom',
    identityProfiles: [
      {
        id: 'prof-github',
        label: 'GitHub (mellnDE)',
        userName: 'mellnDE',
        userEmail: 'dev@mellnde.dev',
        matchHosts: ['github.com'],
      },
      {
        id: 'prof-work',
        label: 'Local Work',
        userName: 'Alex Dev',
        userEmail: 'alex@workstation.local',
        matchHosts: ['git.company.example'],
      },
    ],
  },
};

function syncMockIdentityProfile(cur: RepoIdentity): void {
  const host = cur.remoteHost?.trim().toLowerCase() ?? '';
  const matched = host
    ? mockConfig.settings.identityProfiles.find((p) =>
        p.matchHosts.some((h) => h.trim().toLowerCase() === host),
      )
    : undefined;
  cur.matchedProfileId = matched?.id ?? null;
  cur.matchedProfileLabel = matched?.label ?? null;
  cur.matchedProfileMismatch = matched
    ? (cur.userEmail ?? '').toLowerCase() !== matched.userEmail.trim().toLowerCase() ||
      (cur.userName ?? '').trim() !== matched.userName.trim()
    : false;
}

const mockIdentities: Record<string, RepoIdentity> = {
  'repo-gitgud': {
    userName: 'mellnDE',
    userEmail: 'dev@mellnde.dev',
    userNameScope: 'global',
    userEmailScope: 'global',
    remoteName: 'origin',
    pushUrl: 'git@github.com:mellnDE/gitgud.git',
    transport: 'ssh',
    remoteHost: 'github.com',
    credentialHelper: null,
    pushAccount: null,
    sshIdentityFile: '~/.ssh/id_ed25519',
    sshAgentName: 'Bitwarden SSH Agent',
    sshAgentKeyCount: null,
    matchedProfileId: 'prof-github',
    matchedProfileLabel: 'GitHub (mellnDE)',
    matchedProfileMismatch: false,
    warnings: [],
  },
  'repo-api': {
    userName: 'Alex Dev',
    userEmail: 'alex@workstation.local',
    userNameScope: 'local',
    userEmailScope: 'local',
    remoteName: 'origin',
    pushUrl: 'https://github.com/mellnDE/cloud-api.git',
    transport: 'https',
    remoteHost: 'github.com',
    credentialHelper: 'osxkeychain',
    pushAccount: 'mellnDE',
    sshIdentityFile: null,
    sshAgentName: null,
    sshAgentKeyCount: null,
    matchedProfileId: 'prof-github',
    matchedProfileLabel: 'GitHub (mellnDE)',
    matchedProfileMismatch: true,
    warnings: [
      'Commit email "alex@workstation.local" looks like a local machine address. Git hosts link commits by email, so it may not appear under your online account.',
    ],
  },
};

const mockWorkingTrees: Record<string, WorkingTreeStatus> = {
  'repo-gitgud': {
    repoId: 'repo-gitgud',
    branch: 'feat/hunk-staging',
    upstream: 'origin/feat/hunk-staging',
    ahead: 2,
    behind: 1,
    mergeState: 'none',
    conflicts: [],
    staged: [
      {
        path: 'src-tauri/src/git/parsers.rs',
        origPath: null,
        status: 'M',
        staged: true,
        unstaged: false,
        isUntracked: false,
        isConflict: false,
      },
    ],
    unstaged: [
      {
        path: 'src/components/views/DiffViewer.tsx',
        origPath: null,
        status: 'M',
        staged: false,
        unstaged: true,
        isUntracked: false,
        isConflict: false,
      },
      {
        path: 'src/styles/global.css',
        origPath: null,
        status: 'M',
        staged: false,
        unstaged: true,
        isUntracked: false,
        isConflict: false,
      },
      {
        path: 'docs/shortcuts.md',
        origPath: null,
        status: '?',
        staged: false,
        unstaged: true,
        isUntracked: true,
        isConflict: false,
      },
    ],
  },
  'repo-api': {
    repoId: 'repo-api',
    branch: 'main',
    upstream: 'origin/main',
    ahead: 0,
    behind: 3,
    mergeState: 'none',
    conflicts: [],
    staged: [],
    unstaged: [],
  },
  'repo-docs': {
    repoId: 'repo-docs',
    branch: 'release/v2.4',
    upstream: 'origin/release/v2.4',
    ahead: 1,
    behind: 0,
    mergeState: 'merge',
    conflicts: [
      {
        path: 'tokens/colors.json',
        origPath: null,
        status: 'UU',
        staged: false,
        unstaged: true,
        isUntracked: false,
        isConflict: true,
      },
    ],
    staged: [],
    unstaged: [
      {
        path: 'README.md',
        origPath: null,
        status: 'M',
        staged: false,
        unstaged: true,
        isUntracked: false,
        isConflict: false,
      },
    ],
  },
  'repo-cli': {
    repoId: 'repo-cli',
    branch: 'main',
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    mergeState: 'none',
    conflicts: [],
    staged: [],
    unstaged: [],
  },
};

const sampleDiffs: Record<string, DiffResult> = {
  'src/components/views/DiffViewer.tsx': {
    filePath: 'src/components/views/DiffViewer.tsx',
    isBinary: false,
    rawHeader: 'diff --git a/src/components/views/DiffViewer.tsx b/src/components/views/DiffViewer.tsx',
    hunks: [
      {
        index: 0,
        header: '@@ -12,10 +12,13 @@ export function DiffViewer({ diff, mode }: Props)',
        oldStart: 12,
        oldLines: 10,
        newStart: 12,
        newLines: 13,
        lines: [
          { kind: 'context', oldLineNo: 12, newLineNo: 12, content: 'export function DiffViewer({ diff, mode }: Props) {' },
          { kind: 'context', oldLineNo: 13, newLineNo: 13, content: '  const isSplit = mode === "split";' },
          { kind: 'del', oldLineNo: 14, newLineNo: null, content: '  const showActions = false;' },
          { kind: 'add', oldLineNo: null, newLineNo: 14, content: '  const showActions = Boolean(onHunkAction);' },
          { kind: 'add', oldLineNo: null, newLineNo: 15, content: '  const fileExt = diff.filePath.split(".").pop() ?? "";' },
          { kind: 'context', oldLineNo: 15, newLineNo: 16, content: '  if (diff.isBinary) {' },
          { kind: 'context', oldLineNo: 16, newLineNo: 17, content: '    return <div className="empty-state">Binary file changed</div>;' },
          { kind: 'context', oldLineNo: 17, newLineNo: 18, content: '  }' },
        ],
      },
      {
        index: 1,
        header: '@@ -48,6 +51,9 @@ export function DiffViewer({ diff, mode }: Props)',
        oldStart: 48,
        oldLines: 6,
        newStart: 51,
        newLines: 9,
        lines: [
          { kind: 'context', oldLineNo: 48, newLineNo: 51, content: '      {hunk.lines.map((line, i) => (' },
          { kind: 'del', oldLineNo: 49, newLineNo: null, content: '        <pre key={i}>{line.content}</pre>' },
          { kind: 'add', oldLineNo: null, newLineNo: 52, content: '        <div key={i} className={`diff-line ${line.kind}`}>' },
          { kind: 'add', oldLineNo: null, newLineNo: 53, content: '          <HighlightedCode line={line.content} filePath={diff.filePath} />' },
          { kind: 'add', oldLineNo: null, newLineNo: 54, content: '        </div>' },
          { kind: 'context', oldLineNo: 50, newLineNo: 55, content: '      ))}' },
        ],
      },
    ],
  },
  default: {
    filePath: 'src-tauri/src/git/parsers.rs',
    isBinary: false,
    rawHeader: 'diff --git a/src-tauri/src/git/parsers.rs b/src-tauri/src/git/parsers.rs',
    hunks: [
      {
        index: 0,
        header: '@@ -102,7 +102,11 @@ pub fn build_single_hunk_patch(diff: &DiffResult, idx: usize)',
        oldStart: 102,
        oldLines: 7,
        newStart: 102,
        newLines: 11,
        lines: [
          { kind: 'context', oldLineNo: 102, newLineNo: 102, content: 'pub fn build_single_hunk_patch(diff: &DiffResult, idx: usize) -> Option<String> {' },
          { kind: 'context', oldLineNo: 103, newLineNo: 103, content: '    let hunk = diff.hunks.iter().find(|h| h.index == idx)?;' },
          { kind: 'del', oldLineNo: 104, newLineNo: null, content: '    let mut out = String::new();' },
          { kind: 'add', oldLineNo: null, newLineNo: 104, content: '    // Preserve original git header for safe --cached apply' },
          { kind: 'add', oldLineNo: null, newLineNo: 105, content: '    let mut out = String::with_capacity(512);' },
          { kind: 'context', oldLineNo: 105, newLineNo: 106, content: '    out.push_str(&diff.raw_header);' },
          { kind: 'context', oldLineNo: 106, newLineNo: 107, content: '    out.push(\'\\n\');' },
        ],
      },
    ],
  },
};

const mockCommits: CommitEntry[] = [
  {
    sha: 'a8f31c2e9b71d044f5c11a88e2b0d144a9c3e101',
    shortSha: 'a8f31c2',
    parents: ['b7d10e4a2c91d044f5c11a88e2b0d144a9c3e102'],
    authorName: 'mellnDE',
    authorEmail: 'dev@mellnde.dev',
    timestamp: NOW - 1800,
    subject: 'feat(diff): add side-by-side split view with hunk staging controls',
    refs: [
      { name: 'HEAD -> feat/hunk-staging', kind: 'head' },
      { name: 'feat/hunk-staging', kind: 'local' },
    ],
  },
  {
    sha: 'b7d10e4a2c91d044f5c11a88e2b0d144a9c3e102',
    shortSha: 'b7d10e4',
    parents: ['c6a92f1d8e01d044f5c11a88e2b0d144a9c3e103'],
    authorName: 'mellnDE',
    authorEmail: 'dev@mellnde.dev',
    timestamp: NOW - 7200,
    subject: 'feat(graph): deterministic SVG lane colors and merge edge curves',
    refs: [{ name: 'origin/feat/hunk-staging', kind: 'remote' }],
  },
  {
    sha: 'c6a92f1d8e01d044f5c11a88e2b0d144a9c3e103',
    shortSha: 'c6a92f1',
    parents: ['d5e81b3c7f11d044f5c11a88e2b0d144a9c3e104', 'e4c70a2b6d21d044f5c11a88e2b0d144a9c3e105'],
    authorName: 'mellnDE',
    authorEmail: 'dev@mellnde.dev',
    timestamp: NOW - DAY,
    subject: 'merge: integrate background auto-fetch scheduler into main',
    refs: [
      { name: 'main', kind: 'local' },
      { name: 'origin/main', kind: 'remote' },
      { name: 'v0.1.0-rc1', kind: 'tag' },
    ],
  },
  {
    sha: 'e4c70a2b6d21d044f5c11a88e2b0d144a9c3e105',
    shortSha: 'e4c70a2',
    parents: ['f3b6091a5c31d044f5c11a88e2b0d144a9c3e106'],
    authorName: 'Hannah K.',
    authorEmail: 'hannah@example.dev',
    timestamp: NOW - DAY - 14000,
    subject: 'feat(watcher): debounce filesystem notifications across platforms',
    refs: [],
  },
  {
    sha: 'd5e81b3c7f11d044f5c11a88e2b0d144a9c3e104',
    shortSha: 'd5e81b3',
    parents: ['f3b6091a5c31d044f5c11a88e2b0d144a9c3e106'],
    authorName: 'mellnDE',
    authorEmail: 'dev@mellnde.dev',
    timestamp: NOW - DAY * 2,
    subject: 'feat(ui): add Customize View presets (Minimal, Standard, Power-User)',
    refs: [],
  },
  {
    sha: 'f3b6091a5c31d044f5c11a88e2b0d144a9c3e106',
    shortSha: 'f3b6091',
    parents: ['02a508094b41d044f5c11a88e2b0d144a9c3e107', '119407f83a51d044f5c11a88e2b0d144a9c3e108'],
    authorName: 'Lukas M.',
    authorEmail: 'lukas@example.dev',
    timestamp: NOW - DAY * 3,
    subject: 'merge: release workflow for macOS ARM/Intel, Windows, and Linux',
    refs: [],
  },
  {
    sha: '119407f83a51d044f5c11a88e2b0d144a9c3e108',
    shortSha: '119407f',
    parents: ['02a508094b41d044f5c11a88e2b0d144a9c3e107'],
    authorName: 'Lukas M.',
    authorEmail: 'lukas@example.dev',
    timestamp: NOW - DAY * 4,
    subject: 'ci: add clippy, rustfmt, vitest, and tauri-action draft pipeline',
    refs: [],
  },
  {
    sha: '02a508094b41d044f5c11a88e2b0d144a9c3e107',
    shortSha: '02a5080',
    parents: [],
    authorName: 'mellnDE',
    authorEmail: 'dev@mellnde.dev',
    timestamp: NOW - DAY * 6,
    subject: 'chore: initial Tauri v2 + React 19 + Rust workspace scaffold',
    refs: [{ name: 'v0.0.1', kind: 'tag' }],
  },
];

let mockBranches: BranchInfo[] = [
  {
    name: 'feat/hunk-staging',
    isCurrent: true,
    isRemote: false,
    remoteName: null,
    upstream: 'origin/feat/hunk-staging',
    ahead: 2,
    behind: 1,
    lastCommitSha: 'a8f31c2',
    lastCommitSubject: 'feat(diff): add side-by-side split view with hunk staging controls',
    lastCommitTime: NOW - 1800,
  },
  {
    name: 'main',
    isCurrent: false,
    isRemote: false,
    remoteName: null,
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    lastCommitSha: 'c6a92f1',
    lastCommitSubject: 'merge: integrate background auto-fetch scheduler into main',
    lastCommitTime: NOW - DAY,
  },
  {
    name: 'fix/win-cmd-window',
    isCurrent: false,
    isRemote: false,
    remoteName: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    lastCommitSha: 'd5e81b3',
    lastCommitSubject: 'feat(ui): add Customize View presets (Minimal, Standard, Power-User)',
    lastCommitTime: NOW - DAY * 2,
  },
  {
    name: 'origin/main',
    isCurrent: false,
    isRemote: true,
    remoteName: 'origin',
    upstream: null,
    ahead: 0,
    behind: 0,
    lastCommitSha: 'c6a92f1',
    lastCommitSubject: 'merge: integrate background auto-fetch scheduler into main',
    lastCommitTime: NOW - DAY,
  },
  {
    name: 'origin/feat/hunk-staging',
    isCurrent: false,
    isRemote: true,
    remoteName: 'origin',
    upstream: null,
    ahead: 0,
    behind: 0,
    lastCommitSha: 'b7d10e4',
    lastCommitSubject: 'feat(graph): deterministic SVG lane colors and merge edge curves',
    lastCommitTime: NOW - 7200,
  },
];

let mockRemotes: RemoteInfo[] = [
  {
    name: 'origin',
    fetchUrl: 'git@github.com:mellnDE/gitgud.git',
    pushUrl: 'git@github.com:mellnDE/gitgud.git',
    explicitPushUrls: [],
    webUrl: 'https://github.com/mellnDE/gitgud',
  },
];

let mockTags: TagInfo[] = [
  { name: 'v0.1.0-rc1', targetSha: 'c6a92f1', message: 'Release candidate 1', timestamp: NOW - DAY, isAnnotated: true },
  { name: 'v0.0.1', targetSha: '02a5080', message: 'Initial scaffold', timestamp: NOW - DAY * 6, isAnnotated: false },
];

const mockBranchChanges = new Map<string, Pick<WorkingTreeStatus, 'staged' | 'unstaged'>>();
const mockBranchHeads = new Map<string, string>();
const mockWorktrees = new Map<string, WorktreeInfo[]>();
const branchKey = (repoId: unknown, branch: unknown) => JSON.stringify([repoId, branch]);

let mockStashes: StashEntry[] = [
  {
    index: 0,
    reference: 'stash@{0}',
    branch: 'feat/hunk-staging',
    message: 'WIP: experiment with keyboard hunk navigation',
    timestamp: NOW - 14400,
  },
  {
    index: 1,
    reference: 'stash@{1}',
    branch: 'main',
    message: 'temp light theme contrast tweaks',
    timestamp: NOW - DAY * 3,
  },
];

const mockLogs: CommandLogEntry[] = [
  {
    id: 'l-1',
    timestamp: NOW - 120,
    repoId: 'repo-gitgud',
    repoName: 'gitgud',
    command: 'git fetch --all --prune --tags',
    exitCode: 0,
    durationMs: 412,
    stdout: 'Fetching origin\nFrom github.com:mellnDE/gitgud',
    stderr: '',
  },
  {
    id: 'l-2',
    timestamp: NOW - 60,
    repoId: 'repo-gitgud',
    repoName: 'gitgud',
    command: 'git status --porcelain=v2 --branch -z',
    exitCode: 0,
    durationMs: 14,
    stdout: '# branch.head feat/hunk-staging\n# branch.ab +2 -1',
    stderr: '',
  },
];

function buildMockActivity(combined: boolean): ActivityData {
  const heatmap: HeatmapDay[] = [];
  const commitsByDate: Record<string, ActivityCommitBrief[]> = {};
  const today = new Date();
  let total = 0;

  for (let i = 364; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    const wave = Math.sin(i * 0.23) + Math.cos(i * 0.07);
    const seed = (i * 17 + (combined ? 7 : 3)) % 11;
    let count = wave > 0.2 && seed > 3 ? (seed % 5) + (combined ? 2 : 0) : seed > 8 ? 1 : 0;
    if (i < 5) count = Math.max(count, 2);
    total += count;
    const repos = count > 0 ? (combined && count > 2 ? ['gitgud', 'cloud-api'] : ['gitgud']) : [];
    heatmap.push({ date: iso, count, repos });
    if (count > 0) {
      commitsByDate[iso] = Array.from({ length: Math.min(count, 4) }, (_, k) => ({
        sha: `${iso.replace(/-/g, '')}a${k}`,
        shortSha: `${iso.slice(5, 7)}${iso.slice(8, 10)}a0${k}`,
        repoId: k % 2 === 0 ? 'repo-gitgud' : 'repo-api',
        repoName: k % 2 === 0 ? 'gitgud' : 'cloud-api',
        branch: k % 2 === 0 ? (k === 0 ? 'feat/hunk-staging' : 'main') : 'main',
        author: k % 3 === 0 ? 'Hannah K.' : 'mellnDE',
        subject:
          k === 0
            ? 'feat(diff): refine hunk patch header reconstruction'
            : 'fix(sync): handle unborn HEAD in status parser',
        timestamp: Math.floor(d.getTime() / 1000) - k * 3600,
      }));
    }
  }

  const daily = heatmap.slice(-30).map((d) => ({
    label: d.date.slice(5),
    count: d.count,
  }));
  const weekly = Array.from({ length: 16 }, (_, w) => {
    const start = heatmap.length - (16 - w) * 7;
    const slice = heatmap.slice(Math.max(0, start), start + 7);
    return {
      label: slice[0]?.date.slice(5) ?? '',
      count: slice.reduce((acc, x) => acc + x.count, 0),
    };
  });
  const monthly = Array.from({ length: 12 }, (_, m) => {
    const start = Math.floor((m * heatmap.length) / 12);
    const end = Math.floor(((m + 1) * heatmap.length) / 12);
    const slice = heatmap.slice(start, end);
    const date = new Date(slice[0]?.date || today);
    return {
      label: date.toLocaleString('en-US', { month: 'short' }),
      count: slice.reduce((acc, x) => acc + x.count, 0),
    };
  });

  return {
    totalCommits: total,
    currentStreak: 5,
    longestStreak: 19,
    mostActiveWeekday: 'Wednesday',
    activeReposCount: combined ? 4 : 1,
    heatmap,
    daily,
    weekly,
    monthly,
    commitsByDate,
  };
}

let logListener: ((entry: CommandLogEntry) => void) | null = null;
export function setMockLogListener(cb: ((entry: CommandLogEntry) => void) | null) {
  logListener = cb;
}

function emitLog(repoId: string | null, command: string, stdout = '', exitCode = 0) {
  const repo = mockConfig.repos.find((r) => r.id === repoId);
  const entry: CommandLogEntry = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Math.floor(Date.now() / 1000),
    repoId,
    repoName: repo?.name ?? null,
    command,
    exitCode,
    durationMs: Math.floor(15 + Math.random() * 140),
    stdout,
    stderr: exitCode === 0 ? '' : 'Command failed (demo mode)',
  };
  mockLogs.push(entry);
  logListener?.(entry);
  return entry;
}

export function getInitialMockLogs(): CommandLogEntry[] {
  return [...mockLogs];
}

export async function mockInvoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  await new Promise((r) => setTimeout(r, 40));

  switch (cmd) {
    case 'get_config':
      return structuredClone(mockConfig) as T;
    case 'update_settings':
      mockConfig.settings = structuredClone(args.settings as AppSettings);
      return structuredClone(mockConfig.settings) as T;
    case 'update_tracked_repo': {
      const repoId = String(args.repoId);
      const repo = mockConfig.repos.find((r) => r.id === repoId);
      if (!repo) throw new Error(`Repository not found: ${repoId}`);
      if (typeof args.name === 'string') {
        const trimmed = args.name.trim();
        if (!trimmed) throw new Error('Name cannot be empty');
        repo.name = trimmed;
      }
      if (typeof args.color === 'string') {
        const trimmed = args.color.trim();
        if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) {
          throw new Error('Color must be a hex value like #3b82f6');
        }
        repo.color = trimmed;
      }
      return structuredClone(repo) as T;
    }
    case 'reorder_repos': {
      const ids = Array.isArray(args.repoIds) ? (args.repoIds as string[]) : [];
      const byId = new Map(mockConfig.repos.map((r) => [r.id, r]));
      const ordered: TrackedRepo[] = [];
      for (const id of ids) {
        const item = byId.get(id);
        if (item) {
          ordered.push(item);
          byId.delete(id);
        }
      }
      for (const item of byId.values()) {
        ordered.push(item);
      }
      mockConfig.repos = ordered;
      return structuredClone(mockConfig.repos) as T;
    }
    case 'list_repo_summaries': {
      const summaries: RepoSummary[] = mockConfig.repos.map((r) => {
        const wt = mockWorkingTrees[r.id] || {
          repoId: r.id,
          branch: 'main',
          upstream: 'origin/main',
          ahead: 0,
          behind: 0,
          mergeState: 'none',
          staged: [],
          unstaged: [],
          conflicts: [],
        };
        const untrackedCount = wt.unstaged.filter((f) => f.isUntracked).length;
        return {
          id: r.id,
          name: r.name,
          path: r.path,
          exists: true,
          branch: wt.branch,
          isDetached: false,
          headOid: 'a8f31c2e9b71d044f5c11a88e2b0d144a9c3e101',
          upstream: wt.upstream,
          ahead: wt.ahead,
          behind: wt.behind,
          stagedCount: wt.staged.length,
          unstagedCount: wt.unstaged.length - untrackedCount,
          untrackedCount,
          conflictCount: wt.conflicts.length,
          lastCommitMessage:
            r.id === 'repo-gitgud'
              ? 'feat(diff): add side-by-side split view with hunk staging'
              : r.id === 'repo-api'
                ? 'fix(auth): refresh session token before expiry window'
                : r.id === 'repo-docs'
                  ? 'chore(tokens): sync semantic surface palette'
                  : 'feat(release): support dry-run artifact upload',
          lastCommitAuthor: r.id === 'repo-api' ? 'Hannah K.' : 'mellnDE',
          lastCommitTime:
            r.id === 'repo-gitgud' ? NOW - 1800 : r.id === 'repo-api' ? NOW - 11000 : NOW - DAY * 2,
          mergeState: wt.mergeState,
          error: null,
        };
      });
      return summaries as T;
    }
    case 'add_repo': {
      const p = String(args.path || '/Users/dev/projects/new-repo');
      const name = String(args.customName || p.split('/').pop() || 'new-repo');
      const repo: TrackedRepo = {
        id: `repo-${Date.now()}`,
        name,
        path: p,
        pinned: false,
        color: '#14b8a6',
        addedAt: NOW,
      };
      mockConfig.repos.push(repo);
      return repo as T;
    }
    case 'remove_repo':
      mockConfig.repos = mockConfig.repos.filter((r) => r.id !== args.repoId);
      return undefined as T;
    case 'toggle_pin_repo': {
      const repo = mockConfig.repos.find((r) => r.id === args.repoId)!;
      repo.pinned = !repo.pinned;
      return { ...repo } as T;
    }
    case 'scan_directory':
      return [
        { path: '/Users/dev/projects/gitgud', name: 'gitgud', branch: 'feat/hunk-staging', alreadyTracked: true },
        { path: '/Users/dev/projects/awesome-notes', name: 'awesome-notes', branch: 'main', alreadyTracked: false },
        { path: '/Users/dev/projects/rust-playground', name: 'rust-playground', branch: 'master', alreadyTracked: false },
      ] as DiscoveredRepo[] as T;
    case 'clone_repository':
    case 'init_repository':
      return mockInvoke<T>('add_repo', {
        path: args.destPath || args.path || '/Users/dev/projects/cloned-repo',
        customName: args.customName,
      });
    case 'watch_repo':
      return undefined as T;
    case 'get_working_tree': {
      const id = String(args.repoId);
      return structuredClone(
        mockWorkingTrees[id] || {
          repoId: id,
          branch: 'main',
          upstream: 'origin/main',
          ahead: 0,
          behind: 0,
          mergeState: 'none',
          staged: [],
          unstaged: [],
          conflicts: [],
        },
      ) as T;
    }
    case 'get_file_diff': {
      const fp = String(args.filePath);
      return structuredClone(sampleDiffs[fp] || { ...sampleDiffs.default, filePath: fp }) as T;
    }
    case 'stage_files': {
      const wt = mockWorkingTrees[String(args.repoId)];
      const paths = args.paths as string[];
      if (wt) {
        const move = wt.unstaged.filter((f) => paths.includes(f.path));
        wt.unstaged = wt.unstaged.filter((f) => !paths.includes(f.path));
        wt.staged.push(...move.map((f) => ({ ...f, staged: true, unstaged: false, isUntracked: false })));
      }
      emitLog(String(args.repoId), `git add -- ${paths.join(' ')}`);
      return undefined as T;
    }
    case 'stage_all': {
      const wt = mockWorkingTrees[String(args.repoId)];
      if (wt) {
        wt.staged.push(...wt.unstaged.map((f) => ({ ...f, staged: true, unstaged: false, isUntracked: false })));
        wt.unstaged = [];
      }
      emitLog(String(args.repoId), 'git add -A');
      return undefined as T;
    }
    case 'unstage_files': {
      const wt = mockWorkingTrees[String(args.repoId)];
      const paths = args.paths as string[];
      if (wt) {
        const move = wt.staged.filter((f) => paths.includes(f.path));
        wt.staged = wt.staged.filter((f) => !paths.includes(f.path));
        wt.unstaged.push(...move.map((f) => ({ ...f, staged: false, unstaged: true })));
      }
      emitLog(String(args.repoId), `git reset -q HEAD -- ${paths.join(' ')}`);
      return undefined as T;
    }
    case 'unstage_all': {
      const wt = mockWorkingTrees[String(args.repoId)];
      if (wt) {
        wt.unstaged.push(...wt.staged.map((f) => ({ ...f, staged: false, unstaged: true })));
        wt.staged = [];
      }
      emitLog(String(args.repoId), 'git reset -q HEAD');
      return undefined as T;
    }
    case 'discard_files': {
      const wt = mockWorkingTrees[String(args.repoId)];
      const paths = args.paths as string[];
      if (wt) {
        wt.unstaged = wt.unstaged.filter((f) => !paths.includes(f.path));
      }
      emitLog(String(args.repoId), `git checkout -- ${paths.join(' ')}`);
      return undefined as T;
    }
    case 'apply_hunk_action':
      emitLog(String(args.repoId), `git apply --cached (${args.mode} hunk #${args.hunkIndex})`);
      return undefined as T;
    case 'append_gitignore':
      emitLog(String(args.repoId), `echo "${args.pattern}" >> .gitignore`);
      return undefined as T;
    case 'commit_changes': {
      const wt = mockWorkingTrees[String(args.repoId)];
      if (wt) {
        wt.staged = [];
        wt.ahead += 1;
      }
      emitLog(String(args.repoId), `git commit -m "${args.message}"`, '[feat/hunk-staging f1c2d3e] committed');
      return 'Committed changes' as T;
    }
    case 'get_last_commit_message':
      return 'feat(diff): add side-by-side split view with hunk staging controls' as T;
    case 'resolve_conflict': {
      const wt = mockWorkingTrees[String(args.repoId)];
      if (wt) {
        wt.conflicts = wt.conflicts.filter((c) => c.path !== args.filePath);
      }
      emitLog(String(args.repoId), `git checkout --${args.strategy} -- ${args.filePath}`);
      return undefined as T;
    }
    case 'continue_operation':
    case 'abort_operation': {
      const wt = mockWorkingTrees[String(args.repoId)];
      if (wt) {
        wt.mergeState = 'none';
        wt.conflicts = [];
      }
      emitLog(String(args.repoId), cmd === 'continue_operation' ? 'git commit --no-edit' : 'git merge --abort');
      return undefined as T;
    }
    case 'fetch_repo':
      emitLog(String(args.repoId), 'git fetch --all --prune --tags', 'Already up to date.');
      return undefined as T;
    case 'fetch_all_repos':
      emitLog(null, 'git fetch --all --prune --tags (4 repositories)', 'Fetched all tracked repositories.');
      return [] as T;
    case 'pull_repo': {
      const wt = mockWorkingTrees[String(args.repoId)];
      if (wt) wt.behind = 0;
      emitLog(String(args.repoId), args.rebase ? 'git pull --rebase' : 'git pull', 'Fast-forward.');
      return 'Fast-forward' as T;
    }
    case 'push_repo': {
      const wt = mockWorkingTrees[String(args.repoId)];
      if (wt) wt.ahead = 0;
      emitLog(String(args.repoId), 'git push', 'Everything pushed.');
      return 'Pushed to remote' as T;
    }
    case 'list_remotes':
      return structuredClone(mockRemotes) as T;
    case 'add_remote':
      mockRemotes.push({
        name: String(args.name),
        fetchUrl: String(args.url),
        pushUrl: String(args.pushUrl || args.url),
        explicitPushUrls: args.pushUrl ? [String(args.pushUrl)] : [],
        webUrl: String(args.url).replace(/\.git$/, ''),
      });
      return undefined as T;
    case 'set_remote_urls': {
      const remote = mockRemotes.find((r) => r.name === args.name);
      if (remote) {
        if (typeof args.fetchUrl === 'string') remote.fetchUrl = args.fetchUrl;
        if (typeof args.pushUrl === 'string') remote.explicitPushUrls = args.pushUrl ? [args.pushUrl] : [];
        remote.pushUrl = remote.explicitPushUrls[0] ?? remote.fetchUrl;
        if (remote.fetchUrl.startsWith('https://')) remote.webUrl = remote.fetchUrl.replace(/\.git$/, '');
      }
      return undefined as T;
    }
    case 'suggest_https_fetch_url': {
      const match = /^(?:ssh:\/\/)?(?:[^@/]+@)?([^:/]+)(?::[0-9]+)?[:/](.+)$/.exec(String(args.sshUrl));
      return (match ? `https://${match[1]}/${match[2]}` : null) as T;
    }
    case 'test_https_fetch_url':
      return undefined as T;
    case 'remove_remote':
      mockRemotes = mockRemotes.filter((x) => x.name !== args.name);
      return undefined as T;
    case 'list_branches':
      return structuredClone(mockBranches) as T;
    case 'has_saved_branch_changes':
      return mockBranchChanges.has(branchKey(args.repoId, mockWorkingTrees[String(args.repoId)]?.branch)) as T;
    case 'restore_saved_branch_changes': {
      const tree = mockWorkingTrees[String(args.repoId)];
      const key = branchKey(args.repoId, tree?.branch);
      const saved = mockBranchChanges.get(key);
      if (tree && saved) {
        Object.assign(tree, saved);
        mockBranchChanges.delete(key);
      }
      return undefined as T;
    }
    case 'switch_branch_and_restore': {
      const tree = mockWorkingTrees[String(args.repoId)];
      if (tree && (tree.staged.length || tree.unstaged.length)) {
        mockBranchChanges.set(branchKey(args.repoId, tree.branch), { staged: tree.staged, unstaged: tree.unstaged });
        tree.staged = [];
        tree.unstaged = [];
      }
      await mockInvoke('checkout_branch', args);
      return mockInvoke<T>('restore_saved_branch_changes', args);
    }
    case 'checkout_branch':
      mockBranches = mockBranches.map((b) => ({ ...b, isCurrent: b.name === args.name && !b.isRemote }));
      if (mockWorkingTrees[String(args.repoId)]) {
        mockWorkingTrees[String(args.repoId)].branch = String(args.name);
      }
      emitLog(String(args.repoId), `git checkout ${args.name}`);
      return undefined as T;
    case 'create_branch':
      mockBranches.unshift({
        name: String(args.name),
        isCurrent: Boolean(args.checkout),
        isRemote: false,
        remoteName: null,
        upstream: null,
        ahead: 0,
        behind: 0,
        lastCommitSha: 'a8f31c2',
        lastCommitSubject: 'Branch tip commit',
        lastCommitTime: NOW,
      });
      if (args.checkout) {
        mockBranches = mockBranches.map((b) => ({ ...b, isCurrent: b.name === args.name && !b.isRemote }));
      }
      emitLog(String(args.repoId), `git checkout -b ${args.name}`);
      return undefined as T;
    case 'publish_branch': {
      if (typeof args.startPoint === 'string') await mockInvoke('create_branch', args);
      const branch = mockBranches.find((item) => item.name === args.name && !item.isRemote);
      if (branch) branch.upstream = `${args.remote}/${args.name}`;
      emitLog(String(args.repoId), `git push --set-upstream ${args.remote} ${args.name}`);
      return undefined as T;
    }
    case 'compare_branches':
      return { baseOnly: 0, headOnly: 1, commits: [{ sha: 'a8f31c2', subject: 'Branch tip commit' }] } as T;
    case 'list_head_reflog':
      return [{ sha: 'a8f31c2', selector: 'HEAD@{0}', message: 'commit: Branch tip commit' }] as T;
    case 'list_worktrees': {
      const repo = mockConfig.repos.find((item) => item.id === args.repoId);
      if (!repo) return [] as T;
      const main = {
        path: repo.path, branch: mockWorkingTrees[repo.id]?.branch ?? null, head: null,
        bare: false, locked: false, prunable: false, isMain: true, isCurrent: true,
      };
      return [main, ...(mockWorktrees.get(repo.id) ?? [])] as T;
    }
    case 'add_worktree': {
      const id = String(args.repoId);
      const branch = String(args.newBranch ?? args.startPoint);
      mockWorktrees.set(id, [...(mockWorktrees.get(id) ?? []), {
        path: String(args.path), branch, head: mockBranches.find((item) => item.name === branch)?.lastCommitSha ?? null,
        bare: false, locked: false, prunable: false, isMain: false, isCurrent: false,
      }]);
      return undefined as T;
    }
    case 'remove_worktree': {
      const id = String(args.repoId);
      mockWorktrees.set(id, (mockWorktrees.get(id) ?? []).filter((item) => item.path !== args.path));
      return undefined as T;
    }
    case 'open_worktree_folder':
      return undefined as T;
    case 'delete_branch':
      mockBranches = mockBranches.filter((b) => b.name !== args.name || b.isRemote !== Boolean(args.isRemote));
      emitLog(String(args.repoId), args.isRemote
        ? `git push --delete ${args.remoteName} ${args.name}`
        : `git branch -d ${args.name}`);
      return undefined as T;
    case 'rename_branch': {
      const b = mockBranches.find((x) => !x.isRemote && x.name === args.oldName);
      if (b) {
        b.name = String(args.newName);
        if (b.isCurrent && mockWorkingTrees[String(args.repoId)]) {
          mockWorkingTrees[String(args.repoId)].branch = b.name;
        }
      }
      return undefined as T;
    }
    case 'merge_branch':
    case 'rebase_branch':
      emitLog(String(args.repoId), `git ${cmd === 'merge_branch' ? 'merge' : 'rebase'} ${args.source || args.onto}`);
      return 'Already up to date.' as T;
    case 'list_tags':
      return structuredClone(mockTags) as T;
    case 'create_tag':
      mockTags.unshift({
        name: String(args.name),
        targetSha: 'a8f31c2',
        message: String(args.message || ''),
        timestamp: NOW,
        isAnnotated: Boolean(args.message),
      });
      emitLog(String(args.repoId), `git tag ${args.name}`);
      return undefined as T;
    case 'delete_tag':
      mockTags = mockTags.filter((t) => t.name !== args.name);
      return undefined as T;
    case 'push_tag':
      emitLog(String(args.repoId), `git push origin ${args.name}`);
      return undefined as T;
    case 'get_commit_graph':
      return structuredClone(mockCommits) as T;
    case 'get_commit_detail': {
      const c = mockCommits.find((x) => x.sha === args.sha) || mockCommits[0];
      const detail: CommitDetail = {
        ...c,
        body: 'Implements clean side-by-side rendering with syntax highlighting and per-hunk staging actions directly against `git apply --cached`.',
        files: [
          { path: 'src/components/views/DiffViewer.tsx', status: 'M', additions: 42, deletions: 14 },
          { path: 'src-tauri/src/git/parsers.rs', status: 'M', additions: 28, deletions: 6 },
          { path: 'src/styles/global.css', status: 'M', additions: 19, deletions: 2 },
        ],
      };
      return detail as T;
    }
    case 'get_commit_file_diff':
      return structuredClone(sampleDiffs.default) as T;
    case 'undo_last_commit_info': {
      const tree = mockWorkingTrees[String(args.repoId)];
      const branch = tree?.branch ?? 'main';
      const key = branchKey(args.repoId, branch);
      const head = mockCommits.find((item) => item.sha === mockBranchHeads.get(key)) ?? mockCommits[0];
      const target = mockCommits.find((item) => item.sha === head.parents[0]);
      if (!target) throw new Error('The initial commit cannot be undone.');
      return { branch, head: head.sha, target: target.sha, subject: target.subject, published: head.refs.some((ref) => ref.kind === 'remote') } as T;
    }
    case 'undo_last_commit': {
      const tree = mockWorkingTrees[String(args.repoId)];
      if (tree) {
        mockBranchHeads.set(branchKey(args.repoId, tree.branch), String(args.target));
        const detail = await mockInvoke<CommitDetail>('get_commit_detail', { sha: args.head });
        const staged = new Map(tree.staged.map((file) => [file.path, file]));
        for (const { path, status } of detail.files) {
          staged.set(path, { path, status, origPath: null, staged: true, unstaged: false, isUntracked: false, isConflict: false });
        }
        tree.staged = [...staged.values()];
        tree.ahead = Math.max(0, tree.ahead - 1);
      }
      emitLog(String(args.repoId), 'git reset --soft HEAD^1');
      return undefined as T;
    }
    case 'cherry_pick':
    case 'revert_commit':
    case 'reset_to_commit':
      emitLog(String(args.repoId), `git ${cmd.replace('_', '-')} ${String(args.sha).slice(0, 7)}`);
      return undefined as T;
    case 'list_stashes':
      return structuredClone(mockStashes) as T;
    case 'create_stash':
      mockStashes.unshift({
        index: 0,
        reference: 'stash@{0}',
        branch: 'feat/hunk-staging',
        message: String(args.message || 'WIP changes'),
        timestamp: NOW,
      });
      emitLog(String(args.repoId), 'git stash push');
      return undefined as T;
    case 'get_stash_diff':
      return structuredClone(sampleDiffs['src/components/views/DiffViewer.tsx']) as T;
    case 'apply_stash':
      emitLog(String(args.repoId), `git stash apply ${args.stashRef}`);
      return undefined as T;
    case 'pop_stash':
    case 'drop_stash':
      mockStashes = mockStashes.filter((s) => s.reference !== args.stashRef);
      emitLog(String(args.repoId), `git stash ${cmd === 'pop_stash' ? 'pop' : 'drop'} ${args.stashRef}`);
      return undefined as T;
    case 'branch_from_stash':
      emitLog(String(args.repoId), `git stash branch ${args.branchName} ${args.stashRef}`);
      return undefined as T;
    case 'list_tracked_files':
      return [
        'README.md',
        'package.json',
        'src/App.tsx',
        'src/components/views/ChangesView.tsx',
        'src/components/views/DiffViewer.tsx',
        'src/components/views/CommitGraphView.tsx',
        'src/lib/graphLayout.ts',
        'src-tauri/Cargo.toml',
        'src-tauri/src/git/operations.rs',
        'src-tauri/src/git/parsers.rs',
        'src-tauri/src/git/runner.rs',
      ] as T;
    case 'get_file_history':
      return structuredClone(mockCommits.slice(0, 5)) as T;
    case 'get_file_blame': {
      const lines: BlameLine[] = [
        'import { useState } from "react";',
        'import type { DiffResult } from "../../types/git";',
        '',
        'export function DiffViewer({ diff, mode }: Props) {',
        '  const [split, setSplit] = useState(mode === "split");',
        '  if (diff.isBinary) {',
        '    return <div className="empty-state">Binary file changed</div>;',
        '  }',
        '  return (',
        '    <div className="diff-scroll">',
        '      {diff.hunks.map((hunk) => (',
        '        <section key={hunk.index} className="diff-hunk">',
        '          <header className="diff-hunk-header">{hunk.header}</header>',
        '        </section>',
        '      ))}',
        '    </div>',
        '  );',
        '}',
      ].map((content, idx) => ({
        lineNumber: idx + 1,
        sha: idx % 3 === 0 ? 'a8f31c2e9b71d044f5c11a88e2b0d144a9c3e101' : 'c6a92f1d8e01d044f5c11a88e2b0d144a9c3e103',
        shortSha: idx % 3 === 0 ? 'a8f31c2' : 'c6a92f1',
        author: idx < 5 ? 'mellnDE' : idx < 11 ? 'Hannah K.' : 'Lukas M.',
        timestamp: NOW - (idx < 5 ? 3600 : idx < 11 ? DAY * 12 : DAY * 48),
        content,
      }));
      return lines as T;
    }
    case 'get_repo_activity':
      return buildMockActivity(false) as T;
    case 'get_combined_activity':
      return buildMockActivity(true) as T;
    case 'get_repo_analytics': {
      const data: AnalyticsData = {
        contributors: [
          { name: 'mellnDE', email: 'dev@mellnde.dev', commits: 142, percentage: 64.5, firstCommit: NOW - DAY * 120, lastCommit: NOW - 1800 },
          { name: 'Hannah K.', email: 'hannah@example.dev', commits: 51, percentage: 23.2, firstCommit: NOW - DAY * 80, lastCommit: NOW - DAY },
          { name: 'Lukas M.', email: 'lukas@example.dev', commits: 27, percentage: 12.3, firstCommit: NOW - DAY * 42, lastCommit: NOW - DAY * 3 },
        ],
        languages: [
          { language: 'TypeScript', color: '#3b82f6', files: 34, bytes: 148000, percentage: 46.2 },
          { language: 'Rust', color: '#f97316', files: 12, bytes: 109000, percentage: 34.1 },
          { language: 'CSS', color: '#38bdf8', files: 3, bytes: 38000, percentage: 11.9 },
          { language: 'JSON', color: '#94a3b8', files: 6, bytes: 16000, percentage: 5.0 },
          { language: 'Markdown', color: '#60a5fa', files: 2, bytes: 9000, percentage: 2.8 },
        ],
        hotspots: [
          { path: 'src-tauri/src/git/operations.rs', touches: 38 },
          { path: 'src/components/views/DiffViewer.tsx', touches: 29 },
          { path: 'src/styles/global.css', touches: 24 },
          { path: 'src/store/useAppStore.ts', touches: 21 },
          { path: 'src-tauri/src/git/parsers.rs', touches: 18 },
        ],
        totalTrackedFiles: 57,
        totalCommitsSampled: 220,
      };
      return data as T;
    }
    case 'run_custom_git_command': {
      const raw = String(args.rawArgs || '').trim();
      const entry = emitLog(
        String(args.repoId),
        raw.startsWith('git ') ? raw : `git ${raw}`,
        '## feat/hunk-staging...origin/feat/hunk-staging [ahead 2, behind 1]\nM  src-tauri/src/git/parsers.rs\n M src/components/views/DiffViewer.tsx',
      );
      return {
        command: entry.command,
        exitCode: 0,
        durationMs: entry.durationMs,
        stdout: entry.stdout,
        stderr: '',
      } as CustomCommandResult as T;
    }
    case 'get_repo_identity': {
      const id = String(args.repoId);
      const found = mockIdentities[id] ?? mockIdentities['repo-gitgud'];
      syncMockIdentityProfile(found);
      return structuredClone(found) as T;
    }
    case 'set_repo_identity': {
      const id = String(args.repoId);
      const cur = mockIdentities[id] ?? { ...mockIdentities['repo-gitgud'] };
      const name = String(args.userName || '').trim();
      const email = String(args.userEmail || '').trim();
      const scope = String(args.scope || 'local');
      cur.userName = name || 'mellnDE';
      cur.userEmail = email || 'dev@mellnde.dev';
      cur.userNameScope = scope;
      cur.userEmailScope = scope;
      syncMockIdentityProfile(cur);
      cur.warnings = cur.userEmail.endsWith('.local')
        ? [`Commit email "${cur.userEmail}" looks like a local machine address.`]
        : [];
      mockIdentities[id] = cur;
      emitLog(id, `git config --${scope} user.name "${cur.userName}" & user.email "${cur.userEmail}"`);
      return structuredClone(cur) as T;
    }
    case 'cancel_active_operation':
      return undefined as T;
    case 'test_ssh_connection': {
      const url = String(args.remoteUrl || '');
      const host = url.includes('@') ? url.split('@')[1].split(/[:/]/)[0] : url || 'github.com';
      const result: SshTestResult = {
        host,
        sshUser: 'git',
        authenticated: true,
        accountName: 'mellnDE',
        message: `Hi mellnDE! You've successfully authenticated, but ${host} does not provide shell access.`,
        hostKeyIssue: false,
        agentUsed: 'Bitwarden SSH Agent',
        suggestedName: 'mellnDE',
        suggestedEmail: '123456+mellnDE@users.noreply.github.com',
      };
      return result as T;
    }
    case 'detect_ssh_agents': {
      const probeKeys = Boolean(args.probeKeys);
      const info: SshEnvironmentInfo = {
        activeSocket: '~/.bitwarden-ssh-agent.sock',
        activeLabel: 'Bitwarden SSH Agent',
        activeKeyCount: probeKeys ? 2 : 0,
        configuredSocket: mockConfig.settings.sshAgentSocket,
        agents: [
          {
            id: '/Users/dev/.bitwarden-ssh-agent.sock',
            label: 'Bitwarden SSH Agent',
            socketPath: '~/.bitwarden-ssh-agent.sock',
            source: 'login_shell',
            keyCount: probeKeys ? 2 : 0,
            keyLabels: probeKeys ? ['ED25519 · github', 'ED25519 · work'] : [],
            status: probeKeys ? 'ready' : 'detected',
            isActive:
              !mockConfig.settings.sshAgentSocket ||
              mockConfig.settings.sshAgentSocket === '/Users/dev/.bitwarden-ssh-agent.sock',
          },
          {
            id: '/tmp/ssh-agent.sock',
            label: 'System SSH Agent',
            socketPath: '/tmp/ssh-agent.sock',
            source: 'process',
            keyCount: 0,
            keyLabels: [],
            status: probeKeys ? 'empty' : 'detected',
            isActive: mockConfig.settings.sshAgentSocket === '/tmp/ssh-agent.sock',
          },
        ],
      };
      return info as T;
    }
    case 'get_diagnostics':
      return [
        'GitGud v0.1.5',
        'OS: macos (aarch64)',
        'Git: git version 2.56.1 (preview)',
        `Auto-fetch: enabled=${mockConfig.settings.autoFetchEnabled} (interval=${mockConfig.settings.autoFetchIntervalMinutes}m, include_ssh=${mockConfig.settings.autoFetchSsh})`,
        `SSH accept-new: ${mockConfig.settings.sshAcceptNewHosts}`,
        `SSH agent mode: ${mockConfig.settings.sshAgentSocket || 'auto'}`,
        'Active SSH agent: Bitwarden SSH Agent',
        `Identity profiles: ${mockConfig.settings.identityProfiles.length}`,
        'Detected SSH agents:',
        '  - Bitwarden SSH Agent [active] ~/.bitwarden-ssh-agent.sock (detected)',
        '  - System SSH Agent [idle] /tmp/ssh-agent.sock (detected)',
        'Recent Git commands (command, exit code, duration):',
        '  - git fetch --all --prune --tags [exit 0 · 412ms]',
      ].join('\n') as T;
    case 'detect_git_version':
      return 'git version 2.56.1 (preview)' as T;
    case 'open_repo_folder':
    case 'open_in_editor':
      emitLog(String(args.repoId), `open (${cmd}): ${args.filePath ?? 'repository folder'}`);
      return undefined as T;
    case 'open_in_terminal':
      emitLog(null, `open (${cmd}): ${args.path}`);
      return undefined as T;
    case 'browse_repo_files': {
      const source = args.source === 'remote' ? 'remote' : 'local';
      const subpath = String(args.subpath || '').replace(/^\/+|\/+$/g, '');
      const localReadme = `# GitGud

A fast, visual, cross-platform Git GUI & multi-repo project manager built with **Tauri v2**, **Rust**, and **React 19**.

> Local preview: includes uncommitted changes in \`docs/shortcuts.md\` and \`src/styles/global.css\`.

## Features

- Side-by-side diffs with **per-hunk staging**
- Interactive commit graph with deterministic lane colors
- **Files** repository browser with Local vs. Remote toggle
- Dual-channel auto-updater (**Stable** and **Canary**)

\`\`\`bash
pnpm install
pnpm tauri dev
\`\`\`

| Shortcut | Action |
| --- | --- |
| \`⌘/Ctrl + K\` | Command Palette |
| \`⌘/Ctrl + +/−/0\` | Resize UI scale |
| \`⌘/Ctrl + B\` | Toggle Sidebar |

Learn more at [mellnDE/gitgud](https://github.com/mellnDE/gitgud).
`;
      const remoteReadme = `# GitGud

A fast, visual, cross-platform Git GUI & multi-repo project manager built with **Tauri v2**, **Rust**, and **React 19**.

> Remote view (\`origin/feat/hunk-staging\`): clean snapshot from your last fetch.

## Features

- Side-by-side diffs with **per-hunk staging**
- Interactive commit graph with deterministic lane colors
- Activity heatmap with daily contribution feed

\`\`\`bash
pnpm install
pnpm tauri dev
\`\`\`
`;
      const rootEntries: RepoFileEntry[] = [
        { name: 'docs', path: 'docs', isDir: true, size: 0, lastCommitSha: 'a8f31c2', lastCommitSubject: 'docs: add keyboard shortcut reference', lastCommitTime: NOW - 1800, status: source === 'local' ? '?' : null },
        { name: 'src', path: 'src', isDir: true, size: 0, lastCommitSha: 'b7d10e4', lastCommitSubject: 'feat(files): add Local vs Remote repo browser', lastCommitTime: NOW - 7200, status: source === 'local' ? 'M' : null },
        { name: 'src-tauri', path: 'src-tauri', isDir: true, size: 0, lastCommitSha: 'c6a92f1', lastCommitSubject: 'feat(updater): support dual stable and canary channels', lastCommitTime: NOW - DAY, status: source === 'local' ? 'M' : null },
        { name: 'package.json', path: 'package.json', isDir: false, size: 1248, lastCommitSha: 'c6a92f1', lastCommitSubject: 'chore(release): bump version to 0.1.5', lastCommitTime: NOW - DAY, status: null },
        { name: 'README.md', path: 'README.md', isDir: false, size: 1940, lastCommitSha: 'd5e81b3', lastCommitSubject: 'docs: update feature overview', lastCommitTime: NOW - DAY * 2, status: source === 'local' ? 'M' : null },
      ];
      const srcEntries: RepoFileEntry[] = [
        { name: 'components', path: 'src/components', isDir: true, size: 0, lastCommitSha: 'b7d10e4', lastCommitSubject: 'feat(activity): add Gitea-style day feed', lastCommitTime: NOW - 3600, status: source === 'local' ? 'M' : null },
        { name: 'lib', path: 'src/lib', isDir: true, size: 0, lastCommitSha: 'c6a92f1', lastCommitSubject: 'feat(updater): add canary channel client', lastCommitTime: NOW - DAY, status: null },
        { name: 'App.tsx', path: 'src/App.tsx', isDir: false, size: 3920, lastCommitSha: 'b7d10e4', lastCommitSubject: 'feat(zoom): add Cmd/Ctrl +/- UI scaling', lastCommitTime: NOW - 5400, status: null },
      ];
      const docsEntries: RepoFileEntry[] = [
        { name: 'shortcuts.md', path: 'docs/shortcuts.md', isDir: false, size: 680, lastCommitSha: null, lastCommitSubject: null, lastCommitTime: null, status: '?' },
      ];
      const entries =
        subpath === 'src'
          ? srcEntries
          : subpath === 'docs'
            ? source === 'local'
              ? docsEntries
              : []
            : source === 'remote'
              ? rootEntries.filter((e) => e.name !== 'docs')
              : rootEntries;
      const overview: RepoBrowseOverview = {
        source,
        resolvedRef: source === 'remote' ? 'origin/feat/hunk-staging' : 'feat/hunk-staging',
        remoteRefAvailable: true,
        remoteBranchLabel: 'origin/feat/hunk-staging',
        currentPath: subpath,
        entries,
        readmePath: subpath === '' ? 'README.md' : null,
        readmeContent: subpath === '' ? (source === 'remote' ? remoteReadme : localReadme) : null,
        description: 'A fast, visual, cross-platform Git GUI & multi-repo project manager built with Tauri v2, Rust, and React.',
        webUrl: 'https://github.com/mellnDE/gitgud',
        branchCount: 4,
        tagCount: 5,
        fileCount: 57,
        languages: [
          { language: 'TypeScript', color: '#3b82f6', files: 34, bytes: 148000, percentage: 46.2 },
          { language: 'Rust', color: '#f97316', files: 12, bytes: 109000, percentage: 34.1 },
          { language: 'CSS', color: '#38bdf8', files: 3, bytes: 38000, percentage: 11.9 },
          { language: 'JSON', color: '#94a3b8', files: 6, bytes: 16000, percentage: 5.0 },
        ],
        ahead: 2,
        behind: 1,
      };
      return overview as T;
    }
    case 'read_repo_file': {
      const source = args.source === 'remote' ? 'remote' : 'local';
      const filePath = String(args.filePath || 'src/App.tsx');
      const content =
        filePath.endsWith('.json')
          ? `{\n  "name": "gitgud",\n  "version": "0.1.5",\n  "private": true\n}\n`
          : `import { useEffect } from 'react';\nimport { TitleBar } from './components/layout/TitleBar';\nimport { useAppStore } from './store/useAppStore';\n\n// Viewing ${source.toUpperCase()} version of ${filePath}\nexport function App() {\n  const { init, adjustUiZoom } = useAppStore();\n  useEffect(() => {\n    init();\n  }, [init]);\n  return <TitleBar />;\n}\n`;
      const result: RepoFileContent = {
        path: filePath,
        source,
        resolvedRef: source === 'remote' ? 'origin/feat/hunk-staging' : 'feat/hunk-staging',
        isBinary: false,
        truncated: false,
        size: content.length,
        lineCount: content.trimEnd().split('\n').length,
        language: filePath.endsWith('.json') ? 'JSON' : filePath.endsWith('.md') ? 'Markdown' : 'TypeScript',
        content,
      };
      return result as T;
    }
    case 'set_ui_zoom':
      return undefined as T;
    case 'check_for_updates': {
      const includeCanary = Boolean(args.includeCanary);
      const res: UpdateCheckResult = {
        currentVersion: '0.1.5',
        currentChannel: 'stable',
        stable: {
          channel: 'stable',
          currentVersion: '0.1.5',
          latestVersion: '0.1.5',
          hasUpdate: false,
          canSwitch: false,
          releaseUrl: 'https://github.com/mellnDE/gitgud/releases/tag/v0.1.5',
          releaseNotes: 'Current stable release.',
          canInstallInApp: true,
          available: true,
        },
        canary: includeCanary
          ? {
              channel: 'canary',
              currentVersion: '0.1.5',
              latestVersion: '0.1.6-canary.1',
              hasUpdate: true,
              canSwitch: true,
              releaseUrl: 'https://github.com/mellnDE/gitgud/releases/tag/v0.1.6-canary.1',
              releaseNotes: 'Bleeding-edge build from canary branch.',
              canInstallInApp: true,
              available: true,
            }
          : null,
      };
      return res as T;
    }
    case 'install_channel_update':
      return undefined as T;
    default:
      throw new Error(`Unsupported mock command: ${cmd}`);
  }
}
