import { useState } from 'react';
import { X } from 'lucide-react';

export type ResetMode = 'soft' | 'mixed' | 'hard';

const modes = [
  { value: 'soft', label: 'Soft', description: 'Keeps changes staged.' },
  { value: 'mixed', label: 'Mixed', description: 'Moves changes to Unstaged.' },
  { value: 'hard', label: 'Hard', description: 'Discards changes to tracked files.' },
] as const;

interface Props {
  branch: string | null;
  sha: string;
  subject: string;
  onClose: () => void;
  onReset: (mode: ResetMode) => void;
}

export function ResetModal({ branch, sha, subject, onClose, onReset }: Props) {
  const [mode, setMode] = useState<ResetMode>('soft');
  const [hardConfirmed, setHardConfirmed] = useState(false);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-card" role="dialog" aria-modal="true" aria-labelledby="reset-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (mode !== 'hard' || hardConfirmed) onReset(mode);
        }}>
        <div className="modal-header">
          <h2 id="reset-title" className="modal-title">Reset to Commit</h2>
          <button type="button" className="icon-btn" aria-label="Close reset dialog" onClick={onClose}><X size={15} /></button>
        </div>
        <div className="modal-body" style={{ overflowWrap: 'anywhere' }}>
          <div>Branch: {branch ?? 'Detached HEAD'}</div>
          <div>Target commit: <code>{sha}</code> — {subject}</div>
          <fieldset>
            <legend>Reset mode</legend>
            {modes.map(({ value, label, description }) => (
              <label className="row" style={{ gap: 8 }} key={value}>
                <input type="radio" name="reset-mode" value={value} checked={mode === value}
                  onChange={() => { setMode(value); setHardConfirmed(false); }} />
                <span><strong>{label}</strong> · {description}</span>
              </label>
            ))}
          </fieldset>
          {mode === 'hard' && (
            <label className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={hardConfirmed} onChange={(event) => setHardConfirmed(event.target.checked)} />
              I confirm that Git may discard my changes to tracked files.
            </label>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className={`btn ${mode === 'hard' ? 'btn-danger-solid' : 'btn-primary'}`}
            disabled={mode === 'hard' && !hardConfirmed}>
            {mode === 'hard' ? 'Hard Reset' : 'Reset'}
          </button>
        </div>
      </form>
    </div>
  );
}
