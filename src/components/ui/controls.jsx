// Sistema pequeño de controles. Todos llevan etiqueta accesible y comparten estados
// (hover, foco, activo, deshabilitado) definidos en styles/ui.css.
import { useId, useState } from 'react';
import Icon from './Icon.jsx';
import { useI18n } from '../../i18n/context.js';

export function Button({ variant = 'default', size = 'md', icon, block, className = '', children, ...rest }) {
  return (
    <button type="button" className={`btn btn--${variant} btn--${size}${block ? ' btn--block' : ''} ${className}`} {...rest}>
      {icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}
      {children != null && <span className="btn__label">{children}</span>}
    </button>
  );
}

export function IconButton({ icon, label, variant = 'ghost', size = 'md', className = '', iconSize, ...rest }) {
  return (
    <button type="button" className={`btn btn--icon btn--${variant} btn--${size} ${className}`} aria-label={label} title={label} {...rest}>
      <Icon name={icon} size={iconSize ?? (size === 'lg' ? 22 : 18)} />
    </button>
  );
}

// Ayuda contextual breve: un «?» que despliega una frase.
export function Tip({ children, label }) {
  const { t } = useI18n();
  return (
    <details className="tip">
      <summary aria-label={label ?? t('ui.help')} title={label ?? t('ui.help')}><Icon name="help" size={15} /></summary>
      <div className="tip__body">{children}</div>
    </details>
  );
}

export function Field({ label, htmlFor, unit, tip, hint, children, className = '' }) {
  return (
    <div className={`field ${className}`}>
      <div className="field__head">
        <label className="field__label" htmlFor={htmlFor}>{label}</label>
        {tip && <Tip>{tip}</Tip>}
      </div>
      <div className="field__control">
        {children}
        {unit && <span className="field__unit" aria-hidden="true">{unit}</span>}
      </div>
      {hint && <p className="field__hint">{hint}</p>}
    </div>
  );
}

const decimalsOf = step => { const s = String(step); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const clamp = (v, lo, hi) => Math.min(hi ?? Infinity, Math.max(lo ?? -Infinity, v));

// Campo numérico de texto (inputMode decimal): admite coma o punto, no convierte en 0 un
// campo a medio escribir y muestra el separador del idioma. Flechas ↑/↓ = ± paso.
export function NumberInput({ id, value, onChange, min, max, step = 1, disabled, label, describedBy, className = '' }) {
  const { lang } = useI18n();
  const [text, setText] = useState(null);
  const dec = Math.min(6, decimalsOf(step));
  const show = v => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '';
    const s = String(Number(v.toFixed(Math.max(dec, 0) + 2)));
    return lang === 'es' ? s.replace('.', ',') : s;
  };
  const commit = raw => {
    const v = parseFloat(String(raw).replace(',', '.'));
    if (Number.isFinite(v)) onChange(clamp(v, min, max));
  };
  return (
    <input id={id} className={`input input--num ${className}`} type="text" inputMode="decimal" autoComplete="off" spellCheck={false}
      role="spinbutton" aria-valuenow={Number.isFinite(value) ? value : undefined} aria-valuemin={min} aria-valuemax={max}
      aria-label={label} aria-describedby={describedBy} disabled={disabled}
      value={text ?? show(value)}
      onChange={e => { setText(e.target.value); const v = parseFloat(e.target.value.replace(',', '.')); if (Number.isFinite(v) && v >= (min ?? -Infinity) && v <= (max ?? Infinity)) onChange(v); }}
      onBlur={e => { commit(e.target.value); setText(null); }}
      onKeyDown={e => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const base = Number.isFinite(value) ? value : 0;
          onChange(clamp(Number((base + (e.key === 'ArrowUp' ? step : -step)).toFixed(dec + 2)), min, max));
          setText(null);
        } else if (e.key === 'Enter') { commit(e.currentTarget.value); setText(null); }
      }}
    />
  );
}

export function NumberField({ label, unit, tip, hint, className, ...input }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} unit={unit} tip={tip} hint={hint} className={className}>
      <NumberInput id={id} {...input} />
    </Field>
  );
}

// Deslizador + campo numérico + unidad. `inputMax` deja teclear por encima del tope del
// deslizador (p. ej. periodos largos).
export function SliderField({ label, value, onChange, min, max, step = 1, unit, tip, hint, disabled, inputMin, inputMax, suffix }) {
  const id = useId();
  return (
    <div className={`field field--slider${disabled ? ' is-disabled' : ''}`}>
      <div className="field__head">
        <label className="field__label" htmlFor={id}>{label}</label>
        {tip && <Tip>{tip}</Tip>}
        <span className="field__spacer" />
        {suffix && <span className="field__suffix">{suffix}</span>}
        <NumberInput value={value} onChange={onChange} min={inputMin ?? min} max={inputMax ?? max} step={step} disabled={disabled}
          label={label} className="input--compact" />
        {unit && <span className="field__unit">{unit}</span>}
      </div>
      <input id={id} className="slider" type="range" min={min} max={max} step={step} disabled={disabled}
        value={Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))}
        onChange={e => onChange(Number(e.target.value))} />
      {hint && <p className="field__hint">{hint}</p>}
    </div>
  );
}

export function SelectField({ label, value, onChange, options, tip, hint, disabled, className, hideLabel }) {
  const id = useId();
  const select = (
    <select id={id} className="input input--select" value={value} disabled={disabled} aria-label={hideLabel ? label : undefined}
      onChange={e => onChange(e.target.value)}>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  if (hideLabel) return select;
  return <Field label={label} htmlFor={id} tip={tip} hint={hint} className={className}>{select}</Field>;
}

// Grupo de opciones excluyentes (radiogroup) con botones.
export function Segmented({ label, value, onChange, options, size = 'md', className = '', iconOnly }) {
  return (
    <div className={`seg seg--${size} ${className}`} role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled}
          className={`seg__btn${value === o.value ? ' is-on' : ''}`} title={o.title ?? (iconOnly ? o.label : undefined)}
          aria-label={iconOnly ? o.label : undefined}
          onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={17} />}
          {!iconOnly && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  );
}

export function Check({ label, checked, onChange, disabled, hint }) {
  return (
    <label className={`check${disabled ? ' is-disabled' : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span className="check__box" aria-hidden="true"><Icon name="check" size={13} /></span>
      <span className="check__text">{label}{hint && <small>{hint}</small>}</span>
    </label>
  );
}

export function Notice({ level = 'info', children, role, className = '' }) {
  return (
    <div className={`notice notice--${level} ${className}`} role={role ?? (level === 'danger' ? 'alert' : undefined)}>
      <Icon name={level === 'info' || level === 'ok' ? 'info' : 'warn'} size={16} />
      <div className="notice__body">{children}</div>
    </div>
  );
}

// Pareja rótulo–valor para cifras derivadas (longitud de onda, Froude…).
export function Readout({ label, value, emphasis }) {
  return (
    <div className={`readout${emphasis ? ' readout--em' : ''}`}>
      <span className="readout__label">{label}</span>
      <span className="readout__value">{value}</span>
    </div>
  );
}
