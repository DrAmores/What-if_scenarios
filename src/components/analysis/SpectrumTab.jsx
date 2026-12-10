import { useEffect, useMemo, useRef, useState } from 'react';
import { useElementSize } from '../../hooks/useElementSize.js';
import { useI18n } from '../../i18n/context.js';
import { Button, IconButton, Segmented, SelectField, Tip } from '../ui/controls.jsx';
import { fmtSig, pickUnit } from '../../utils/format.js';
import { VAR, computeSpectrum, nearestMark } from './compute.js';
import { useThrottled } from './hooks.js';
import { drawLogXAxis, drawVMark, drawYTitle, exportCanvasPng, exportCsv, fmtExp, makeFreqAxis, pow10Label, setupCanvas, themeInk } from './plot.js';
import { AnEmpty, AnRow, AnSide, HoverTip, ProbeToggles } from './parts.jsx';
import SegmentPicker from './SegmentPicker.jsx';
import TheoryRuler from './TheoryRuler.jsx';

const M = { l: 58, r: 14, t: 30, b: 30 };

// Marca del forzamiento: periodo de la senoide o banda del forzamiento de banda ancha.
function forcingMark(forcing) {
  if (!forcing || !(forcing.wave_amplitude > 0)) return null;
  if (!['bnd_north', 'bnd_south', 'bnd_west', 'bnd_east'].some(k => forcing[k] === 'forced')) return null;
  if (forcing.wave_shape === 'sine' || !forcing.wave_shape) return { period: forcing.wave_period * 60 };
  return { band: [forcing.bb_period_min * 60, forcing.bb_period_max * 60] };
}

