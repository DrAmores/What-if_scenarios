import { useMemo } from 'react';
import { Button, Check, NumberField, Readout, Segmented, SelectField, SliderField } from '../ui/controls.jsx';
import Section from '../ui/Section.jsx';
import { useI18n } from '../../i18n/context.js';
import { BATHY_TOOLS, GLOBAL_OPS, OPTION_DEFS, optionRange, toolOptions } from '../../tools/bathyTools.js';
import { maxWaterSlope } from '../../tools/bathyOps.js';
import { DIVERGING_STOPS } from '../../utils/simColors.js';
import { fmtKm, fmtNum, fmtSig } from '../../utils/format.js';

const fmtInt = (v, lang) => Math.round(v).toLocaleString(lang === 'es' ? 'es-ES' : 'en-GB', { maximumFractionDigits: 0, useGrouping: 'always' });
const fmtArea = (a, lang) => (a >= 1e6 ? `${fmtNum(a / 1e6, 2, lang)} km²` : a >= 1e4 ? `${fmtNum(a / 1e4, 2, lang)} ha` : `${fmtInt(a, lang)} m²`);
const GLOBAL_FIELD = {
  minDepth:  { key: 'gMin',   min: 0.05, max: 20, step: 0.05, unit: 'm' },
  scale:     { key: 'gScale', min: 0.1,  max: 5,  step: 0.05, unit: '×' },
  rise:      { key: 'gRise',  min: -10,  max: 10, step: 0.1,  unit: 'm' },
  smoothAll: { key: 'gSigma', unit: 'm', range: 'sigma' },
  slope:     { key: 'gSlope', min: 0.01, max: 5,  step: 0.01, unit: 'm/m' },
};
const histLabel = (label, t) => (label === 'restoreAll' ? t('edit.restore') : GLOBAL_OPS.includes(label) ? t(`bathy.global.${label}`) : t(`edit.${label}`));

// Una opción de herramienta, pintada según su definición en OPTION_DEFS.
function OptionField({ name, edit }) {
  const { t, lang } = useI18n();
  const { options, setOption, grid } = edit;
  const def = OPTION_DEFS[name];
  if (def.type === 'check')
    return <Check label={t(`bathy.${name}`)} hint={t(`bathy.${name}Hint`)} checked={!!options[name]} onChange={v => setOption(name, v)} />;
  if (def.type === 'choice') {
    const opts = def.values.map(v => ({ value: v, label: t(`bathy.${name}.${v}`) }));
    if (def.select) return <SelectField label={t(`bathy.${name}`)} value={options[name]} onChange={v => setOption(name, v)} options={opts} />;
    return (
      <div className="field">
        <div className="field__head"><span className="field__label">{t(`bathy.${name}`)}</span></div>
        <Segmented label={t(`bathy.${name}`)} size="sm" value={options[name]} onChange={v => setOption(name, v)} options={opts} />
      </div>
    );
  }
  const r = optionRange(name, grid);
  const v = options[name];
  // metros sobre el terreno → también en celdas (no son cuadradas: E–O × N–S)
  const span = name === 'radius' ? 2 * v : v;
  const hint = def.cells
    ? t(name === 'radius' ? 'bathy.cellsHintDiam' : 'bathy.cellsHintWidth', { x: fmtNum(span / grid.dx, 1, lang), y: fmtNum(span / grid.dy, 1, lang) })
    : name === 'slope' ? (v > 0 ? t('bathy.slopeHint', { n: fmtSig(v, 3, lang) }) : t('bathy.slopeHint0')) : undefined;
  return (
    <SliderField label={t(`bathy.${name}`)} unit={def.unit ?? (name === 'slope' ? 'H:V' : undefined)} min={r.min} max={r.max} step={r.step}
      inputMin={r.inputMin} inputMax={r.inputMax} value={v} onChange={x => setOption(name, x)} tip={t(`bathy.${name}Tip`)} hint={hint} />
  );
}

