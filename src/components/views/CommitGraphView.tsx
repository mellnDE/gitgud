import { useEffect, useMemo, useState } from 'react';
import { ResetModal } from '../modals/ResetModal';
import {
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  RotateCcw,
  Search,
  Tag,
  X,
} from 'lucide-react';
import { formatDateTime, formatRelativeTime, statusColorClass } from '../../lib/format';
import { computeGraphLayout, type CommitGraphRow } from '../../lib/graphLayout';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { BranchInfo, CommitDetail, CommitEntry, DiffResult } from '../../types/git';
import { DiffViewer } from './DiffViewer';

const ROW_H = 36;
const LANE_W = 16;
const PAD_X = 12;

function laneX(col: number): number {
  return PAD_X + col * LANE_W;
}

function GraphCellSvg({ row, width }: { row: CommitGraphRow; width: number }) {
  const cy = ROW_H / 2;
  const cx = laneX(row.col);

  return (
    <svg className="commit-graph-cell" width={width} height={ROW_H}>
      {row.passThroughCols.map((pt) => (
        <line
          key={`pt-${pt.col}`}
          x1={laneX(pt.col)}
          y1={0}
          x2={laneX(pt.col)}
          y2={ROW_H}
          stroke={pt.color}
          strokeWidth={2}
          strokeOpacity={0.75}
        />
      ))}
      {row.segments.map((seg, i) => {
        const x1 = laneX(seg.fromCol);
        const x2 = laneX(seg.toCol);
        if (seg.kind === 'top-in') {
          if (x1 === x2) {
            return <line key={`ti-${i}`} x1={x1} y1={0} x2={x2} y2={cy} stroke={seg.color} strokeWidth={2} />;
          }
          return (
            <path
              key={`ti-${i}`}
              d={`M ${x1} 0 C ${x1} ${cy * 0.6}, ${x2} ${cy * 0.4}, ${x2} ${cy}`}
              fill="none"
              stroke={seg.color}
              strokeWidth={2}
            />
          );
        }
        if (x1 === x2) {
          return <line key={`bo-${i}`} x1={x1} y1={cy} x2={x2} y2={ROW_H} stroke={seg.color} strokeWidth={2} />;
        }
        return (
          <path
            key={`bo-${i}`}
            d={`M ${x1} ${cy} C ${x1} ${cy + (ROW_H - cy) * 0.5}, ${x2} ${cy + (ROW_H - cy) * 0.4}, ${x2} ${ROW_H}`}
            fill="none"
            stroke={seg.color}
            strokeWidth={2}
          />
        );
      })}
      <circle
        cx={cx}
        cy={cy}
        r={row.isMerge ? 5.2 : 4.2}
        fill={row.isMerge ? 'var(--bg-surface)' : row.color}
        stroke={row.color}
        strokeWidth={2}
      />
    </svg>
  );
}

