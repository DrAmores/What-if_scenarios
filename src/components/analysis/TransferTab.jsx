import { useEffect, useMemo, useRef, useState } from 'react';
import { useElementSize } from '../../hooks/useElementSize.js';
import { useI18n } from '../../i18n/context.js';
import { Button, Notice, Segmented, SelectField, Tip } from '../ui/controls.jsx';
import { fmtSig, niceTicks } from '../../utils/format.js';
import { niceCeil } from '../../utils/simColors.js';
import { computeTransfer, nearestMark } from './compute.js';
import { useThrottled } from './hooks.js';
import { drawLogXAxis, drawVMark, drawYTitle, exportCanvasPng, exportCsv, makeFreqAxis, setupCanvas, themeInk } from './plot.js';
import { AnEmpty, AnRow, AnSide, HoverTip } from './parts.jsx';
import SegmentPicker from './SegmentPicker.jsx';
import TheoryRuler from './TheoryRuler.jsx';

const M = { l: 58, r: 14, t: 30, b: 30 };
const GAP = 12;

const variance = x => { let m = 0, s = 0; const n = x.length; for (let i = 0; i < n; i++) m += x[i]; m /= n || 1; for (let i = 0; i < n; i++) s += (x[i] - m) ** 2; return s / (n || 1); };

// Entrada y salida por defecto: la salida es la sonda que más oscila (el fondo del
// puerto) y la entrada la que menos (fuera); con una sola sonda, la onda del contorno.
function pickPair(series, signal, tfIn, tfOut) {
  const byId = id => series.find(s => s.id === id);
  let out = byId(tfOut), inp = tfIn === 'signal' ? 'signal' : byId(tfIn);
  if (inp === 'signal' && !signal) inp = null;
  const ranked = series.filter(s => s.eta.length > 8).map(s => ({ s, v: variance(s.eta) })).sort((a, b) => b.v - a.v).map(r => r.s);
  if (!out) out = ranked.find(s => s !== inp) ?? series.find(s => s !== inp) ?? null;
  if (!inp) inp = [...ranked].reverse().find(s => s !== out) ?? (signal ? 'signal' : null);
  if (inp === out) inp = signal ? 'signal' : null;
  return { inp, out };
}

