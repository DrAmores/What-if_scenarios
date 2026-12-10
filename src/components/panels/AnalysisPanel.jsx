import { useState } from 'react';
import { Button, IconButton, Notice } from '../ui/controls.jsx';
import { useI18n } from '../../i18n/context.js';

const MAPS = ['etaMax', 'etaMin', 'arrival'];
const MAX_PROBES = 8;

// Índice de celda (i o j) de una sonda. Solo CONFIRMA con Intro, al salir del campo o con
// ↑/↓ (±1; Mayús ±10): mientras se teclea «146» la sonda no pasa por las celdas 1 y 14
// (cada movimiento se envía al solver y, si cae en tierra, da un aviso).
function CellInput({ value, max, label, onCommit }) {
  const [text, setText] = useState(null);
  const commit = raw => {
    const v = parseInt(raw, 10);
    setText(null);
    if (Number.isFinite(v) && v !== value) onCommit(Math.max(0, Math.min(max, v)));
  };
  return (
    <input className="input input--num input--compact probes__n" type="text" inputMode="numeric" autoComplete="off" spellCheck={false}
      role="spinbutton" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={label}
      value={text ?? String(value)}
      onChange={e => setText(e.target.value.replace(/[^0-9]/g, ''))}
      onBlur={e => { if (text != null) commit(e.target.value); }}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); commit(e.currentTarget.value); }
        else if (e.key === 'Escape') { setText(null); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          setText(null);
          onCommit(Math.max(0, Math.min(max, value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1))));
        }
      }} />
  );
}

// Paso 4 · Analizar: sondas (se colocan con un clic en el mapa), mapas acumulados y
// exportación.
export default function AnalysisPanel({
  probes, activeProbe, onProbeFocus, onRename, onRemove, onMove, grid, onAddCentre, onClearProbes,
  variable, onVariable, onCsv, onPng, onRecord, recording, isReady,
}) {
  const { t } = useI18n();
  return (
    <div className="panel">
      <div className="panel__block">
        <h3 className="panel__title">{t('probe.title')} <span className="panel__count">{probes.length}/{MAX_PROBES}</span></h3>
        <p className="panel__lead">{t('probe.lead')}</p>
        {probes.length === 0 && <Notice>{t('probe.empty')}</Notice>}
        {probes.length > 0 && <p className="field__hint probes__hint">{t('probe.ijHint')}</p>}
        <ul className="probes">
          {probes.map((p, n) => (
            <li key={p.id} className={`probes__item${activeProbe === p.id ? ' is-active' : ''}`}>
              <button type="button" className="probes__dot" style={{ background: p.color }} title={t('probe.locate', { name: p.name })} aria-label={t('probe.locate', { name: p.name })}
                onClick={() => onProbeFocus(p.id)}>{n + 1}</button>
              <input className="input probes__name" value={p.name} aria-label={t('probe.name', { n: n + 1 })}
                onFocus={() => onProbeFocus(p.id)} onChange={e => onRename(p.id, e.target.value)} />
              {/* celda (i, j) editable: afinar la posición sin ratón (↑/↓ = ±1) */}
              <span className="probes__ij" onFocus={() => onProbeFocus(p.id)}>
                <CellInput value={p.i} max={grid.nx - 1} label={t('probe.i', { name: p.name })} onCommit={v => onMove(p.id, v, p.j)} />
                <CellInput value={p.j} max={grid.ny - 1} label={t('probe.j', { name: p.name })} onCommit={v => onMove(p.id, p.i, v)} />
              </span>
              <IconButton icon="trash" size="sm" label={t('probe.remove', { name: p.name })} onClick={() => onRemove(p.id)} />
            </li>
          ))}
        </ul>
        <div className="row row--wrap">
          <Button icon="plus" onClick={onAddCentre} disabled={probes.length >= MAX_PROBES}>{t('probe.addCentre')}</Button>
          {probes.length > 0 && <Button variant="ghost" onClick={onClearProbes}>{t('probe.clear')}</Button>}
        </div>
      </div>

      <div className="panel__block">
        <h3 className="panel__title">{t('maps.title')}</h3>
        <p className="panel__lead">{t('maps.lead')}</p>
        <div className="choices">
          {MAPS.map(m => (
            <button key={m} type="button" className={`choice choice--slim${variable === m ? ' is-on' : ''}`} aria-pressed={variable === m}
              onClick={() => onVariable(variable === m ? 'eta' : m)}>
              <span><b>{t(`var.${m}`)}</b><small>{t(`maps.${m}.desc`)}</small></span>
            </button>
          ))}
        </div>
      </div>

      <div className="panel__block">
        <h3 className="panel__title">{t('export.title')}</h3>
        <div className="stack">
          <Button icon="csv" block onClick={onCsv} disabled={probes.length === 0}>{t('export.csv')}</Button>
          <Button icon="image" block onClick={onPng} disabled={!isReady}>{t('export.png')}</Button>
          <Button icon={recording ? 'stop' : 'film'} variant={recording ? 'danger' : 'default'} block onClick={onRecord} disabled={!isReady}>
            {recording ? t('export.stop') : t('export.record')}
          </Button>
        </div>
        <p className="field__hint">{t('export.hint')}</p>
      </div>
    </div>
  );
}
