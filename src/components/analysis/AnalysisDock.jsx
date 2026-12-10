import { useId, useMemo, useState } from 'react';
import Tabs from '../ui/Tabs.jsx';
import { Button, Segmented } from '../ui/controls.jsx';
import { useI18n } from '../../i18n/context.js';
import { forcingEnd, rulerBetween } from '../../analysis/index.js';
import { theoryMarks } from './compute.js';
import SeriesTab from './SeriesTab.jsx';
import SpectrumTab from './SpectrumTab.jsx';
import WaveletTab from './WaveletTab.jsx';
import TransferTab from './TransferTab.jsx';

// Panel inferior «Análisis», acoplado bajo el mapa y plegable.
//
// API COMÚN DE LAS PESTAÑAS (lo que recibe cada componente de pestaña):
//   series   Array de sondas con su registro completo, COPIADO (se puede conservar):
//            { id, name, color, i, j,
//              t:   Float64Array  instantes en segundos simulados (t[q] = t0 + (start+q)·dt),
//              eta: Float32Array  elevación (m),
//              u, v: Float32Array velocidad en el centro de la celda (m/s; u hacia el E, v hacia el S) }
//            Todas comparten `dt`; una sonda añadida en marcha empieza más tarde (t[0] > 0).
//   signal   { t: Float64Array, eta: Float32Array } | null — onda incidente en la esquina
//            de referencia del contorno forzado (la «entrada» de la función de transferencia).
//   dt       segundos entre muestras (uniforme). OJO: si el registro supera 131 072
//            muestras el worker lo diezma ×2 y `dt` se duplica; las series llegan ya coherentes.
//   variable 'eta' | 'u' | 'v' | 'speed' — la elegida en la cabecera del panel.
//   forcing  forzamiento actual (wave_period en min, wave_amplitude en m, wave_shape…).
//   info     { dt, cRef, hRef, wavelength, … } del solver (puede ser null).
//   theme    'light' | 'dark'.
//   shared   estado común de las pestañas de análisis espectral (vive aquí para que no se
//            pierda al cambiar de pestaña):
//            { range: [t1, t2] tramo de análisis ya resuelto (s) · segment, setSegment ·
//              tmin, tmax del registro · tEnd fin del forzamiento (s | null) ·
//              ruler, setRuler («regla» L, h) · rulerEff { L, h } · marks [{ label, period }] ·
//              opts, setOpt(clave, valor) opciones de cálculo y de vista ·
//              grid, bathy · onBroadband(), onModal(periodo) acciones opcionales de App }
// Las series se refrescan como mucho dos veces por segundo (App.jsx, buildSeries).
const TAB_COMPONENTS = { series: SeriesTab, spectrum: SpectrumTab, wavelet: WaveletTab, transfer: TransferTab };

const isBroadband = f => !!f && (f.wave_shape === 'broadband' || f.wave_shape === 'chirp') && f.wave_amplitude > 0;

