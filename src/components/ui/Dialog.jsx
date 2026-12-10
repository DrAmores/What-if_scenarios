import { useEffect, useId, useRef } from 'react';
import { IconButton } from './controls.jsx';
import { useI18n } from '../../i18n/context.js';

// Diálogo modal sobre <dialog> nativo: foco atrapado, aria-modal y fondo inerte los pone
// el navegador. Escape pasa por el evento `cancel`: si no hay `onClose` (diálogo no
// descartable) se anula; `onEscape` permite interceptarlo antes (p. ej. para detener una
// descarga en curso en vez de cerrar).
export default function Dialog({ title, onClose, onEscape, children, footer, size = 'md', labelledBy, className = '' }) {
  const ref = useRef(null);
  const { t } = useI18n();
  const closeRef = useRef(onClose);
  const escRef = useRef(onEscape);
  useEffect(() => { closeRef.current = onClose; escRef.current = onEscape; }, [onClose, onEscape]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) { try { d.showModal(); } catch { d.setAttribute('open', ''); } }
    const onCancel = e => {
      e.preventDefault();                       // el cierre lo decide React, no el navegador
      if (escRef.current?.() === true) return;  // interceptado
      closeRef.current?.();
    };
    // Chrome puede cerrar el diálogo por su cuenta al segundo Escape aunque `cancel` se
    // anule: si React sigue queriéndolo abierto, o se cierra de verdad o se reabre.
    const onNativeClose = () => {
      if (closeRef.current) closeRef.current();
      else { try { d.showModal(); } catch { /* ya abierto */ } }
    };
    d.addEventListener('cancel', onCancel);
    d.addEventListener('close', onNativeClose);
    return () => { d.removeEventListener('cancel', onCancel); d.removeEventListener('close', onNativeClose); if (d.open) d.close(); };
  }, []);

  const autoId = useId();
  const titleId = labelledBy ?? autoId;
  return (
    <dialog ref={ref} closedby={onClose ? 'any' : 'none'} className={`dialog dialog--${size} ${className}`} aria-labelledby={titleId}
      onClick={e => { if (e.target === ref.current && onClose) onClose(); }}>
      <div className="dialog__surface">
        <header className="dialog__head">
          <h2 className="dialog__title" id={titleId}>{title}</h2>
          {onClose && <IconButton icon="close" label={t('ui.close')} onClick={onClose} />}
        </header>
        <div className="dialog__body">{children}</div>
        {footer && <footer className="dialog__foot">{footer}</footer>}
      </div>
    </dialog>
  );
}