// Pestaña «Transferencia»: ganancia |H(f)|, coherencia y fase entre una entrada (la onda
// incidente o una sonda exterior) y una sonda interior, por Welch. Solo η.
// Recibe la API común de las pestañas de análisis (ver AnalysisDock.jsx).
export default function TransferTab({ series, signal, dt, forcing, theme, shared }) {
  const { t, lang } = useI18n();
  const { opts, setOpt, range, marks } = shared;
  const [box, setBox] = useState(null);
  const size = useElementSize(box);
  const canvasRef = useRef(null);
  const geomRef = useRef(null);
  const [hover, setHover] = useState(null);

  const slow = useThrottled(series, 900), slowSignal = useThrottled(signal, 900);
  const { inp, out } = useMemo(() => pickPair(slow, slowSignal, opts.tfIn, opts.tfOut), [slow, slowSignal, opts.tfIn, opts.tfOut]);
  const usable = shared.broadband || opts.tfAnyway;
  const t1 = range[0], t2 = range[1];
  // la banda ancha es un peine de líneas cada 1/P (P = periodo de repetición): con
  // segmentos más largos que P la entrada tendría huecos entre líneas
  const bb = forcing?.wave_shape === 'broadband' || forcing?.wave_shape === 'chirp';
  const bandLo = bb ? forcing.bb_period_min * 60 : 0, bandHi = bb ? forcing.bb_period_max * 60 : 0;
  const repeat = forcing?.wave_shape === 'broadband' || forcing?.wave_shape === 'chirp' ? (forcing.bb_repeat > 0 ? forcing.bb_repeat : 8 * forcing.bb_period_max) * 60 : Infinity;
  const res = useMemo(() => {
    if (!usable || !inp || !out) return null;
    const input = inp === 'signal' ? { t0: slowSignal.t[0], eta: slowSignal.eta } : { t0: inp.t[0], eta: inp.eta };
    return computeTransfer(input, out, dt, t1, t2, { segments: opts.segments, mode: opts.tfMode, repeat, band: bandHi > bandLo ? [bandLo, bandHi] : null });
  }, [usable, inp, out, slowSignal, dt, t1, t2, opts.segments, opts.tfMode, repeat, bandLo, bandHi]);
  const inName = inp === 'signal' ? t('tf.in.signal') : inp?.name ?? '–';
  const color = out?.color ?? '#56AEC0';

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || size.w < 140 || size.h < 120) return;
    const ctx = setupCanvas(cv, size.w, size.h), ink = themeInk();
    if (!res) { geomRef.current = null; return; }
    const pw = size.w - M.l - M.r, total = size.h - M.t - M.b - 2 * GAP;
    const hG = Math.round(total * 0.5), hC = Math.round(total * 0.2), hP = total - hG - hC;
    const yG = M.t, yC = yG + hG + GAP, yP = yC + hC + GAP;
    // extensión en frecuencia: donde la estimación es fiable (con algo de margen)
    let a = Infinity, b = 0;
    for (let k = 1; k < res.f.length; k++) if (res.mask[k]) { if (res.f[k] < a) a = res.f[k]; if (res.f[k] > b) b = res.f[k]; }
    if (!(b > a)) { a = res.fmin; b = res.fmax; }
    const fLo = Math.max(res.fmin, a / 1.25), fHi = Math.min(res.fmax, b * 1.25);
    const ax = makeFreqAxis(opts.xmode, fLo, fHi, M.l, pw);
    const gTop = Math.max(2, niceCeil((res.gmax || 1) * 1.08));
    const YG = v => yG + (1 - Math.min(v, gTop * 1.05) / gTop) * hG;
    const YC = v => yC + (1 - v) * hC;
    const YP = v => yP + (1 - (v + 180) / 360) * hP;
    geomRef.current = { ax, fLo, fHi, pw };

    const hline = (y, c, dash) => { const yy = Math.round(y) + 0.5; ctx.strokeStyle = c; ctx.setLineDash(dash || []); ctx.beginPath(); ctx.moveTo(M.l, yy); ctx.lineTo(M.l + pw, yy); ctx.stroke(); ctx.setLineDash([]); };
    const ylab = (text, y) => { ctx.fillStyle = ink.ink; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(text, M.l - 8, Math.round(y) + 0.5); };
    ctx.font = `12px ${ink.font}`; ctx.lineWidth = 1;
    // rejillas
    drawLogXAxis(ctx, ax, { x0: M.l, w: pw, y0: yG, h: hG, ink, lang, labels: false });
    drawLogXAxis(ctx, ax, { x0: M.l, w: pw, y0: yC, h: hC, ink, lang, labels: false });
    drawLogXAxis(ctx, ax, { x0: M.l, w: pw, y0: yP, h: hP, ink, lang, title: opts.xmode === 'period' ? t('spec.axisPeriod') : t('spec.axisFreq') });
    ctx.font = `12px ${ink.font}`;
    for (const v of niceTicks(0, gTop, hG > 110 ? 5 : 3)) { hline(YG(v), v === 1 ? ink.zero : ink.grid); ylab(fmtSig(v, 3, lang), YG(v)); }
    if (!niceTicks(0, gTop, hG > 110 ? 5 : 3).includes(1)) hline(YG(1), ink.zero);
    for (const v of [0, 0.5, 1]) { hline(YC(v), ink.grid); ylab(fmtSig(v, 2, lang), YC(v)); }
    for (const v of [-180, -90, 0, 90, 180]) { hline(YP(v), v === 0 ? ink.zero : ink.grid); if (hP > 70 || v % 180 === 0) ylab(`${v}°`, YP(v)); }
    drawYTitle(ctx, t('tf.axisGain'), 12, yG + hG / 2, ink);
    drawYTitle(ctx, 'γ²', 12, yC + hC / 2, ink);
    drawYTitle(ctx, t('tf.axisPhase'), 12, yP + hP / 2, ink);

    const inX = k => res.f[k] >= fLo * 0.98 && res.f[k] <= fHi * 1.02;
    // curva: tramos fiables en firme; lo enmascarado, tenue
    const curve = (y0, h, Yf, arr, { masked, c, w, wrap }) => {
      ctx.save(); ctx.beginPath(); ctx.rect(M.l, y0 - 1, pw, h + 2); ctx.clip();
      ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.beginPath();
      let pen = false, prev = 0;
      for (let k = 1; k < res.f.length; k++) {
        if (!inX(k) || !(arr[k] === arr[k]) || (masked && !res.mask[k])) { pen = false; continue; }
        if (wrap && pen && Math.abs(arr[k] - prev) > 180) pen = false;
        const x = ax.X(res.f[k]), y = Yf(arr[k]);
        if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
        prev = arr[k];
      }
      ctx.stroke(); ctx.restore();
    };
    ctx.globalAlpha = 0.28; curve(yG, hG, YG, res.gain, { c: ink.ink, w: 1 }); ctx.globalAlpha = 1;
    curve(yG, hG, YG, res.gain, { masked: true, c: color, w: 2 });
    ctx.font = `11px ${ink.font}`; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    if (res.K > 1) {
      curve(yC, hC, YC, res.coh, { c: ink.text, w: 1.4 });
      hline(YC(res.cohSig), ink.surge, [4, 3]);
      ctx.fillStyle = ink.surge; ctx.fillText(t('tf.sig95'), M.l + pw - 4, YC(res.cohSig) - 2);
    } else { ctx.fillStyle = ink.faint; ctx.fillText(t('tf.oneSeg'), M.l + pw - 4, yC + hC - 3); }
    // fase: puntos donde es fiable (una línea engañaría en los saltos de ±180°)
    ctx.save(); ctx.beginPath(); ctx.rect(M.l, yP - 2, pw, hP + 4); ctx.clip();
    ctx.fillStyle = color;
    for (let k = 1; k < res.f.length; k++) if (inX(k) && res.mask[k]) { ctx.beginPath(); ctx.arc(ax.X(res.f[k]), YP(res.phase[k]), 1.9, 0, 2 * Math.PI); ctx.fill(); }
    ctx.restore();
    curve(yP, hP, YP, res.phase, { masked: true, c: color, w: 1, wrap: true });

    // marcas teóricas y banda forzada, sobre los tres paneles
    for (const m of marks) if (1 / m.period >= fLo && 1 / m.period <= fHi) drawVMark(ctx, ax.X(1 / m.period), M.t, size.h - M.t - M.b, m.label, ink.text, ink);
    // picos de ganancia
    ctx.font = `11px ${ink.mono}`;
    res.peaks.forEach((p, n) => {
      if (p.f < fLo || p.f > fHi) return;
      const x = ax.X(p.f), y = YG(p.value);
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 3.4, 0, 2 * Math.PI); ctx.fill();
      ctx.strokeStyle = ink.surface; ctx.lineWidth = 1; ctx.stroke();
      if (n > 1) return;
      const label = `×${fmtSig(p.value, 3, lang)} · ${fmtSig(p.period / 60, 3, lang)} min`, w = ctx.measureText(label).width;
      const lx = Math.max(M.l + w / 2 + 2, Math.min(M.l + pw - w / 2 - 2, x));
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.lineWidth = 3; ctx.strokeStyle = ink.surface;
      ctx.strokeText(label, lx, Math.max(yG + 13, y - 7)); ctx.fillStyle = ink.text; ctx.fillText(label, lx, Math.max(yG + 13, y - 7));
    });
  }, [res, size, theme, lang, t, opts.xmode, marks, color]);

  const showAt = f => {
    const g = geomRef.current;
    if (!g || !res || f == null) { setHover(null); return; }
    const ff = Math.max(g.fLo, Math.min(g.fHi, f)), k = Math.max(1, Math.min(res.f.length - 1, Math.round(ff / res.df)));
    setHover({ x: g.ax.X(res.f[k]), f: res.f[k], gain: res.gain[k], coh: res.coh[k], phase: res.phase[k], ok: !!res.mask[k] });
  };
  const onMove = e => {
    const g = geomRef.current;
    if (!g) return;
    const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left;
    if (x < M.l || x > M.l + g.pw) { setHover(null); return; }
    showAt(g.ax.inv(x));
  };
  const onKey = e => {
    const g = geomRef.current;
    if (!g || !res) return;
    if (e.key === 'Escape') { setHover(null); return; }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const cur = hover?.f ?? res.peaks[0]?.f ?? Math.sqrt(g.fLo * g.fHi);
    const dir = (e.key === 'ArrowRight' ? 1 : -1) * (opts.xmode === 'period' ? -1 : 1);
    showAt(cur + dir * res.df * (e.shiftKey ? 5 : 1));
  };

  const toCsv = () => {
    if (!res) return;
    const lines = [
      '# Bay Sandbox — transfer function (Welch cross-spectrum, H1 estimator), eta only',
      `# input: ${inp === 'signal' ? 'incident wave at the forced boundary' : inp.name}; output: ${out.name}; common record ${res.t0.toFixed(1)}–${res.t1.toFixed(1)} s`,
      `# K = ${res.K} segments of ${(res.nperseg * res.dt).toFixed(1)} s (Hann, 50 % overlap), dt = ${res.dt} s, nu = ${res.nu.toFixed(1)}; coherence significant (95 %) above ${res.cohSig.toFixed(3)}`,
      '# phase_deg > 0: output leads the input. reliable = 1 where coherence is significant and the input has energy',
      ...res.peaks.map(p => `# gain peak: x${p.value.toFixed(3)} at ${(p.period / 60).toFixed(3)} min, phase ${p.phase.toFixed(1)} deg, Q = ${p.q ? p.q.Q.toFixed(2) : 'unresolved'}`),
      'f_hz,period_min,gain_H1,gain_amplitude_ratio,coherence2,phase_deg,pxx,pyy,reliable',
    ];
    for (let k = 1; k < res.f.length; k++) {
      lines.push([res.f[k].toExponential(6), (1 / (60 * res.f[k])).toPrecision(6), res.gain[k].toPrecision(5), res.gainA[k].toPrecision(5), res.coh[k].toFixed(4), res.phase[k].toFixed(2), res.Pxx[k].toExponential(4), res.Pyy[k].toExponential(4), res.mask[k]].join(','));
    }
    exportCsv(lines.join('\n') + '\n', 'transfer');
  };

  const probeOpts = series.map(s => ({ value: s.id, label: s.name }));
  return (
    <div className="an">
      <AnSide>
        <SegmentPicker shared={shared} ref0={out ?? series[0]} theme={theme} />
        <div className="an-group">
          <AnRow label={t('tf.input')}>
            <SelectField hideLabel label={t('tf.input')} value={inp === 'signal' ? 'signal' : inp?.id ?? ''} onChange={v => setOpt('tfIn', v)}
              options={[...(signal ? [{ value: 'signal', label: t('tf.in.signal') }] : []), ...probeOpts.filter(o => o.value !== out?.id)]} />
          </AnRow>
          <AnRow label={t('tf.output')}>
            <SelectField hideLabel label={t('tf.output')} value={out?.id ?? ''} onChange={v => setOpt('tfOut', v)} options={probeOpts.filter(o => inp === 'signal' || o.value !== inp?.id)} />
          </AnRow>
          <AnRow label={t('spec.segments')}>
            <Segmented label={t('spec.segments')} size="sm" value={res?.lines ? 'P' : String(opts.segments)}
              onChange={v => { if (v === 'P') setOpt('tfMode', 'auto'); else { setOpt('tfMode', 'welch'); setOpt('segments', Number(v)); } }}
              options={[...[4, 8, 16].map(n => ({ value: String(n), label: String(n) })),
                { value: 'P', label: 'P', disabled: !res?.canLines, title: res?.canLines ? t('tf.segP') : t('tf.segPoff') }]} />
          </AnRow>
          <AnRow label={t('spec.xaxis')}>
            <Segmented label={t('spec.xaxis')} size="sm" value={opts.xmode} onChange={v => setOpt('xmode', v)} options={[
              { value: 'period', label: t('spec.x.period') }, { value: 'freq', label: t('spec.x.freq') }]} />
          </AnRow>
          <p className="an-note">{t('tf.etaOnly')}</p>
        </div>
        <TheoryRuler shared={shared} series={series} />
      </AnSide>

      <div className="an__main">
        <div className="an__bar">
          <span className="an__what"><i style={{ background: color }} />{t('tf.what', { out: out?.name ?? '–', inp: inName })}</span>
          {res && (
            <Tip label={t('an.about')}>
              <p>{res.lines ? t('tf.noteLines', { K: res.K, T: fmtSig(res.nperseg * res.dt / 60, 3, lang) }) : t('tf.note', { K: res.K, T: fmtSig(res.nperseg * res.dt / 60, 3, lang), sig: fmtSig(res.cohSig, 2, lang) })}</p>
              <p>{inp === 'signal' ? t('tf.noteSignal') : t('tf.noteProbe')}</p>
              {!res.lines && <p>{t('tf.noteMemory')}</p>}
            </Tip>
          )}
          <span className="an__grow" />
          <Button size="sm" icon="csv" onClick={toCsv} disabled={!res}>CSV</Button>
          <Button size="sm" icon="image" onClick={() => exportCanvasPng(canvasRef.current, 'transfer', `${t('analysis.transfer.title')} · ${t('tf.what', { out: out?.name ?? '', inp: inName })}`)} disabled={!res}>PNG</Button>
        </div>
        {!shared.broadband && (
          <Notice level="warn" className="an__notice">
            <p>{t('tf.needBroadband')}</p>
            <div className="an__noticebtns">
              {shared.onBroadband && <Button size="sm" variant="primary" onClick={shared.onBroadband}>{t('tf.setBroadband')}</Button>}
              {!opts.tfAnyway && <Button size="sm" variant="ghost" onClick={() => setOpt('tfAnyway', true)}>{t('tf.anyway')}</Button>}
            </div>
          </Notice>
        )}
        <div className="an__plot" ref={setBox} tabIndex={0} role="group" aria-label={t('tf.aria', { out: out?.name ?? '', inp: inName })}
          onPointerMove={onMove} onPointerLeave={() => setHover(null)} onKeyDown={onKey}>
          <canvas ref={canvasRef} className="an__canvas" role="img" aria-label={t('tf.aria', { out: out?.name ?? '', inp: inName })} />
          {!res && usable && <AnEmpty title={!inp || !out ? t('tf.needTwo') : t('an.short')} text={!inp || !out ? t('tf.needTwoHint') : t('tf.shortHint')} />}
          {hover && (
            <>
              <div className="an-cross" style={{ left: hover.x, top: M.t, bottom: M.b }} />
              <HoverTip x={hover.x} y={M.t + 4} flip={hover.x > size.w * 0.6}>
                <b>T = {fmtSig(1 / (60 * hover.f), 3, lang)} min</b>
                <span>|H| = {fmtSig(hover.gain, 3, lang)} · γ² = {fmtSig(hover.coh, 2, lang)} · φ = {fmtSig(hover.phase, 3, lang)}°</span>
                {!hover.ok && <span>{t('tf.unreliable')}</span>}
              </HoverTip>
            </>
          )}
        </div>
        {res && (
          <div className="an__foot">
            {res.peaks.length > 0 ? (
              <ul className="an-results" aria-label={t('tf.peaks')}>
                {res.peaks.slice(0, 2).map(pk => {
                  const near = nearestMark(pk.period, marks);
                  return (
                    <li key={pk.k} className="an-result" title={t('tf.peakQTitle')}>
                      <b>{t('tf.peak', { g: fmtSig(pk.value, 3, lang), T: fmtSig(pk.period / 60, 3, lang) })}</b>
                      <span>{t('tf.peakPhase', { ph: fmtSig(pk.phase, 3, lang), coh: fmtSig(pk.coh, 2, lang) })}</span>
                      <span>{pk.q ? t('tf.peakQ', { Q: fmtSig(pk.q.Q, 2, lang) }) : t('tf.peakQno')}</span>
                      {near && <span className="an-peak__th">{fmtSig(near.ratio, 3, lang)} × {near.label}</span>}
                      {pk.q && pk.q.width < 2 * res.resolution && <span className="is-warn">{t('tf.noteUnresolved')}</span>}
                    </li>
                  );
                })}
              </ul>
            ) : <p className="an-note"><b>{t('tf.noPeak')}</b></p>}
            {!res.lines && Number.isFinite(repeat) && (
              <p className="an-note">{t('tf.needRepeat', { P: fmtSig(repeat / 60, 3, lang), need: fmtSig(1.25 * repeat / 60, 3, lang), have: fmtSig((res.t1 - res.t0) / 60, 3, lang) })}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
