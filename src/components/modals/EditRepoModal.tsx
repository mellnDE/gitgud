import { useEffect, useState } from 'react';
import { Check, Pin, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

const REPO_COLORS = [
  '#3b82f6',
  '#22c55e',
  '#f59e0b',
  '#06b6d4',
  '#f97316',
  '#14b8a6',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#64748b',
];

export function EditRepoModal() {
  const { editingRepoId, repos, setEditingRepoId, updateRepo, togglePin } = useAppStore();
  const repo = repos.find((r) => r.id === editingRepoId) ?? null;

  const [name, setName] = useState('');
  const [color, setColor] = useState('#3b82f6');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!repo) return;
    setName(repo.name);
    setColor(repo.color);
  }, [repo]);

  useEffect(() => {
    if (!repo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditingRepoId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [repo, setEditingRepoId]);

  if (!repo) return null;

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    const ok = await updateRepo(repo.id, { name: trimmed, color });
    setSaving(false);
    if (ok) {
      setEditingRepoId(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => setEditingRepoId(null)}>
      <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title row" style={{ gap: 8 }}>
            <span className="repo-color-dot" style={{ background: color, marginTop: 0, width: 10, height: 10 }} />
            Edit Repository
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close modal"
            onClick={() => setEditingRepoId(null)}
          >
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <label className="field-label">
            Display Name
            <input
              className="input"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim()) handleSave();
              }}
            />
          </label>

          <div className="field-label">
            <span>Color Dot</span>
            <div className="color-swatch-grid" style={{ marginTop: 2 }}>
              {REPO_COLORS.map((hex) => {
                const selected = color.toLowerCase() === hex.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    className={`color-swatch ${selected ? 'active' : ''}`}
                    style={{ background: hex }}
                    title={hex}
                    aria-label={`Select color ${hex}`}
                    onClick={() => setColor(hex)}
                  >
                    {selected && <Check size={12} strokeWidth={2.5} />}
                  </button>
                );
              })}
              <label className="row" style={{ gap: 6, cursor: 'pointer', marginLeft: 2 }}>
                <input
                  type="color"
                  className="color-picker-native"
                  aria-label="Custom color"
                  value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#3b82f6'}
                  onChange={(e) => setColor(e.target.value)}
                />
                <span className="mono muted" style={{ fontSize: 11 }}>
                  {color.toLowerCase()}
                </span>
              </label>
            </div>
          </div>

          <div className="field-label">
            <span>Local Path</span>
            <div
              className="mono muted"
              style={{
                fontSize: 11,
                padding: '6px 9px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                wordBreak: 'break-all',
              }}
            >
              {repo.path}
            </div>
          </div>

          <div className="toggle-row" onClick={() => togglePin(repo.id)}>
            <div className="row" style={{ gap: 8 }}>
              <Pin size={14} className="muted" />
              <div>
                <div style={{ fontWeight: 540 }}>Pinned</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Keep this repository at the top of the sidebar
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={repo.pinned}
              className={`toggle-switch ${repo.pinned ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                togglePin(repo.id);
              }}
            >
              <span className="toggle-thumb" />
            </button>
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setEditingRepoId(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving || !name.trim()}
            onClick={handleSave}
          >
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
