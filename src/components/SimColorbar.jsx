import { useRef, useEffect } from 'react';
import { simPixelColor, isDiverging, VAR_UNITS } from '../utils/simColors';

const VAR_LABELS = { eta: 'η', u: 'u', v: 'v', speed: '|U|', H: 'H' };

// Nice round tick values
function niceTicks(lo, hi, count) {
  const range = hi - lo || 1;
  const raw   = range / count;
  const mag   = Math.pow(10, Math.floor(Math.log10(Math.abs(raw))));
  const norm  = raw / mag;
  const nice  = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
  const step  = nice * mag;
  const start = Math.ceil(lo / step) * step;
  const ticks = [];
  for (let v = start; v <= hi + step * 0.01; v += step)
    ticks.push(Math.round(v * 10000) / 10000);
  return ticks;
}

export default function SimColorbar({ variable, colorRange, eta, bathy, uField, vField, nx, ny, dispH }) {
  const canvasRef = useRef(null);

  // Compute auto range when needed (mirrors SimOverlay logic)
  let lo, hi;
  if (colorRange && !colorRange.auto) {
    lo = colorRange.lo;
    hi = colorRange.hi;
  } else if (eta && bathy) {
    lo = Infinity; hi = -Infinity;
    for (let k = 0; k < nx * ny; k++) {
      const H = Math.max(0, eta[k] - bathy[k]);
      if (H < 0.01) continue;
      let val;
      switch (variable) {
        case 'eta':   val = eta[k]; break;
        case 'u':     val = uField ? uField[k] : 0; break;
        case 'v':     val = vField ? vField[k] : 0; break;
        case 'speed': val = (uField && vField) ? Math.sqrt(uField[k]**2 + vField[k]**2) : 0; break;
        case 'H':     val = H; break;
        default:      val = 0;
      }
      if (val < lo) lo = val;
      if (val > hi) hi = val;
    }
    if (!isFinite(lo)) { lo = -1; hi = 1; }
    if (isDiverging(variable)) {
      const mx = Math.max(Math.abs(lo), Math.abs(hi), 0.001);
      lo = -mx; hi = mx;
    }
  } else {
    lo = -1; hi = 1;
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    const gradH = H - 40;
    const gradY = 20, gradX = 18, barW = 16;
    const range = hi - lo || 1;

    // Gradient bar (drawn top→bottom: hi at top, lo at bottom)
    for (let s = 0; s < gradH; s++) {
      const t   = s / (gradH - 1);
      const val = hi - t * range;
      const [r, g, b] = simPixelColor(variable, val, lo, hi);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(gradX, gradY + s, barW, 1);
    }
    ctx.strokeStyle = '#2b4760';
    ctx.strokeRect(gradX, gradY, barW, gradH);

    // Tick marks and labels
    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.textAlign = 'left';
    niceTicks(lo, hi, 5).forEach(v => {
      const y = gradY + ((hi - v) / range) * gradH;
      ctx.fillStyle = '#647d92';
      ctx.fillRect(gradX + barW, y, 4, 1);
      ctx.fillStyle = '#9db2c2';
      const label = Math.abs(v) >= 100 ? v.toFixed(0)
        : Math.abs(v) >= 1 ? v.toFixed(2)
        : v.toFixed(3);
      ctx.fillText(label, gradX + barW + 6, y + 3);
    });

    // Rotated axis label: "variable (unit)"
    ctx.save();
    ctx.translate(10, gradY + gradH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#9db2c2';
    ctx.font = "9px 'IBM Plex Mono', monospace";
    ctx.textAlign = 'center';
    ctx.fillText(`${VAR_LABELS[variable] || variable} (${VAR_UNITS[variable] || ''})`, 0, 0);
    ctx.restore();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lo, hi, variable, dispH]);

  return (
    <canvas
      ref={canvasRef}
      width={70} height={dispH}
      style={{ display: 'block', flexShrink: 0 }}
    />
  );
}
