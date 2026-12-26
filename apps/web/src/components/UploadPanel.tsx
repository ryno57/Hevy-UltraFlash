import { useEffect, useRef, useState } from 'react';
import { IconUpload } from './icons';

interface UploadPanelProps {
  busy: boolean;
  onFile: (file: File | null | undefined) => void;
  onSample: (sample: string, label: string) => void;
}

/**
 * Drop-zone + file picker + sample buttons. Also accepts a screenshot pasted
 * with Ctrl/Cmd+V as long as the user is not typing in a field.
 */
export function UploadPanel({ busy, onFile, onSample }: UploadPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (busy) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            onFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [busy, onFile]);

  return (
    <section className="card upload-card">
      <div
        className={`dropzone ${dragActive ? 'drag-active' : ''} ${busy ? 'is-busy' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (!busy) onFile(e.dataTransfer.files?.[0]);
        }}
        onClick={() => !busy && fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !busy) {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        aria-label="Déposer ou choisir une image de classement"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            onFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="dropzone-icon">
          {busy ? <i className="spinner spinner-lg" /> : <IconUpload />}
        </div>
        <div className="dropzone-title">
          {busy ? 'Lecture du classement en cours…' : 'Dépose ton classement croppé'}
        </div>
        <div className="dropzone-sub">
          {busy
            ? 'Quelques centaines de millisecondes, tout reste sur ta machine.'
            : 'ou clique pour choisir · colle avec Ctrl+V · PNG, JPEG, WebP'}
        </div>
        {!busy && (
          <div className="dropzone-cta" aria-hidden>
            Choisir une image
          </div>
        )}
      </div>
      <div className="samples-row">
        <span className="muted small">Pas de capture sous la main&nbsp;?</span>
        <div className="samples-buttons">
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onSample('sample_race.png', 'Exemple · Course')}>
            Exemple course
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onSample('sample_quali.png', 'Exemple · Qualifications')}>
            Exemple qualifs
          </button>
        </div>
      </div>
    </section>
  );
}
