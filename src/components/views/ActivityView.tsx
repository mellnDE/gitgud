import { useEffect, useState } from 'react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { ActivityData } from '../../types/git';
import { HeatmapGrid } from './HeatmapGrid';

export function ActivityView() {
  const { activeRepoId, refreshNonce } = useAppStore();
  const [scope, setScope] = useState<'repo' | 'all'>('repo');
  const [bucketMode, setBucketMode] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [data, setData] = useState<ActivityData | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  useEffect(() => {
    const loader =
      scope === 'all' || !activeRepoId
        ? api.getCombinedActivity()
        : api.getRepoActivity(activeRepoId);
    loader
      .then((res) => {
        setData(res);
        setSelectedDate(null);
      })
      .catch(() => setData(null));
  }, [activeRepoId, scope, refreshNonce]);

  if (!data) {
    return (
      <div className="empty-state">
        <p>Loading commit activity…</p>
      </div>
    );
  }

  const buckets = bucketMode === 'daily' ? data.daily : bucketMode === 'weekly' ? data.weekly : data.monthly;
  const maxVal = Math.max(1, ...buckets.map((b) => b.count));
  const selectedCommits = selectedDate ? data.commitsByDate[selectedDate] ?? [] : [];

  return (
    <div className="view-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Activity</h1>
            <p className="page-subtitle">
              Contribution heatmap and commit cadence over the past 12 months.
            </p>
          </div>
          <div className="segmented">
            <button type="button" className={scope === 'repo' ? 'active' : ''} onClick={() => setScope('repo')}>
              Active Repository
            </button>
            <button type="button" className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>
              All Tracked Projects
            </button>
          </div>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <span className="kpi-label">Commits (Last 365 Days)</span>
            <span className="kpi-value">{data.totalCommits}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Current Streak</span>
            <span className="kpi-value">{data.currentStreak}d</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Longest Streak</span>
            <span className="kpi-value">{data.longestStreak}d</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Peak Weekday</span>
            <span className="kpi-value" style={{ fontSize: 18 }}>{data.mostActiveWeekday}</span>
          </div>
        </div>

        <div className="panel-card col" style={{ gap: 12 }}>
          <div className="row-between">
            <strong style={{ fontSize: 13 }}>Contribution Heatmap</strong>
            <div className="heatmap-legend">
              <span>Less</span>
              {['--heat-0', '--heat-1', '--heat-2', '--heat-3', '--heat-4'].map((c) => (
                <span key={c} className="heatmap-swatch" style={{ background: `var(${c})` }} />
              ))}
              <span>More</span>
            </div>
          </div>
          <HeatmapGrid
            days={data.heatmap}
            selectedDate={selectedDate}
            onSelectDate={(d) => setSelectedDate((prev) => (prev === d ? null : d))}
          />
          {selectedDate && (
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Commits on <span className="mono">{selectedDate}</span> ({selectedCommits.length})
                </span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelectedDate(null)}>
                  Clear
                </button>
              </div>
              {selectedCommits.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>No commits recorded on this day.</div>
              ) : (
                <div className="col" style={{ gap: 4 }}>
                  {selectedCommits.map((c) => (
                    <div key={`${c.repoId}-${c.sha}`} className="row" style={{ fontSize: 12 }}>
                      <span className="badge badge-neutral">{c.repoName}</span>
                      <span className="mono muted">{c.shortSha}</span>
                      <span className="truncate" style={{ flex: 1 }}>{c.subject}</span>
                      <span className="muted">{c.author}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="panel-card col" style={{ gap: 14 }}>
          <div className="row-between">
            <strong style={{ fontSize: 13 }}>Commit Frequency</strong>
            <div className="segmented">
              {(['daily', 'weekly', 'monthly'] as const).map((m) => (
                <button key={m} type="button" className={bucketMode === m ? 'active' : ''} onClick={() => setBucketMode(m)}>
                  {m.charAt(0).toUpperCase() + m.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 180, paddingTop: 12 }}>
            {buckets.map((b, i) => {
              const pct = (b.count / maxVal) * 100;
              return (
                <div
                  key={`${b.label}-${i}`}
                  style={{
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    height: '100%',
                    justifyContent: 'flex-end',
                    gap: 4,
                    minWidth: 0,
                  }}
                  title={`${b.label}: ${b.count} commit(s)`}
                >
                  <div
                    style={{
                      width: '100%',
                      maxWidth: 34,
                      height: `${Math.max(b.count > 0 ? 6 : 2, pct)}%`,
                      borderRadius: '4px 4px 0 0',
                      background: b.count > 0 ? 'var(--accent)' : 'var(--bg-hover)',
                      transition: 'height 160ms ease',
                    }}
                  />
                  {(buckets.length <= 16 || i % 3 === 0) && (
                    <span
                      className="muted truncate"
                      style={{ fontSize: 10, maxWidth: '100%' }}
                    >
                      {b.label}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
