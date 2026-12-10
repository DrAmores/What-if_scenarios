import { useState } from 'react';
import Icon from '../ui/Icon.jsx';
import { useI18n } from '../../i18n/context.js';

// Columna de opciones de una pestaña de análisis. En pantallas anchas va fija a la
// izquierda; en móvil se pliega tras un botón para dejar sitio a la gráfica.
export function AnSide({ children }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <aside className={`an__side${open ? ' is-open' : ''}`} aria-label={t('an.options')}>
      <button type="button" className="an__sidetoggle" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name="sliders" size={16} /><span>{t('an.options')}</span><span className="an__sidechev" aria-hidden="true" />
      </button>
      <div className="an__sidebody">{children}</div>
    </aside>
  );
}

// Fila rótulo + control compacto.
export function AnRow({ label, children }) {
  return <div className="an-row"><span className="an-label">{label}</span>{children}</div>;
}

// Sondas como botones de conmutación (cuáles se dibujan).
export function ProbeToggles({ series, hidden, onToggle, label }) {
  return (
    <div className="an-probes" role="group" aria-label={label}>
      {series.map(s => (
        <button key={s.id} type="button" className={`an-probe${hidden[s.id] ? '' : ' is-on'}`} aria-pressed={!hidden[s.id]} onClick={() => onToggle(s.id)}>
          <i style={{ background: s.color }} />{s.name}
        </button>
      ))}
    </div>
  );
}

// Lectura bajo el cursor.
export function HoverTip({ x, y, flip, children }) {
  return <div className={`an-tip${flip ? ' is-left' : ''}`} style={{ left: x, top: y }}>{children}</div>;
}

// Mensaje centrado cuando no hay datos suficientes.
export function AnEmpty({ title, text, children }) {
  return (
    <div className="an-empty">
      <p className="an-empty__title">{title}</p>
      {text && <p className="an-empty__text">{text}</p>}
      {children}
    </div>
  );
}
