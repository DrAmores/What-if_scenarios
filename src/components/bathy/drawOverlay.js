// Capa vectorial del paso «Batimetría», dibujada en un <canvas> a resolución de pantalla
// (no se pixela con el zoom): isóbatas, forma en curso con sus vértices, selección de la
// varita, línea del perfil y escala gráfica cuando hay zoom. Colores fijos con contorno
// oscuro: el mapa no cambia con el tema y debe leerse igual sobre agua clara, agua honda
// y tierra.
import { rectPoints } from '../../tools/bathyOps.js';

const CASE = 'rgba(6, 20, 30, 0.78)';
const INK = '#FFFFFF';
const AMBER = '#F2B25C';

function strokeBoth(c, path, width = 1.6, color = INK, dash = null) {
  c.lineJoin = 'round'; c.lineCap = 'round';
  c.setLineDash([]);
  c.strokeStyle = CASE; c.lineWidth = width + 2.4; c.stroke(path);
  if (dash) c.setLineDash(dash);
  c.strokeStyle = color; c.lineWidth = width; c.stroke(path);
  c.setLineDash([]);
}

function label(c, text, x, y, color = INK) {
  c.font = '600 12px "IBM Plex Sans", system-ui, sans-serif';
  c.textBaseline = 'middle'; c.textAlign = 'center';
  c.lineWidth = 3.2; c.strokeStyle = CASE; c.lineJoin = 'round';
  c.strokeText(text, x, y); c.fillStyle = color; c.fillText(text, x, y);
}

