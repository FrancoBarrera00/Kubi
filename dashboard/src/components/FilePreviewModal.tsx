import { X, FileSpreadsheet, FolderOpen } from 'lucide-react';

interface FilePreviewModalProps {
  fileName: string;
  relativePath: string;
  content: string;
  onOpenFolder: () => void;
  onClose: () => void;
}

export function FilePreviewModal({
  fileName,
  relativePath,
  content,
  onOpenFolder,
  onClose,
}: FilePreviewModalProps) {
  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div className="modal-title-group">
            <FileSpreadsheet size={20} color="#34D399" />
            <div>
              <h2>{fileName}</h2>
              <p className="modal-slug">{relativePath}</p>
            </div>
          </div>
          <div className="modal-header-actions">
            <button type="button" className="inspect-btn" onClick={onOpenFolder}>
              <FolderOpen size={14} />
              <span>Abrir carpeta</span>
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              aria-label="Cerrar vista previa"
            >
              <X size={18} />
            </button>
          </div>
        </header>
        <div className="modal-body">
          <pre className="memory-content file-preview-content">{content}</pre>
        </div>
      </div>
    </div>
  );
}
