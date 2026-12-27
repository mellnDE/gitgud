import { useMemo, useState } from 'react';
import {
  FolderGit2,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  Search,
  Settings,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export function Sidebar() {
  const {
    repos,
    summaries,
    activeRepoId,
    sidebarCollapsed,
    selectRepo,
    setSidebarCollapsed,
    openAddRepoModal,
    setSettingsModalOpen,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const summaryMap = useMemo(() => {
    const map = new Map(summaries.map((s) => [s.id, s]));
    return map;
  }, [summaries]);

  const filteredRepos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return repos.filter((r) => {
      if (!q) return true;
      const sum = summaryMap.get(r.id);
      return (
        r.name.toLowerCase().includes(q) ||
        r.path.toLowerCase().includes(q) ||
        (sum?.branch.toLowerCase().includes(q) ?? false)
      );
    });
  }, [repos, query, summaryMap]);

  const pinned = filteredRepos.filter((r) => r.pinned);
  const others = filteredRepos.filter((r) => !r.pinned);

  const renderRepoItem = (repoId: string) => {
    const repo = repos.find((r) => r.id === repoId);
    if (!repo) return null;
    const sum = summaryMap.get(repo.id);
    const dirtyCount = sum ? sum.stagedCount + sum.unstagedCount + sum.untrackedCount : 0;
    const hasConflicts = (sum?.conflictCount ?? 0) > 0;
    const isActive = activeRepoId === repo.id;

    if (sidebarCollapsed) {
      return (
        <button
          key={repo.id}
          type="button"
          className={`nav-row-btn centered ${isActive ? 'active' : ''}`}
          title={`${repo.name} (${sum?.branch ?? '—'})`}
          onClick={() => selectRepo(repo.id)}
        >
          <span
            className="repo-color-dot"
            style={{ background: repo.color, marginTop: 0, width: 10, height: 10 }}
          />
        </button>
      );
    }

    return (
      <button
        key={repo.id}
        type="button"
        className={`repo-nav-item ${isActive ? 'active' : ''}`}
        onClick={() => selectRepo(repo.id)}
      >
        <span className="repo-color-dot" style={{ background: repo.color }} />
        <div className="repo-nav-meta">
          <div className="repo-nav-top">
            <span className="repo-nav-name">{repo.name}</span>
            <div className="row" style={{ gap: 4 }}>
              {hasConflicts && <span className="conflict-dot" title="Merge conflicts" />}
              {!hasConflicts && dirtyCount > 0 && (
                <span className="dirty-dot" title={`${dirtyCount} uncommitted changes`} />
              )}
              {repo.pinned && <Pin size={10} className="muted" />}
            </div>
          </div>
          <div className="repo-nav-sub">
            <span className="repo-nav-branch">{sum?.branch ?? '…'}</span>
            {sum && (sum.ahead > 0 || sum.behind > 0) && (
              <span className="mono" style={{ fontSize: 10, display: 'inline-flex', gap: 4 }}>
                {sum.ahead > 0 && <span style={{ color: 'var(--success-text)' }}>↑{sum.ahead}</span>}
                {sum.behind > 0 && <span style={{ color: 'var(--warning-text)' }}>↓{sum.behind}</span>}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  };

  return (
    <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
      <div className="sidebar-header">
        {!sidebarCollapsed && (
          <div className="brand-mark">
            <img src="/icon.png" alt="GitGud logo" className="brand-icon" />
            <span>GitGud</span>
          </div>
        )}
        <button
          type="button"
          className="icon-btn"
          title={sidebarCollapsed ? 'Expand sidebar (⌘B)' : 'Collapse sidebar (⌘B)'}
          aria-label="Toggle sidebar"
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        >
          {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>

      <div className="sidebar-nav-section">
        <button
          type="button"
          className={`nav-row-btn ${sidebarCollapsed ? 'centered' : ''} ${
            activeRepoId === null ? 'active' : ''
          }`}
          title="All Projects Dashboard"
          onClick={() => selectRepo(null)}
        >
          <LayoutGrid size={15} />
          {!sidebarCollapsed && <span>All Projects</span>}
        </button>
      </div>

      {!sidebarCollapsed && (
        <div className="sidebar-search">
          <Search size={13} className="sidebar-search-icon" />
          <input
            type="text"
            placeholder="Filter repositories…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      <div className="sidebar-repos">
        {pinned.length > 0 && (
          <>
            {!sidebarCollapsed && (
              <div className="sidebar-section-label">
                <span>Pinned</span>
                <span className="tabular">{pinned.length}</span>
              </div>
            )}
            {pinned.map((r) => renderRepoItem(r.id))}
          </>
        )}

        {others.length > 0 && (
          <>
            {!sidebarCollapsed && (
              <div className="sidebar-section-label">
                <span>Repositories</span>
                <span className="tabular">{others.length}</span>
              </div>
            )}
            {others.map((r) => renderRepoItem(r.id))}
          </>
        )}

        {repos.length === 0 && !sidebarCollapsed && (
          <div style={{ padding: '16px 10px', fontSize: 12, color: 'var(--text-muted)' }}>
            <FolderGit2 size={18} style={{ marginBottom: 6, opacity: 0.7 }} />
            <div>No repositories tracked yet. Click Add Repository below to get started.</div>
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        <div className="popover-anchor">
          <button
            type="button"
            className={`nav-row-btn ${sidebarCollapsed ? 'centered' : ''}`}
            title="Add Repository"
            onClick={() => {
              if (sidebarCollapsed) {
                openAddRepoModal('local');
              } else {
                setAddMenuOpen((v) => !v);
              }
            }}
          >
            <Plus size={15} />
            {!sidebarCollapsed && <span>Add Repository</span>}
          </button>

          {addMenuOpen && !sidebarCollapsed && (
            <div
              className="popover-panel left"
              style={{ top: 'auto', bottom: 'calc(100% + 6px)', minWidth: 210 }}
            >
              <div className="popover-body" style={{ padding: 6, gap: 2 }}>
                {(
                  [
                    ['local', 'Add Local Folder…'],
                    ['scan', 'Scan Directory…'],
                    ['clone', 'Clone Remote URL…'],
                    ['init', 'Init New Repository…'],
                  ] as const
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    className="nav-row-btn"
                    onClick={() => {
                      setAddMenuOpen(false);
                      openAddRepoModal(tab);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`nav-row-btn ${sidebarCollapsed ? 'centered' : ''}`}
          title="Settings"
          onClick={() => setSettingsModalOpen(true)}
        >
          <Settings size={15} />
          {!sidebarCollapsed && <span>Settings</span>}
        </button>
      </div>
    </aside>
  );
}