export function CommitGraphView() {
  const {
    activeRepoId,
    refreshNonce,
    pendingCommitSha,
    clearPendingCommitSha,
    runRepoAction,
    busyAction,
    pushToast,
  } = useAppStore();

  const [reset, setReset] = useState<{ repoId: string; branch: string | null; commit: CommitDetail } | null>(null);
  const [branchRepo, setBranchRepo] = useState<string | null>(null);
  const [commits, setCommits] = useState<CommitEntry[]>([]);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [branchFilter, setBranchFilter] = useState('__all__');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(80);
  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<DiffResult | null>(null);

  useEffect(() => {
    if (!pendingCommitSha) return;
    setSelectedSha(pendingCommitSha);
    clearPendingCommitSha();
  }, [pendingCommitSha, clearPendingCommitSha]);

  useEffect(() => {
    if (!activeRepoId) return;
    api
      .listBranches(activeRepoId)
      .then((list) => {
        if (useAppStore.getState().activeRepoId !== activeRepoId) return;
        setBranches(list.filter((b) => !b.isRemote));
        setBranchRepo(activeRepoId);
      })
      .catch(() => setBranchRepo(null));
  }, [activeRepoId, refreshNonce]);

  useEffect(() => {
    if (!activeRepoId) return;
    api
      .getCommitGraph(activeRepoId, limit, 0, branchFilter, search)
      .then((list) => {
        setCommits(list);
      })
      .catch((e) => pushToast('error', String(e)));
  }, [activeRepoId, limit, branchFilter, search, refreshNonce, pushToast]);

  useEffect(() => {
    if (!activeRepoId || !selectedSha) {
      setDetail(null);
      setSelectedFile(null);
      setFileDiff(null);
      return;
    }
    api
      .getCommitDetail(activeRepoId, selectedSha)
      .then((d) => {
        setDetail(d);
        setSelectedFile(d.files[0]?.path ?? null);
      })
      .catch(() => setDetail(null));
  }, [activeRepoId, selectedSha]);

  useEffect(() => {
    if (!activeRepoId || !selectedSha || !selectedFile) {
      setFileDiff(null);
      return;
    }
    api
      .getCommitFileDiff(activeRepoId, selectedSha, selectedFile)
      .then(setFileDiff)
      .catch(() => setFileDiff(null));
  }, [activeRepoId, selectedSha, selectedFile]);

  const layoutRows = useMemo(() => computeGraphLayout(commits), [commits]);
  const graphWidth = useMemo(() => {
    const maxCols = layoutRows.reduce((m, r) => Math.max(m, r.maxCols), 2);
    return Math.max(64, maxCols * LANE_W + PAD_X * 2);
  }, [layoutRows]);

  const handleCreateBranch = async (sha: string) => {
    const name = window.prompt('New branch name:');
    if (!name?.trim()) return;
    await runRepoAction(
      'branch',
      (id) => api.createBranch(id, name.trim(), sha, true),
      `Created branch ${name.trim()}`,
    );
  };

  const handleCreateTag = async (sha: string) => {
    const name = window.prompt('New tag name (e.g. v0.2.0):');
    if (!name?.trim()) return;
    const msg = window.prompt('Optional tag annotation message:') ?? '';
    await runRepoAction(
      'tag',
      (id) => api.createTag(id, name.trim(), sha, msg || undefined),
      `Created tag ${name.trim()}`,
    );
  };

  return (
    <div className="graph-layout">
      {reset && reset.repoId === activeRepoId && (
        <ResetModal branch={reset.branch} sha={reset.commit.sha} subject={reset.commit.subject}
          onClose={() => setReset(null)}
          onReset={(mode) => {
            setReset(null);
            void runRepoAction('reset', (id) => {
              if (id !== reset.repoId) throw new Error('The active repository changed. Open Reset again.');
              return api.resetToCommit(id, reset.commit.sha, mode, reset.branch);
            }, `Reset to ${reset.commit.shortSha}`);
          }}
        />
      )}
      <div className="graph-toolbar">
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
            style={{ height: 28, paddingLeft: 29, width: 240 }}
            placeholder="Search commit messages…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="select"
          style={{ height: 28, fontSize: 12 }}
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
        >
          <option value="__all__">All branches &amp; tags</option>
          {branches.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
        <span className="muted tabular" style={{ fontSize: 11.5, marginLeft: 'auto' }}>
          {commits.length} commits shown
        </span>
      </div>

      <div className="graph-body">
        <div className="graph-list">
          {commits.map((c, idx) => {
            const row = layoutRows[idx];
            return (
              <div
                key={c.sha}
                className={`commit-row ${selectedSha === c.sha ? 'active' : ''}`}
                onClick={() => setSelectedSha(c.sha)}
              >
                <GraphCellSvg row={row} width={graphWidth} />
                <div className="commit-content">
                  {c.refs.map((r, ri) => (
                    <span key={`${r.kind}-${r.name}-${ri}`} className={`ref-pill ref-${r.kind}`}>
                      {r.name}
                    </span>
                  ))}
                  <span className="commit-subject">{c.subject}</span>
                </div>
                <div className="commit-meta">
                  <span className="truncate" style={{ maxWidth: 110 }}>
                    {c.authorName}
                  </span>
                  <span className="mono">{c.shortSha}</span>
                  <span className="tabular" style={{ minWidth: 68, textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {formatRelativeTime(c.timestamp)}
                  </span>
                </div>
              </div>
            );
          })}
          {commits.length === 0 && (
            <div className="empty-state">
              <GitCommitHorizontal size={28} className="muted" />
              <p>No commits match your filter.</p>
            </div>
          )}
          {commits.length >= limit && (
            <div style={{ padding: 12, textAlign: 'center' }}>
              <button type="button" className="btn btn-sm" onClick={() => setLimit((l) => l + 80)}>
                Load more commits
              </button>
            </div>
          )}
        </div>

        {detail && (
          <aside className="commit-inspector">
            <div className="pane-header">
              <span className="mono">{detail.shortSha}</span>
              <button type="button" className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => setSelectedSha(null)}>
                <X size={13} />
              </button>
            </div>
            <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{detail.subject}</div>
              {detail.body && (
                <div className="secondary" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
                  {detail.body}
                </div>
              )}
              <div className="muted" style={{ fontSize: 11.5 }}>
                {detail.authorName} &lt;{detail.authorEmail}&gt; · {formatDateTime(detail.timestamp)}
              </div>
              <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={() => handleCreateBranch(detail.sha)}>
                  <GitBranch size={11} /> Branch
                </button>
                <button type="button" className="btn btn-sm" onClick={() => handleCreateTag(detail.sha)}>
                  <Tag size={11} /> Tag
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => runRepoAction('cherry-pick', (id) => api.cherryPick(id, detail.sha), `Cherry-picked ${detail.shortSha}`)}
                >
                  <GitMerge size={11} /> Cherry-pick
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => runRepoAction('revert', (id) => api.revertCommit(id, detail.sha), `Reverted ${detail.shortSha}`)}
                >
                  <RotateCcw size={11} /> Revert
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={Boolean(busyAction) || !activeRepoId || branchRepo !== activeRepoId}
                  onClick={() => {
                    if (activeRepoId) setReset({
                      repoId: activeRepoId,
                      branch: branches.find((branch) => branch.isCurrent)?.name ?? null,
                      commit: detail,
                    });
                  }}
                >
                  Reset
                </button>
              </div>
            </div>
            <div style={{ maxHeight: 165, overflowY: 'auto', borderBottom: '1px solid var(--border-subtle)' }}>
              {detail.files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  className={`file-row ${selectedFile === f.path ? 'active' : ''}`}
                  onClick={() => setSelectedFile(f.path)}
                >
                  <span className={`status-letter ${statusColorClass(f.status)}`}>{f.status}</span>
                  <span className="file-row-name">{f.path}</span>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--success-text)' }}>+{f.additions}</span>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--danger-text)' }}>−{f.deletions}</span>
                </button>
              ))}
            </div>
            <DiffViewer diff={fileDiff} title={selectedFile ?? undefined} />
          </aside>
        )}
      </div>
    </div>
  );
}