// Paso 2 · Batimetría: opciones de la herramienta activa, resumen de cambios, capas de
// lectura, operaciones globales, historial y atajos. La paleta, deshacer y restaurar
// están en la barra sobre el mapa (siempre a la vista, también con el panel recogido).
export default function BathyPanel({ edit, hasFilled, showFilled, setShowFilled, onSaveBathy, onNext }) {
  const { t, lang } = useI18n();
  const { toolDef: def, options, setOption, grid, draft, draftInfo: info, preview, layers, setLayer, summary, hist, dirty } = edit;
  const isShape = def.kind !== 'brush';
  const stats = preview?.stats;
  const total = grid.nx * grid.ny;
  const slopeNow = useMemo(() => maxWaterSlope(edit.bathy, grid),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [edit.bathy, grid, edit.rev]);
  const stops = DIVERGING_STOPS.join(', ');

  return (
    <div className="panel">
      <div className="panel__block">
        <h3 className="panel__title">{t(`edit.${def.id}`)}<kbd className="panel__key">{def.key.toUpperCase()}</kbd></h3>
        <p className="panel__lead">{t(`bathy.lead.${def.id}`)}</p>
        {/* opciones de la herramienta activa: las que declara en el registro */}
        {toolOptions(def, options).map(name => <OptionField key={name} name={name} edit={edit} />)}
        {isShape && (
          <div className="draftbox" aria-live="polite">
            {!draft && <p className="draftbox__hint">{t(`bathy.draft.start.${def.shape ?? def.kind}`)}</p>}
            {draft && info && (
              <div className="draftbox__grid">
                {info.kind === 'polyline' && <Readout label={t('bathy.draft.length')} value={`${fmtKm(info.length, lang)} · ${t('bathy.draft.vertices', { n: info.vertices })}`} />}
                {info.kind === 'rect' && info.width != null && <Readout label={t('bathy.draft.size')} value={`${fmtInt(info.width, lang)} × ${fmtInt(info.height, lang)} m`} />}
                {info.kind !== 'polyline' && <Readout label={t('bathy.draft.area')} value={`${fmtArea(info.area, lang)} · ${t('bathy.draft.cells', { n: fmtInt(info.cells, lang) })}`} />}
                {def.modifies && stats && <Readout label={t('bathy.draft.change')} value={t('bathy.draft.cells', { n: fmtInt(stats.cells, lang) })} emphasis />}
                {def.modifies && stats && stats.dredged > 0 && <Readout label={t('bathy.sum.dredged')} value={`${fmtInt(stats.dredged, lang)} m³`} />}
                {def.modifies && stats && stats.filled > 0 && <Readout label={t('bathy.sum.filled')} value={`${fmtInt(stats.filled, lang)} m³`} />}
              </div>
            )}
            {draft && def.modifies && (
              <div className="draftbox__actions">
                <Button variant="primary" icon="check" onClick={edit.applyDraft}>{t('edit.apply')}</Button>
                <Button onClick={edit.cancelDraft}>{t('edit.cancel')}</Button>
              </div>
            )}
            {draft && !def.modifies && <Button icon="trash" onClick={edit.clearProfile}>{t('bathy.profile.clear')}</Button>}
            {draft && <p className="draftbox__hint">{t(def.modifies ? 'bathy.draft.keys' : 'bathy.draft.keysRead')}</p>}
          </div>
        )}
      </div>

      <div className="panel__block">
        <h3 className="panel__title">{t('bathy.sum.title')}</h3>
        {!dirty && <p className="panel__lead panel__lead--tight">{t('bathy.sum.none')}</p>}
        {dirty && (
          <div className="sumgrid" data-summary>
            <Readout label={t('bathy.sum.cells')} value={`${fmtInt(summary.cells, lang)} (${summary.cells / total < 0.001 ? '< ' + fmtNum(0.1, 1, lang) : fmtNum(100 * summary.cells / total, summary.cells / total < 0.1 ? 1 : 0, lang)} %)`} emphasis />
            <Readout label={t('bathy.sum.dredged')} value={`${fmtInt(summary.dredged, lang)} m³`} />
            <Readout label={t('bathy.sum.filled')} value={`${fmtInt(summary.filled, lang)} m³`} />
            {(summary.toLand > 0 || summary.toWater > 0) && (
              <Readout label={t('bathy.sum.coast')} value={t('bathy.sum.coastValue', { land: fmtInt(summary.toLand, lang), water: fmtInt(summary.toWater, lang) })} />
            )}
            <Readout label={t('bathy.sum.max')} value={`−${fmtNum(summary.maxCut, 1, lang)} / +${fmtNum(summary.maxFill, 1, lang)} m`} />
          </div>
        )}
      </div>

      <Section title={t('bathy.layers')} icon="layers" defaultOpen
        summary={[layers.diff && t('bathy.layer.diffShort'), layers.iso && t('bathy.layer.isoShort', { n: fmtSig(layers.isoStep, 2, lang) })].filter(Boolean).join(' · ') || t('bathy.layer.none')}>
        <Check label={t('bathy.layer.diff')} hint={t('bathy.layer.diffHint')} checked={layers.diff} onChange={v => setLayer('diff', v)} />
        {layers.diff && (
          <>
            <div className="difflegend" aria-label={t('bathy.layer.diffLegend')}>
              <div className="difflegend__ramp" style={{ background: `linear-gradient(90deg, ${stops})` }} />
              <div className="difflegend__ticks">
                <span>−{fmtSig(edit.diffLimit, 2, lang)} m<small>{t('bathy.layer.deeper')}</small></span>
                <span>0</span>
                <span>+{fmtSig(edit.diffLimit, 2, lang)} m<small>{t('bathy.layer.shallower')}</small></span>
              </div>
            </div>
            <SliderField label={t('bathy.layer.opacity')} unit="%" min={20} max={100} step={5} value={Math.round(layers.diffOpacity * 100)} onChange={v => setLayer('diffOpacity', v / 100)} />
          </>
        )}
        <Check label={t('bathy.layer.iso')} hint={t('bathy.layer.isoHint')} checked={layers.iso} onChange={v => setLayer('iso', v)} />
        {layers.iso && (
          <SelectField label={t('bathy.layer.isoStep')} value={String(layers.isoStep)} onChange={v => setLayer('isoStep', Number(v))}
            options={edit.isoSteps.map(s => ({ value: String(s), label: `${fmtSig(s, 2, lang)} m` }))} />
        )}
        {hasFilled && <Check label={t('bathy.showFilled')} checked={showFilled} onChange={setShowFilled} hint={t('bathy.showFilledHint')} />}
      </Section>

      <Section title={t('bathy.global.title')} icon="sliders" summary={t('bathy.global.summary')}>
        <p className="panel__lead panel__lead--tight">{t('bathy.global.lead')}</p>
        {GLOBAL_OPS.map(kind => {
          const f = GLOBAL_FIELD[kind];
          const r = f.range ? optionRange(f.range, grid) : f;
          return (
            <div className="gop" key={kind}>
              <NumberField label={t(`bathy.global.${kind}`)} unit={f.unit} tip={t(`bathy.global.${kind}Tip`)} min={r.inputMin ?? r.min} max={r.inputMax ?? r.max} step={r.step}
                value={options[f.key]} onChange={v => setOption(f.key, v)}
                hint={kind === 'slope' ? t('bathy.global.slopeNow', { s: fmtSig(slopeNow, 2, lang) }) : undefined} />
              <Button onClick={() => edit.runGlobal(kind)} data-global={kind}>{t('edit.apply')}</Button>
            </div>
          );
        })}
        <Check label={t('bathy.keepCoast')} hint={t('bathy.keepCoastHint')} checked={!!options.keepCoast} onChange={v => setOption('keepCoast', v)} />
      </Section>

      <Section title={t('bathy.history')} icon="history" open={layers.history} onToggle={v => setLayer('history', v)}
        summary={t('bathy.historyCount', { n: hist.pos, m: hist.steps.length })}>
        <ol className="histlist" reversed>
          {[...hist.steps].reverse().map((s, q) => {
            const n = hist.steps.length - q;      // nº de pasos aplicados si se elige este
            return (
              <li key={s.id}>
                <button type="button" className={`histlist__item${n === hist.pos ? ' is-current' : ''}${n > hist.pos ? ' is-undone' : ''}`}
                  aria-current={n === hist.pos ? 'step' : undefined} onClick={() => edit.goTo(n)}>
                  <span>{histLabel(s.label, t)}{s.meta ? ` · ${t(s.label === 'line' ? `bathy.lineMode.${s.meta}` : `bathy.areaAction.${s.meta}`)}` : ''}</span>
                  <small>{t('bathy.draft.cells', { n: fmtInt(s.cells, lang) })}</small>
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" className={`histlist__item${hist.pos === 0 ? ' is-current' : ''}`} onClick={() => edit.goTo(0)}>
              <span>{hist.dropped ? t('bathy.historyOldest', { n: hist.dropped }) : t('bathy.historyStart')}</span>
            </button>
          </li>
        </ol>
        <p className="field__hint">{t('bathy.historyHint')}</p>
      </Section>

      <Section title={t('bathy.keys')} icon="help" summary={t('bathy.keysSummary')}>
        <ul className="keys keys--tools">
          {BATHY_TOOLS.map(tl => <li key={tl.id}><kbd>{tl.key.toUpperCase()}</kbd> {t(`edit.${tl.id}`)}</li>)}
          <li><kbd>C</kbd> {t('edit.diffTitle')}</li>
          <li><kbd>B</kbd> {t('edit.isoTitle')}</li>
          <li><kbd>H</kbd> {t('bathy.history')}</li>
        </ul>
        <ul className="keys">
          <li><kbd>[</kbd> <kbd>]</kbd> {t('bathy.keysRadius')}</li>
          <li><kbd>Alt</kbd> {t('bathy.keysPick')}</li>
          <li><kbd>↵</kbd> {t('bathy.keysConfirm')} · <kbd>Esc</kbd> {t('edit.cancel')} · <kbd>⌫</kbd> {t('bathy.keysPop')}</li>
          <li><kbd>Ctrl</kbd>+<kbd>Z</kbd> {t('edit.undo')} · <kbd>Ctrl</kbd>+<kbd>Y</kbd> / <kbd>Ctrl</kbd>+<kbd>⇧</kbd>+<kbd>Z</kbd> {t('edit.redo')}</li>
          <li>{t('bathy.keysZoom')}</li>
          <li><kbd>←↑↓→</kbd> {t('bathy.keysMove')} · <kbd>↵</kbd> {t('bathy.keysApply')}</li>
        </ul>
      </Section>

      <div className="panel__foot">
        <Button icon="save" onClick={onSaveBathy}>{t('bathy.save')}</Button>
        <Button variant="primary" onClick={onNext}>{t('step.next.sim')}</Button>
      </div>
    </div>
  );
}
