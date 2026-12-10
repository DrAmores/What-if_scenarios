import Icon from './Icon.jsx';
import { IconButton } from './controls.jsx';
import { useI18n } from '../../i18n/context.js';

// Avisos breves no bloqueantes. Región aria-live: el lector de pantalla los anuncia.
export default function Toasts({ items, onDismiss }) {
  const { t } = useI18n();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map(it => (
        <div key={it.id} className={`toast toast--${it.level ?? 'info'}`}>
          <Icon name={it.level === 'danger' || it.level === 'warn' ? 'warn' : 'info'} size={17} />
          <span className="toast__text">{it.text}</span>
          <IconButton icon="close" size="sm" label={t('ui.dismiss')} onClick={() => onDismiss(it.id)} />
        </div>
      ))}
    </div>
  );
}
