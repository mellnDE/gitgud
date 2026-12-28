import { useEffect, useState } from 'react';
import { ExternalLink, GitBranch, GitMerge, Globe, KeyRound, Pencil, Plus, Tag, Trash2, Upload } from 'lucide-react';
import { CompareBranches, ReflogPanel, WorktreePanel } from './BranchTools';
import { PublishBranchModal } from '../modals/PublishBranchModal';
import { isSshRemoteUrl, RemoteUrlsModal } from '../modals/RemoteUrlsModal';
import { formatRelativeTime } from '../../lib/format';
import { api, openExternalUrl } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { BranchInfo, RemoteInfo, TagInfo } from '../../types/git';

export function BranchesView() {
  const { activeRepoId, refreshNonce, runRepoAction, askConfirm, pushToast, busyAction, refreshWorkingTree, setActiveTab } = useAppStore();

  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [remotes, setRemotes] = useState<RemoteInfo[]>([]);
  const [tags, setTags] = useState<TagInfo[]>([]);

  const [publishTarget, setPublishTarget] = useState<string | true | null>(null);
  const [newBranch, setNewBranch] = useState('');
  const [renaming, setRenaming] = useState<BranchInfo | null>(null);
  const [branchName, setBranchName] = useState('');
  const [remoteEditor, setRemoteEditor] = useState<RemoteInfo | 'new' | null>(null);
  const [newTagName, setNewTagName] = useState('');
  const [newTagMsg, setNewTagMsg] = useState('');

  useEffect(() => {
    if (!activeRepoId) return;
    let cancelled = false;
    api.listBranches(activeRepoId).then((value) => { if (!cancelled) setBranches(value); }).catch(() => {});
    api.listRemotes(activeRepoId).then((value) => { if (!cancelled) setRemotes(value); }).catch(() => {});
    api.listTags(activeRepoId).then((value) => { if (!cancelled) setTags(value); }).catch(() => {});
    return () => { cancelled = true; };
  }, [activeRepoId, refreshNonce]);

  const localBranches = branches.filter((b) => !b.isRemote);
  const remoteBranches = branches.filter((b) => b.isRemote);
  const currentBranch = localBranches.find((b) => b.isCurrent)?.name;

  function confirmMerge(branch: BranchInfo) {
    if (!activeRepoId || !currentBranch) return;
    const source = `refs/${branch.isRemote ? 'remotes' : 'heads'}/${branch.name}`;
    askConfirm({
      title: `Merge ${branch.name} → ${currentBranch}?`,
      description: branch.isRemote
        ? 'This uses the last fetched commit and updates your checked-out local branch. Push separately to update the remote.'
        : 'This updates your checked-out local branch. Push separately to update the remote.',
      confirmLabel: 'Merge locally',
      onConfirm: async () => {
        if (useAppStore.getState().activeRepoId !== activeRepoId) return;
        const ok = await runRepoAction(
          'merge',
          (id) => api.mergeBranch(id, source, currentBranch),
          `Merged ${branch.name} into ${currentBranch}`,
        );
        if (!ok) {
          await refreshWorkingTree(activeRepoId);
          const { activeRepoId: selectedId, workingTree } = useAppStore.getState();
          if (selectedId === activeRepoId && workingTree?.mergeState === 'merge') {
            setActiveTab('changes');
          }
        }
      },
    });
  }

  function confirmDelete(branch: BranchInfo) {
    const remote = branch.remoteName;
    if (branch.isRemote && !remote) return;
    askConfirm({
      title: `Delete ${branch.isRemote ? 'remote' : 'local'} branch "${branch.name}"?`,
      description: branch.isRemote
        ? `This deletes the branch from remote "${remote}". Local branches are kept.`
        : 'Git checks that the branch has been merged into its upstream, or into HEAD if it has no upstream.',
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: () => {
        if (useAppStore.getState().activeRepoId !== activeRepoId) return;
        return runRepoAction(
          'del-branch',
          (id) => api.deleteBranch(id, branch.name, false, branch.isRemote, remote ?? undefined),
          `Deleted ${branch.name}`,
        );
      },
    });
  }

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
              <button type="button" className="btn btn-sm"
                disabled={!remotes.length || Boolean(busyAction)} onClick={() => setPublishTarget(true)}>
                <Upload size={12} /> Create &amp; Publish
              </button>
            </div>
          </div>

          {renaming && (
            <form
              className="col"
              style={{ gap: 8 }}
              onSubmit={async (event) => {
                event.preventDefault();
                const name = branchName.trim();
                if (busyAction || !name || name === renaming.name) return;
                const ok = await runRepoAction(
                  'rename-branch',
                  (id) => api.renameBranch(id, renaming.name, name),
                  `Renamed ${renaming.name} to ${name}`,
                );
                if (ok) setRenaming(null);
              }}
            >
              <label className="field-label">
                Rename local branch {renaming.name}
                <input className="input mono" value={branchName} onChange={(e) => setBranchName(e.target.value)} />
              </label>
              {renaming.upstream && (
                <span className="muted">The upstream stays {renaming.upstream}.</span>
              )}
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-sm btn-primary" type="submit"
                  disabled={Boolean(busyAction) || !branchName.trim() || branchName.trim() === renaming.name}>
                  Rename
                </button>
                <button className="btn btn-sm" type="button" onClick={() => setRenaming(null)}>Cancel</button>
              </div>
            </form>
          )}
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
                        <button
                          type="button"
                          className="icon-btn"
                          title="Rename local branch"
                          aria-label={`Rename local branch ${b.name}`}
                          disabled={Boolean(busyAction)}
                          onClick={() => { setRenaming(b); setBranchName(b.name); }}
                        >
                          <Pencil size={12} />
                        </button>
                        {!b.upstream && (
                          <button type="button" className="btn btn-sm" disabled={!remotes.length || Boolean(busyAction)}
                            onClick={() => setPublishTarget(b.name)}>Publish</button>
                        )}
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
                              disabled={!currentBranch || Boolean(busyAction)}
                              title={`Merge ${b.name} into ${currentBranch ?? 'the current branch'}`}
                              onClick={() => confirmMerge(b)}
                            >
                              <GitMerge size={12} /> Merge
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              title="Delete local branch"
                              aria-label={`Delete local branch ${b.name}`}
                              disabled={Boolean(busyAction)}
                              onClick={() => confirmDelete(b)}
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
                      {(isSshRemoteUrl(r.pushUrl) || isSshRemoteUrl(r.fetchUrl)) && (
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 24, height: 24 }}
                          title="Test SSH connection & account"
                          onClick={async () => {
                            try {
                              const res = await api.testSshConnection(isSshRemoteUrl(r.pushUrl) ? r.pushUrl : r.fetchUrl);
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
                      <button type="button" className="icon-btn" style={{ width: 24, height: 24 }}
                        title="Edit remote URLs" aria-label={`Edit remote ${r.name}`}
                        onClick={() => setRemoteEditor(r)}>
                        <Pencil size={12} />
                      </button>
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
                    Fetch: {r.fetchUrl}
                  </div>
                  {r.pushUrl && r.pushUrl !== r.fetchUrl && (
                    <div className="mono muted truncate" style={{ fontSize: 11, marginTop: 2 }}>
                      Push: {r.pushUrl}{r.explicitPushUrls.length > 1 && ` (+${r.explicitPushUrls.length - 1})`}
                    </div>
                  )}
                </div>
              ))}
              {remotes.length === 0 && (
                <div className="muted" style={{ fontSize: 12 }}>No remotes linked yet.</div>
              )}
            </div>
            <div>
              <button type="button" className="btn btn-sm" onClick={() => setRemoteEditor('new')}>
                <Plus size={12} /> Add remote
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
              {remoteBranches.map((rb) => {
                const remote = remotes
                  .filter((r) => rb.name.startsWith(`${r.name}/`))
                  .sort((a, b) => b.name.length - a.name.length)[0];
                const localName = remote ? rb.name.slice(remote.name.length + 1) : '';
                return (
                  <div key={rb.name} className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!localName || Boolean(busyAction)}
                      title="Checkout tracking local branch"
                      onClick={() => runRepoAction(
                        'track',
                        (id) => api.checkoutBranch(id, localName, `refs/remotes/${rb.name}`),
                        `Tracking ${rb.name}`,
                      )}
                    >
                      <GitBranch size={11} />
                      <span className="mono">{rb.name}</span>
                    </button>
                    <button type="button" className="icon-btn"
                      aria-label={`Merge ${rb.name} into current branch`}
                      title="Merge last fetched commit into current branch"
                      disabled={!currentBranch || Boolean(busyAction)}
                      onClick={() => confirmMerge(rb)}>
                      <GitMerge size={12} />
                    </button>
                    <button type="button" className="icon-btn"
                      aria-label={`Delete remote branch ${rb.name}`}
                      title="Delete remote branch"
                      disabled={!remote || Boolean(busyAction)}
                      onClick={() => confirmDelete({ ...rb, remoteName: remote?.name ?? null })}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {activeRepoId && (
          <>
            <CompareBranches repoId={activeRepoId} branches={branches} remotes={remotes} />
            <ReflogPanel repoId={activeRepoId} />
            <WorktreePanel repoId={activeRepoId} branches={branches} />
          </>
        )}
      </div>
      {publishTarget !== null && (
        <PublishBranchModal existingBranch={typeof publishTarget === 'string' ? publishTarget : undefined}
          branchName={typeof publishTarget === 'string' ? publishTarget : newBranch}
          remotes={remotes} onClose={() => setPublishTarget(null)} onPublished={() => { setPublishTarget(null); setNewBranch(''); }} />
      )}
      {activeRepoId && remoteEditor && (
        <RemoteUrlsModal repoId={activeRepoId} remote={remoteEditor === 'new' ? null : remoteEditor}
          onClose={() => setRemoteEditor(null)} />
      )}
    </div>
  );
}