export function drawOverlay(cv, s) {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const W = Math.max(1, Math.round(s.w * dpr)), H = Math.max(1, Math.round(s.h * dpr));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, s.w, s.h);
  const X = x => x * s.cellW + s.ox, Y = y => y * s.cellH + s.oy;

  // ── isóbatas ──
  if (s.contours?.length) {
    const step = Math.abs(s.contours[0].level);
    for (const bold of [false, true]) {
      const path = new Path2D();
      for (const { level, segs } of s.contours) {
        if ((Math.round(-level / step) % 5 === 0) !== bold) continue;
        for (let q = 0; q < segs.length; q += 4) {
          const x1 = X(segs[q]), y1 = Y(segs[q + 1]), x2 = X(segs[q + 2]), y2 = Y(segs[q + 3]);
          if ((x1 < 0 && x2 < 0) || (y1 < 0 && y2 < 0) || (x1 > s.w && x2 > s.w) || (y1 > s.h && y2 > s.h)) continue;
          path.moveTo(x1, y1); path.lineTo(x2, y2);
        }
      }
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(6, 20, 30, 0.55)'; c.lineWidth = bold ? 3.4 : 2.6; c.stroke(path);
      c.strokeStyle = bold ? '#FFFFFF' : 'rgba(255, 255, 255, 0.86)'; c.lineWidth = bold ? 1.7 : 1.1; c.stroke(path);
    }
  }

  // ── selección de la varita: borde de la cuenca ──
  const d = s.draft;
  if (d?.kind === 'wand' && s.sel?.count) {
    const { mask, i0, j0, i1, j1 } = s.sel, nx = s.nx;
    const path = new Path2D();
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * nx + i;
      if (!mask[k]) continue;
      const x = X(i), y = Y(j), x2 = X(i + 1), y2 = Y(j + 1);
      if (x2 < 0 || y2 < 0 || x > s.w || y > s.h) continue;
      if (i === 0 || !mask[k - 1])       { path.moveTo(x, y); path.lineTo(x, y2); }
      if (!mask[k + 1] || i === nx - 1)  { path.moveTo(x2, y); path.lineTo(x2, y2); }
      if (j === 0 || !mask[k - nx])      { path.moveTo(x, y); path.lineTo(x2, y); }
      if (!mask[k + nx])                 { path.moveTo(x, y2); path.lineTo(x2, y2); }
    }
    strokeBoth(c, path, 1.6, INK, [5, 4]);
  }
  if (d?.kind === 'wand') {
    const x = X(d.seed.i + 0.5), y = Y(d.seed.j + 0.5), p = new Path2D();
    p.moveTo(x - 7, y); p.lineTo(x + 7, y); p.moveTo(x, y - 7); p.lineTo(x, y + 7);
    strokeBoth(c, p, 1.8, AMBER);
  }

  // ── forma en curso ──
  const drawLine = (pts, { color = INK, band = 0, rubber = false, ends = null } = {}) => {
    if (!pts.length) return;
    const path = new Path2D();
    pts.forEach((p, n) => (n ? path.lineTo(X(p.x), Y(p.y)) : path.moveTo(X(p.x), Y(p.y))));
    if (band > 2.5) {                                  // anchura real de la línea, en metros
      c.lineJoin = 'round'; c.lineCap = 'round'; c.setLineDash([]);
      c.strokeStyle = 'rgba(255, 255, 255, 0.20)'; c.lineWidth = band; c.stroke(path);
    }
    if (pts.length > 1) strokeBoth(c, path, 1.8, color);
    if (rubber && s.cursor) {
      const r = new Path2D(), a = pts.at(-1);
      r.moveTo(X(a.x), Y(a.y)); r.lineTo(s.cursor.x, s.cursor.y);
      strokeBoth(c, r, 1.2, color, [4, 5]);
    }
    if (ends && pts.length > 1) {
      const off = (a, b) => { const vx = X(a.x) - X(b.x), vy = Y(a.y) - Y(b.y), L = Math.hypot(vx, vy) || 1; return [X(a.x) + vx / L * 14, Y(a.y) + vy / L * 14]; };
      label(c, ends[0], ...off(pts[0], pts[1]), color); label(c, ends[1], ...off(pts.at(-1), pts.at(-2)), color);
    }
  };
  const drawHandles = (pts, color = INK, closeable = false) => pts.forEach((p, n) => {
    const x = X(p.x), y = Y(p.y), hot = s.hot === n;
    c.beginPath(); c.arc(x, y, closeable && n === 0 ? 7 : 5.5, 0, 2 * Math.PI);
    c.fillStyle = hot ? AMBER : color; c.fill();
    c.lineWidth = 2; c.strokeStyle = CASE; c.setLineDash([]); c.stroke();
  });

  if (s.profileLine?.pts.length) drawLine(s.profileLine.pts, { color: AMBER, ends: ['A', 'B'] });
  if (d?.kind === 'polyline') {
    const prof = s.toolId === 'profile';
    drawLine(d.pts, { color: prof ? AMBER : INK, band: s.widthM * s.ppm, rubber: !d.done, ends: prof ? ['A', 'B'] : null });
    drawHandles(d.pts, prof ? AMBER : INK);
  } else if (d?.kind === 'polygon' || (d?.kind === 'rect' && d.pts.length === 2)) {
    const pts = d.kind === 'rect' ? rectPoints(d.pts[0], d.pts[1]) : d.pts;
    const path = new Path2D();
    pts.forEach((p, n) => (n ? path.lineTo(X(p.x), Y(p.y)) : path.moveTo(X(p.x), Y(p.y))));
    if (d.kind === 'rect' || pts.length > 2) path.closePath();
    if (pts.length > 2) { c.fillStyle = 'rgba(255, 255, 255, 0.10)'; c.fill(path, 'evenodd'); }
    strokeBoth(c, path, 1.6, INK, d.kind === 'polygon' && pts.length < 3 ? null : [6, 4]);
    if (d.kind === 'polygon' && s.cursor && pts.length) {
      const r = new Path2D(), a = pts.at(-1);
      r.moveTo(X(a.x), Y(a.y)); r.lineTo(s.cursor.x, s.cursor.y);
      strokeBoth(c, r, 1.2, INK, [4, 5]);
    }
    drawHandles(pts, INK, d.kind === 'polygon' && pts.length >= 3);
  } else if (d?.kind === 'rect' && d.pts.length === 1) drawHandles(d.pts);

  // ── escala gráfica con zoom (la de MapDecor supone el mapa entero y se oculta) ──
  if (s.scale) {
    const px = s.scale.px, x0 = 14, y0 = s.h - 16;
    c.font = '500 12px "IBM Plex Sans", system-ui, sans-serif';
    const tw = c.measureText(s.scale.label).width;
    c.fillStyle = 'rgba(8, 23, 34, 0.72)';
    c.beginPath(); c.roundRect(x0 - 8, y0 - 22, Math.max(px, tw) + 16, 32, 4); c.fill();
    c.strokeStyle = INK; c.lineWidth = 1.6; c.lineCap = 'butt'; c.setLineDash([]);
    c.beginPath(); c.moveTo(x0, y0 - 5); c.lineTo(x0, y0); c.lineTo(x0 + px, y0); c.lineTo(x0 + px, y0 - 5); c.stroke();
    c.fillStyle = INK; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(s.scale.label, x0, y0 - 8);
  }
}