export default function AnalysisDock({
  open, onToggle, tab, onTab, variable, onVariable, onCsv, onAddProbe,
  series, signal, dt, forcing, info, theme,
  grid, bathy, meanDepth, onBroadband, onModal, modal,
}) {
  const { t } = useI18n();
  const idBase = useId();
  const Body = TAB_COMPONENTS[tab] ?? SeriesTab;
  const tabs = [
    { value: 'series', label: t('analysis.series'), icon: 'chart' },
    { value: 'spectrum', label: t('analysis.spectrum') },
    { value: 'wavelet', label: t('analysis.wavelet') },
    { value: 'transfer', label: t('analysis.transfer') },
  ];

  // ── estado común de las pestañas de análisis ───────────────────────────────
  const [segment, setSegment] = useState({ mode: 'all', t1: 0, t2: 0 });
  const [ruler, setRuler] = useState({ kind: 'quarter', src: 'probes', L: 0, h: 0, a: null, b: null });
  const [opts, setOpts] = useState(() => ({
    method: isBroadband(forcing) ? 'welch' : 'periodogram', window: 'hann', detrend: 'linear', segments: 8,
    xmode: 'period', ci: true, hidden: {}, wprobe: null, ridge: true, tfIn: 'auto', tfOut: 'auto', tfMode: 'auto', tfAnyway: false,
  }));
  const setOpt = (key, value) => setOpts(o => ({ ...o, [key]: value }));

  const shared = useMemo(() => {
    let tmin = Infinity, tmax = 0;
    for (const s of series) { const n = s.t.length; if (n) { tmin = Math.min(tmin, s.t[0]); tmax = Math.max(tmax, s.t[n - 1]); } }
    if (!(tmin < tmax)) { tmin = 0; tmax = Math.max(tmax, 0); }
    const tEnd = signal ? forcingEnd(signal.t, signal.eta) : null;
    let range = [tmin, tmax];
    if (segment.mode === 'free' && tEnd != null && tEnd < tmax) range = [tEnd, tmax];
    else if (segment.mode === 'custom' && segment.t2 > segment.t1) range = [Math.max(tmin, segment.t1), Math.min(tmax, segment.t2)];
    if (!(range[1] > range[0])) range = [tmin, tmax];
    // regla: L y h escritos a mano o medidos entre dos sondas sobre la batimetría
    const pa = series.find(s => s.id === ruler.a) ?? series[0], pb = series.find(s => s.id === ruler.b) ?? series.find(s => s !== pa);
    let rulerEff = { L: ruler.L, h: ruler.h > 0 ? ruler.h : meanDepth || 0, a: pa?.id ?? null, b: pb?.id ?? null, measured: null };
    if (pa && pb && grid && bathy) {
      const m = rulerBetween(pa.i, pa.j, pb.i, pb.j, grid, bathy);
      rulerEff.measured = m;
      if (ruler.src === 'probes' && m.L > 0 && m.hEff > 0) rulerEff = { ...rulerEff, L: m.L, h: m.hEff };
    }
    const marks = theoryMarks({ kind: ruler.kind, L: rulerEff.L, h: rulerEff.h });
    return { segment, range, tmin, tmax, tEnd, ruler, rulerEff, marks, opts, grid, bathy, broadband: isBroadband(forcing), modal };
  }, [series, signal, segment, ruler, opts, grid, bathy, meanDepth, forcing, modal]);
  const sharedFull = { ...shared, setSegment, setRuler, setOpt, onBroadband, onModal };

  const analytic = tab !== 'series';
  return (
    <section className={`dock${open ? ' is-open' : ''}${open && analytic ? ' dock--tall' : ''}`} aria-label={t('analysis.title')}>
      <header className="dock__head">
        <button type="button" className="dock__toggle" aria-expanded={open} title={open ? t('analysis.collapse') : t('analysis.expand')} onClick={() => onToggle(!open)}>
          <span className="dock__chev" aria-hidden="true" />
          <span className="dock__title">{t('analysis.title')}</span>
          <span className="dock__count">{t('analysis.count', { n: series.length })}</span>
        </button>
        {open && <Tabs label={t('analysis.title')} tabs={tabs} value={tab} onChange={onTab} idBase={idBase} className="dock__tabs" />}
        <span className="dock__grow" />
        {open && (
          <>
            {tab !== 'transfer' && (
              <Segmented label={t('series.variable')} size="sm" value={variable} onChange={onVariable} options={[
                { value: 'eta', label: 'η' }, { value: 'u', label: 'u' }, { value: 'v', label: 'v' }, { value: 'speed', label: '|U|' },
              ]} />
            )}
            {tab === 'series' && <Button size="sm" icon="csv" onClick={onCsv} disabled={!series.length}>CSV</Button>}
          </>
        )}
      </header>
      {open && (
        <div className="dock__body" role="tabpanel" id={`${idBase}-panel-${tab}`} aria-labelledby={`${idBase}-tab-${tab}`}>
          {series.length === 0 ? (
            <div className="soon">
              <div>
                <p className="soon__title">{t('analysis.noProbes')}</p>
                <p className="soon__text">{t('analysis.noProbesHint')}</p>
                <Button icon="probe" variant="primary" onClick={onAddProbe}>{t('analysis.addProbe')}</Button>
              </div>
            </div>
          ) : (
            <>
              {tab === 'series' && (
                <ul className="dock__legend">
                  {series.map(s => <li key={s.id}><i style={{ background: s.color }} />{s.name}</li>)}
                  {signal && variable === 'eta' && <li className="is-signal"><i />{t('series.signal')}</li>}
                </ul>
              )}
              <Body series={series} signal={signal} dt={dt} variable={variable} forcing={forcing} info={info} theme={theme} shared={sharedFull} />
            </>
          )}
        </div>
      )}
    </section>
  );
}
