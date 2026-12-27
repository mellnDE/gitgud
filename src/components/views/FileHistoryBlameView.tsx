import { useEffect, useMemo, useState } from 'react';
import { FileText, Search } from 'lucide-react';
import { formatRelativeTime, formatShortDate } from '../../lib/format';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { BlameLine, CommitEntry, DiffResult } from '../../types/git';
import { DiffViewer, HighlightedCode } from './DiffViewer';

function blameAgeColor(ts: number): string {
  const ageDays = Math.max(0, (Date.now() / 1000 - ts) / 86400);
  if (ageDays < 7) return 'var(--success)';
  if (ageDays < 30) return 'var(--accent)';
  if (ageDays < 90) return 'var(--info)';
  return 'var(--border-strong)';
}

interface Props {
  initialFilePath?: string | null;
  initialMode?: 'blame' | 'history';
}

export function FileHistoryBlameView({ initialFilePath = null, initialMode = 'blame' }: Props = {}) {
  const { activeRepoId, refreshNonce } = useAppStore();
  const [files, setFiles] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [selectedFile, setSelectedFile] = useState<string | null>(initialFilePath);
  const [mode, setMode] = useState<'blame' | 'history'>(initialMode);
  const [blame, setBlame] = useState<BlameLine[]>([]);
  const [history, setHistory] = useState<CommitEntry[]>([]);
  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffResult | null>(null);

  useEffect(() => {
    if (initialFilePath) setSelectedFile(initialFilePath);
  }, [initialFilePath]);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!activeRepoId) return;
    api
      .listTrackedFiles(activeRepoId)
      .then((list) => {
        setFiles(list);
        setSelectedFile((prev) => prev ?? list[0] ?? null);
      })
      .catch(() => setFiles([]));
  }, [activeRepoId, refreshNonce]);

  useEffect(() => {
    if (!activeRepoId || !selectedFile) return;
    if (mode === 'blame') {
      api.getFileBlame(activeRepoId, selectedFile).then(setBlame).catch(() => setBlame([]));
    } else {
      api
        .getFileHistory(activeRepoId, selectedFile, 80)
        .then((list) => {
          setHistory(list);
          setSelectedSha(list[0]?.sha ?? null);
        })
        .catch(() => setHistory([]));
    }
  }, [activeRepoId, selectedFile, mode, refreshNonce]);

  useEffect(() => {
    if (!activeRepoId || !selectedFile || !selectedSha || mode !== 'history') {
      setDiff(null);
      return;
    }
    api
      .getCommitFileDiff(activeRepoId, selectedSha, selectedFile)
      .then(setDiff)
      .catch(() => setDiff(null));
  }, [activeRepoId, selectedFile, selectedSha, mode]);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? files.filter((f) => f.toLowerCase().includes(q)) : files;
  }, [files, query]);

  return (
    <div className="split-view">
      <div className="left-pane">
        <div style={{ padding: 8, borderBottom: '1px solid var(--border-subtle)' }}>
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
              style={{ width: '100%', height: 28, paddingLeft: 29 }}
              placeholder="Filter tracked files…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
        <div className="pane-scroll">
          {filteredFiles.map((f) => (
            <button
              key={f}
              type="button"
              className={`file-row ${selectedFile === f ? 'active' : ''}`}
              onClick={() => setSelectedFile(f)}
            >
              <FileText size={12} className="muted" style={{ flexShrink: 0 }} />
              <span className="file-row-name" title={f}>
                {f}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="right-pane">
        <div className="diff-toolbar">
          <span className="mono truncate" style={{ fontSize: 12, fontWeight: 560 }}>
            {selectedFile ?? 'Select a file'}
          </span>
          <div className="segmented">
            <button type="button" className={mode === 'blame' ? 'active' : ''} onClick={() => setMode('blame')}>
              Git Blame
            </button>
            <button type="button" className={mode === 'history' ? 'active' : ''} onClick={() => setMode('history')}>
              File History
            </button>
          </div>
        </div>

        {mode === 'blame' ? (
          <div className="diff-scroll">
            {blame.map((line, i) => {
              const sameAsPrev = i > 0 && blame[i - 1].sha === line.sha;
              return (
                <div key={line.lineNumber} className="blame-line">
                  <div style={{ height: '100%', background: blameAgeColor(line.timestamp) }} />
                  <div className="blame-gutter" title={`${line.author} · ${formatShortDate(line.timestamp)}`}>
                    {sameAsPrev ? '' : `${line.author}`}
                  </div>
                  <div className="blame-gutter mono muted">
                    {sameAsPrev ? '' : line.shortSha}
                  </div>
                  <div className="diff-gutter">{line.lineNumber}</div>
                  <div className="diff-code">
                    <HighlightedCode line={line.content} filePath={selectedFile ?? undefined} />
                  </div>
                </div>
              );
            })}
            {blame.length === 0 && (
              <div className="empty-state">
                <p>No blame data available for this file.</p>
              </div>
            )}
          </div>
        ) : (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ maxHeight: 200, overflowY: 'auto', borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-surface)' }}>
              {history.map((c) => (
                <button
                  key={c.sha}
                  type="button"
                  className={`file-row ${selectedSha === c.sha ? 'active' : ''}`}
                  onClick={() => setSelectedSha(c.sha)}
                >
                  <span className="mono muted">{c.shortSha}</span>
                  <span className="truncate" style={{ flex: 1, fontSize: 12 }}>{c.subject}</span>
                  <span className="muted" style={{ fontSize: 11 }}>{c.authorName}</span>
                  <span className="muted tabular" style={{ fontSize: 11 }}>{formatRelativeTime(c.timestamp)}</span>
                </button>
              ))}
            </div>
            <DiffViewer diff={diff} title={selectedSha ? `${selectedFile} @ ${selectedSha.slice(0, 7)}` : undefined} />
          </div>
        )}
      </div>
    </div>
  );
}
