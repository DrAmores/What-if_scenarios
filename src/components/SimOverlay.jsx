import { useRef, useEffect } from 'react';
import { simPixelColor, isDiverging } from '../utils/simColors';

function getFieldValue(variable, k, eta, uField, vField, bathy) {
  switch (variable) {
    case 'eta':   return eta    ? eta[k]    : 0;
    case 'u':     return uField ? uField[k] : 0;
    case 'v':     return vField ? vField[k] : 0;
    case 'speed': return (uField && vField) ? Math.sqrt(uField[k] ** 2 + vField[k] ** 2) : 0;
    case 'H':     return (eta && bathy) ? Math.max(0, eta[k] - bathy[k]) : 0;
    default:      return 0;
  }
}

export default function SimOverlay({
  eta, uField, vField, bathy,
  nx, ny, dispW, dispH,
  variable = 'eta',
  colorRange,        // { auto, lo, hi }
  selectedCell,
  onCellClick,
  overlayCanvasRef,
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!eta || !bathy) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(nx, ny);
    const px  = img.data;

    // Determine color range
    let lo, hi;
    if (colorRange && !colorRange.auto) {
      lo = colorRange.lo;
      hi = colorRange.hi;
    } else {
      lo = Infinity; hi = -Infinity;
      for (let k = 0; k < nx * ny; k++) {
        const H = Math.max(0, eta[k] - bathy[k]);
        if (H < 0.01) continue;
        const val = getFieldValue(variable, k, eta, uField, vField, bathy);
        if (val < lo) lo = val;
        if (val > hi) hi = val;
      }
      if (!isFinite(lo)) { lo = -1; hi = 1; }
      if (isDiverging(variable)) {
        const mx = Math.max(Math.abs(lo), Math.abs(hi), 0.001);
        lo = -mx; hi = mx;
      }
    }

    for (let k = 0; k < nx * ny; k++) {
      const H    = Math.max(0, eta[k] - bathy[k]);
      const base = k * 4;
      if (H < 0.01) { px[base + 3] = 0; continue; }
      const val = getFieldValue(variable, k, eta, uField, vField, bathy);
      const [r, g, b] = simPixelColor(variable, val, lo, hi);
      px[base] = r; px[base + 1] = g; px[base + 2] = b; px[base + 3] = 220;
    }

    // Highlight selected cell
    if (selectedCell) {
      const base = (selectedCell.j * nx + selectedCell.i) * 4;
      px[base] = 255; px[base + 1] = 255; px[base + 2] = 0; px[base + 3] = 255;
    }

    ctx.putImageData(img, 0, 0);
  }, [eta, uField, vField, bathy, nx, ny, variable, colorRange, selectedCell]);

  const handleClick = e => {
    if (!onCellClick) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const i = Math.min(nx - 1, Math.max(0, Math.floor((e.clientX - rect.left) / rect.width  * nx)));
    const j = Math.min(ny - 1, Math.max(0, Math.floor((e.clientY - rect.top)  / rect.height * ny)));
    onCellClick(i, j);
  };

  return (
    <canvas
      ref={el => { canvasRef.current = el; if (overlayCanvasRef) overlayCanvasRef.current = el; }}
      width={nx} height={ny}
      onClick={handleClick}
      style={{
        position: 'absolute', top: 0, left: 0,
        width: dispW, height: dispH,
        imageRendering: 'pixelated',
        cursor: 'crosshair',
        pointerEvents: 'auto',
      }}
    />
  );
}
