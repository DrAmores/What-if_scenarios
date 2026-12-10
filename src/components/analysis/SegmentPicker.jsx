import { useEffect, useRef, useState } from 'react';
import { useElementSize } from '../../hooks/useElementSize.js';
import { useI18n } from '../../i18n/context.js';
import { NumberInput, Segmented } from '../ui/controls.jsx';
import { fmtSig } from '../../utils/format.js';
import { setupCanvas, themeInk } from './plot.js';

// Selector del TRAMO de análisis: todo el registro, desde que cesa el forzamiento, o un
// intervalo elegido arrastrando sobre una miniatura de la serie (o tecleando t₁ y t₂).
// La ventana aplicada sobre el registro entero puede anular un transitorio (informe 04):
// por eso el tramo se enseña siempre sobre la serie.
export default function SegmentPicker({ shared, ref0, theme }) {
  const { t, lang } = useI18n();
  const { segment, setSegment, range, tmin, tmax, tEnd } = shared;
  const [box, setBox] = useState(null);
  const size = useElementSize(box);
  const cvRef = useRef(null);
  const dragRef = useRef(null);
  const span = Math.max(1e-9, tmax - tmin);

  useEffect(() => {
    const cv = cvRef.current;
    if (!cv || size.w < 40 || size.h < 16) return;
    const ctx = setupCanvas(cv, size.w, size.h), ink = themeInk();
    const X = tt => ((tt - tmin) / span) * size.w;
    ctx.fillStyle = ink.sunk; ctx.fillRect(0, 0, size.w, size.h);
    // envolvente de la serie de referencia (mínimo y máximo por columna)
    const s = ref0;
    if (s && s.t.length > 1) {
      let m = 0; for (let q = 0; q < s.eta.length; q++) { const a = Math.abs(s.eta[q]); if (a > m) m = a; }
      m = m || 1;
      const Y = v => size.h / 2 - (v / m) * (size.h / 2 - 3);
      ctx.strokeStyle = s.color; ctx.lineWidth = 1; ctx.beginPath();
      let col = -1, lo = 0, hi = 0;
      for (let q = 0; q < s.t.length; q++) {
        const c = Math.floor(X(s.t[q])), v = s.eta[q];
        if (c !== col) { if (col >= 0) { ctx.moveTo(col + 0.5, Y(lo)); ctx.lineTo(col + 0.5, Y(hi) - 0.5); } col = c; lo = hi = v; }
        else { if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      if (col >= 0) { ctx.moveTo(col + 0.5, Y(lo)); ctx.lineTo(col + 0.5, Y(hi) - 0.5); }
      ctx.stroke();
    }
    if (tEnd != null) { ctx.strokeStyle = ink.surge; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(Math.round(X(tEnd)) + 0.5, 0); ctx.lineTo(Math.round(X(tEnd)) + 0.5, size.h); ctx.stroke(); ctx.setLineDash([]); }
    // lo que queda fuera del tramo, velado
    const x1 = X(range[0]), x2 = X(range[1]);
    ctx.fillStyle = ink.surface; ctx.globalAlpha = 0.72;
    ctx.fillRect(0, 0, x1, size.h); ctx.fillRect(x2, 0, size.w - x2, size.h);
    ctx.globalAlpha = 1; ctx.strokeStyle = ink.accent; ctx.lineWidth = 1.5;
    ctx.strokeRect(Math.max(0.75, x1), 0.75, Math.min(size.w - 1.5, x2 - x1) - (x1 < 0.75 ? 0.75 : 0), size.h - 1.5);
  }, [ref0, size, range, tmin, span, tEnd, theme]);

  const timeAt = e => {
    const r = e.currentTarget.getBoundingClientRect();
    return tmin + Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * span;
  };
  const onDown = e => {
    dragRef.current = timeAt(e);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* evento sintético */ }
  };
  const onMove = e => {
    if (dragRef.current == null) return;
    const a = dragRef.current, b = timeAt(e);
    if (Math.abs(b - a) > span * 0.01) setSegment({ mode: 'custom', t1: Math.min(a, b), t2: Math.max(a, b) });
  };
  const onUp = () => { dragRef.current = null; };

  const setEdge = (key, minutes) => {
    const v = minutes * 60;
    const cur = { t1: range[0], t2: range[1] };
    cur[key] = v;
    if (cur.t2 - cur.t1 < span * 0.005) { if (key === 't1') cur.t1 = cur.t2 - span * 0.005; else cur.t2 = cur.t1 + span * 0.005; }
    setSegment({ mode: 'custom', ...cur });
  };
  const durMin = (range[1] - range[0]) / 60;

  return (
    <div className="an-seg">
      <div className="an-seg__head">
        <span className="an-label" id="an-seg-label">{t('an.segment')}</span>
        <span className="an-seg__dur">{t('an.segmentDur', { min: fmtSig(durMin, 3, lang) })}</span>
      </div>
      <Segmented label={t('an.segment')} size="sm" className="an-seg__modes" value={segment.mode}
        onChange={mode => setSegment(mode === 'custom' ? { mode, t1: range[0], t2: range[1] } : { ...segment, mode })}
        options={[
          { value: 'all', label: t('an.seg.all') },
          { value: 'free', label: t('an.seg.free'), disabled: tEnd == null, title: tEnd == null ? t('an.seg.freeOff') : t('an.seg.freeTitle') },
          { value: 'custom', label: t('an.seg.custom') },
        ]} />
      <div className="an-seg__thumb" ref={setBox} title={t('an.seg.dragTitle')}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <canvas ref={cvRef} aria-hidden="true" />
      </div>
      <div className="an-seg__edges">
        <label><span>t₁</span>
          <NumberInput value={Number((range[0] / 60).toFixed(2))} min={Number((tmin / 60).toFixed(2))} max={Number((tmax / 60).toFixed(2))} step={1}
            label={t('an.seg.t1')} className="input--compact" onChange={v => setEdge('t1', v)} /></label>
        <label><span>t₂</span>
          <NumberInput value={Number((range[1] / 60).toFixed(2))} min={Number((tmin / 60).toFixed(2))} max={Number((tmax / 60 + 0.01).toFixed(2))} step={1}
            label={t('an.seg.t2')} className="input--compact" onChange={v => setEdge('t2', v)} /></label>
        <span className="an-unit">min</span>
      </div>
    </div>
  );
}
