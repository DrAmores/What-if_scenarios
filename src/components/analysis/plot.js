// Utilidades de dibujo compartidas por las gráficas de análisis (canvas 2D).
import { cssVar, fmtSig } from '../../utils/format.js';
import { saveBlob, stamp } from '../../utils/download.js';

// Ajusta el lienzo al tamaño CSS con la densidad de la pantalla y lo deja limpio.
export function setupCanvas(cv, w, h) {
  const dpr = Math.min(3, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

// Colores del tema, leídos de las variables CSS en el momento de dibujar.
export function themeInk() {
  return {
    text: cssVar('--text', '#ddd'), ink: cssVar('--text-muted', '#888'), faint: cssVar('--text-faint', '#888'),
    grid: cssVar('--plot-grid', 'rgba(128,128,128,.25)'), zero: cssVar('--plot-zero', 'rgba(128,128,128,.5)'),
    surface: cssVar('--surface', '#10262F'), sunk: cssVar('--bg-sunk', '#081722'),
    accent: cssVar('--accent', '#56AEC0'), surge: cssVar('--surge', '#E8A24A'),
    font: cssVar('--font-sans', 'sans-serif'), mono: cssVar('--font-mono', 'monospace'),
  };
}

// Marcas de un eje logarítmico entre lo y hi (> 0): { major: [1, 2, 5]·10ⁿ según quepan,
// minor: el resto de 1…9·10ⁿ }. `room` = nº aproximado de rótulos que caben.
export function logTicks(lo, hi, room = 6) {
  const major = [], minor = [];
  if (!(lo > 0 && hi > lo)) return { major, minor };
  const decades = Math.log10(hi / lo);
  const set = [[1, 2, 3, 5, 7], [1, 2, 5], [1, 3], [1]].find(c => c.length * decades <= room * 1.3) ?? [1];
  const stride = Math.max(1, Math.ceil(decades / (room * 1.3)));
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
    for (let m = 1; m < 10; m++) {
      const v = m * Math.pow(10, e);
      if (v < lo * 0.9999 || v > hi * 1.0001) continue;
      if (set.includes(m) && (m !== 1 || e % stride === 0)) major.push(v); else minor.push(v);
    }
  }
  return { major, minor };
}

const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
// 10ⁿ con superíndices (para ejes de potencia).
export const pow10Label = e => '10' + String(e).split('').map(c => SUP[c]).join('');

// Número corto para rótulos de eje (0,5 · 2 · 30 · 1200).
export function tickLabel(v, lang) {
  return fmtSig(v, v >= 100 ? 4 : 2, lang);
}

// Eje X común de espectro y transferencia. mode 'period': periodo en minutos, log, con
// los periodos largos a la derecha; 'freq': frecuencia en ciclos por minuto, log.
// Devuelve { X(fHz), inv(px) → fHz, lo, hi (en la unidad del eje), toAxis(fHz) }.
export function makeFreqAxis(mode, fLo, fHi, x0, w) {
  const toAxis = mode === 'period' ? f => 1 / (60 * f) : f => 60 * f;
  const a = toAxis(fLo), b = toAxis(fHi), lo = Math.min(a, b), hi = Math.max(a, b);
  const span = Math.log(hi / lo);
  const X = f => x0 + (Math.log(toAxis(f) / lo) / span) * w;
  const Xv = v => x0 + (Math.log(v / lo) / span) * w;
  const inv = px => { const v = lo * Math.exp(((px - x0) / w) * span); return mode === 'period' ? 1 / (60 * v) : v / 60; };
  return { X, Xv, inv, lo, hi, toAxis };
}

// Dibuja rejilla vertical, rótulos y título del eje X logarítmico.
export function drawLogXAxis(ctx, ax, { x0, w, y0, h, title, ink, lang, labels = true }) {
  const tk = logTicks(ax.lo, ax.hi, Math.max(3, Math.floor(w / 62)));
  ctx.lineWidth = 1; ctx.font = `12px ${ink.font}`;
  ctx.strokeStyle = ink.grid;
  for (const v of tk.minor) { const x = Math.round(ax.Xv(v)) + 0.5; ctx.globalAlpha = 0.45; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + h); ctx.stroke(); }
  ctx.globalAlpha = 1;
  const tw = title ? ctx.measureText(title).width : 0;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const v of tk.major) {
    const x = Math.round(ax.Xv(v)) + 0.5;
    ctx.strokeStyle = ink.grid; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + h); ctx.stroke();
    if (labels && x < x0 + w - tw - 16) { ctx.fillStyle = ink.ink; ctx.fillText(tickLabel(v, lang), x, y0 + h + 6); }
  }
  if (labels && title) { ctx.fillStyle = ink.faint; ctx.textAlign = 'right'; ctx.fillText(title, x0 + w, y0 + h + 6); }
}

// Título vertical del eje Y.
export function drawYTitle(ctx, text, x, yMid, ink) {
  ctx.save(); ctx.translate(x, yMid); ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = ink.ink; ctx.font = `12px ${ink.font}`;
  ctx.fillText(text, 0, 0); ctx.restore();
}

// Marca vertical rotulada (periodo teórico, forzamiento). `row` = fila del rótulo (0, 1).
export function drawVMark(ctx, x, y0, h, label, color, ink, { dash = [4, 3], row = 0 } = {}) {
  const xx = Math.round(x) + 0.5;
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = 1.25; ctx.setLineDash(dash);
  ctx.beginPath(); ctx.moveTo(xx, y0); ctx.lineTo(xx, y0 + h); ctx.stroke();
  ctx.setLineDash([]);
  if (label) {
    ctx.font = `600 11px ${ink.font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillStyle = color; ctx.fillText(label, xx, y0 - 3 - row * 12);
  }
  ctx.restore();
}

// PNG de una gráfica: el lienzo es transparente, así que se compone sobre el fondo del
// tema con un título encima.
export function exportCanvasPng(canvas, name, title) {
  if (!canvas) return;
  const ink = themeInk();
  const k = canvas.width / (canvas.clientWidth || canvas.width);
  const head = title ? Math.round(30 * k) : 0, pad = Math.round(10 * k);
  const out = document.createElement('canvas');
  out.width = canvas.width + 2 * pad; out.height = canvas.height + head + 2 * pad;
  const ctx = out.getContext('2d');
  ctx.fillStyle = ink.surface; ctx.fillRect(0, 0, out.width, out.height);
  if (title) {
    ctx.fillStyle = ink.text; ctx.font = `600 ${Math.round(13 * k)}px ${ink.font}`; ctx.textBaseline = 'middle';
    ctx.fillText(title, pad + Math.round(4 * k), pad + head / 2, canvas.width - 8 * k);
  }
  ctx.drawImage(canvas, pad, pad + head);
  out.toBlob(blob => { if (blob) saveBlob(blob, `bay-sandbox-${name}-${stamp()}.png`, 'PNG', '.png', 'image/png'); }, 'image/png');
}

export function exportCsv(text, name) {
  return saveBlob(new Blob([text], { type: 'text/csv' }), `bay-sandbox-${name}-${stamp()}.csv`, 'CSV', '.csv', 'text/csv');
}

// 1,23·10⁻⁴ con el separador del idioma.
const SUPX = { '-': '⁻', '+': '', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
export function fmtExp(v, lang) {
  if (!Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  const [m, e] = v.toExponential(2).split('e');
  const mm = lang === 'es' ? m.replace('.', ',') : m;
  return `${mm}·10${String(Number(e)).split('').map(c => SUPX[c]).join('')}`;
}
