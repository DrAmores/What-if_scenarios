import { useEffect, useMemo, useRef, useState } from 'react';
import { useElementSize } from '../../hooks/useElementSize.js';
import { useI18n } from '../../i18n/context.js';
import { Button, SelectField, Tip } from '../ui/controls.jsx';
import { fmtSig, niceTicks, pickUnit } from '../../utils/format.js';
import { VIRIDIS_STOPS, makeLut, niceCeil } from '../../utils/simColors.js';
import { VAR, computeWavelet } from './compute.js';
import { useThrottled } from './hooks.js';
import { drawYTitle, exportCanvasPng, exportCsv, logTicks, setupCanvas, themeInk, tickLabel } from './plot.js';
import { AnEmpty, AnRow, AnSide, HoverTip } from './parts.jsx';
import SegmentPicker from './SegmentPicker.jsx';
import TheoryRuler from './TheoryRuler.jsx';

const M = { l: 58, r: 14, t: 30, b: 30 };
const GLOBAL_W = 96, GAP = 12;
// viridis: secuencial, de luminosidad monótona y apta para daltónicos; sobre ella el
// cono de influencia se vela con el color de fondo del tema y la cresta va en blanco con
// borde oscuro, así que se lee igual en claro que en oscuro.
const LUT = makeLut(VIRIDIS_STOPS);