// Pestaña «Espectro»: densidad espectral de potencia de las sondas elegidas, por
// periodograma o por Welch, con marcas teóricas y lectura de picos.
// Recibe la API común de las pestañas de análisis (ver AnalysisDock.jsx).
export default function SpectrumTab({ series, dt, variable, forcing, theme, shared }) {
  const { t, lang } = useI18n();
  const { opts, setOpt, range, marks } = shared;
  const def = VAR[variable] ?? VAR.eta;
  const [box, setBox] = useState(null);
  const size = useElementSize(box);
  const canvasRef = useRef(null);
  const geomRef = useRef(null);
  const [hover, setHover] = useState(null);         // { x, f, rows } bajo el cursor

  const slow = useThrottled(series, 700);
  const t1 = range[0], t2 = range[1];
  const results = useMemo(() => slow.filter(s => !opts.hidden[s.id]).map(s => {
    const r = computeSpectrum(s, variable, dt, t1, t2, { method: opts.method, window: opts.window, detrend: opts.detrend, segments: opts.segments });
    return r ? { id: s.id, name: s.name, color: s.color, ...r } : null;
  }).filter(Boolean), [slow, variable, dt, t1, t2, opts.method, opts.window, opts.detrend, opts.segments, opts.hidden]);

  const fmark = useMemo(() => forcingMark(forcing), [forcing]);
  const unit2 = `${def.base === 'm' ? 'm' : '(m/s)'}²/Hz`;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || size.w < 120 || size.h < 90) return;
    const ctx = setupCanvas(cv, size.w, size.h), ink = themeInk();
    const pw = size.w - M.l - M.r, ph = size.h - M.t - M.b;
    if (!results.length) { geomRef.current = null; return; }

    // extensión: del periodo más corto con energía apreciable a la duración del tramo
    let vmax = 0, dur = 0, dtMin = Infinity;
    for (const r of results) { dur = Math.max(dur, r.span); dtMin = Math.min(dtMin, r.dt); for (let k = 1; k < r.psd.length; k++) if (r.psd[k] > vmax) vmax = r.psd[k]; }
    if (!(vmax > 0)) { geomRef.current = null; return; }
    let fTop = 0;
    for (const r of results) for (let k = r.psd.length - 1; k > 0; k--) if (r.psd[k] > vmax * 1e-6) { if (r.f[k] > fTop) fTop = r.f[k]; break; }
    const fLo = 1 / dur, fHi = Math.min(0.5 / dtMin, Math.max(fTop * 1.5, 8 * fLo));
    let vmin = vmax;
    for (const r of results) for (let k = 1; k < r.psd.length && r.f[k] <= fHi; k++) if (r.f[k] >= fLo && r.psd[k] > 0 && r.psd[k] < vmin) vmin = r.psd[k];
    const e1 = Math.ceil(Math.log10(vmax * 1.6)), e0 = Math.max(Math.floor(Math.log10(vmin)), e1 - 8);
    const ax = makeFreqAxis(opts.xmode, fLo, fHi, M.l, pw);
    const Y = v => M.t + (1 - (Math.log10(Math.max(v, 1e-300)) - e0) / (e1 - e0)) * ph;
    geomRef.current = { ax, fLo, fHi, pw, ph };

    // zona poco fiable: periodos mayores que un tercio del tramo
    const xa = ax.X(fLo), xb = ax.X(Math.min(fHi, 3 / dur));
    ctx.fillStyle = ink.grid; ctx.fillRect(Math.min(xa, xb), M.t, Math.abs(xb - xa), ph);

    // ejes
    ctx.font = `12px ${ink.font}`; ctx.lineWidth = 1; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    const stride = Math.max(1, Math.ceil((e1 - e0) / Math.max(2, Math.floor(ph / 26))));
    for (let e = e0; e <= e1; e++) {
      const y = Math.round(Y(Math.pow(10, e))) + 0.5;
      ctx.strokeStyle = ink.grid; ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(M.l + pw, y); ctx.stroke();
      if ((e - e0) % stride === 0) { ctx.fillStyle = ink.ink; ctx.fillText(pow10Label(e), M.l - 8, y); }
    }
    drawLogXAxis(ctx, ax, { x0: M.l, w: pw, y0: M.t, h: ph, ink, lang, title: opts.xmode === 'period' ? t('spec.axisPeriod') : t('spec.axisFreq') });
    drawYTitle(ctx, `PSD (${unit2})`, 12, M.t + ph / 2, ink);

    ctx.save(); ctx.beginPath(); ctx.rect(M.l, M.t, pw, ph); ctx.clip();
    // banda de confianza (solo tiene sentido con varios segmentos)
    if (opts.ci && opts.method === 'welch') {
      for (const r of results) {
        ctx.fillStyle = r.color; ctx.globalAlpha = 0.16; ctx.beginPath();
        let started = false;
        for (let k = 1; k < r.f.length && r.f[k] <= fHi * 1.05; k++) { if (r.f[k] < fLo * 0.95) continue; const x = ax.X(r.f[k]), y = Y(r.psd[k] * r.ciHi); if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; } }
        for (let k = Math.min(r.f.length - 1, Math.ceil(fHi * 1.05 / r.df)); k >= 1; k--) { if (r.f[k] < fLo * 0.95) break; ctx.lineTo(ax.X(r.f[k]), Y(r.psd[k] * r.ciLo)); }
        ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
      }
    }
    for (const r of results) {
      ctx.strokeStyle = r.color; ctx.lineWidth = 1.7; ctx.lineJoin = 'round'; ctx.beginPath();
      let started = false;
      for (let k = 1; k < r.f.length && r.f[k] <= fHi * 1.05; k++) {
        if (r.f[k] < fLo * 0.95) continue;
        const x = ax.X(r.f[k]), y = Y(r.psd[k]);
        if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
      }
      ctx.stroke();
    }
    ctx.restore();

    // marcas: banda o periodo del forzamiento y periodos teóricos de la regla
    const inX = f => f >= fLo && f <= fHi;
    if (fmark?.band) {
      const a = ax.X(Math.max(fLo, Math.min(fHi, 1 / fmark.band[1]))), b = ax.X(Math.max(fLo, Math.min(fHi, 1 / fmark.band[0])));
      ctx.fillStyle = ink.surge; ctx.fillRect(Math.min(a, b), M.t - 3, Math.abs(b - a), 3);
      ctx.font = `600 11px ${ink.font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(t('spec.band'), (a + b) / 2, M.t - 17);
    } else if (fmark && inX(1 / fmark.period)) drawVMark(ctx, ax.X(1 / fmark.period), M.t, ph, 'F', ink.surge, ink, { row: 1, dash: [2, 3] });
    for (const m of marks) if (inX(1 / m.period)) drawVMark(ctx, ax.X(1 / m.period), M.t, ph, m.label, ink.text, ink);

    // picos etiquetados (sin pisarse)
    const taken = [];
    ctx.font = `11px ${ink.mono}`; ctx.textBaseline = 'bottom';
    for (const r of results) for (const p of r.peaks.slice(0, 3)) {
      if (!inX(p.f)) continue;
      const x = ax.X(p.f), y = Y(p.value);
      ctx.fillStyle = r.color; ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 2 * Math.PI); ctx.fill();
      ctx.strokeStyle = ink.surface; ctx.lineWidth = 1; ctx.stroke();
      const label = `${fmtSig(p.period / 60, 3, lang)} min`, w = ctx.measureText(label).width;
      const lx = Math.max(M.l + w / 2 + 2, Math.min(M.l + pw - w / 2 - 2, x)), ly = Math.max(M.t + 13, y - 7);
      if (taken.some(b => Math.abs(b.x - lx) < (b.w + w) / 2 + 4 && Math.abs(b.y - ly) < 13)) continue;
      taken.push({ x: lx, y: ly, w });
      ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = ink.surface; ctx.strokeText(label, lx, ly);
      ctx.fillStyle = ink.text; ctx.fillText(label, lx, ly);
    }

    // resolución real (ancho de banda de la ventana) e intervalo de confianza de referencia
    const r0 = results[0], fc = r0.peaks[0]?.f ?? Math.sqrt(fLo * fHi);
    const rx1 = ax.X(Math.max(fLo, fc - r0.resolution / 2)), rx2 = ax.X(Math.min(fHi, fc + r0.resolution / 2)), ry = M.t + ph - 9;
    ctx.strokeStyle = ink.ink; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(rx1, ry - 4); ctx.lineTo(rx1, ry + 4); ctx.moveTo(rx1, ry); ctx.lineTo(rx2, ry); ctx.moveTo(rx2, ry - 4); ctx.lineTo(rx2, ry + 4); ctx.stroke();
    ctx.font = `11px ${ink.font}`; ctx.fillStyle = ink.ink; ctx.textBaseline = 'middle';
    const right = Math.max(rx1, rx2) + 6 + ctx.measureText('Δf').width < M.l + pw;
    ctx.textAlign = right ? 'left' : 'right'; ctx.fillText('Δf', right ? Math.max(rx1, rx2) + 6 : Math.min(rx1, rx2) - 6, ry);
    if (opts.ci) {
      const cx = M.l + pw - 14, yc = M.t + 26, k = ph / (e1 - e0);
      const up = Math.min(22, Math.log10(r0.ciHi) * k), dn = Math.min(22, -Math.log10(r0.ciLo) * k);
      ctx.strokeStyle = ink.ink; ctx.lineWidth = 1.5; ctx.beginPath();
      ctx.moveTo(cx, yc - up); ctx.lineTo(cx, yc + dn); ctx.moveTo(cx - 4, yc - up); ctx.lineTo(cx + 4, yc - up); ctx.moveTo(cx - 4, yc + dn); ctx.lineTo(cx + 4, yc + dn); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, yc, 2.2, 0, 2 * Math.PI); ctx.fillStyle = ink.ink; ctx.fill();
      ctx.textAlign = 'right'; ctx.fillText(t('spec.ci95'), cx - 9, yc);
    }
  }, [results, size, theme, lang, t, opts.xmode, opts.ci, opts.method, marks, fmark, unit2]);

  // ── lectura con cursor (ratón, teclado o clic en un pico) ──────────────────
  const showAt = f => {
    const g = geomRef.current;
    if (!g || f == null || !results.length) { setHover(null); return; }
    const ff = Math.max(g.fLo, Math.min(g.fHi, f));
    setHover({ x: g.ax.X(ff), f: ff, rows: results.map(r => {
      const k = Math.max(1, Math.min(r.psd.length - 1, Math.round(ff / r.df)));
      return { name: r.name, color: r.color, v: r.psd[k] };
    }) });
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
    if (!g) return;
    if (e.key === 'Escape') { setHover(null); return; }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const cur = hover?.f ?? results[0]?.peaks[0]?.f ?? Math.sqrt(g.fLo * g.fHi);
    const dir = (e.key === 'ArrowRight' ? 1 : -1) * (opts.xmode === 'period' ? -1 : 1);
    showAt(cur * Math.pow(e.shiftKey ? 1.1 : 1.02, dir));
  };

  const toCsv = () => {
    const lines = [
      '# Bay Sandbox — power spectral density',
      `# variable: ${variable}; unit: ${unit2}; segment: ${t1.toFixed(1)}–${t2.toFixed(1)} s`,
      `# method: ${opts.method}${opts.method === 'welch' ? ` (K = ${results[0]?.K} segments, 50 % overlap)` : ' (zero padding x4)'}; window: ${opts.window}; detrend: ${opts.detrend}`,
      ...results.map(r => `# ${r.name}: ${r.n} samples, dt = ${r.dt} s, nu = ${r.nu.toFixed(1)}, resolution = ${r.resolution.toExponential(3)} Hz; peaks (min): ${r.peaks.map(p => (p.period / 60).toFixed(3)).join(' ') || 'none'}`),
      ...marks.map(m => `# theory ${m.label}: ${(m.period / 60).toFixed(3)} min (L = ${shared.rulerEff.L.toFixed(1)} m, h = ${shared.rulerEff.h.toFixed(2)} m)`),
      'probe,f_hz,period_min,psd,ci95_low,ci95_high',
    ];
    for (const r of results) for (let k = 1; k < r.f.length; k++) {
      lines.push([`"${r.name.replace(/"/g, '')}"`, r.f[k].toExponential(6), (1 / (60 * r.f[k])).toPrecision(6), r.psd[k].toExponential(5), (r.psd[k] * r.ciLo).toExponential(5), (r.psd[k] * r.ciHi).toExponential(5)].join(','));
    }
    exportCsv(lines.join('\n') + '\n', 'spectrum');
  };

  const r0 = results[0];
  // los picos más energéticos primero (suele ser el modo fundamental de la sonda interior)
  const peakRows = results.flatMap(r => r.peaks.slice(0, 3).map(p => ({ ...p, probe: r.name, color: r.color, key: `${r.id}-${p.k}` }))).sort((a, b) => b.value - a.value);
  return (
    <div className="an">
      <AnSide>
        <SegmentPicker shared={shared} ref0={series.find(s => !opts.hidden[s.id]) ?? series[0]} theme={theme} />
        <div className="an-group">
          <AnRow label={t('spec.method')}>
            <Segmented label={t('spec.method')} size="sm" value={opts.method} onChange={v => setOpt('method', v)} options={[
              { value: 'periodogram', label: t('spec.periodogram') }, { value: 'welch', label: 'Welch' }]} />
          </AnRow>
          {opts.method === 'welch' && (
            <AnRow label={t('spec.segments')}>
              <Segmented label={t('spec.segments')} size="sm" value={String(opts.segments)} onChange={v => setOpt('segments', Number(v))}
                options={[4, 8, 16].map(n => ({ value: String(n), label: String(n) }))} />
            </AnRow>
          )}
          <AnRow label={t('spec.window')}>
            <SelectField hideLabel label={t('spec.window')} value={opts.window} onChange={v => setOpt('window', v)} options={[
              { value: 'hann', label: 'Hann' }, { value: 'hamming', label: 'Hamming' }, { value: 'boxcar', label: t('spec.win.boxcar') }]} />
          </AnRow>
          <AnRow label={t('spec.detrend')}>
            <SelectField hideLabel label={t('spec.detrend')} value={opts.detrend} onChange={v => setOpt('detrend', v)} options={[
              { value: 'linear', label: t('spec.det.linear') }, { value: 'mean', label: t('spec.det.mean') }, { value: 'none', label: t('spec.det.none') }]} />
          </AnRow>
          <AnRow label={t('spec.xaxis')}>
            <Segmented label={t('spec.xaxis')} size="sm" value={opts.xmode} onChange={v => setOpt('xmode', v)} options={[
              { value: 'period', label: t('spec.x.period') }, { value: 'freq', label: t('spec.x.freq') }]} />
          </AnRow>
          <label className="an-check"><input type="checkbox" checked={opts.ci} onChange={e => setOpt('ci', e.target.checked)} /><span>{t('spec.ciShow')}</span></label>
        </div>
        <TheoryRuler shared={shared} series={series} />
      </AnSide>

      <div className="an__main">
        <div className="an__bar">
          <ProbeToggles series={series} hidden={opts.hidden} label={t('spec.probes')}
            onToggle={id => setOpt('hidden', { ...opts.hidden, [id]: !opts.hidden[id] })} />
          {r0 && (
            <Tip label={t('an.about')}>
              <p>{opts.method === 'welch'
                ? t('spec.noteWelch', { K: r0.K, nu: fmtSig(r0.nu, 3, lang), T: fmtSig(r0.nperseg * r0.dt / 60, 3, lang) })
                : t('spec.notePgram', { n: r0.n, dt: fmtSig(r0.dt, 3, lang) })}</p>
              <p>{t('spec.noteRes', { T: fmtSig(r0.span / 180, 3, lang) })}</p>
              {opts.ci && !shared.broadband && <p>{t('spec.noteCi')}</p>}
            </Tip>
          )}
          <span className="an__grow" />
          <Button size="sm" icon="csv" onClick={toCsv} disabled={!results.length}>CSV</Button>
          <Button size="sm" icon="image" onClick={() => exportCanvasPng(canvasRef.current, 'spectrum', `${t('analysis.spectrum.title')} · ${def.sym} · ${results.map(r => r.name).join(', ')}`)} disabled={!results.length}>PNG</Button>
        </div>
        <div className="an__plot" ref={setBox} tabIndex={0} role="group" aria-label={t('spec.aria', { n: results.length, v: def.sym })}
          onPointerMove={onMove} onPointerLeave={() => setHover(null)} onKeyDown={onKey}>
          <canvas ref={canvasRef} className="an__canvas" role="img" aria-label={t('spec.aria', { n: results.length, v: def.sym })} />
          {!results.length && <AnEmpty title={t('an.short')} text={t('an.shortHint')} />}
          {hover && (
            <>
              <div className="an-cross" style={{ left: hover.x, top: M.t, bottom: M.b }} />
              <HoverTip x={hover.x} y={M.t + 4} flip={hover.x > size.w * 0.6}>
                <b>T = {fmtSig(1 / (60 * hover.f), 3, lang)} min · f = {fmtSig(60 * hover.f, 3, lang)} {t('spec.cpm')}</b>
                {hover.rows.map((r, i) => <span key={i}><i style={{ background: r.color }} />{r.name}: {fmtExp(r.v, lang)} {unit2}</span>)}
              </HoverTip>
            </>
          )}
        </div>
        <div className="an__foot">
          {peakRows.length > 0 && (
            <ul className="an-peaks" aria-label={t('spec.peaks')}>
              {peakRows.map(p => {
                const au = p.amp > 0 ? pickUnit(p.amp, def.base) : null, near = nearestMark(p.period, marks);
                return (
                  <li key={p.key}>
                    <button type="button" className="an-peak" onClick={() => showAt(p.f)} title={t('spec.peakTitle')}>
                      <i style={{ background: p.color }} /><span className="an-peak__probe">{p.probe}</span>
                      <b>{fmtSig(p.period / 60, 3, lang)} min</b>
                      {au && <span>A ≈ {fmtSig(p.amp * au.k, 2, lang)} {au.unit}</span>}
                      {near && <span className="an-peak__th">{fmtSig(near.ratio, 3, lang)} × {near.label}</span>}
                    </button>
                    {shared.onModal && variable === 'eta' && (
                      <IconButton icon="layers" size="sm" label={t('spec.showMode', { T: fmtSig(p.period / 60, 3, lang) })} onClick={() => shared.onModal(p.period)} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {r0 && opts.window !== 'boxcar' && shared.segment.mode === 'all' && shared.tEnd != null && <p className="an-note"><b>{t('spec.noteTransient')}</b></p>}
        </div>
      </div>
    </div>
  );
}
