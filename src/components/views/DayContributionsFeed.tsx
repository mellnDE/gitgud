import { GitCommitHorizontal, X } from 'lucide-react';
import { formatRelativeTime } from '../../lib/format';
import type { ActivityCommitBrief } from '../../types/git';

interface Props {
  date: string;
  commits: ActivityCommitBrief[];
  repoColors?: Map<string, string>;
  onClear: () => void;
  onSelectCommit?: (repoId: string, sha: string) => void;
}

function formatDisplayDate(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatTimeOfDay(ts: number): string {
  if (!ts) return '';
  const dt = new Date(ts * 1000);
  return dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function DayContributionsFeed({
  date,
  commits,
  repoColors,
  onClear,
  onSelectCommit,
}: Props) {
  const sorted = [...commits].sort((a, b) => b.timestamp - a.timestamp);

  return (
    <div className="contrib-feed">
      <div className="contrib-feed-header">
        <div className="row" style={{ gap: 8 }}>
          <strong style={{ fontSize: 12.5 }}>
            Contributions on {formatDisplayDate(date)}
          </strong>
          <span className="badge badge-neutral tabular">
            {sorted.length} commit{sorted.length === 1 ? '' : 's'}
          </span>
        </div>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClear}>
          <X size={12} />
          Clear
        </button>
      </div>

      {sorted.length === 0 ? (
        <div className="contrib-feed-empty">
          No commits recorded on <span className="mono">{date}</span>.
        </div>
      ) : (
        <div className="contrib-timeline">
          {sorted.map((c, idx) => {
            const dotColor = repoColors?.get(c.repoId) ?? 'var(--accent)';
            const isLast = idx === sorted.length - 1;
            return (
              <div
                key={`${c.repoId}-${c.sha}-${idx}`}
                className={`contrib-entry ${isLast ? 'is-last' : ''}`}
              >
                <div className="contrib-rail">
                  <span className="contrib-node">
                    <GitCommitHorizontal size={13} />
                  </span>
                  {!isLast && <span className="contrib-line" />}
                </div>
                <div className="contrib-content">
                  <div className="contrib-meta-row">
                    <div className="contrib-headline">
                      <span className="contrib-author">{c.author}</span>
                      <span className="muted">committed to</span>
                      {c.branch && (
                        <span className="badge badge-neutral mono contrib-branch">
                          {c.branch}
                        </span>
                      )}
                      <span className="muted">in</span>
                      <span className="contrib-repo">
                        <span
                          className="repo-color-dot"
                          style={{ background: dotColor, marginTop: 0, width: 7, height: 7 }}
                        />
                        <span>{c.repoName}</span>
                      </span>
                    </div>
                    <span className="contrib-time tabular">
                      {formatRelativeTime(c.timestamp)}
                      {c.timestamp ? ` · ${formatTimeOfDay(c.timestamp)}` : ''}
                    </span>
                  </div>

                  <div className="contrib-commit-row">
                    <button
                      type="button"
                      className="contrib-sha-btn mono"
                      title={
                        onSelectCommit
                          ? `Open commit ${c.shortSha} in Graph`
                          : c.sha
                      }
                      onClick={() => onSelectCommit?.(c.repoId, c.sha)}
                    >
                      {c.shortSha}
                    </button>
                    <button
                      type="button"
                      className="contrib-subject-btn truncate"
                      title={c.subject}
                      onClick={() => onSelectCommit?.(c.repoId, c.sha)}
                    >
                      {c.subject}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
