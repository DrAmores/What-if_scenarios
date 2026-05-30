import { useRef, useEffect, useCallback, useMemo } from 'react';
import { bathyColor, sizingColor } from '../utils/colormap';

const MAX_W = 960;
const MAX_H = 680;

export default function BathyCanvas({ bathy, sizing, showSizing, onBrush, nx, ny, tick, children, colorbar, baseCanvasRef }) {
  const canvasRef = useRef(null);
  const barRef    = useRef(null);
  const painting  = useRef(false);

  const scale = Math.min(MAX_W / nx, MAX_H / ny, 8);
  const dispW = Math.round(nx * scale);
  const dispH = Math.round(ny * scale);

  // Recompute min/max whenever data actually changes (driven by tick)
  const { minDepth, maxElev } = useMemo(() => {
    let minD = 0, maxE = 0;
    for (let k = 0; k < bathy.length; k++) {
      if (bathy[k] < minD) minD = bathy[k];
      if (bathy[k] > maxE) maxE = bathy[k];
    }
    return { minDepth: minD, maxElev: maxE };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, nx, ny]); // tick drives recalc; bathy is same mutable ref

  // Redraw canvas on each tick
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(nx, ny);
    const px  = img.data;

    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        let [r, g, b] = bathyColor(bathy[k], minDepth, maxElev);
        if (showSizing) {
          const [or, og, ob, oa] = sizingColor(sizing[k]);
          if (oa > 0) {
            const a = oa / 255;
            r = Math.round(r * (1 - a) + or * a);
            g = Math.round(g * (1 - a) + og * a);
            b = Math.round(b * (1 - a) + ob * a);
          }
        }
        const base = k * 4;
        px[base] = r; px[base + 1] = g; px[base + 2] = b; px[base + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, showSizing, minDepth, maxElev, nx, ny]);

  // Redraw colorbar when range or display height changes
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const bW = bar.width, bH = bar.height;
    const ctx = bar.getContext('2d');
    ctx.clearRect(0, 0, bW, bH);

    const gradH = bH - 40;
    const gradY = 20, gradX = 18, barW = 16;
    const totalRange = maxElev - minDepth || 1;

    for (let s = 0; s < gradH; s++) {
      const t = s / (gradH - 1);
      const [r, g, b] = bathyColor(maxElev - t * totalRange, minDepth, maxElev);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(gradX, gradY + s, barW, 1);
    }
    ctx.strokeStyle = '#2b4760';
    ctx.strokeRect(gradX, gradY, barW, gradH);

    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.textAlign = 'left';
    niceTicks(minDepth, maxElev, 6).forEach(v => {
      const y = gradY + ((maxElev - v) / totalRange) * gradH;
      ctx.fillStyle = '#647d92';
      ctx.fillRect(gradX + barW, y, 4, 1);
      ctx.fillStyle = '#9db2c2';
      ctx.fillText(v >= 0 ? `+${v}` : `${v}`, gradX + barW + 6, y + 3);
    });

    ctx.save();
    ctx.translate(10, gradY + gradH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#9db2c2';
    ctx.font = "9px 'IBM Plex Mono', monospace";
    ctx.textAlign = 'center';
    ctx.fillText('m', 0, 0);
    ctx.restore();
  }, [minDepth, maxElev, dispH]);

  const getCellFromEvent = useCallback(e => {
    const rect = canvasRef.current.getBoundingClientRect();
    return [
      Math.min(nx - 1, Math.max(0, Math.floor((e.clientX - rect.left) / rect.width  * nx))),
      Math.min(ny - 1, Math.max(0, Math.floor((e.clientY - rect.top)  / rect.height * ny))),
    ];
  }, [nx, ny]);

  const handlePointerDown = useCallback(e => {
    painting.current = true;
    canvasRef.current.setPointerCapture(e.pointerId);
    onBrush(...getCellFromEvent(e));
  }, [onBrush, getCellFromEvent]);

  const handlePointerMove = useCallback(e => {
    if (!painting.current) return;
    onBrush(...getCellFromEvent(e));
  }, [onBrush, getCellFromEvent]);

  const handlePointerUp = useCallback(() => { painting.current = false; }, []);

  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 6 }}>
      <div style={{ position: 'relative', width: dispW, height: dispH }}>
      <canvas
        ref={el => { canvasRef.current = el; if (baseCanvasRef) baseCanvasRef.current = el; }}
        width={nx} height={ny}
        style={{
          width: dispW, height: dispH,
          cursor: 'crosshair', display: 'block', borderRadius: 4,
          imageRendering: 'auto',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      />
      {children}
      </div>
      {colorbar ?? (
        <canvas
          ref={barRef}
          width={70} height={dispH}
          style={{ display: 'block', flexShrink: 0 }}
        />
      )}
    </div>
  );
}

function niceTicks(min, max, count) {
  const range = max - min || 1;
  const raw   = range / count;
  const mag   = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm  = raw / mag;
  const nice  = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
  const step  = nice * mag;
  const start = Math.ceil(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step * 0.01; v += step)
    ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}
