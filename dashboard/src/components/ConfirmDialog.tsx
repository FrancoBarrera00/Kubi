import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';

interface ConfirmDialogProps {
  title: string;
  description?: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel = 'Eliminar',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar la acción.');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && onCancel()} role="alertdialog" aria-modal="true">
      <div className="modal-panel confirm-dialog-panel" onClick={(e) => e.stopPropagation()}>
        <div className="confirm-dialog-icon">
          <AlertTriangle size={18} />
        </div>
        <h2 className="confirm-dialog-title">{title}</h2>
        {description && <p className="confirm-dialog-desc">{description}</p>}
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions-row">
          <button type="button" className="inspect-btn" onClick={onCancel} disabled={busy} autoFocus>
            Cancelar
          </button>
          <button
            type="button"
            className="primary-btn danger-btn"
            onClick={() => void handleConfirm()}
            disabled={busy}
          >
            {busy ? <Loader2 size={14} className="spin" /> : null}
            <span>{busy ? 'Eliminando...' : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
