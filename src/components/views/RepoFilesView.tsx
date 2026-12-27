import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  CornerLeftUp,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  GitBranch,
  Globe,
  HardDrive,
  History,
  RefreshCw,
  Search,
  Tag,
} from 'lucide-react';
import { formatRelativeTime } from '../../lib/format';
import { api, openExternalUrl } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { RepoBrowseOverview, RepoFileContent } from '../../types/git';
import { HighlightedCode } from './DiffViewer';
import { FileHistoryBlameView } from './FileHistoryBlameView';
import { MarkdownPreview } from './MarkdownPreview';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function RepoFilesView() {
  const { activeRepoId, repos, refreshNonce, runRepoAction, busyAction, pushToast } =
    useAppStore();

  const activeRepo = repos.find((r) => r.id === activeRepoId) ?? null;

  const [viewMode, setViewMode] = useState<'code' | 'blame_history'>('code');
  const [source, setSource] = useState<'local' | 'remote'>('local');
  const [currentPath, setCurrentPath] = useState('');
  const [overview, setOverview] = useState<RepoBrowseOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');

  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<RepoFileContent | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const [blameFile, setBlameFile] = useState<string | null>(null);
  const [blameSubTab, setBlameSubTab] = useState<'blame' | 'history'>('blame');

  // Reset navigation when switching repositories
  useEffect(() => {
    setCurrentPath('');
    setSelectedFilePath(null);
    setFileContent(null);
    setFilterQuery('');
  }, [activeRepoId]);

  // Load directory overview
  useEffect(() => {
    if (!activeRepoId || viewMode !== 'code') return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .browseRepoFiles(activeRepoId, source, currentPath)
      .then((res) => {
        if (!cancelled) setOverview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err));
          setOverview(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRepoId, source, currentPath, refreshNonce, viewMode]);

  // Load selected file content (reloads automatically when toggling Local <-> Remote)
  useEffect(() => {
    if (!activeRepoId || !selectedFilePath || viewMode !== 'code') {
      setFileContent(null);
      return;
    }
    let cancelled = false;
    setFileLoading(true);
    api
      .readRepoFile(activeRepoId, source, selectedFilePath)
      .then((res) => {
        if (!cancelled) setFileContent(res);
      })
      .catch(() => {
        if (!cancelled) setFileContent(null);
      })
      .finally(() => {
        if (!cancelled) setFileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRepoId, source, selectedFilePath, refreshNonce, viewMode]);

  const pathSegments = useMemo(
    () => (currentPath ? currentPath.split('/').filter(Boolean) : []),
    [currentPath],
  );

  const filteredEntries = useMemo(() => {
    if (!overview) return [];
    const q = filterQuery.trim().toLowerCase();
    if (!q) return overview.entries;
    return overview.entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [overview, filterQuery]);

  const handleOpenFolder = (path: string) => {
    setSelectedFilePath(null);
    setFileContent(null);
    setFilterQuery('');
    setCurrentPath(path);
  };

  const handleOpenParent = () => {
    if (selectedFilePath) {
      setSelectedFilePath(null);
      setFileContent(null);
      return;
    }
    const parts = pathSegments.slice(0, -1);
    handleOpenFolder(parts.join('/'));
  };

  const handleCopyFile = async () => {
    if (!fileContent) return;
    try {
      await navigator.clipboard.writeText(fileContent.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      pushToast('error', 'Failed to copy file content');
    }
  };

  const openBlameOrHistory = (filePath: string, mode: 'blame' | 'history') => {
    setBlameFile(filePath);
    setBlameSubTab(mode);
    setViewMode('blame_history');
  };

  const statusBadgeClass = (st: string) => {
    if (st === '?') return 'badge badge-neutral';
    if (st === 'A') return 'badge badge-success';
    if (st === 'D' || st === 'U') return 'badge badge-conflict';
    return 'badge badge-warning';
  };

  return (
    <div className="files-root">
      <div className="files-toolbar">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {viewMode === 'code' && (
            <>
              <div className="segmented" role="tablist" aria-label="Repository source">
                <button
                  type="button"
                  role="tab"
                  aria-selected={source === 'local'}
                  className={source === 'local' ? 'active' : ''}
                  onClick={() => setSource('local')}
                >
                  <HardDrive size={12} />
                  Local
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={source === 'remote'}
                  className={source === 'remote' ? 'active' : ''}
                  onClick={() => setSource('remote')}
                >
                  <Globe size={12} />
                  Remote
                </button>
              </div>

              {overview?.resolvedRef && (
                <span className="badge badge-neutral mono">
                  <GitBranch size={11} />
                  {overview.resolvedRef}
                </span>
              )}

              {overview && overview.remoteRefAvailable && (overview.ahead > 0 || overview.behind > 0) && (
                <span className="row" style={{ gap: 4 }}>
                  {overview.ahead > 0 && (
                    <span className="badge badge-ahead">↑{overview.ahead} ahead</span>
                  )}
                  {overview.behind > 0 && (
                    <span className="badge badge-behind">↓{overview.behind} behind</span>
                  )}
                </span>
              )}

              {source === 'remote' && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={busyAction !== null}
                  onClick={() => runRepoAction('fetch', (id) => api.fetchRepo(id), 'Fetched remote')}
                  title="Fetch latest remote-tracking refs"
                >
                  <RefreshCw size={12} className={busyAction === 'fetch' ? 'spin' : ''} />
                  Fetch
                </button>
              )}
            </>
          )}
        </div>

        <div className="segmented" role="tablist" aria-label="Files view mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'code'}
            className={viewMode === 'code' ? 'active' : ''}
            onClick={() => setViewMode('code')}
          >
            <FileCode2 size={12} />
            Code
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'blame_history'}
            className={viewMode === 'blame_history' ? 'active' : ''}
            onClick={() => setViewMode('blame_history')}
          >
            <History size={12} />
            Blame &amp; History
          </button>
        </div>
      </div>

      {viewMode === 'blame_history' ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
          <FileHistoryBlameView
            initialFilePath={blameFile ?? selectedFilePath}
            initialMode={blameSubTab}
          />
        </div>
      ) : (
        <div className="view-scroll">
          <div className="page-container files-page">
            <div className="files-browser-layout">
              {/* Main Repository Browser Column */}
              <div className="col" style={{ gap: 14, minWidth: 0 }}>
                {/* Breadcrumb & Quick Filter Bar */}
                <div className="files-breadcrumb-bar">
                  <div className="files-breadcrumbs">
                    <button
                      type="button"
                      className="crumb-btn"
                      onClick={() => handleOpenFolder('')}
                    >
                      {activeRepo?.name ?? 'repo'}
                    </button>
                    {pathSegments.map((seg, idx) => {
                      const target = pathSegments.slice(0, idx + 1).join('/');
                      const isLast = idx === pathSegments.length - 1 && !selectedFilePath;
                      return (
                        <span key={target} className="row" style={{ gap: 4 }}>
                          <span className="muted">/</span>
                          <button
                            type="button"
                            className={`crumb-btn ${isLast ? 'current' : ''}`}
                            onClick={() => handleOpenFolder(target)}
                          >
                            {seg}
                          </button>
                        </span>
                      );
                    })}
                    {selectedFilePath && (
                      <span className="row" style={{ gap: 4 }}>
                        <span className="muted">/</span>
                        <span className="crumb-current mono">
                          {selectedFilePath.split('/').pop()}
                        </span>
                      </span>
                    )}
                  </div>

                  {!selectedFilePath && (
                    <div style={{ position: 'relative', flexShrink: 0 }}>
                      <Search
                        size={12}
                        style={{
                          position: 'absolute',
                          left: 8,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: 'var(--text-muted)',
                          pointerEvents: 'none',
                        }}
                      />
                      <input
                        className="input"
                        style={{ height: 26, paddingLeft: 26, width: 170, fontSize: 12 }}
                        placeholder="Filter files…"
                        value={filterQuery}
                        onChange={(e) => setFilterQuery(e.target.value)}
                      />
                    </div>
                  )}
                </div>

                {error && (
                  <div className="panel-card" style={{ color: 'var(--danger-text)', fontSize: 12.5 }}>
                    {error}
                  </div>
                )}

                {source === 'remote' && overview && !overview.remoteRefAvailable ? (
                  <div className="panel-card empty-state" style={{ padding: '36px 20px' }}>
                    <Globe size={28} className="muted" />
                    <h3>No remote snapshot fetched yet</h3>
                    <p>
                      Click Fetch to download remote-tracking branches without changing your local
                      files.
                    </p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busyAction !== null}
                      onClick={() =>
                        runRepoAction('fetch', (id) => api.fetchRepo(id), 'Fetched remote')
                      }
                    >
                      <RefreshCw size={13} className={busyAction === 'fetch' ? 'spin' : ''} />
                      Fetch from Remote
                    </button>
                  </div>
                ) : selectedFilePath ? (
                  /* File Preview Card */
                  <div className="panel-card file-viewer-card">
                    <div className="file-viewer-header">
                      <div className="row" style={{ gap: 8, minWidth: 0 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => {
                            setSelectedFilePath(null);
                            setFileContent(null);
                          }}
                        >
                          <ArrowLeft size={12} />
                          Back
                        </button>
                        <span className="mono truncate" style={{ fontSize: 12, fontWeight: 560 }}>
                          {selectedFilePath}
                        </span>
                        {fileContent && (
                          <>
                            <span className="badge badge-neutral">{fileContent.language}</span>
                            <span className="muted tabular" style={{ fontSize: 11 }}>
                              {fileContent.lineCount} lines · {formatBytes(fileContent.size)}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={!fileContent || fileContent.isBinary}
                          onClick={handleCopyFile}
                        >
                          {copied ? <Check size={12} /> : <Copy size={12} />}
                          {copied ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => openBlameOrHistory(selectedFilePath, 'blame')}
                        >
                          Blame
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => openBlameOrHistory(selectedFilePath, 'history')}
                        >
                          History
                        </button>
                      </div>
                    </div>

                    {fileLoading ? (
                      <div className="contrib-feed-empty">Loading file…</div>
                    ) : !fileContent ? (
                      <div className="contrib-feed-empty">
                        This file is not available in the{' '}
                        {source === 'remote' ? 'remote snapshot' : 'local folder'}.
                      </div>
                    ) : fileContent.isBinary ? (
                      <div className="contrib-feed-empty">
                        Binary file ({formatBytes(fileContent.size)}) — preview not available.
                      </div>
                    ) : (
                      <>
                        {fileContent.truncated && (
                          <div
                            style={{
                              padding: '6px 12px',
                              fontSize: 11.5,
                              color: 'var(--warning-text)',
                              borderBottom: '1px solid var(--border-subtle)',
                              background: 'var(--bg-elevated)',
                            }}
                          >
                            Showing first 512 KB of {formatBytes(fileContent.size)}.
                          </div>
                        )}
                        <div className="code-viewer-scroll">
                          {fileContent.content.split('\n').map((line, idx) => (
                            <div key={idx} className="code-viewer-line">
                              <span className="code-viewer-ln tabular">{idx + 1}</span>
                              <span className="code-viewer-code mono">
                                <HighlightedCode line={line} filePath={fileContent.path} />
                              </span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  /* Directory Listing Table + README */
                  <>
                    <div className="files-tree-card">
                      {loading && !overview ? (
                        <div className="contrib-feed-empty">Loading repository files…</div>
                      ) : (
                        <table className="files-table">
                          <thead>
                            <tr>
                              <th style={{ width: '36%' }}>Name</th>
                              <th>Last Commit</th>
                              <th style={{ width: 96, textAlign: 'right' }}>Updated</th>
                            </tr>
                          </thead>
                          <tbody>
                            {currentPath && (
                              <tr
                                className="files-row clickable"
                                onClick={handleOpenParent}
                              >
                                <td colSpan={3}>
                                  <span className="row" style={{ gap: 8 }}>
                                    <CornerLeftUp size={13} className="muted" />
                                    <span className="mono">..</span>
                                  </span>
                                </td>
                              </tr>
                            )}
                            {filteredEntries.map((entry) => (
                              <tr
                                key={entry.path}
                                className="files-row clickable"
                                onClick={() => {
                                  if (entry.isDir) {
                                    handleOpenFolder(entry.path);
                                  } else {
                                    setSelectedFilePath(entry.path);
                                  }
                                }}
                              >
                                <td>
                                  <div className="row" style={{ gap: 8, minWidth: 0 }}>
                                    {entry.isDir ? (
                                      <Folder
                                        size={14}
                                        style={{ color: 'var(--accent-text)', flexShrink: 0 }}
                                      />
                                    ) : (
                                      <FileText
                                        size={14}
                                        className="muted"
                                        style={{ flexShrink: 0 }}
                                      />
                                    )}
                                    <span className="files-entry-name truncate">
                                      {entry.name}
                                    </span>
                                    {source === 'local' && entry.status && (
                                      <span className={statusBadgeClass(entry.status)} style={{ fontSize: 10 }}>
                                        {entry.status}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td>
                                  <span
                                    className="muted truncate"
                                    style={{ display: 'block', maxWidth: 360, fontSize: 12 }}
                                    title={entry.lastCommitSubject ?? ''}
                                  >
                                    {entry.lastCommitSubject ?? '—'}
                                  </span>
                                </td>
                                <td style={{ textAlign: 'right' }}>
                                  <span className="muted tabular" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                                    {entry.lastCommitTime
                                      ? formatRelativeTime(entry.lastCommitTime)
                                      : '—'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                            {!loading && filteredEntries.length === 0 && (
                              <tr>
                                <td colSpan={3} className="contrib-feed-empty">
                                  {filterQuery
                                    ? 'No files match this filter.'
                                    : source === 'remote'
                                      ? 'This folder does not exist on the remote branch.'
                                      : 'This folder is empty.'}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      )}
                    </div>

                    {overview?.readmeContent && (
                      <div className="readme-card">
                        <div className="readme-header">
                          <span className="row" style={{ gap: 7 }}>
                            <BookOpen size={14} className="muted" />
                            <strong className="mono" style={{ fontSize: 12 }}>
                              {overview.readmePath ?? 'README.md'}
                            </strong>
                          </span>
                          <span className="badge badge-neutral" style={{ fontSize: 10.5 }}>
                            {source === 'remote' ? overview.resolvedRef : 'Local'}
                          </span>
                        </div>
                        <div className="readme-content">
                          <MarkdownPreview markdown={overview.readmeContent} />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Right About Sidebar */}
              <aside className="files-about-sidebar">
                <div className="files-about-section">
                  <div className="files-about-heading">About</div>
                  <p className="files-about-desc">
                    {overview?.description?.trim()
                      ? overview.description
                      : 'No repository description found.'}
                  </p>
                  {overview?.webUrl && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ width: '100%', justifyContent: 'center' }}
                      onClick={() => openExternalUrl(overview.webUrl!)}
                    >
                      <ExternalLink size={12} />
                      Open on Remote
                    </button>
                  )}
                </div>

                {overview && (
                  <div className="files-about-section">
                    <div className="files-about-heading">Repository</div>
                    <div className="files-stat-list">
                      <div className="files-stat-row">
                        <span className="row" style={{ gap: 6 }}>
                          <FileCode2 size={13} className="muted" />
                          Tracked files
                        </span>
                        <strong className="tabular">{overview.fileCount}</strong>
                      </div>
                      <div className="files-stat-row">
                        <span className="row" style={{ gap: 6 }}>
                          <GitBranch size={13} className="muted" />
                          Branches
                        </span>
                        <strong className="tabular">{overview.branchCount}</strong>
                      </div>
                      <div className="files-stat-row">
                        <span className="row" style={{ gap: 6 }}>
                          <Tag size={13} className="muted" />
                          Tags
                        </span>
                        <strong className="tabular">{overview.tagCount}</strong>
                      </div>
                    </div>
                  </div>
                )}

                {overview && (
                  <div className="files-about-section">
                    <div className="files-about-heading">Sync Status</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {!overview.remoteRefAvailable ? (
                        <span>Local only (no remote fetched)</span>
                      ) : overview.ahead === 0 && overview.behind === 0 ? (
                        <span style={{ color: 'var(--success-text)' }}>
                          Up to date with {overview.remoteBranchLabel}
                        </span>
                      ) : (
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {overview.ahead > 0 && (
                            <span className="badge badge-ahead">↑{overview.ahead} ahead</span>
                          )}
                          {overview.behind > 0 && (
                            <span className="badge badge-behind">↓{overview.behind} behind</span>
                          )}
                          <span className="muted mono" style={{ fontSize: 11 }}>
                            vs {overview.remoteBranchLabel}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {overview && overview.languages.length > 0 && (
                  <div className="files-about-section">
                    <div className="files-about-heading">Languages</div>
                    <div className="lang-bar" style={{ height: 8, marginBottom: 8 }}>
                      {overview.languages.map((l) => (
                        <div
                          key={l.language}
                          style={{
                            width: `${Math.max(1.5, l.percentage)}%`,
                            background: l.color,
                            height: '100%',
                          }}
                          title={`${l.language}: ${l.percentage}%`}
                        />
                      ))}
                    </div>
                    <div className="col" style={{ gap: 4 }}>
                      {overview.languages.slice(0, 6).map((l) => (
                        <div key={l.language} className="files-stat-row" style={{ fontSize: 11.5 }}>
                          <span className="row" style={{ gap: 6 }}>
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: '50%',
                                background: l.color,
                                display: 'inline-block',
                              }}
                            />
                            {l.language}
                          </span>
                          <span className="muted tabular">{l.percentage.toFixed(1)}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </aside>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
