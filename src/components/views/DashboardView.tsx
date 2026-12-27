import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  FolderGit2,
  LayoutGrid,
  List,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { formatRelativeTime } from '../../lib/format';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import { DayContributionsFeed } from './DayContributionsFeed';
import { HeatmapGrid } from './HeatmapGrid';

type FilterKind = 'all' | 'dirty' | 'ahead' | 'behind' | 'conflicts';
type SortKind = 'pinned' | 'custom' | 'recent' | 'name' | 'changes' | 'behind';

export function DashboardView() {
  const {
    repos,
    summaries,
    settings,
    combinedActivity,
    fetchingAll,
    selectRepo,
    openCommitInGraph,
    fetchAll,
    cancelBusyAction,
    refreshSummaries,
    openAddRepoModal,
    setEditingRepoId,
    togglePin,
    removeRepo,
    askConfirm,
    pushToast,
    setActiveTab,
  } = useAppStore();

  const [filter, setFilter] = useState<FilterKind>('all');
  const [sort, setSort] = useState<SortKind>('pinned');
  const [layout, setLayout] = useState<'cards' | 'table'>('cards');
  const [query, setQuery] = useState('');
  const [busyRepo, setBusyRepo] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const vis = settings.visibility;

  const repoMeta = useMemo(() => new Map(repos.map((r) => [r.id, r])), [repos]);
  const repoColors = useMemo(() => new Map(repos.map((r) => [r.id, r.color])), [repos]);
  const repoOrder = useMemo(() => new Map(repos.map((r, i) => [r.id, i])), [repos]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = summaries.filter((s) => {
      if (q && !s.name.toLowerCase().includes(q) && !s.path.toLowerCase().includes(q) && !s.branch.toLowerCase().includes(q)) {
        return false;
      }
      const dirty = s.stagedCount + s.unstagedCount + s.untrackedCount;
      if (filter === 'dirty') return dirty > 0;
      if (filter === 'ahead') return s.ahead > 0;
      if (filter === 'behind') return s.behind > 0;
      if (filter === 'conflicts') return s.conflictCount > 0;
      return true;
    });

    return filtered.sort((a, b) => {
      if (sort === 'custom') {
        return (repoOrder.get(a.id) ?? 9999) - (repoOrder.get(b.id) ?? 9999);
      }
      if (sort === 'pinned') {
        const pa = repoMeta.get(a.id)?.pinned ? 1 : 0;
        const pb = repoMeta.get(b.id)?.pinned ? 1 : 0;
        if (pa !== pb) return pb - pa;
        return (repoOrder.get(a.id) ?? 9999) - (repoOrder.get(b.id) ?? 9999);
      }
      if (sort === 'recent') return (b.lastCommitTime ?? 0) - (a.lastCommitTime ?? 0);
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'behind') {
        if (b.behind !== a.behind) return b.behind - a.behind;
        if (b.ahead !== a.ahead) return b.ahead - a.ahead;
        return a.name.localeCompare(b.name);
      }
      const ca = a.stagedCount + a.unstagedCount + a.untrackedCount + a.conflictCount;
      const cb = b.stagedCount + b.unstagedCount + b.untrackedCount + b.conflictCount;
      return cb - ca;
    });
  }, [summaries, query, filter, sort, repoMeta, repoOrder]);

  const runQuick = async (repoId: string, label: string, fn: () => Promise<unknown>) => {
    setBusyRepo(`${repoId}:${label}`);
    try {
      await fn();
      await refreshSummaries();
      pushToast('success', `${label} completed`);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusyRepo(null);
    }
  };

  if (repos.length === 0) {
    return (
      <div className="empty-state">
        <FolderGit2 size={38} strokeWidth={1.5} style={{ color: 'var(--accent-text)' }} />
        <h3>Welcome to GitGud</h3>
        <p>
          Track all your local Git repositories, see ahead/behind status at a glance, review diffs,
          visualize commit graphs, and stay on top of every branch.
        </p>
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn btn-primary" onClick={() => openAddRepoModal('local')}>
            <Plus size={14} /> Add Local Repository
          </button>
          <button type="button" className="btn" onClick={() => openAddRepoModal('scan')}>
            Scan Projects Folder
          </button>
          <button type="button" className="btn" onClick={() => openAddRepoModal('clone')}>
            Clone Remote URL
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="view-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Projects</h1>
            <p className="page-subtitle">
              {summaries.length} repositories ·{' '}
              {summaries.filter((s) => s.stagedCount + s.unstagedCount + s.untrackedCount > 0).length} with local changes ·{' '}
              {summaries.filter((s) => s.behind > 0).length} behind remote
            </p>
          </div>
          <div className="row">
            <button type="button" className="btn" disabled={fetchingAll} onClick={fetchAll}>
              <RefreshCw size={13} className={fetchingAll ? 'spin' : ''} />
              {fetchingAll ? 'Fetching All…' : 'Fetch All'}
            </button>
            {fetchingAll && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={cancelBusyAction}
                title="Cancel running Git operation"
              >
                <X size={13} />
                Cancel
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => openAddRepoModal('local')}>
              <Plus size={14} />
              Add Repository
            </button>
          </div>
        </div>

        {vis.dashboardHeatmap && combinedActivity && (
          <div className="panel-card col" style={{ gap: 10 }}>
            <div className="row-between">
              <div className="row" style={{ gap: 10 }}>
                <strong style={{ fontSize: 13 }}>Combined Activity</strong>
                <span className="muted" style={{ fontSize: 12 }}>
                  <span className="tabular">{combinedActivity.totalCommits}</span> commits across{' '}
                  {combinedActivity.activeReposCount} repos in the past year
                </span>
              </div>
              <div className="heatmap-legend">
                <span>Less</span>
                {['--heat-0', '--heat-1', '--heat-2', '--heat-3', '--heat-4'].map((c) => (
                  <span key={c} className="heatmap-swatch" style={{ background: `var(${c})` }} />
                ))}
                <span>More</span>
              </div>
            </div>
            <HeatmapGrid
              days={combinedActivity.heatmap}
              selectedDate={selectedDate}
              onSelectDate={(d) => setSelectedDate((prev) => (prev === d ? null : d))}
              compact
            />
            {selectedDate && (
              <DayContributionsFeed
                date={selectedDate}
                commits={combinedActivity.commitsByDate[selectedDate] ?? []}
                repoColors={repoColors}
                onClear={() => setSelectedDate(null)}
                onSelectCommit={(repoId, sha) => openCommitInGraph(repoId, sha)}
              />
            )}
          </div>
        )}

        <div className="toolbar-row">
          <div className="filter-group">
            <div style={{ position: 'relative' }}>
              <Search
                size={13}
                style={{
                  position: 'absolute',
                  left: 9,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                  pointerEvents: 'none',
                }}
              />
              <input
                className="input"
                style={{ paddingLeft: 29, height: 28, width: 200 }}
                placeholder="Search projects…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            {(['all', 'dirty', 'ahead', 'behind', 'conflicts'] as FilterKind[]).map((f) => (
              <button
                key={f}
                type="button"
                className={`chip ${filter === f ? 'active' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>

          <div className="row">
            <select
              className="select"
              style={{ height: 28, fontSize: 12 }}
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKind)}
              aria-label="Sort repositories"
            >
              <option value="pinned">Sort: Pinned &amp; Custom</option>
              <option value="custom">Sort: Custom Order</option>
              <option value="recent">Sort: Last Commit</option>
              <option value="name">Sort: Name</option>
              <option value="changes">Sort: Most Changes</option>
              <option value="behind">Sort: Behind / Ahead</option>
            </select>
            <div className="segmented">
              <button
                type="button"
                className={layout === 'cards' ? 'active' : ''}
                onClick={() => setLayout('cards')}
                aria-label="Card view"
              >
                <LayoutGrid size={13} />
              </button>
              <button
                type="button"
                className={layout === 'table' ? 'active' : ''}
                onClick={() => setLayout('table')}
                aria-label="Table view"
              >
                <List size={13} />
              </button>
            </div>
          </div>
        </div>

        {layout === 'cards' ? (
          <div className="repo-grid">
            {rows.map((s) => {
              const meta = repoMeta.get(s.id);
              const dirty = s.stagedCount + s.unstagedCount + s.untrackedCount;
              return (
                <article key={s.id} className="repo-card">
                  <div className="repo-card-head">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <button type="button" className="repo-card-title" onClick={() => selectRepo(s.id)}>
                        <span className="repo-color-dot" style={{ background: meta?.color ?? '#3b82f6', marginTop: 0 }} />
                        <span className="truncate">{s.name}</span>
                      </button>
                      {vis.dashboardPaths && (
                        <div className="repo-card-path" title={s.path}>
                          {s.path}
                        </div>
                      )}
                    </div>
                    <div className="row" style={{ gap: 2 }}>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 24, height: 24 }}
                        title="Edit repository name & color"
                        aria-label={`Edit ${s.name}`}
                        onClick={() => setEditingRepoId(s.id)}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className={`icon-btn ${meta?.pinned ? 'active' : ''}`}
                        style={{ width: 24, height: 24 }}
                        title={meta?.pinned ? 'Unpin repository' : 'Pin repository'}
                        onClick={() => togglePin(s.id)}
                      >
                        <Pin size={12} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 24, height: 24 }}
                        title="Remove from GitGud (keeps files on disk)"
                        onClick={() =>
                          askConfirm({
                            title: `Remove "${s.name}" from GitGud?`,
                            description: 'Your local repository files will not be deleted.',
                            confirmLabel: 'Remove',
                            onConfirm: () => removeRepo(s.id),
                          })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {!s.exists ? (
                    <div className="badge badge-conflict" style={{ alignSelf: 'flex-start' }}>
                      <AlertTriangle size={11} /> Folder not found on disk
                    </div>
                  ) : (
                    <>
                      <div className="repo-card-badges">
                        <span className="badge badge-neutral mono">{s.branch}</span>
                        {vis.dashboardAheadBehind && s.ahead > 0 && (
                          <span className="badge badge-ahead">↑{s.ahead} ahead</span>
                        )}
                        {vis.dashboardAheadBehind && s.behind > 0 && (
                          <span className="badge badge-behind">↓{s.behind} behind</span>
                        )}
                        {s.conflictCount > 0 && (
                          <span className="badge badge-conflict">{s.conflictCount} conflict{s.conflictCount === 1 ? '' : 's'}</span>
                        )}
                        {dirty > 0 && <span className="badge badge-accent">{dirty} changed</span>}
                        {dirty === 0 && s.conflictCount === 0 && s.ahead === 0 && s.behind === 0 && (
                          <span className="badge badge-neutral">Clean</span>
                        )}
                      </div>

                      <div className="repo-card-commit" title={s.lastCommitMessage ?? ''}>
                        {s.lastCommitMessage ?? 'No commits yet'}
                      </div>
                    </>
                  )}

                  <div className="repo-card-footer">
                    <span className="muted tabular" style={{ fontSize: 11 }}>
                      {formatRelativeTime(s.lastCommitTime)}
                    </span>
                    {vis.dashboardQuickActions && s.exists && (
                      <div className="row" style={{ gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={busyRepo !== null}
                          onClick={() => runQuick(s.id, 'Fetch', () => api.fetchRepo(s.id))}
                        >
                          <RefreshCw size={11} className={busyRepo === `${s.id}:Fetch` ? 'spin' : ''} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={busyRepo !== null}
                          title="Pull"
                          onClick={() => runQuick(s.id, 'Pull', () => api.pullRepo(s.id, false))}
                        >
                          <ArrowDown size={11} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={busyRepo !== null}
                          title="Push"
                          onClick={() => runQuick(s.id, 'Push', () => api.pushRepo(s.id, !s.upstream, false))}
                        >
                          <ArrowUp size={11} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setActiveTab('changes');
                            selectRepo(s.id);
                          }}
                        >
                          Open
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Branch</th>
                  {vis.dashboardAheadBehind && <th>Sync</th>}
                  <th>Changes</th>
                  <th>Last Commit</th>
                  <th>Updated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const dirty = s.stagedCount + s.unstagedCount + s.untrackedCount;
                  const meta = repoMeta.get(s.id);
                  return (
                    <tr key={s.id}>
                      <td>
                        <button type="button" className="repo-card-title" onClick={() => selectRepo(s.id)}>
                          <span className="repo-color-dot" style={{ background: meta?.color ?? '#3b82f6', marginTop: 0 }} />
                          {s.name}
                        </button>
                        {vis.dashboardPaths && <div className="repo-card-path">{s.path}</div>}
                      </td>
                      <td>
                        <span className="badge badge-neutral mono">{s.branch}</span>
                      </td>
                      {vis.dashboardAheadBehind && (
                        <td>
                          <div className="row" style={{ gap: 4 }}>
                            {s.ahead > 0 && <span className="badge badge-ahead">↑{s.ahead}</span>}
                            {s.behind > 0 && <span className="badge badge-behind">↓{s.behind}</span>}
                            {s.ahead === 0 && s.behind === 0 && <span className="muted">—</span>}
                          </div>
                        </td>
                      )}
                      <td>
                        {s.conflictCount > 0 ? (
                          <span className="badge badge-conflict">{s.conflictCount} conflict{s.conflictCount === 1 ? '' : 's'}</span>
                        ) : dirty > 0 ? (
                          <span className="badge badge-accent">{dirty}</span>
                        ) : (
                          <span className="muted">Clean</span>
                        )}
                      </td>
                      <td className="secondary truncate" style={{ maxWidth: 280 }}>
                        {s.lastCommitMessage ?? '—'}
                      </td>
                      <td className="muted tabular">{formatRelativeTime(s.lastCommitTime)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 24, height: 24 }}
                            title="Edit repository name & color"
                            aria-label={`Edit ${s.name}`}
                            onClick={() => setEditingRepoId(s.id)}
                          >
                            <Pencil size={12} />
                          </button>
                          <button type="button" className="btn btn-sm" onClick={() => selectRepo(s.id)}>
                            Open
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
