import { useEffect, useState } from 'react';
import { formatBytes, formatShortDate } from '../../lib/format';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { AnalyticsData } from '../../types/git';

export function AnalyticsView() {
  const { activeRepoId, refreshNonce } = useAppStore();
  const [data, setData] = useState<AnalyticsData | null>(null);

  useEffect(() => {
    if (!activeRepoId) return;
    api.getRepoAnalytics(activeRepoId).then(setData).catch(() => setData(null));
  }, [activeRepoId, refreshNonce]);

  if (!data) {
    return (
      <div className="empty-state">
        <p>Computing repository analytics…</p>
      </div>
    );
  }

  const maxTouches = Math.max(1, ...data.hotspots.map((h) => h.touches));

  return (
    <div className="view-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Repository Analytics</h1>
            <p className="page-subtitle">
              Sampled from {data.totalCommitsSampled} commits and {data.totalTrackedFiles} tracked files.
            </p>
          </div>
        </div>

        <section className="panel-card col" style={{ gap: 12 }}>
          <strong style={{ fontSize: 13 }}>Language Distribution</strong>
          <div className="lang-bar">
            {data.languages.map((lang) => (
              <div
                key={lang.language}
                style={{ width: `${Math.max(lang.percentage, 0.5)}%`, background: lang.color }}
                title={`${lang.language}: ${lang.percentage}% (${lang.files} files)`}
              />
            ))}
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
            {data.languages.map((lang) => (
              <div key={lang.language} className="row" style={{ gap: 6, fontSize: 12 }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: lang.color }} />
                <span>{lang.language}</span>
                <span className="muted tabular">{lang.percentage}%</span>
                <span className="muted tabular" style={{ fontSize: 11 }}>({formatBytes(lang.bytes)})</span>
              </div>
            ))}
          </div>
        </section>

        <div className="analytics-grid">
          <section className="panel-card col" style={{ gap: 12 }}>
            <strong style={{ fontSize: 13 }}>Top Contributors</strong>
            <div className="col" style={{ gap: 10 }}>
              {data.contributors.map((c) => (
                <div key={c.email} className="col" style={{ gap: 4 }}>
                  <div className="row-between" style={{ fontSize: 12.5 }}>
                    <span style={{ fontWeight: 560 }}>{c.name}</span>
                    <span className="muted tabular">
                      {c.commits} commits ({c.percentage}%)
                    </span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${c.percentage}%` }} />
                  </div>
                  <span className="muted" style={{ fontSize: 11 }}>
                    {formatShortDate(c.firstCommit)} – {formatShortDate(c.lastCommit)}
                  </span>
                </div>
              ))}
              {data.contributors.length === 0 && <div className="muted">No commits yet.</div>}
            </div>
          </section>

          <section className="panel-card col" style={{ gap: 12 }}>
            <strong style={{ fontSize: 13 }}>File Churn Hotspots</strong>
            <div className="col" style={{ gap: 9 }}>
              {data.hotspots.map((h) => (
                <div key={h.path} className="col" style={{ gap: 4 }}>
                  <div className="row-between" style={{ fontSize: 12 }}>
                    <span className="mono truncate" title={h.path}>{h.path}</span>
                    <span className="muted tabular">{h.touches} changes</span>
                  </div>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${(h.touches / maxTouches) * 100}%`,
                        background: 'var(--warning)',
                      }}
                    />
                  </div>
                </div>
              ))}
              {data.hotspots.length === 0 && <div className="muted">No file history yet.</div>}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
