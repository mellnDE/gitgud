import { create } from 'zustand';
import { api, subscribeEvents } from '../lib/tauri';
import {
  checkForAppUpdates,
  downloadAndInstallChannelUpdate,
  type UpdateChannel,
  type UpdatePhase,
} from '../lib/updaterClient';
import { applyPreset, detectPreset, PRESET_VISIBILITY } from '../lib/presets';
import type {
  ActivityData,
  AppSettings,
  CommandLogEntry,
  LayoutPreset,
  ModuleVisibility,
  RepoIdentity,
  RepoSummary,
  RepoTab,
  ThemeMode,
  TrackedRepo,
  UpdateCheckResult,
  WorkingTreeStatus,
} from '../types/git';

export interface ToastMessage {
  id: string;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export interface ConfirmRequest {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<unknown> | unknown;
}

interface AppStoreState {
  initialized: boolean;
  loadingSummaries: boolean;
  fetchingAll: boolean;
  busyAction: string | null;

  repos: TrackedRepo[];
  summaries: RepoSummary[];
  settings: AppSettings;
  activeRepoId: string | null;
  activeTab: RepoTab;
  pendingCommitSha: string | null;
  workingTree: WorkingTreeStatus | null;
  repoIdentity: RepoIdentity | null;
  combinedActivity: ActivityData | null;
  refreshNonce: number;

  sidebarCollapsed: boolean;
  consoleOpen: boolean;
  commandPaletteOpen: boolean;
  addRepoModalOpen: boolean;
  addRepoInitialTab: 'local' | 'scan' | 'clone' | 'init';
  settingsModalOpen: boolean;
  settingsFocusSection: 'profiles' | null;
  editingRepoId: string | null;
  confirmRequest: ConfirmRequest | null;

  commandLogs: CommandLogEntry[];
  toasts: ToastMessage[];
  updateResult: UpdateCheckResult | null;
  updatingChannel: UpdateChannel | null;
  updatePhase: UpdatePhase;
  updateProgress: number | null;
  gitVersion: string;

  init: () => Promise<void>;
  refreshSummaries: () => Promise<void>;
  refreshCombinedActivity: () => Promise<void>;
  refreshWorkingTree: (repoId?: string) => Promise<void>;
  refreshIdentity: (repoId?: string) => Promise<void>;
  bumpRefresh: () => void;

  selectRepo: (repoId: string | null) => Promise<void>;
  openCommitInGraph: (repoId: string, sha: string) => Promise<void>;
  clearPendingCommitSha: () => void;
  setActiveTab: (tab: RepoTab) => void;
  setSidebarCollapsed: (v: boolean) => void;
  setConsoleOpen: (v: boolean) => void;
  setCommandPaletteOpen: (v: boolean) => void;
  openAddRepoModal: (tab?: 'local' | 'scan' | 'clone' | 'init') => void;
  closeAddRepoModal: () => void;
  setSettingsModalOpen: (v: boolean) => void;
  openSettingsModal: (section?: 'profiles' | null) => void;
  clearSettingsFocusSection: () => void;
  setEditingRepoId: (repoId: string | null) => void;
  askConfirm: (req: ConfirmRequest | null) => void;

  pushToast: (kind: ToastMessage['kind'], text: string) => void;
  dismissToast: (id: string) => void;
  clearLogs: () => void;

  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  setUiZoom: (scale: number) => Promise<void>;
  adjustUiZoom: (delta: number) => Promise<void>;
  toggleVisibility: (key: keyof ModuleVisibility) => Promise<void>;
  selectPreset: (preset: Exclude<LayoutPreset, 'custom'>) => Promise<void>;
  cycleTheme: () => Promise<void>;

