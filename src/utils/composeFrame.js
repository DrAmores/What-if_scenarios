// Compone la «vista» en un lienzo: mapa (batimetría + campo), barra de color con sus
// rótulos, reloj simulado, título y sondas. Lo usan la grabación de vídeo (cada tick) y
// «Guardar imagen (PNG)». Los colores de tinta se leen del tema en el momento de componer.
// No dibuja flechas de forzamiento; sí una aguja del norte cuando el dominio está girado
// (`o.rotation`, grados: el norte geográfico queda a −rotation respecto a «arriba»).
import { cssVar, fmtSig, niceTicks, pickUnit } from './format.js';

const PAD = 16, GAP = 14, BAR = 14, LABELS = 78, FOOT = 46;

export function frameSize(mapW, mapH, scale = 1) {
  const even = v => Math.round(v * scale / 2) * 2;
  return { W: even(PAD + mapW + GAP + BAR + LABELS + PAD), H: even(PAD + mapH + FOOT), scale };
}

export function composeFrame(ctx, o) {
  const { mapW, mapH, scale = 1, lang = 'en' } = o;
  const bg = cssVar('--surface', '#10262F'), ink = cssVar('--text', '#fff'), muted = cssVar('--text-muted', '#aaa');
  const sans = cssVar('--font-sans', 'sans-serif'), mono = cssVar('--font-mono', 'monospace');
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, PAD + mapW + GAP + BAR + LABELS + PAD + 2, PAD + mapH + FOOT + 2);

  // mapa (los lienzos fuente miden nx×ny: sin suavizado para que las celdas sean nítidas)
  ctx.imageSmoothingEnabled = false;
  // `src` = parte del dominio que se ve, en celdas (vista con zoom); sin él, el dominio entero
  const draw = cv => {
    const r = o.src ?? { x: 0, y: 0, w: cv.width, h: cv.height };
    ctx.drawImage(cv, r.x, r.y, r.w, r.h, PAD, PAD, mapW, mapH);
  };
  ctx.save(); ctx.beginPath(); ctx.rect(PAD, PAD, mapW, mapH); ctx.clip();
  if (o.base) draw(o.base);
  if (o.overlay) draw(o.overlay);
  ctx.restore();
  ctx.imageSmoothingEnabled = true;

  for (const p of o.probes ?? []) {
    ctx.beginPath(); ctx.arc(PAD + p.x, PAD + p.y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = p.color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#0B1A22'; ctx.stroke();
    ctx.font = `600 12px ${sans}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(11,26,34,.85)'; ctx.strokeText(p.label, PAD + p.x + 10, PAD + p.y);
    ctx.fillStyle = '#fff'; ctx.fillText(p.label, PAD + p.x + 10, PAD + p.y);
  }

  // norte: solo en dominios girados (sin giro, arriba es el norte y la imagen queda como siempre)
  if (o.rotation) {
    const cx = PAD + mapW - 22, cy = PAD + 24;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fillStyle = 'rgba(11,26,34,.72)'; ctx.fill();
    ctx.rotate(-o.rotation * Math.PI / 180);
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(4.5, 6); ctx.lineTo(0, 3); ctx.lineTo(-4.5, 6); ctx.closePath();
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.translate(0, -21); ctx.rotate(o.rotation * Math.PI / 180);
    ctx.font = `600 11px ${sans}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(11,26,34,.85)'; ctx.strokeText('N', 0, 0);
    ctx.fillText('N', 0, 0);
    ctx.restore();
  }

  // barra de color
  if (o.cbar) {
    const { stops, lo, hi, base, title } = o.cbar;
    const x = PAD + mapW + GAP, top = PAD + 22, h = mapH - 22;
    const g = ctx.createLinearGradient(0, top + h, 0, top);
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    ctx.fillStyle = g; ctx.fillRect(x, top, BAR, h);
    const { unit, k } = pickUnit(Math.max(Math.abs(lo), Math.abs(hi)), base);
    ctx.fillStyle = ink; ctx.font = `600 12px ${sans}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`${title} (${unit})`, x, PAD + 12);
    ctx.font = `12px ${mono}`; ctx.textBaseline = 'middle'; ctx.fillStyle = muted; ctx.strokeStyle = muted; ctx.lineWidth = 1;
    const span = (hi - lo) * k || 1;
    for (const v of niceTicks(lo * k, hi * k, h > 260 ? 6 : 4)) {
      const y = top + h - ((v - lo * k) / span) * h;
      ctx.beginPath(); ctx.moveTo(x + BAR, y); ctx.lineTo(x + BAR + 4, y); ctx.stroke();
      ctx.fillText(`${v > 0 && lo < 0 ? '+' : ''}${fmtSig(v, 3, lang)}`, x + BAR + 8, y);
    }
  }

  // pie: reloj y título
  const fy = PAD + mapH + FOOT / 2 + 2;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillStyle = ink; ctx.font = `500 20px ${mono}`;
  ctx.fillText(o.clock ?? '', PAD, fy);
  if (o.title) {
    ctx.fillStyle = muted; ctx.font = `13px ${sans}`; ctx.textAlign = 'right';
    ctx.fillText(o.zoom > 1.001 ? `${o.title} · ×${fmtSig(o.zoom, 2, lang)}` : o.title, PAD + mapW + GAP + BAR + LABELS, fy, mapW + GAP + BAR + LABELS - 130);
  }
  ctx.restore();
}
