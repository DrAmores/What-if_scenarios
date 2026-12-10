import { useI18n } from '../../i18n/context.js';
import { NumberInput, SelectField, Tip } from '../ui/controls.jsx';
import { fmtSig } from '../../utils/format.js';

// «Regla» de periodos teóricos: el estudiante da la longitud L y la profundidad h de la
// cuenca y elige si está cerrada (Merian) o abierta por un extremo (cuarto de onda). L y
// h pueden medirse entre dos sondas: la distancia en línea recta y la profundidad
// uniforme que da el mismo tiempo de viaje sobre la batimetría real.
export default function TheoryRuler({ shared, series }) {
  const { t, lang } = useI18n();
  const { ruler, setRuler, rulerEff, marks } = shared;
  const canMeasure = series.length >= 2 && !!rulerEff.measured;
  const manual = patch => setRuler(r => ({ ...r, src: 'manual', L: rulerEff.L, h: rulerEff.h, ...patch }));
  const probeOpts = series.map(s => ({ value: s.id, label: s.name }));
  return (
    <div className="an-ruler">
      <div className="an-seg__head">
        <span className="an-label">{t('an.ruler')}</span>
        <Tip>{t('an.rulerTip')}</Tip>
      </div>
      <SelectField hideLabel label={t('an.ruler.kind')} value={ruler.kind} onChange={kind => setRuler(r => ({ ...r, kind }))} options={[
        { value: 'quarter', label: t('an.ruler.quarter') },
        { value: 'merian', label: t('an.ruler.merian') },
        { value: 'off', label: t('an.ruler.off') },
      ]} />
      {ruler.kind !== 'off' && (
        <>
          <div className="an-ruler__fields">
            <label><span>L</span>
              <NumberInput value={Number((rulerEff.L || 0).toFixed(0))} min={0} max={1e6} step={50} label={t('an.ruler.L')} className="input--compact" onChange={L => manual({ L })} />
              <span className="an-unit">m</span></label>
            <label><span>h</span>
              <NumberInput value={Number((rulerEff.h || 0).toFixed(2))} min={0.05} max={11000} step={0.5} label={t('an.ruler.h')} className="input--compact" onChange={h => manual({ h })} />
              <span className="an-unit">m</span></label>
          </div>
          {canMeasure && (
            <div className="an-ruler__probes">
              <label className="an-check">
                <input type="checkbox" checked={ruler.src === 'probes'}
                  onChange={e => setRuler(r => (e.target.checked ? { ...r, src: 'probes' } : { ...r, src: 'manual', L: rulerEff.L, h: rulerEff.h }))} />
                <span>{t('an.ruler.fromProbes')}</span>
              </label>
              {ruler.src === 'probes' && (
                <div className="an-ruler__pair">
                  <SelectField hideLabel label={t('an.ruler.probeA')} value={rulerEff.a ?? ''} onChange={a => setRuler(r => ({ ...r, a }))} options={probeOpts} />
                  <span aria-hidden="true">→</span>
                  <SelectField hideLabel label={t('an.ruler.probeB')} value={rulerEff.b ?? ''} onChange={b => setRuler(r => ({ ...r, b }))} options={probeOpts} />
                </div>
              )}
              {ruler.src === 'probes' && rulerEff.measured.land > 0.02 && <p className="an-note is-warn">{t('an.ruler.land', { pct: Math.round(rulerEff.measured.land * 100) })}</p>}
            </div>
          )}
          {marks.length > 0 ? (
            <p className="an-ruler__out">
              {marks.map(m => <span key={m.label}><b>{m.label}</b> {fmtSig(m.period / 60, 3, lang)} min</span>)}
            </p>
          ) : <p className="an-note">{t('an.ruler.empty')}</p>}
          <p className="an-note">{ruler.kind === 'merian' ? 'Tₙ = 2L / (n·√(g·h))' : 'Tₙ = 4L / ((2n − 1)·√(g·h))'}</p>
        </>
      )}
    </div>
  );
}