  fetchAll: () => Promise<void>;
  cancelBusyAction: () => Promise<void>;
  runRepoAction: (
    label: string,
    fn: (repoId: string) => Promise<unknown>,
    successMsg?: string,
    options?: { refreshOnFailure?: boolean },
  ) => Promise<boolean>;
  updateRepo: (repoId: string, patch: { name?: string; color?: string }) => Promise<boolean>;
  reorderRepos: (repoIds: string[]) => Promise<void>;
  removeRepo: (repoId: string) => Promise<void>;
  togglePin: (repoId: string) => Promise<void>;
  checkUpdates: (silent?: boolean) => Promise<void>;
  installUpdate: (channel: UpdateChannel) => Promise<void>;
}

const DEFAULT_SETTINGS: AppSettings = {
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
  identityProfiles: [],
  repoSort: 'custom',
};

function applyThemeToDocument(theme: ThemeMode) {
  if (typeof document === 'undefined') return;
  const resolved =
    theme === 'system'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : theme;
  document.documentElement.setAttribute('data-theme', resolved);
}

let eventsWired = false;
let fsRefreshTimer: number | null = null;

export const useAppStore = create<AppStoreState>((set, get) => ({
  initialized: false,
  loadingSummaries: false,
  fetchingAll: false,
  busyAction: null,

  repos: [],
  summaries: [],
  settings: DEFAULT_SETTINGS,
  activeRepoId: null,
  activeTab: 'changes',
  pendingCommitSha: null,
  workingTree: null,
  repoIdentity: null,
  combinedActivity: null,
  refreshNonce: 0,

  sidebarCollapsed: false,
  consoleOpen: false,
  commandPaletteOpen: false,
  addRepoModalOpen: false,
  addRepoInitialTab: 'local',
  settingsModalOpen: false,
  settingsFocusSection: null,
  editingRepoId: null,
  confirmRequest: null,

  commandLogs: [],
  toasts: [],
  updateResult: null,
  updatingChannel: null,
  updatePhase: 'idle',
  updateProgress: null,
  gitVersion: '',

  init: async () => {
    try {
      const cfg = await api.getConfig();
      const clampedZoom = Math.min(1.5, Math.max(0.75, cfg.settings.uiZoom || 1.0));
      const mergedSettings: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...cfg.settings,
        uiZoom: clampedZoom,
      };
      applyThemeToDocument(mergedSettings.theme);
      api.setUiZoom(clampedZoom).catch(() => {});
      set({ repos: cfg.repos, settings: mergedSettings, initialized: true });
      await get().refreshSummaries();
      get().refreshCombinedActivity();
      api
        .detectGitVersion()
        .then((v) => set({ gitVersion: v }))
        .catch(() => {});
      if (mergedSettings.checkUpdates) {
        get().checkUpdates(true);
      }
    } catch (err) {
      set({ initialized: true });
      get().pushToast('error', String(err));
    }

    if (!eventsWired) {
      eventsWired = true;
      subscribeEvents({
        onLog: (entry) => {
          set((s) => ({
            commandLogs: [...s.commandLogs.slice(-499), entry],
          }));
        },
        onRepoFsChanged: (repoId) => {
          if (fsRefreshTimer !== null) window.clearTimeout(fsRefreshTimer);
          fsRefreshTimer = window.setTimeout(() => {
            if (get().activeRepoId === repoId) {
              get().refreshWorkingTree(repoId);
            }
            get().refreshSummaries();
          }, 250);
        },
        onAutoFetchCompleted: () => {
          get().refreshSummaries();
          if (get().activeRepoId) {
            get().refreshWorkingTree(get().activeRepoId!);
          }
        },
      }).catch(() => {});
    }
  },

  refreshSummaries: async () => {
    set({ loadingSummaries: true });
    try {
      const summaries = await api.listRepoSummaries();
      set({ summaries, loadingSummaries: false });
    } catch (err) {
      set({ loadingSummaries: false });
      get().pushToast('error', String(err));
    }
  },

  refreshCombinedActivity: async () => {
    try {
      const data = await api.getCombinedActivity();
      set({ combinedActivity: data });
    } catch {
      // Ignore quietly if no repos exist yet
    }
  },

  refreshWorkingTree: async (repoId) => {
    const id = repoId ?? get().activeRepoId;
    if (!id) {
      set({ workingTree: null });
      return;
    }
    try {
      const wt = await api.getWorkingTree(id);
      if (get().activeRepoId === id) {
        set({ workingTree: wt });
      }
    } catch (err) {
      get().pushToast('error', String(err));
    }
  },

  refreshIdentity: async (repoId) => {
    const id = repoId ?? get().activeRepoId;
    if (!id) {
      set({ repoIdentity: null });
      return;
    }
    try {
      const identity = await api.getRepoIdentity(id);
      if (get().activeRepoId === id) {
        set({ repoIdentity: identity });
      }
    } catch {
      // Keep previous identity silently if transient lookup fails
    }
  },

  bumpRefresh: () => {
    set((s) => ({ refreshNonce: s.refreshNonce + 1 }));
    if (get().activeRepoId) {
      get().refreshIdentity(get().activeRepoId!);
    }
  },

  selectRepo: async (repoId) => {
    set({ activeRepoId: repoId, workingTree: null, repoIdentity: null });
    api.watchRepo(repoId).catch(() => {});
    if (repoId) {
      await get().refreshWorkingTree(repoId);
      get().refreshIdentity(repoId);
      set((s) => ({ refreshNonce: s.refreshNonce + 1 }));
    } else {
      get().refreshSummaries();
      get().refreshCombinedActivity();
    }
  },

  openCommitInGraph: async (repoId, sha) => {
    set({ pendingCommitSha: sha, activeTab: 'graph' });
    if (get().activeRepoId !== repoId) {
      await get().selectRepo(repoId);
    }
  },
  clearPendingCommitSha: () => set({ pendingCommitSha: null }),

  setActiveTab: (tab) => set({ activeTab: tab }),
  setSidebarCollapsed: (v) => set({ sidebarCollapsed: v }),
  setConsoleOpen: (v) => set({ consoleOpen: v }),
  setCommandPaletteOpen: (v) => set({ commandPaletteOpen: v }),
  openAddRepoModal: (tab = 'local') =>
    set({ addRepoModalOpen: true, addRepoInitialTab: tab }),
  closeAddRepoModal: () => set({ addRepoModalOpen: false }),
  setSettingsModalOpen: (v) =>
    set(v ? { settingsModalOpen: true } : { settingsModalOpen: false, settingsFocusSection: null }),
  openSettingsModal: (section = null) =>
    set({ settingsModalOpen: true, settingsFocusSection: section }),
  clearSettingsFocusSection: () => set({ settingsFocusSection: null }),
  setEditingRepoId: (repoId) => set({ editingRepoId: repoId }),
  askConfirm: (req) => set({ confirmRequest: req }),

  pushToast: (kind, text) => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, text }] }));
    window.setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, kind === 'error' ? 7000 : 3600);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  clearLogs: () => set({ commandLogs: [] }),

  updateSettings: async (patch) => {
    const prev = get().settings;
    const next: AppSettings = { ...prev, ...patch };
    applyThemeToDocument(next.theme);
    set({ settings: next });
    try {
      await api.updateSettings(next);
      if (
        get().activeRepoId &&
        ('identityProfiles' in patch || 'sshAgentSocket' in patch)
      ) {
        get().refreshIdentity(get().activeRepoId!);
      }
    } catch (err) {
      get().pushToast('error', `Failed to save settings: ${err}`);
    }
  },

  setUiZoom: async (scale) => {
    const clamped = Math.round(Math.min(1.5, Math.max(0.75, scale)) * 100) / 100;
    await api.setUiZoom(clamped).catch(() => {});
    await get().updateSettings({ uiZoom: clamped });
  },

  adjustUiZoom: async (delta) => {
    const cur = get().settings.uiZoom || 1.0;
    const next = Math.round((cur + delta) * 10) / 10;
    await get().setUiZoom(next);
  },

  toggleVisibility: async (key) => {
    const cur = get().settings;
    const nextVis: ModuleVisibility = { ...cur.visibility, [key]: !cur.visibility[key] };
    const nextPreset = detectPreset(nextVis);
    let nextTab = get().activeTab;
    if (key !== 'commandLog' && !key.startsWith('dashboard') && !nextVis[key]) {
      if (nextTab === key) nextTab = 'changes';
    }
    const nextConsole = key === 'commandLog' && !nextVis.commandLog ? false : get().consoleOpen;
    set({ activeTab: nextTab, consoleOpen: nextConsole });
    await get().updateSettings({ visibility: nextVis, layoutPreset: nextPreset });
  },

  selectPreset: async (preset) => {
    const nextVis = applyPreset(preset);
    let nextTab = get().activeTab;
    if (nextTab !== 'changes' && !nextVis[nextTab]) {
      nextTab = 'changes';
    }
    set({ activeTab: nextTab });
    if (!nextVis.commandLog) set({ consoleOpen: false });
    await get().updateSettings({ layoutPreset: preset, visibility: nextVis });
  },

  cycleTheme: async () => {
    const cur = get().settings.theme;
    const next: ThemeMode = cur === 'dark' ? 'light' : cur === 'light' ? 'system' : 'dark';
    await get().updateSettings({ theme: next });
  },

  fetchAll: async () => {
    if (get().fetchingAll) return;
    set({ fetchingAll: true });
    try {
      const errors = await api.fetchAllRepos();
      await get().refreshSummaries();
      if (get().activeRepoId) {
        await get().refreshWorkingTree();
        get().bumpRefresh();
      }
      if (errors.length === 0) {
        get().pushToast('success', 'Fetched all repositories');
      } else {
        get().pushToast('info', `Fetched with ${errors.length} warning(s)`);
      }
    } catch (err) {
      const msg = String(err);
      if (msg.includes('Cancelled:')) {
        get().pushToast('info', 'Operation cancelled');
      } else {
        get().pushToast('error', msg);
      }
    } finally {
      set({ fetchingAll: false });
    }
  },

  cancelBusyAction: async () => {
    await api.cancelActiveOperation().catch(() => {});
  },

  runRepoAction: async (label, fn, successMsg, options) => {
    const repoId = get().activeRepoId;
    if (!repoId) return false;
    set({ busyAction: label });
    try {
      await fn(repoId);
      await Promise.all([get().refreshWorkingTree(repoId), get().refreshSummaries()]);
      get().bumpRefresh();
      if (successMsg) get().pushToast('success', successMsg);
      return true;
    } catch (err) {
      if (options?.refreshOnFailure) {
        await Promise.allSettled([get().refreshWorkingTree(repoId), get().refreshSummaries()]);
        get().bumpRefresh();
      }
      const msg = String(err);
      if (msg.includes('Cancelled:')) {
        get().pushToast('info', 'Operation cancelled');
      } else {
        get().pushToast('error', msg);
      }
      return false;
    } finally {
      set({ busyAction: null });
    }
  },

  updateRepo: async (repoId, patch) => {
    try {
      const updated = await api.updateTrackedRepo(repoId, patch.name, patch.color);
      set((s) => ({
        repos: s.repos.map((r) => (r.id === repoId ? updated : r)),
        summaries: s.summaries.map((sum) =>
          sum.id === repoId ? { ...sum, name: updated.name } : sum,
        ),
      }));
      get().pushToast('success', `Updated "${updated.name}"`);
      return true;
    } catch (err) {
      get().pushToast('error', String(err));
      return false;
    }
  },

  reorderRepos: async (repoIds) => {
    const prevRepos = get().repos;
    const byId = new Map(prevRepos.map((r) => [r.id, r]));
    const nextRepos: TrackedRepo[] = [];
    for (const id of repoIds) {
      const item = byId.get(id);
      if (item) {
        nextRepos.push(item);
        byId.delete(id);
      }
    }
    for (const item of byId.values()) {
      nextRepos.push(item);
    }
    set({ repos: nextRepos });
    try {
      const saved = await api.reorderRepos(nextRepos.map((r) => r.id));
      set({ repos: saved });
    } catch (err) {
      set({ repos: prevRepos });
      get().pushToast('error', `Failed to reorder repositories: ${err}`);
    }
  },

  removeRepo: async (repoId) => {
    try {
      await api.removeRepo(repoId);
      const repos = get().repos.filter((r) => r.id !== repoId);
      const nextActive = get().activeRepoId === repoId ? null : get().activeRepoId;
      set({ repos, activeRepoId: nextActive });
      await get().refreshSummaries();
      get().refreshCombinedActivity();
      get().pushToast('info', 'Repository removed from GitGud');
    } catch (err) {
      get().pushToast('error', String(err));
    }
  },

  togglePin: async (repoId) => {
    try {
      const updated = await api.togglePinRepo(repoId);
      set((s) => ({
        repos: s.repos.map((r) => (r.id === repoId ? updated : r)),
      }));
    } catch (err) {
      get().pushToast('error', String(err));
    }
  },

  checkUpdates: async (silent = false) => {
    set({ updatePhase: 'checking' });
    try {
      const includeCanary = Boolean(get().settings.allowCanaryUpdates);
      const res = await checkForAppUpdates(includeCanary);
      set({ updateResult: res, updatePhase: 'idle', updateProgress: null });
      if (!silent) {
        const stableNew = res.stable.hasUpdate;
        const canaryNew = Boolean(includeCanary && res.canary?.hasUpdate);
        if (stableNew && canaryNew) {
          get().pushToast(
            'info',
            `Updates available: Stable v${res.stable.latestVersion} · Canary v${res.canary!.latestVersion}`,
          );
        } else if (canaryNew) {
          get().pushToast('info', `Canary v${res.canary!.latestVersion} is available`);
        } else if (stableNew) {
          get().pushToast('info', `GitGud v${res.stable.latestVersion} is available`);
        } else {
          get().pushToast('success', `You are up to date (v${res.currentVersion})`);
        }
      }
    } catch (err) {
      set({ updatePhase: 'idle', updateProgress: null });
      if (!silent) get().pushToast('error', `Update check failed: ${err}`);
    }
  },

  installUpdate: async (channel) => {
    try {
      set({ updatingChannel: channel, updatePhase: 'downloading', updateProgress: 0 });
      await downloadAndInstallChannelUpdate(channel, (pct, phase) => {
        set({ updateProgress: pct, updatePhase: phase });
      });
      set({ updatingChannel: null, updatePhase: 'idle', updateProgress: null });
      get().pushToast(
        'success',
        `${channel === 'canary' ? 'Canary' : 'Stable'} update installed (preview mode complete)`,
      );
    } catch (err) {
      set({ updatingChannel: null, updatePhase: 'idle', updateProgress: null });
      get().pushToast('error', `Auto-update failed: ${err}`);
    }
  },
}));
