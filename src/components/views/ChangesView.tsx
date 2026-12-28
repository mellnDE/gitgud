import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  EyeOff,
  Minus,
  Plus,
  RotateCcw,
  Send,
} from 'lucide-react';
import { basename, statusColorClass } from '../../lib/format';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { DiffResult, FileChange } from '../../types/git';
import { DiffViewer } from './DiffViewer';

const PREFIXES = ['feat:', 'fix:', 'refactor:', 'docs:', 'chore:', 'test:'];

export function ChangesView() {
  const {
    repos,
    activeRepoId,
    workingTree,
    repoIdentity,
    settings,
    refreshNonce,
    busyAction,
    runRepoAction,
    askConfirm,
    pushToast,
  } = useAppStore();

  const activeRepo = repos.find((r) => r.id === activeRepoId) ?? null;

  const [selected, setSelected] = useState<{ file: FileChange; staged: boolean } | null>(null);
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [amend, setAmend] = useState(false);
  const [loadingUndo, setLoadingUndo] = useState(false);

  // Auto-select first changed file when list refreshes
  useEffect(() => {
    if (!workingTree) {
      setSelected(null);
      setDiff(null);
      return;
    }
    const stillExists =
      selected &&
      (selected.staged
        ? workingTree.staged.some((f) => f.path === selected.file.path)
        : workingTree.unstaged.some((f) => f.path === selected.file.path));

    if (!stillExists) {
      if (workingTree.unstaged.length > 0) {
        setSelected({ file: workingTree.unstaged[0], staged: false });
      } else if (workingTree.staged.length > 0) {
        setSelected({ file: workingTree.staged[0], staged: true });
      } else if (workingTree.conflicts.length > 0) {
        setSelected({ file: workingTree.conflicts[0], staged: false });
      } else {
        setSelected(null);
        setDiff(null);
      }
    }
  }, [workingTree]);

  useEffect(() => {
    if (!activeRepoId || !selected) {
      setDiff(null);
      return;
    }
    api
      .getFileDiff(activeRepoId, selected.file.path, selected.staged, selected.file.isUntracked)
      .then(setDiff)
      .catch(() => setDiff(null));
  }, [activeRepoId, selected, refreshNonce]);

  const toggleAmend = async () => {
    const next = !amend;
    setAmend(next);
    if (next && !summary.trim() && activeRepoId) {
      try {
        const last = await api.getLastCommitMessage(activeRepoId);
        const [first, ...rest] = last.split('\n');
        setSummary(first || '');
        setDescription(rest.join('\n').trim());
      } catch {
        // ignore
      }
    }
  };

  const handleCommit = async (andPush: boolean) => {
    if (!summary.trim()) {
      pushToast('error', 'Enter a commit summary');
      return;
    }
    const message = description.trim()
      ? `${summary.trim()}\n\n${description.trim()}`
      : summary.trim();
    const ok = await runRepoAction(
      'commit',
      async (id) => {
        await api.commitChanges(id, message, amend);
        if (andPush) {
          await api.pushRepo(id, !workingTree?.upstream, false);
        }
      },
      andPush ? 'Committed and pushed' : amend ? 'Amended last commit' : 'Committed changes',
    );
    if (ok) {
      setSummary('');
      setDescription('');
      setAmend(false);
    }
  };

  const prepareUndo = async () => {
    if (!activeRepoId) return;
    setLoadingUndo(true);
    try {
      const undo = await api.undoLastCommitInfo(activeRepoId);
      if (useAppStore.getState().activeRepoId !== activeRepoId) return;
      askConfirm({
        title: 'Undo Last Commit?',
        description: `Branch: ${undo.branch}\nTarget commit: ${undo.target} — ${undo.subject}\nThe changes from the last commit will appear under Staged.${
          undo.published ? '\nThis commit is already published. Undo changes your local branch history.' : ''
        }`,
        confirmLabel: 'Undo Last Commit',
        onConfirm: () => runRepoAction('undo-last-commit', (id) => {
          if (id !== activeRepoId) throw new Error('The active repository changed. Open Undo Last Commit again.');
          return api.undoLastCommit(id, undo);
        }, 'Last commit undone. Its changes are staged.'),
      });
    } catch (failure) {
      pushToast('error', String(failure));
    } finally {
      setLoadingUndo(false);
    }
  };

  const staged = workingTree?.staged ?? [];
  const unstaged = workingTree?.unstaged ?? [];
  const conflicts = workingTree?.conflicts ?? [];
  const mergeState = workingTree?.mergeState ?? 'none';

  return (
    <div className="split-view">
      <div className="left-pane">
        <div className="pane-scroll">
          {(mergeState !== 'none' || conflicts.length > 0) && (
            <div className="conflict-banner">
              <div className="conflict-banner-title">
                <AlertTriangle size={14} />
                <span>
                  {mergeState === 'none'
                    ? 'Merge conflicts detected'
                    : `${mergeState.charAt(0).toUpperCase() + mergeState.slice(1)} in progress`}
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {conflicts.length > 0
                  ? `Resolve ${conflicts.length} conflicted file(s) below before continuing.`
                  : 'All conflicts resolved — ready to continue.'}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-success"
                  disabled={conflicts.length > 0}
                  onClick={() => runRepoAction('continue', (id) => api.continueOperation(id), `Continued ${mergeState}`)}
                >
                  <Check size={12} /> Continue
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() =>
                    askConfirm({
                      title: `Abort ${mergeState}?`,
                      description: 'This will restore the repository state prior to starting this operation.',
                      confirmLabel: 'Abort',
                      danger: true,
                      onConfirm: () =>
                        runRepoAction('abort', (id) => api.abortOperation(id), `Aborted ${mergeState}`),
                    })
                  }
                >
                  Abort
                </button>
              </div>
            </div>
          )}

          {conflicts.length > 0 && (
            <section>
              <div className="pane-header" style={{ color: 'var(--danger-text)' }}>
                <span>Conflicts ({conflicts.length})</span>
              </div>
              {conflicts.map((f) => (
                <div key={`c-${f.path}`} style={{ borderBottom: '1px solid var(--border-subtle)', padding: '6px 10px' }}>
                  <div
                    className="row"
                    style={{ cursor: 'pointer', marginBottom: 5 }}
                    onClick={() => setSelected({ file: f, staged: false })}
                  >
                    <span className="status-letter status-U">U</span>
                    <span className="file-row-name" title={f.path}>
                      {f.path}
                    </span>
                  </div>
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        runRepoAction('resolve', (id) => api.resolveConflict(id, f.path, 'ours'), 'Kept ours')
                      }
                    >
                      Ours
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        runRepoAction('resolve', (id) => api.resolveConflict(id, f.path, 'theirs'), 'Kept theirs')
                      }
                    >
                      Theirs
                    </button>
                    {activeRepo && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        title="Open file in editor or default application"
                        onClick={() =>
                          api.openInEditor(activeRepo.id, f.path).catch((e) => pushToast('error', String(e)))
                        }
                      >
                        <Code2 size={11} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-success"
                      onClick={() =>
                        runRepoAction('resolve', (id) => api.resolveConflict(id, f.path, 'mark_resolved'), 'Marked resolved')
                      }
                    >
                      <Check size={11} /> Resolved
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}

          <section>
            <div className="pane-header">
              <span>Staged ({staged.length})</span>
              {staged.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => runRepoAction('unstage-all', (id) => api.unstageAll(id))}
                >
                  Unstage all
                </button>
              )}
            </div>
            {staged.map((f) => (
              <div
                key={`s-${f.path}`}
                className={`file-row ${selected?.staged && selected.file.path === f.path ? 'active' : ''}`}
                onClick={() => setSelected({ file: f, staged: true })}
              >
                <span className={`status-letter ${statusColorClass(f.status)}`}>{f.status[0]}</span>
                <span className="file-row-name" title={f.path}>
                  {basename(f.path)}
                </span>
                <div className="file-row-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    title="Unstage"
                    onClick={() => runRepoAction('unstage', (id) => api.unstageFiles(id, [f.path]))}
                  >
                    <Minus size={12} />
                  </button>
                </div>
              </div>
            ))}
          </section>

          <section>
            <div className="pane-header">
              <span>Changes ({unstaged.length})</span>
              {unstaged.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => runRepoAction('stage-all', (id) => api.stageAll(id))}
                >
                  Stage all
                </button>
              )}
            </div>
            {unstaged.length === 0 && staged.length === 0 && conflicts.length === 0 && (
              <div style={{ padding: '20px 14px', fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
                Working tree is clean.
              </div>
            )}
            {unstaged.map((f) => (
              <div
                key={`u-${f.path}`}
                className={`file-row ${!selected?.staged && selected?.file.path === f.path ? 'active' : ''}`}
                onClick={() => setSelected({ file: f, staged: false })}
              >
                <span className={`status-letter ${statusColorClass(f.status)}`}>{f.status[0]}</span>
                <span className="file-row-name" title={f.path}>
                  {basename(f.path)}
                </span>
                <div className="file-row-actions" onClick={(e) => e.stopPropagation()}>
                  {f.isUntracked && (
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Add to .gitignore"
                      onClick={() =>
                        runRepoAction('ignore', (id) => api.appendGitignore(id, f.path), `Added ${f.path} to .gitignore`)
                      }
                    >
                      <EyeOff size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    title="Discard changes"
                    onClick={() =>
                      askConfirm({
                        title: `Discard changes to "${basename(f.path)}"?`,
                        description: f.isUntracked
                          ? 'This untracked file will be permanently deleted.'
                          : 'Uncommitted edits in this file will be lost.',
                        confirmLabel: 'Discard',
                        danger: true,
                        onConfirm: () =>
                          runRepoAction('discard', (id) => api.discardFiles(id, [f.path], f.isUntracked)),
                      })
                    }
                  >
                    <RotateCcw size={12} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    title="Stage file"
                    onClick={() => runRepoAction('stage', (id) => api.stageFiles(id, [f.path]))}
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>
            ))}
          </section>
        </div>

        <div className="commit-composer">
          <div className="prefix-chips">
            {PREFIXES.map((p) => (
              <button
                key={p}
                type="button"
                className="prefix-chip"
                onClick={() => setSummary((s) => (s.startsWith(p) ? s : `${p} ${s.trimStart()}`))}
              >
                {p}
              </button>
            ))}
          </div>
          <div style={{ position: 'relative' }}>
            <input
              className="input"
              style={{ width: '100%', paddingRight: 44 }}
              placeholder="Commit summary…"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  handleCommit(false);
                }
              }}
            />
            <span
              className="mono muted"
              style={{
                position: 'absolute',
                right: 8,
                top: '50%',
                transform: 'translateY(-50%)',
                fontSize: 10.5,
                color: summary.length > 72 ? 'var(--warning-text)' : undefined,
              }}
            >
              {summary.length}
            </span>
          </div>
          <textarea
            className="textarea"
            rows={2}
            placeholder="Optional description…"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="row-between">
            <label className="row" style={{ gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input type="checkbox" checked={amend} onChange={toggleAmend} />
              Amend last commit
            </label>
            <button type="button" className="btn btn-sm"
              disabled={Boolean(busyAction) || loadingUndo || !activeRepoId}
              onClick={() => void prepareUndo()}>
              <RotateCcw size={12} /> Undo Last Commit
            </button>
          </div>
          {repoIdentity && (() => {
            const matchedProf =
              repoIdentity.matchedProfileMismatch && repoIdentity.matchedProfileId
                ? settings.identityProfiles.find((p) => p.id === repoIdentity.matchedProfileId)
                : undefined;
            return (
              <div
                className="row-between"
                style={{
                  fontSize: 11,
                  color:
                    repoIdentity.warnings.length > 0 || matchedProf
                      ? 'var(--warning-text)'
                      : 'var(--text-muted)',
                  gap: 6,
                }}
                title={repoIdentity.warnings.join('\n') || 'Author written into new commits'}
              >
                <span className="truncate mono">
                  {repoIdentity.userName ?? 'No name'} &lt;{repoIdentity.userEmail ?? 'no email'}&gt;
                </span>
                <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                  {matchedProf && activeRepo && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 20, padding: '0 6px', fontSize: 10 }}
                      onClick={async () => {
                        try {
                          const updated = await api.setRepoIdentity(
                            activeRepo.id,
                            matchedProf.userName,
                            matchedProf.userEmail,
                            'local',
                          );
                          useAppStore.setState({ repoIdentity: updated });
                          pushToast('success', `Switched commit author to ${matchedProf.label}`);
                        } catch (err) {
                          pushToast('error', String(err));
                        }
                      }}
                    >
                      Switch → {matchedProf.label}
                    </button>
                  )}
                  <span
                    className={`badge ${repoIdentity.warnings.length > 0 || matchedProf ? 'badge-behind' : 'badge-neutral'}`}
                    style={{ fontSize: 9.5 }}
                  >
                    {repoIdentity.userEmailScope ?? 'unset'}
                  </span>
                </div>
              </div>
            );
          })()}
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={(!amend && staged.length === 0) || !summary.trim()}
              onClick={() => handleCommit(false)}
            >
              {amend ? 'Amend' : 'Commit'} ({staged.length})
            </button>
            <button
              type="button"
              className="btn"
              title="Commit and Push"
              disabled={(!amend && staged.length === 0) || !summary.trim()}
              onClick={() => handleCommit(true)}
            >
              <Send size={12} />
            </button>
          </div>
        </div>
      </div>

      <div className="right-pane">
        <DiffViewer
          diff={diff}
          staged={selected?.staged ?? false}
          onHunkAction={
            selected && !selected.file.isUntracked && !selected.file.isConflict
              ? (hunkIndex, mode) =>
                  runRepoAction(`hunk-${mode}`, (id) =>
                    api.applyHunkAction(id, selected.file.path, hunkIndex, mode),
                  )
              : undefined
          }
        />
      </div>
    </div>
  );
}
