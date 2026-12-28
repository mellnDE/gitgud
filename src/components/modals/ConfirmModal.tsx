import { AlertTriangle, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export function ConfirmModal() {
  const { confirmRequest, askConfirm } = useAppStore();
  if (!confirmRequest) return null;

  const handleConfirm = async () => {
    const fn = confirmRequest.onConfirm;
    askConfirm(null);
    await fn();
  };

  return (
    <div className="modal-backdrop" onClick={() => askConfirm(null)}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="confirm-title" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="confirm-title" className="modal-title row" style={{ gap: 8 }}>
            {confirmRequest.danger && <AlertTriangle size={16} style={{ color: 'var(--danger-text)' }} />}
            {confirmRequest.title}
          </h2>
          <button type="button" className="icon-btn" aria-label="Close confirmation" onClick={() => askConfirm(null)}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <p className="secondary" style={{ margin: 0, fontSize: 13, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
            {confirmRequest.description}
          </p>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={() => askConfirm(null)}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${confirmRequest.danger ? 'btn-danger-solid' : 'btn-primary'}`}
            onClick={handleConfirm}
          >
            {confirmRequest.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
