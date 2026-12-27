import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export function ToastContainer() {
  const { toasts, dismissToast } = useAppStore();
  if (toasts.length === 0) return null;

  return (
    <div className="toast-container" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'success' && <CheckCircle2 size={15} style={{ color: 'var(--success-text)', flexShrink: 0 }} />}
          {t.kind === 'error' && <AlertCircle size={15} style={{ color: 'var(--danger-text)', flexShrink: 0 }} />}
          {t.kind === 'info' && <Info size={15} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />}
          <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{t.text}</span>
          <button type="button" className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => dismissToast(t.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
