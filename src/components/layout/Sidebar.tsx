import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowUpDown,
  Check,
  FolderGit2,
  GripVertical,
  LayoutGrid,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { RepoSortMode, TrackedRepo } from '../../types/git';

const SORT_OPTIONS: { mode: RepoSortMode; label: string }[] = [
  { mode: 'custom', label: 'Custom Order (Drag)' },
  { mode: 'name', label: 'Name (A–Z)' },
  { mode: 'recent', label: 'Last Commit' },
  { mode: 'changes', label: 'Most Changes' },
  { mode: 'behind', label: 'Behind / Ahead' },
];

export function Sidebar() {
  const {
    repos,
    summaries,
    settings,
    activeRepoId,
    sidebarCollapsed,
    selectRepo,
    openAddRepoModal,
    setSettingsModalOpen,
    setEditingRepoId,
    updateSettings,
    reorderRepos,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [hoveredRepoId, setHoveredRepoId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; pos: 'before' | 'after' } | null>(null);

  const sortMenuRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      document.body.classList.remove('is-reordering-repos');
    };
  }, []);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocClick);
    return () => window.removeEventListener('mousedown', onDocClick);
  }, [sortMenuOpen]);

  const summaryMap = useMemo(() => new Map(summaries.map((s) => [s.id, s])), [summaries]);

  const sortRepos = (list: TrackedRepo[]) => {
    if (settings.repoSort === 'custom') return list;
    return [...list].sort((a, b) => {
      const sa = summaryMap.get(a.id);
      const sb = summaryMap.get(b.id);
      switch (settings.repoSort) {
        case 'name':
          return a.name.localeCompare(b.name);
        case 'recent':
          return (sb?.lastCommitTime ?? 0) - (sa?.lastCommitTime ?? 0);
        case 'changes': {
          const ca = (sa?.stagedCount ?? 0) + (sa?.unstagedCount ?? 0) + (sa?.untrackedCount ?? 0) + (sa?.conflictCount ?? 0);
          const cb = (sb?.stagedCount ?? 0) + (sb?.unstagedCount ?? 0) + (sb?.untrackedCount ?? 0) + (sb?.conflictCount ?? 0);
          return cb - ca || a.name.localeCompare(b.name);
        }
        case 'behind': {
          const bDiff = (sb?.behind ?? 0) - (sa?.behind ?? 0);
          if (bDiff !== 0) return bDiff;
          const aDiff = (sb?.ahead ?? 0) - (sa?.ahead ?? 0);
          if (aDiff !== 0) return aDiff;
          return a.name.localeCompare(b.name);
        }
        default:
          return 0;
      }
    });
  };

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

  const pinned = sortRepos(filteredRepos.filter((r) => r.pinned));
  const others = sortRepos(filteredRepos.filter((r) => !r.pinned));
  const canDrag = settings.repoSort === 'custom' && !query.trim() && !sidebarCollapsed;

  const handleStartDrag = (
    e: ReactPointerEvent<HTMLSpanElement>,
    repoId: string,
    group: 'pinned' | 'other',
  ) => {
    if (!canDrag || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    dragCleanupRef.current?.();
    let currentTarget: { id: string; pos: 'before' | 'after' } | null = null;
    document.body.classList.add('is-reordering-repos');
    setHoveredRepoId(null);
    setDragId(repoId);
    setDropTarget(null);

    const onMove = (ev: PointerEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const row = el?.closest('[data-repo-id]') as HTMLElement | null;
      if (!row || row.dataset.repoGroup !== group || row.dataset.repoId === repoId) {
        currentTarget = null;
        setDropTarget(null);
        return;
      }
      const rect = row.getBoundingClientRect();
      const pos: 'before' | 'after' = ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      const targetId = row.dataset.repoId ?? '';
      if (targetId) {
        currentTarget = { id: targetId, pos };
        setDropTarget(currentTarget);
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      document.body.classList.remove('is-reordering-repos');
      dragCleanupRef.current = null;
    };

    const finishDrag = (applyReorder: boolean) => {
      cleanup();
      const target = currentTarget;
      setDragId(null);
      setDropTarget(null);
      setHoveredRepoId(null);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      if (!applyReorder || !target || target.id === repoId) return;

      const ids = useAppStore.getState().repos.map((r) => r.id);
      const fromIdx = ids.indexOf(repoId);
      const toIdx = ids.indexOf(target.id);
      if (fromIdx === -1 || toIdx === -1) return;
      ids.splice(fromIdx, 1);
      const insertBase = ids.indexOf(target.id);
      const insertAt = target.pos === 'after' ? insertBase + 1 : insertBase;
      ids.splice(insertAt, 0, repoId);
      reorderRepos(ids);
    };

    const onUp = () => finishDrag(true);
    const onCancel = () => finishDrag(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    dragCleanupRef.current = cleanup;
  };

  const renderRepoItem = (repo: TrackedRepo) => {
    const sum = summaryMap.get(repo.id);
    const dirtyCount = sum ? sum.stagedCount + sum.unstagedCount + sum.untrackedCount : 0;
    const hasConflicts = (sum?.conflictCount ?? 0) > 0;
    const isActive = activeRepoId === repo.id;
    const isHovered = hoveredRepoId === repo.id && !dragId;
    const isDragging = dragId === repo.id;
    const isDropBefore = dropTarget?.id === repo.id && dropTarget.pos === 'before';
    const isDropAfter = dropTarget?.id === repo.id && dropTarget.pos === 'after';

    if (sidebarCollapsed) {
      return (
        <button
          key={repo.id}
          type="button"
          className={`nav-row-btn centered ${isActive ? 'active' : ''}`}
          title={`${repo.name} (${sum?.branch ?? '—'})`}
          onClick={() => selectRepo(repo.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            setEditingRepoId(repo.id);
          }}
        >
          <span
            className="repo-color-dot"
            style={{ background: repo.color, marginTop: 0, width: 10, height: 10 }}
          />
        </button>
      );
    }

    const group: 'pinned' | 'other' = repo.pinned ? 'pinned' : 'other';

    return (
      <div
        key={repo.id}
        role="button"
        tabIndex={0}
        data-repo-id={repo.id}
        data-repo-group={group}
        className={`repo-nav-item ${isActive ? 'active' : ''} ${isHovered ? 'is-hovered' : ''} ${
          isDragging ? 'dragging' : ''
        } ${isDropBefore ? 'drop-before' : ''} ${isDropAfter ? 'drop-after' : ''}`}
        onPointerEnter={() => {
          if (!dragId) setHoveredRepoId(repo.id);
        }}
        onPointerLeave={() => setHoveredRepoId((prev) => (prev === repo.id ? null : prev))}
        onClick={() => selectRepo(repo.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectRepo(repo.id);
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setEditingRepoId(repo.id);
        }}
      >
        {canDrag && (
          <span
            className="repo-drag-handle"
            title="Drag to reorder"
            onPointerDown={(e) => handleStartDrag(e, repo.id, group)}
            onClick={(e) => e.stopPropagation()}
          >
            <GripVertical size={12} />
          </span>
        )}
        <span className="repo-color-dot" style={{ background: repo.color }} />
        <div className="repo-nav-meta">
          <div className="repo-nav-top">
            <span className="repo-nav-name">{repo.name}</span>
            <div className="row" style={{ gap: 3, flexShrink: 0 }}>
              <button
                type="button"
                className="repo-row-edit-btn"
                title="Edit repository name & color"
                aria-label={`Edit ${repo.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingRepoId(repo.id);
                }}
              >
                <Pencil size={11} />
              </button>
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
      </div>
    );
  };

  return (
    <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
      <div className="sidebar-nav-section" style={{ paddingTop: 10 }}>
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
        <div className="sidebar-search-row">
          <div className="sidebar-search">
            <Search size={13} className="sidebar-search-icon" />
            <input
              type="text"
              placeholder="Filter repositories…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="popover-anchor" ref={sortMenuRef}>
            <button
              type="button"
              className={`icon-btn sidebar-sort-btn ${settings.repoSort !== 'custom' ? 'active' : ''}`}
              title={`Sort repositories (${SORT_OPTIONS.find((o) => o.mode === settings.repoSort)?.label ?? 'Custom'})`}
              aria-label="Sort repositories"
              onClick={() => setSortMenuOpen((v) => !v)}
            >
              <ArrowUpDown size={13} />
            </button>
            {sortMenuOpen && (
              <div className="popover-panel" style={{ minWidth: 195, right: 0 }}>
                <div className="popover-header">Sort Repositories</div>
                <div className="popover-body" style={{ padding: 5, gap: 2 }}>
                  {SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      className={`nav-row-btn ${settings.repoSort === opt.mode ? 'active' : ''}`}
                      style={{ height: 28, fontSize: 12, justifyContent: 'space-between' }}
                      onClick={() => {
                        updateSettings({ repoSort: opt.mode });
                        setSortMenuOpen(false);
                      }}
                    >
                      <span>{opt.label}</span>
                      {settings.repoSort === opt.mode && <Check size={12} />}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="sidebar-repos" onPointerLeave={() => setHoveredRepoId(null)}>
        {pinned.length > 0 && (
          <>
            {!sidebarCollapsed && (
              <div className="sidebar-section-label">
                <span>Pinned</span>
                <span className="tabular">{pinned.length}</span>
              </div>
            )}
            {pinned.map((r) => renderRepoItem(r))}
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
            {others.map((r) => renderRepoItem(r))}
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
