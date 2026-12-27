import { useEffect, useState } from 'react';
import { Archive, GitBranch, Play, Plus, Trash2 } from 'lucide-react';
import { formatRelativeTime } from '../../lib/format';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { DiffResult, StashEntry } from '../../types/git';
import { DiffViewer } from './DiffViewer';

export function StashesView() {
  const { activeRepoId, refreshNonce, runRepoAction, askConfirm } = useAppStore();
  const [stashes, setStashes] = useState<StashEntry[]>([]);
  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [message, setMessage] = useState('');
  const [includeUntracked, setIncludeUntracked] = useState(true);

  useEffect(() => {
    if (!activeRepoId) return;
    api
      .listStashes(activeRepoId)
      .then((list) => {
        setStashes(list);
        if (!selectedRef && list[0]) setSelectedRef(list[0].reference);
        if (selectedRef && !list.some((s) => s.reference === selectedRef)) {
          setSelectedRef(list[0]?.reference ?? null);
        }
      })
      .catch(() => setStashes([]));
  }, [activeRepoId, refreshNonce]);

  useEffect(() => {
    if (!activeRepoId || !selectedRef) {
      setDiff(null);
      return;
    }
    api
      .getStashDiff(activeRepoId, selectedRef)
      .then(setDiff)
      .catch(() => setDiff(null));
  }, [activeRepoId, selectedRef, refreshNonce]);

  return (
    <div className="split-view">
      <div className="left-pane">
        <div className="pane-header">
          <span>Stashes ({stashes.length})</span>
        </div>
        <div style={{ padding: 10, borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 7 }}>
          <input
            className="input"
            style={{ width: '100%', height: 29 }}
            placeholder="Stash message (optional)…"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <div className="row-between">
            <label className="row" style={{ gap: 5, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeUntracked}
                onChange={(e) => setIncludeUntracked(e.target.checked)}
              />
              Include untracked
            </label>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={async () => {
                const ok = await runRepoAction(
                  'stash-create',
                  (id) => api.createStash(id, message || undefined, includeUntracked),
                  'Created stash',
                );
                if (ok) setMessage('');
              }}
            >
              <Plus size={12} /> Stash
            </button>
          </div>
        </div>

        <div className="pane-scroll">
          {stashes.length === 0 ? (
            <div className="empty-state" style={{ padding: 24 }}>
              <Archive size={24} className="muted" />
              <p>No stashes saved.</p>
            </div>
          ) : (
            stashes.map((s) => (
              <div
                key={s.reference}
                style={{
                  padding: '9px 12px',
                  borderBottom: '1px solid var(--border-subtle)',
                  background: selectedRef === s.reference ? 'var(--accent-soft)' : 'transparent',
                  cursor: 'pointer',
                }}
                onClick={() => setSelectedRef(s.reference)}
              >
                <div className="row-between" style={{ marginBottom: 3 }}>
                  <span className="mono" style={{ fontSize: 11, fontWeight: 600 }}>{s.reference}</span>
                  <span className="muted tabular" style={{ fontSize: 10.5 }}>{formatRelativeTime(s.timestamp)}</span>
                </div>
                <div style={{ fontSize: 12.5, marginBottom: 6 }}>{s.message}</div>
                <div className="row" style={{ gap: 4, flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => runRepoAction('stash-apply', (id) => api.applyStash(id, s.reference), `Applied ${s.reference}`)}
                  >
                    <Play size={10} /> Apply
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    onClick={() => runRepoAction('stash-pop', (id) => api.popStash(id, s.reference), `Popped ${s.reference}`)}
                  >
                    Pop
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    title="Create branch from stash"
                    onClick={() => {
                      const b = window.prompt('Branch name:');
                      if (b?.trim()) {
                        runRepoAction('stash-branch', (id) => api.branchFromStash(id, s.reference, b.trim()));
                      }
                    }}
                  >
                    <GitBranch size={11} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    title="Drop stash"
                    onClick={() =>
                      askConfirm({
                        title: `Drop ${s.reference}?`,
                        description: 'This stashed patch will be permanently removed.',
                        confirmLabel: 'Drop',
                        danger: true,
                        onConfirm: () => runRepoAction('stash-drop', (id) => api.dropStash(id, s.reference)),
                      })
                    }
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="right-pane">
        <DiffViewer diff={diff} title={selectedRef ?? 'Stash preview'} />
      </div>
    </div>
  );
}
