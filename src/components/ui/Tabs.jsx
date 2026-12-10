import Icon from './Icon.jsx';

// Pestañas accesibles (tablist): flechas ←/→ mueven la selección.
export default function Tabs({ label, tabs, value, onChange, idBase, className = '' }) {
  const onKey = e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const usable = tabs.filter(tb => !tb.disabled);
    const i = usable.findIndex(tb => tb.value === value);
    const next = usable[(i + (e.key === 'ArrowRight' ? 1 : usable.length - 1)) % usable.length];
    if (next) { e.preventDefault(); onChange(next.value); e.currentTarget.querySelector(`[data-tab="${next.value}"]`)?.focus(); }
  };
  return (
    <div className={`tabs ${className}`} role="tablist" aria-label={label} onKeyDown={onKey}>
      {tabs.map(tb => (
        <button key={tb.value} type="button" role="tab" data-tab={tb.value} id={`${idBase}-tab-${tb.value}`}
          aria-selected={value === tb.value} aria-controls={`${idBase}-panel-${tb.value}`}
          tabIndex={value === tb.value ? 0 : -1} disabled={tb.disabled}
          className={`tabs__tab${value === tb.value ? ' is-on' : ''}`} onClick={() => onChange(tb.value)}>
          {tb.icon && <Icon name={tb.icon} size={16} />}
          <span>{tb.label}</span>
          {tb.badge && <span className="tabs__badge">{tb.badge}</span>}
        </button>
      ))}
    </div>
  );
}
