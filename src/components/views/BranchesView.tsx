import { useEffect, useState } from 'react';
import { ExternalLink, GitBranch, GitMerge, Globe, KeyRound, Plus, Tag, Trash2, Upload } from 'lucide-react';
import { formatRelativeTime } from '../../lib/format';
import { api, openExternalUrl } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { BranchInfo, RemoteInfo, TagInfo } from '../../types/git';

export function BranchesView() {
  const { activeRepoId, refreshNonce, runRepoAction, askConfirm, pushToast } = useAppStore();

  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [remotes, setRemotes] = useState<RemoteInfo[]>([]);
  const [tags, setTags] = useState<TagInfo[]>([]);

  const [newBranch, setNewBranch] = useState('');
  const [newRemoteName, setNewRemoteName] = useState('');
  const [newRemoteUrl, setNewRemoteUrl] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [newTagMsg, setNewTagMsg] = useState('');

  useEffect(() => {
    if (!activeRepoId) return;
    api.listBranches(activeRepoId).then(setBranches).catch(() => {});
    api.listRemotes(activeRepoId).then(setRemotes).catch(() => {});
    api.listTags(activeRepoId).then(setTags).catch(() => {});
  }, [activeRepoId, refreshNonce]);

  const localBranches = branches.filter((b) => !b.isRemote);
  const remoteBranches = branches.filter((b) => b.isRemote);

  return (
    <div className="view-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Branches, Remotes &amp; Tags</h1>
            <p className="page-subtitle">
              Manage local &amp; remote branches, link upstream Git hosts, and publish version tags.
            </p>
          </div>
        </div>

        {/* Local Branches */}
        <section className="panel-card col" style={{ gap: 12 }}>
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <strong className="row" style={{ fontSize: 13 }}>
              <GitBranch size={14} /> Local Branches ({localBranches.length})
            </strong>
            <div className="row">
              <input
                className="input"
                style={{ height: 28, width: 200 }}
                placeholder="feat/new-branch"
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!newBranch.trim()}
                onClick={async () => {
                  const name = newBranch.trim();
                  const ok = await runRepoAction(
                    'create-branch',
                    (id) => api.createBranch(id, name, undefined, true),
                    `Created & switched to ${name}`,
                  );
                  if (ok) setNewBranch('');
                }}
              >
                <Plus size={12} /> Create &amp; Checkout
              </button>
            </div>
          </div>

          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Upstream</th>
                  <th>Sync</th>
                  <th>Last Commit</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {localBranches.map((b) => (
                  <tr key={b.name}>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <span className="mono" style={{ fontWeight: b.isCurrent ? 650 : 450 }}>
                          {b.name}
                        </span>
                        {b.isCurrent && <span className="badge badge-accent">current</span>}
                      </div>
                    </td>
                    <td className="mono muted">{b.upstream ?? 'local only'}</td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {b.ahead > 0 && <span className="badge badge-ahead">↑{b.ahead}</span>}
                        {b.behind > 0 && <span className="badge badge-behind">↓{b.behind}</span>}
                        {b.ahead === 0 && b.behind === 0 && <span className="muted">—</span>}
                      </div>
                    </td>
                    <td className="secondary truncate" style={{ maxWidth: 280 }}>
                      <span className="mono muted">{b.lastCommitSha}</span> {b.lastCommitSubject}
                      <span className="muted"> · {formatRelativeTime(b.lastCommitTime)}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                        {!b.isCurrent && (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                runRepoAction('checkout', (id) => api.checkoutBranch(id, b.name), `Checked out ${b.name}`)
                              }
                            >
                              Checkout
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              title={`Merge ${b.name} into current branch`}
                              onClick={() =>
                                runRepoAction('merge', (id) => api.mergeBranch(id, b.name), `Merged ${b.name}`)
                              }
                            >
                              <GitMerge size={12} /> Merge
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              title="Delete branch"
                              onClick={() =>
                                askConfirm({
                                  title: `Delete branch "${b.name}"?`,
                                  description: 'Git will prevent deleting unmerged branches unless forced.',
                                  confirmLabel: 'Delete',
                                  danger: true,
                                  onConfirm: () =>
                                    runRepoAction('del-branch', (id) => api.deleteBranch(id, b.name, false)),
                                })
                              }
                            >
                              <Trash2 size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Remote Connections & Remote Branches */}
        <div className="analytics-grid">
          <section className="panel-card col" style={{ gap: 12 }}>
            <strong className="row" style={{ fontSize: 13 }}>
              <Globe size={14} /> Remotes ({remotes.length})
            </strong>
            <div className="col" style={{ gap: 6 }}>
              {remotes.map((r) => (
                <div
                  key={r.name}
                  style={{
                    padding: '9px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="row-between">
                    <span className="mono" style={{ fontWeight: 600 }}>{r.name}</span>
                    <div className="row" style={{ gap: 4 }}>
                      {(r.fetchUrl.startsWith('git@') || r.fetchUrl.startsWith('ssh://')) && (
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 24, height: 24 }}
                          title="Test SSH connection & account"
                          onClick={async () => {
                            try {
                              const res = await api.testSshConnection(r.fetchUrl);
                              pushToast(
                                res.authenticated ? 'success' : 'error',
                                res.authenticated
                                  ? res.accountName
                                    ? `SSH authenticated as ${res.accountName}`
                                    : 'SSH authentication succeeded'
                                  : res.message,
                              );
                            } catch (err) {
                              pushToast('error', String(err));
                            }
                          }}
                        >
                          <KeyRound size={12} />
                        </button>
                      )}
                      {r.webUrl && (
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 24, height: 24 }}
                          title="Open in browser"
                          onClick={() => openExternalUrl(r.webUrl!).catch((e) => pushToast('error', String(e)))}
                        >
                          <ExternalLink size={12} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 24, height: 24 }}
                        title="Remove remote"
                        onClick={() =>
                          askConfirm({
                            title: `Remove remote "${r.name}"?`,
                            description: 'Your remote repository will not be affected.',
                            confirmLabel: 'Remove',
                            danger: true,
                            onConfirm: () => runRepoAction('rm-remote', (id) => api.removeRemote(id, r.name)),
                          })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="mono muted truncate" style={{ fontSize: 11, marginTop: 2 }}>
                    {r.fetchUrl}
                  </div>
                </div>
              ))}
              {remotes.length === 0 && (
                <div className="muted" style={{ fontSize: 12 }}>No remotes linked yet.</div>
              )}
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ height: 28, width: 90 }}
                placeholder="origin"
                value={newRemoteName}
                onChange={(e) => setNewRemoteName(e.target.value)}
              />
              <input
                className="input"
                style={{ height: 28, flex: 1, minWidth: 180 }}
                placeholder="git@github.com:user/repo.git"
                value={newRemoteUrl}
                onChange={(e) => setNewRemoteUrl(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!newRemoteName.trim() || !newRemoteUrl.trim()}
                onClick={async () => {
                  const ok = await runRepoAction(
                    'add-remote',
                    (id) => api.addRemote(id, newRemoteName.trim(), newRemoteUrl.trim()),
                    `Linked remote ${newRemoteName.trim()}`,
                  );
                  if (ok) {
                    setNewRemoteName('');
                    setNewRemoteUrl('');
                  }
                }}
              >
                Add
              </button>
            </div>
          </section>

          <section className="panel-card col" style={{ gap: 12 }}>
            <strong className="row" style={{ fontSize: 13 }}>
              <Tag size={14} /> Tags ({tags.length})
            </strong>
            <div className="col" style={{ gap: 6, maxHeight: 190, overflowY: 'auto' }}>
              {tags.map((t) => (
                <div
                  key={t.name}
                  className="row-between"
                  style={{
                    padding: '7px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="mono" style={{ fontWeight: 600 }}>{t.name}</span>
                      <span className="mono muted" style={{ fontSize: 11 }}>{t.targetSha}</span>
                    </div>
                    {t.message && <div className="muted truncate" style={{ fontSize: 11 }}>{t.message}</div>}
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      title="Push tag to origin"
                      onClick={() => runRepoAction('push-tag', (id) => api.pushTag(id, t.name), `Pushed tag ${t.name}`)}
                    >
                      <Upload size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      title="Delete tag locally"
                      onClick={() => runRepoAction('del-tag', (id) => api.deleteTag(id, t.name, false))}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
              {tags.length === 0 && <div className="muted" style={{ fontSize: 12 }}>No tags created yet.</div>}
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ height: 28, width: 100 }}
                placeholder="v0.1.0"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
              />
              <input
                className="input"
                style={{ height: 28, flex: 1, minWidth: 140 }}
                placeholder="Annotation (optional)"
                value={newTagMsg}
                onChange={(e) => setNewTagMsg(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!newTagName.trim()}
                onClick={async () => {
                  const ok = await runRepoAction(
                    'create-tag',
                    (id) => api.createTag(id, newTagName.trim(), undefined, newTagMsg || undefined),
                    `Created tag ${newTagName.trim()}`,
                  );
                  if (ok) {
                    setNewTagName('');
                    setNewTagMsg('');
                  }
                }}
              >
                Create
              </button>
            </div>
          </section>
        </div>

        {remoteBranches.length > 0 && (
          <section className="panel-card col" style={{ gap: 10 }}>
            <strong style={{ fontSize: 13 }}>Remote Branches ({remoteBranches.length})</strong>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              {remoteBranches.map((rb) => (
                <button
                  key={rb.name}
                  type="button"
                  className="btn btn-sm"
                  title="Checkout tracking local branch"
                  onClick={() => {
                    const localName = rb.name.includes('/') ? rb.name.split('/').slice(1).join('/') : rb.name;
                    runRepoAction(
                      'track',
                      (id) => api.checkoutBranch(id, localName, rb.name),
                      `Tracking ${rb.name}`,
                    );
                  }}
                >
                  <GitBranch size={11} />
                  <span className="mono">{rb.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
