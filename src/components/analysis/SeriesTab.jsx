import { useEffect, useRef, useState } from 'react';
import { useElementSize } from '../../hooks/useElementSize.js';
import { useI18n } from '../../i18n/context.js';
import { cssVar, fmtSig, niceTicks, pickUnit } from '../../utils/format.js';
import { niceCeil } from '../../utils/simColors.js';

const VAR = {
  eta:   { sym: 'η',   base: 'm',   get: (s, q) => s.eta[q],                       sym2: true },
  u:     { sym: 'u',   base: 'm/s', get: (s, q) => s.u[q],                         sym2: true },
  v:     { sym: 'v',   base: 'm/s', get: (s, q) => s.v[q],                         sym2: true },
  speed: { sym: '|U|', base: 'm/s', get: (s, q) => Math.hypot(s.u[q], s.v[q]),     sym2: false },
};

const M = { l: 58, r: 14, t: 12, b: 30 };

// Serie temporal de las sondas: historia completa, eje de tiempo real, una curva por
// sonda y, para η, la señal impuesta en el contorno como referencia (a trazos).
// Recibe la API común de las pestañas de análisis (ver AnalysisDock.jsx).
export default function SeriesTab({ series, signal, variable, theme }) {
  const { t, lang } = useI18n();
  const [box, setBox] = useState(null);
  const size = useElementSize(box);
  const canvasRef = useRef(null);
  const geomRef = useRef(null);
  const [hover, setHover] = useState(null);     // { x, t, rows: [{ name, color, v }] }
  const def = VAR[variable] ?? VAR.eta;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || size.w < 80 || size.h < 60) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.width = Math.round(size.w * dpr); cv.height = Math.round(size.h * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);

    const ink = cssVar('--text-muted', '#888'), faint = cssVar('--text-faint', '#888');
    const gridC = cssVar('--plot-grid', 'rgba(128,128,128,.25)'), zeroC = cssVar('--plot-zero', 'rgba(128,128,128,.5)');
    const font = cssVar('--font-sans', 'sans-serif');
    const pw = size.w - M.l - M.r, ph = size.h - M.t - M.b;

    // extensión de los datos (máximo acumulado: el eje no «respira»)
    let tmax = 0, ymax = 0;
    for (const s of series) {
      const n = s.t.length;
      if (n) tmax = Math.max(tmax, s.t[n - 1]);
      for (let q = 0; q < n; q++) { const y = Math.abs(def.get(s, q)); if (y > ymax) ymax = y; }
    }
    const showSignal = variable === 'eta' && signal && signal.eta.length > 1;
    if (showSignal) {
      tmax = Math.max(tmax, signal.t[signal.t.length - 1]);
      for (let q = 0; q < signal.eta.length; q++) { const y = Math.abs(signal.eta[q]); if (y > ymax) ymax = y; }
    }
    tmax = Math.max(tmax, 60);
    const yl = niceCeil(ymax > 0 ? ymax * 1.05 : (def.base === 'm' ? 0.01 : 0.01));
    const y0 = def.sym2 ? -yl : 0, y1 = yl;
    const yu = pickUnit(yl, def.base), tu = pickUnit(tmax, 's');
    const X = tt => M.l + (tt / tmax) * pw, Y = yy => M.t + (1 - (yy - y0) / (y1 - y0)) * ph;
    geomRef.current = { tmax, pw, tu };

    // rejilla y ejes
    ctx.font = `12px ${font}`; ctx.lineWidth = 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const v of niceTicks(y0 * yu.k, y1 * yu.k, ph > 120 ? 5 : 3)) {
      const y = Math.round(Y(v / yu.k)) + 0.5;
      ctx.strokeStyle = v === 0 ? zeroC : gridC; ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(M.l + pw, y); ctx.stroke();
      ctx.fillStyle = ink; ctx.fillText(fmtSig(v, 3, lang), M.l - 8, y);
    }
    const axisTitle = `${t('series.time')} (${tu.unit})`;
    const axisW = ctx.measureText(axisTitle).width;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of niceTicks(0, tmax * tu.k, pw > 500 ? 8 : 4)) {
      const x = Math.round(X(v / tu.k)) + 0.5;
      ctx.strokeStyle = gridC; ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, M.t + ph); ctx.stroke();
      if (x < M.l + pw - axisW - 14) { ctx.fillStyle = ink; ctx.fillText(fmtSig(v, 4, lang), x, M.t + ph + 6); }
    }
    ctx.fillStyle = faint; ctx.textAlign = 'right';
    ctx.fillText(axisTitle, M.l + pw, M.t + ph + 6);
    ctx.save(); ctx.translate(13, M.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = ink; ctx.fillText(`${def.sym} (${yu.unit})`, 0, 0); ctx.restore();

    // una curva: si hay más muestras que píxeles, mínimo y máximo por columna
    const draw = (tt, get, n, color, dash, width) => {
      if (n < 1) return;
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.lineJoin = 'round';
      ctx.beginPath();
      if (n <= pw * 2) {
        for (let q = 0; q < n; q++) { const x = X(tt[q]), y = Y(get(q)); if (q) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      } else {
        let col = -1, lo = 0, hi = 0, started = false;
        for (let q = 0; q < n; q++) {
          const c = Math.floor((tt[q] / tmax) * pw), y = get(q);
          if (c !== col) {
            if (col >= 0) { const x = M.l + col; if (!started) { ctx.moveTo(x, Y(lo)); started = true; } else ctx.lineTo(x, Y(lo)); ctx.lineTo(x, Y(hi)); }
            col = c; lo = hi = y;
          } else { if (y < lo) lo = y; if (y > hi) hi = y; }
        }
        if (col >= 0) { ctx.lineTo(M.l + col, Y(lo)); ctx.lineTo(M.l + col, Y(hi)); }
      }
      ctx.stroke(); ctx.setLineDash([]);
    };
    ctx.save(); ctx.beginPath(); ctx.rect(M.l, M.t - 2, pw, ph + 4); ctx.clip();
    if (showSignal) draw(signal.t, q => signal.eta[q], signal.eta.length, faint, [5, 4], 1.25);
    for (const s of series) draw(s.t, q => def.get(s, q), s.t.length, s.color, [], 1.8);
    ctx.restore();
  }, [series, signal, variable, size, theme, lang, t, def]);

  const onMove = e => {
    const g = geomRef.current;
    if (!g) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (x < M.l || x > M.l + g.pw) { setHover(null); return; }
    const tt = ((x - M.l) / g.pw) * g.tmax;
    const rows = series.map(s => {
      const n = s.t.length;
      if (!n || tt < s.t[0]) return { name: s.name, color: s.color, v: null };
      const dt = n > 1 ? s.t[1] - s.t[0] : 1;
      const q = Math.max(0, Math.min(n - 1, Math.round((tt - s.t[0]) / dt)));
      return { name: s.name, color: s.color, v: def.get(s, q) };
    });
    setHover({ x, t: tt, rows, tu: g.tu });
  };

  const yUnit = pickUnit(Math.max(1e-9, ...(hover?.rows.map(r => Math.abs(r.v ?? 0)) ?? [0])), def.base);
  const tUnit = hover?.tu ?? { unit: 's', k: 1 };

  return (
    <div className="series" ref={setBox} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <canvas ref={canvasRef} className="series__canvas" role="img"
        aria-label={t('series.aria', { n: series.length, v: def.sym })} />
      {hover && (
        <>
          <div className="series__cross" style={{ left: hover.x }} />
          <div className={`series__tip${hover.x > size.w * 0.6 ? ' is-left' : ''}`} style={{ left: hover.x }}>
            <b>t = {fmtSig(hover.t * tUnit.k, 4, lang)} {tUnit.unit}</b>
            {hover.rows.map((r, i) => (
              <span key={i}><i style={{ background: r.color }} />{r.name}: {r.v == null ? '–' : `${fmtSig(r.v * yUnit.k, 3, lang)} ${yUnit.unit}`}</span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
