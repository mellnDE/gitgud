import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Code2,
  FolderOpen,
  GitBranch,
  Pencil,
  RefreshCw,
  SlidersHorizontal,
  Terminal,
  TerminalSquare,
  X,
} from 'lucide-react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { BranchInfo } from '../../types/git';
import { CustomizeViewPopover } from './CustomizeViewPopover';
import { IdentityPopover } from './IdentityPopover';

export function TopBar() {
  const {
    repos,
    summaries,
    activeRepoId,
    workingTree,
    refreshNonce,
    settings,
    busyAction,
    fetchingAll,
    consoleOpen,
    setConsoleOpen,
    setEditingRepoId,
    fetchAll,
    cancelBusyAction,
    runRepoAction,
    pushToast,
  } = useAppStore();

  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [branchMenu, setBranchMenu] = useState<{ repoId: string; branches: BranchInfo[]; hasSaved: boolean } | null>(null);
  const branches = branchMenu?.repoId === activeRepoId ? branchMenu?.branches ?? [] : [];

  const activeRepo = repos.find((r) => r.id === activeRepoId) ?? null;
  const activeSummary = summaries.find((s) => s.id === activeRepoId) ?? null;
  const currentBranch = workingTree?.branch ?? activeSummary?.branch ?? '—';
  const ahead = workingTree?.ahead ?? activeSummary?.ahead ?? 0;
  const behind = workingTree?.behind ?? activeSummary?.behind ?? 0;
  const hasUpstream = Boolean(workingTree?.upstream ?? activeSummary?.upstream);

  useEffect(() => {
    if (!branchMenuOpen || !activeRepoId) return;
    let cancelled = false;
    Promise.all([
      api.listBranches(activeRepoId),
      api.hasSavedBranchChanges(activeRepoId).catch(() => false),
    ]).then(([list, hasSaved]) => {
      if (!cancelled) setBranchMenu({ repoId: activeRepoId, branches: list.filter((b) => !b.isRemote), hasSaved });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [branchMenuOpen, activeRepoId, refreshNonce]);

  return (
    <header className="topbar">
      <div className="topbar-left">
        {activeRepo ? (
          <>
            <span className="repo-color-dot" style={{ background: activeRepo.color, marginTop: 0 }} />
            <span className="topbar-title">{activeRepo.name}</span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              title="Edit repository name & color"
              aria-label="Edit repository"
              onClick={() => setEditingRepoId(activeRepo.id)}
            >
              <Pencil size={12} />
            </button>
            <div className="topbar-divider" />

            <div className="popover-anchor">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setBranchMenu(null);
                  setBranchMenuOpen((v) => !v);
                }}
                title="Switch branch"
              >
                <GitBranch size={13} />
                <span className="mono">{currentBranch}</span>
                <ChevronDown size={12} />
              </button>
              {branchMenuOpen && (
                <div className="popover-panel left" style={{ minWidth: 230 }}>
                  <div className="popover-header">Switch Branch</div>
                  <div className="popover-body" style={{ padding: 6, gap: 2 }}>
                    {branches.map((b) => (
                      <div key={b.name} className="row" style={{ gap: 6 }}>
                        <button type="button" className={`nav-row-btn ${b.isCurrent ? 'active' : ''}`}
                          disabled={Boolean(busyAction) || b.isCurrent}
                          onClick={() => {
                            setBranchMenuOpen(false);
                            void runRepoAction('checkout', (id) => api.checkoutBranch(id, b.name), `Switched to ${b.name}`);
                          }}>
                          <GitBranch size={12} />
                          <span className="mono truncate">{b.name}</span>
                        </button>
                        {!b.isCurrent && branches.some((branch) => branch.isCurrent) && (
                          <button type="button" className="btn btn-sm" style={{ flexShrink: 0 }}
                            aria-label={`Switch & Restore Changes to ${b.name}`}
                            disabled={Boolean(busyAction)}
                            onClick={() => {
                              setBranchMenuOpen(false);
                              void runRepoAction('switch-and-restore', (id) => api.switchBranchAndRestore(id, b.name),
                                `Switched to ${b.name}`, { refreshOnFailure: true });
                            }}>
                            Switch &amp; Restore Changes
                          </button>
                        )}
                      </div>
                    ))}
                    {branchMenu?.repoId === activeRepoId && branchMenu?.hasSaved && (
                      <button type="button" className="btn btn-sm" disabled={Boolean(busyAction)}
                        onClick={() => {
                          setBranchMenuOpen(false);
                          void runRepoAction('restore-saved-changes', api.restoreSavedBranchChanges,
                            `Restored saved changes for ${currentBranch}`, { refreshOnFailure: true });
                        }}>
                        Restore Saved Changes
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="topbar-divider" />

            <button
              type="button"
              className="btn btn-sm"
              disabled={busyAction !== null}
              onClick={() => runRepoAction('fetch', (id) => api.fetchRepo(id), 'Fetched remote')}
              title="Fetch remote updates"
            >
              <RefreshCw size={12} className={busyAction === 'fetch' ? 'spin' : ''} />
              <span>Fetch</span>
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={busyAction !== null}
              onClick={() => runRepoAction('pull', (id) => api.pullRepo(id, false), 'Pulled latest changes')}
              title="Pull from remote"
            >
              <ArrowDown size={12} className={busyAction === 'pull' ? 'spin' : ''} />
              <span>Pull</span>
              {behind > 0 && <span className="badge badge-behind">{behind}</span>}
            </button>

            <button
              type="button"
              className={`btn btn-sm ${ahead > 0 ? 'btn-primary' : ''}`}
              disabled={busyAction !== null}
              onClick={() =>
                runRepoAction(
                  'push',
                  (id) => api.pushRepo(id, !hasUpstream, false),
                  hasUpstream ? 'Pushed commits' : 'Published branch to origin',
                )
              }
              title={hasUpstream ? 'Push to remote' : 'Publish branch to origin'}
            >
              <ArrowUp size={12} className={busyAction === 'push' ? 'spin' : ''} />
              <span>{hasUpstream ? 'Push' : 'Publish'}</span>
              {ahead > 0 && (
                <span
                  className="badge"
                  style={{
                    background: 'rgba(255,255,255,0.2)',
                    color: '#fff',
                  }}
                >
                  {ahead}
                </span>
              )}
            </button>

            {(busyAction === 'fetch' || busyAction === 'pull' || busyAction === 'push') && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={cancelBusyAction}
                title="Cancel running Git operation"
              >
                <X size={12} />
                <span>Cancel</span>
              </button>
            )}

            <IdentityPopover />

            <div className="topbar-divider" />

            <button
              type="button"
              className="icon-btn"
              title="Open folder in file manager"
              onClick={() => api.openRepoFolder(activeRepo.id).catch((e) => pushToast('error', String(e)))}
            >
              <FolderOpen size={15} />
            </button>
            {settings.preferredEditor.trim() && (
              <button
                type="button"
                className="icon-btn"
                title={`Open in ${settings.preferredEditor}`}
                onClick={() => api.openInEditor(activeRepo.id).catch((e) => pushToast('error', String(e)))}
              >
                <Code2 size={15} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              title="Open in terminal"
              onClick={() => api.openInTerminal(activeRepo.path).catch((e) => pushToast('error', String(e)))}
            >
              <Terminal size={15} />
            </button>
          </>
        ) : (
          <>
            <span className="topbar-title">Projects Dashboard</span>
            <span className="badge badge-neutral tabular">{repos.length} tracked</span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={fetchingAll || repos.length === 0}
              onClick={fetchAll}
              style={{ marginLeft: 8 }}
            >
              <RefreshCw size={12} className={fetchingAll ? 'spin' : ''} />
              <span>{fetchingAll ? 'Fetching…' : 'Fetch All'}</span>
            </button>
            {fetchingAll && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={cancelBusyAction}
                title="Cancel running Git operation"
              >
                <X size={12} />
                <span>Cancel</span>
              </button>
            )}
          </>
        )}
      </div>

      <div className="topbar-right">
        <div className="popover-anchor">
          <button
            type="button"
            className={`btn btn-sm ${customizeOpen ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setCustomizeOpen((v) => !v)}
            title="Show or hide modules and widgets"
          >
            <SlidersHorizontal size={13} />
            <span>Customize</span>
          </button>
          <CustomizeViewPopover open={customizeOpen} onClose={() => setCustomizeOpen(false)} />
        </div>

        {settings.visibility.commandLog && (
          <button
            type="button"
            className={`icon-btn ${consoleOpen ? 'active' : ''}`}
            title="Toggle Git Command Log (⌘`)"
            onClick={() => setConsoleOpen(!consoleOpen)}
          >
            <TerminalSquare size={15} />
          </button>
        )}
      </div>
    </header>
  );
}