// Pestaña «Ondícula»: escalograma de Morlet de una sonda (amplitud frente a tiempo y
// periodo), con cono de influencia, cresta y espectro global.
// Recibe la API común de las pestañas de análisis (ver AnalysisDock.jsx).
export default function WaveletTab({ series, dt, variable, theme, shared }) {
  const { t, lang } = useI18n();
  const { opts, setOpt, range, marks, tEnd } = shared;
  const def = VAR[variable] ?? VAR.eta;
  const [box, setBox] = useState(null);
  const size = useElementSize(box);
  const canvasRef = useRef(null);
  const geomRef = useRef(null);
  const [hover, setHover] = useState(null);

  const probe = series.find(s => s.id === opts.wprobe) ?? series[series.length - 1];
  // el cálculo es el más caro del panel: como mucho una vez cada 1,5 s mientras la
  // simulación corre (al pausar se queda con el registro completo)
  const slow = useThrottled(probe, 1500);
  const t1 = range[0], t2 = range[1];
  const res = useMemo(() => (slow ? computeWavelet(slow, variable, dt, t1, t2) : null), [slow, variable, dt, t1, t2]);
  const top = res ? niceCeil(res.amax || 1e-6) : 1;
  const unit = pickUnit(top, def.base);

  // el escalograma como imagen n × nEscalas (fila 0 = periodo más largo)
  const image = useMemo(() => {
    if (!res || typeof document === 'undefined') return null;
    const { cw } = res, { n, nScales } = cw;
    const cv = document.createElement('canvas');
    cv.width = n; cv.height = nScales;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(n, nScales), px = img.data;
    for (let j = 0; j < nScales; j++) {
      const row = (nScales - 1 - j) * n * 4, src = j * n, af = cw.ampFactor[j] / top;
      for (let i = 0; i < n; i++) {
        const q = Math.min(255, (Math.sqrt(cw.power[src + i]) * af * 255) | 0) * 3, o = row + i * 4;
        px[o] = LUT[q]; px[o + 1] = LUT[q + 1]; px[o + 2] = LUT[q + 2]; px[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }, [res, top]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || size.w < 140 || size.h < 100) return;
    const ctx = setupCanvas(cv, size.w, size.h), ink = themeInk();
    if (!res || !image) { geomRef.current = null; return; }
    const { cw } = res, n = cw.n;
    const gw = size.w >= 560 ? GLOBAL_W : 0;
    const pw = size.w - M.l - M.r - (gw ? gw + GAP : 0), ph = size.h - M.t - M.b;
    const pmin = res.periodMin, pmax = res.periodMax, lspan = Math.log(pmax / pmin);
    const X = tt => M.l + ((tt - t1) / (t2 - t1)) * pw;
    const Y = p => M.t + (1 - Math.log(p / pmin) / lspan) * ph;
    geomRef.current = { pw, ph, pmin, pmax, lspan };

    // imagen (suavizada: una columna por muestra diezmada, una fila por escala)
    ctx.save(); ctx.beginPath(); ctx.rect(M.l, M.t, pw, ph); ctx.clip();
    ctx.fillStyle = `rgb(${LUT[0]},${LUT[1]},${LUT[2]})`; ctx.fillRect(M.l, M.t, pw, ph);
    const half = Math.pow(2, cw.dj / 2);
    const ix0 = X(res.t0 - res.dt / 2), ix1 = X(res.t0 + (n - 0.5) * res.dt), iy0 = Y(pmax * half), iy1 = Y(pmin / half);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, ix0, iy0, ix1 - ix0, iy1 - iy0);
    // cono de influencia: por encima de la curva los bordes del registro contaminan
    const coiY = i => Y(Math.max(pmin, Math.min(pmax, cw.coi[i])));
    ctx.beginPath(); ctx.moveTo(M.l, M.t - 1); ctx.lineTo(M.l, M.t + ph);
    for (let i = 0; i < n; i++) ctx.lineTo(X(res.t0 + i * res.dt), coiY(i));
    ctx.lineTo(M.l + pw, M.t + ph); ctx.lineTo(M.l + pw, M.t - 1); ctx.closePath();
    ctx.fillStyle = ink.surface; ctx.globalAlpha = 0.62; ctx.fill(); ctx.globalAlpha = 1;
    ctx.beginPath();
    for (let i = 0; i < n; i++) { const x = X(res.t0 + i * res.dt), y = coiY(i); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
    ctx.strokeStyle = ink.text; ctx.lineWidth = 1.2; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
    // cresta: periodo dominante en cada instante (donde hay señal)
    if (opts.ridge) {
      for (const [w, c] of [[3.4, 'rgba(0,0,0,.55)'], [1.5, '#fff']]) {
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.beginPath();
        let pen = false;
        for (let i = 0; i < n; i++) {
          const p = res.ridge.period[i];
          if (!(p > 0) || res.ridge.amp[i] < 0.08 * res.amax) { pen = false; continue; }
          const x = X(res.t0 + i * res.dt), y = Y(p);
          if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
        }
        ctx.stroke();
      }
    }
    // marcas teóricas (horizontales) y fin del forzamiento (vertical)
    ctx.font = `600 11px ${ink.font}`; ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
    for (const m of marks) {
      if (m.period < pmin || m.period > pmax) continue;
      const y = Math.round(Y(m.period)) + 0.5;
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(M.l + pw, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.strokeText(m.label, M.l + 5, y - 2);
      ctx.fillStyle = '#fff'; ctx.fillText(m.label, M.l + 5, y - 2);
    }
    ctx.restore();
    if (tEnd != null && tEnd > t1 && tEnd < t2) {
      const x = Math.round(X(tEnd)) + 0.5;
      ctx.strokeStyle = ink.surge; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(x, M.t - 4); ctx.lineTo(x, M.t + ph); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = `600 11px ${ink.font}`; ctx.fillStyle = ink.surge; ctx.textBaseline = 'bottom';
      const label = t('wav.forcingEnd'), lw = ctx.measureText(label).width;
      ctx.textAlign = x + lw + 8 < M.l + pw - 150 ? 'left' : 'right';
      ctx.fillText(label, ctx.textAlign === 'left' ? x + 5 : x - 5, M.t - 5);
    }
    ctx.strokeStyle = ink.zero; ctx.lineWidth = 1; ctx.strokeRect(M.l + 0.5, M.t + 0.5, pw - 1, ph - 1);

    // eje Y: periodo (min), logarítmico
    ctx.font = `12px ${ink.font}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    const yt = logTicks(pmin / 60, pmax / 60, Math.max(2, Math.floor(ph / 30)));
    for (const v of yt.major) {
      const y = Math.round(Y(v * 60)) + 0.5;
      ctx.strokeStyle = ink.ink; ctx.beginPath(); ctx.moveTo(M.l - 4, y); ctx.lineTo(M.l, y); ctx.stroke();
      ctx.fillStyle = ink.ink; ctx.fillText(tickLabel(v, lang), M.l - 8, y);
    }
    drawYTitle(ctx, t('wav.axisPeriod'), 12, M.t + ph / 2, ink);
    // eje X: tiempo simulado, el mismo que la serie
    const tu = pickUnit(t2, 's'), title = `${t('series.time')} (${tu.unit})`, tw = ctx.measureText(title).width;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of niceTicks(t1 * tu.k, t2 * tu.k, pw > 500 ? 8 : 4)) {
      const x = Math.round(X(v / tu.k)) + 0.5;
      ctx.strokeStyle = ink.ink; ctx.beginPath(); ctx.moveTo(x, M.t + ph); ctx.lineTo(x, M.t + ph + 4); ctx.stroke();
      if (x < M.l + pw - tw - 14) { ctx.fillStyle = ink.ink; ctx.fillText(fmtSig(v, 4, lang), x, M.t + ph + 6); }
    }
    ctx.fillStyle = ink.faint; ctx.textAlign = 'right'; ctx.fillText(title, M.l + pw, M.t + ph + 6);

    // barra de color (arriba a la derecha)
    const cbw = Math.min(120, pw * 0.4), cbx = size.w - M.r - cbw - 34, cby = 8;
    const grad = ctx.createLinearGradient(cbx, 0, cbx + cbw, 0);
    VIRIDIS_STOPS.forEach((c, i) => grad.addColorStop(i / (VIRIDIS_STOPS.length - 1), c));
    ctx.fillStyle = grad; ctx.fillRect(cbx, cby, cbw, 9);
    ctx.strokeStyle = ink.zero; ctx.strokeRect(cbx + 0.5, cby + 0.5, cbw - 1, 8);
    ctx.font = `11px ${ink.mono}`; ctx.fillStyle = ink.ink; ctx.textBaseline = 'middle';
    ctx.textAlign = 'right'; ctx.fillText('0', cbx - 5, cby + 5);
    ctx.textAlign = 'left'; ctx.fillText(`${fmtSig(top * unit.k, 2, lang)} ${unit.unit}`, cbx + cbw + 5, cby + 5);
    if (cbx - 20 - ctx.measureText('0').width > M.l + 120) { ctx.font = `11px ${ink.font}`; ctx.textAlign = 'right'; ctx.fillStyle = ink.faint; ctx.fillText(t('wav.amplitude'), cbx - 18, cby + 5); }

    // espectro global (amplitud media por periodo, mismo eje Y)
    if (gw) {
      const gx = M.l + pw + GAP;
      let gmax = 0; for (const v of res.gAmp) if (v > gmax) gmax = v;
      const gtop = niceCeil(gmax || 1e-9), gu = pickUnit(gtop, def.base);
      ctx.strokeStyle = ink.grid; ctx.strokeRect(gx + 0.5, M.t + 0.5, gw - 1, ph - 1);
      for (const m of marks) if (m.period >= pmin && m.period <= pmax) {
        const y = Math.round(Y(m.period)) + 0.5;
        ctx.strokeStyle = ink.ink; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx + gw, y); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.beginPath(); ctx.moveTo(gx, Y(pmin));
      let last = Y(pmin);
      for (let j = 0; j < cw.nScales; j++) if (res.gAmp[j] === res.gAmp[j]) { last = Y(cw.periods[j]); ctx.lineTo(gx + (res.gAmp[j] / gtop) * (gw - 6), last); }
      ctx.lineTo(gx, last); ctx.closePath();
      ctx.fillStyle = probe.color; ctx.globalAlpha = 0.22; ctx.fill(); ctx.globalAlpha = 1;
      ctx.strokeStyle = probe.color; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.font = `12px ${ink.font}`; ctx.textBaseline = 'top'; ctx.fillStyle = ink.ink;
      ctx.textAlign = 'left'; ctx.fillText('0', gx, M.t + ph + 6);
      ctx.textAlign = 'right'; ctx.fillText(`${fmtSig(gtop * gu.k, 2, lang)} ${gu.unit}`, gx + gw, M.t + ph + 6);
    }
  }, [res, image, size, theme, lang, t, marks, tEnd, t1, t2, opts.ridge, top, unit.k, unit.unit, def.base, probe]);

  // ── lectura con cursor ─────────────────────────────────────────────────────
  const showAt = (tt, p) => {
    const g = geomRef.current;
    if (!g || !res) { setHover(null); return; }
    const { cw } = res;
    const i = Math.max(0, Math.min(cw.n - 1, Math.round((tt - res.t0) / res.dt)));
    const j = Math.max(0, Math.min(cw.nScales - 1, Math.round(Math.log2(p / cw.periods[0]) / cw.dj)));
    const tc = res.t0 + i * res.dt, pc = cw.periods[j];
    setHover({
      i, j, t: tc, period: pc, amp: Math.sqrt(cw.power[j * cw.n + i]) * cw.ampFactor[j], outside: pc > cw.coi[i],
      x: M.l + ((tc - t1) / (t2 - t1)) * g.pw, y: M.t + (1 - Math.log(pc / g.pmin) / g.lspan) * g.ph,
    });
  };
  const onMove = e => {
    const g = geomRef.current;
    if (!g) return;
    const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (x < M.l || x > M.l + g.pw || y < M.t || y > M.t + g.ph) { setHover(null); return; }
    showAt(t1 + ((x - M.l) / g.pw) * (t2 - t1), g.pmin * Math.exp((1 - (y - M.t) / g.ph) * g.lspan));
  };
  const onKey = e => {
    if (!res) return;
    if (e.key === 'Escape') { setHover(null); return; }
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!d) return;
    e.preventDefault();
    const k = e.shiftKey ? 8 : 1, { cw } = res;
    const i = hover ? hover.i + d[0] * k : cw.n >> 1, j = hover ? hover.j + d[1] * k : cw.nScales >> 1;
    showAt(res.t0 + Math.max(0, Math.min(cw.n - 1, i)) * res.dt, cw.periods[Math.max(0, Math.min(cw.nScales - 1, j))]);
  };

  const toCsv = () => {
    if (!res) return;
    const { cw } = res;
    const lines = [
      '# Bay Sandbox — Morlet wavelet (omega0 = 6): global spectrum and ridge',
      `# probe: ${probe.name}; variable: ${variable}; unit: ${def.base}; segment: ${t1.toFixed(1)}–${t2.toFixed(1)} s; dt = ${res.dt} s; ${cw.nScales} scales (dj = ${cw.dj})`,
      '# section 1: period_min, mean_amplitude (time average inside the cone of influence)',
      ...Array.from(cw.periods, (p, j) => `${(p / 60).toPrecision(6)},${Number.isFinite(res.gAmp[j]) ? res.gAmp[j].toExponential(5) : ''}`),
      '# section 2: t_s, ridge_period_min, ridge_amplitude, coi_period_min',
      ...Array.from({ length: cw.n }, (_, i) => `${(res.t0 + i * res.dt).toFixed(2)},${res.ridge.period[i] > 0 ? (res.ridge.period[i] / 60).toPrecision(5) : ''},${res.ridge.amp[i] === res.ridge.amp[i] ? res.ridge.amp[i].toExponential(4) : ''},${(cw.coi[i] / 60).toPrecision(5)}`),
    ];
    exportCsv(lines.join('\n') + '\n', 'wavelet');
  };

  // resumen de la cresta al principio y al final del tramo fiable (para el pie)
  const summary = useMemo(() => {
    if (!res) return null;
    const ok = [];
    for (let i = 0; i < res.n; i++) if (res.ridge.period[i] > 0 && res.ridge.amp[i] >= 0.08 * res.amax) ok.push(i);
    if (ok.length < 4) return null;
    const a = ok[Math.floor(ok.length * 0.1)], b = ok[Math.floor(ok.length * 0.9)];
    return { ta: res.t0 + a * res.dt, pa: res.ridge.period[a], aa: res.ridge.amp[a], tb: res.t0 + b * res.dt, pb: res.ridge.period[b], ab: res.ridge.amp[b] };
  }, [res]);
  const hu = hover ? pickUnit(Math.abs(hover.amp), def.base) : null;
  const tu = pickUnit(t2, 's');

  return (
    <div className="an">
      <AnSide>
        <SegmentPicker shared={shared} ref0={probe} theme={theme} />
        <div className="an-group">
          <AnRow label={t('wav.probe')}>
            <SelectField hideLabel label={t('wav.probe')} value={probe?.id ?? ''} onChange={v => setOpt('wprobe', v)} options={series.map(s => ({ value: s.id, label: s.name }))} />
          </AnRow>
          <label className="an-check"><input type="checkbox" checked={opts.ridge} onChange={e => setOpt('ridge', e.target.checked)} /><span>{t('wav.ridge')}</span></label>
        </div>
        <TheoryRuler shared={shared} series={series} />
      </AnSide>

      <div className="an__main">
        <div className="an__bar">
          <span className="an__what"><i style={{ background: probe?.color }} />{probe?.name} · {def.sym}{res ? ` · ${t('wav.meta', { n: res.n, dt: fmtSig(res.dt, 3, lang), s: res.cw.nScales })}` : ''}</span>
          <Tip label={t('an.about')}><p>{t('wav.noteCoi')}</p><p>{t('wav.noteRidge')}</p></Tip>
          <span className="an__grow" />
          <Button size="sm" icon="csv" onClick={toCsv} disabled={!res}>CSV</Button>
          <Button size="sm" icon="image" onClick={() => exportCanvasPng(canvasRef.current, 'wavelet', `${t('analysis.wavelet.title')} · ${def.sym} · ${probe?.name}`)} disabled={!res}>PNG</Button>
        </div>
        <div className="an__plot" ref={setBox} tabIndex={0} role="group" aria-label={t('wav.aria', { name: probe?.name ?? '', v: def.sym })}
          onPointerMove={onMove} onPointerLeave={() => setHover(null)} onKeyDown={onKey}>
          <canvas ref={canvasRef} className="an__canvas" role="img" aria-label={t('wav.aria', { name: probe?.name ?? '', v: def.sym })} />
          {!res && <AnEmpty title={t('an.short')} text={t('wav.shortHint')} />}
          {hover && (
            <>
              <div className="an-dot" style={{ left: hover.x, top: hover.y }} />
              <HoverTip x={hover.x} y={Math.max(M.t, hover.y - 48)} flip={hover.x > size.w * 0.55}>
                <b>t = {fmtSig(hover.t * tu.k, 4, lang)} {tu.unit} · T = {fmtSig(hover.period / 60, 3, lang)} min</b>
                <span>A = {fmtSig(hover.amp * hu.k, 3, lang)} {hu.unit}{hover.outside ? ` · ${t('wav.outside')}` : ''}</span>
              </HoverTip>
            </>
          )}
        </div>
        {summary && (
          <div className="an__foot">
            <p className="an-result">{t('wav.summary', {
              ta: fmtSig(summary.ta / 60, 3, lang), pa: fmtSig(summary.pa / 60, 3, lang), aa: fmtSig(summary.aa * unit.k, 2, lang),
              tb: fmtSig(summary.tb / 60, 3, lang), pb: fmtSig(summary.pb / 60, 3, lang), ab: fmtSig(summary.ab * unit.k, 2, lang), u: unit.unit,
            })}</p>
          </div>
        )}
      </div>
    </div>
  );
}
