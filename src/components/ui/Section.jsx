import { useId, useState } from 'react';
import Icon from './Icon.jsx';

// Sección plegable del inspector. `summary` es el resumen que se lee con la sección
// cerrada (p. ej. «0,40 m · 10 min · hacia N»).
export default function Section({ title, icon, summary, badge, defaultOpen = false, open: controlled, onToggle, children }) {
  const [inner, setInner] = useState(defaultOpen);
  const open = controlled ?? inner;
  const id = useId();
  const toggle = () => { if (onToggle) onToggle(!open); else setInner(o => !o); };
  return (
    <section className={`section${open ? ' is-open' : ''}`}>
      <h3 className="section__h">
        <button type="button" className="section__toggle" aria-expanded={open} aria-controls={id} onClick={toggle}>
          {icon && <Icon name={icon} size={18} className="section__icon" />}
          <span className="section__title">{title}</span>
          {badge}
          {!open && summary && <span className="section__summary">{summary}</span>}
          <Icon name="chevron" size={16} className="section__chev" />
        </button>
      </h3>
      {open && <div className="section__body" id={id}>{children}</div>}
    </section>
  );
}
