import { useRef, useEffect } from 'react';

const HISTORY_LEN = 400; // number of samples kept
const VAR_LABELS  = { eta: 'η (m)', u: 'u (m/s)', v: 'v (m/s)', speed: '|U| (m/s)', H: 'H (m)' };

export default function TimeSeriesPanel({ history, variable, cell, onClose }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !history || history.length < 2) return;
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    const pad = { top: 10, right: 10, bottom: 24, left: 44 };
    const pw = W - pad.left - pad.right;
    const ph = H - pad.top  - pad.bottom;

    // Data range
    let lo = Infinity, hi = -Infinity;
    for (const d of history) {
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    if (lo === hi) { lo -= 0.1; hi += 0.1; }
    // Symmetrize for diverging vars
    if (variable === 'eta' || variable === 'u' || variable === 'v') {
      const mx = Math.max(Math.abs(lo), Math.abs(hi), 0.001);
      lo = -mx; hi = mx;
    }

    // Background
    ctx.fillStyle = '#0a131c';
    ctx.fillRect(0, 0, W, H);

    // Zero line
    if (lo < 0 && hi > 0) {
      const zy = pad.top + ph * (1 - (0 - lo) / (hi - lo));
      ctx.strokeStyle = '#2b4760';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.left, zy); ctx.lineTo(pad.left + pw, zy); ctx.stroke();
    }

    // Grid lines (3 horizontal)
    ctx.strokeStyle = '#1f3447';
    ctx.lineWidth = 1;
    ctx.font = "9px 'IBM Plex Mono', monospace";
    ctx.fillStyle = '#647d92';
    ctx.textAlign = 'right';
    for (let ti = 0; ti <= 4; ti++) {
      const v = lo + (hi - lo) * (ti / 4);
      const y = pad.top + ph * (1 - (v - lo) / (hi - lo));
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + pw, y); ctx.stroke();
      ctx.fillText(v.toFixed(2), pad.left - 3, y + 3);
    }

    // Data line
    ctx.strokeStyle = '#5cc6e0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let idx = 0; idx < history.length; idx++) {
      const x = pad.left + (idx / (history.length - 1)) * pw;
      const y = pad.top  + ph * (1 - (history[idx] - lo) / (hi - lo));
      idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Axis labels
    ctx.fillStyle = '#9db2c2';
    ctx.textAlign = 'center';
    ctx.fillText(VAR_LABELS[variable] || variable, W / 2, H - 4);
  }, [history, variable]);

  const label = cell ? `i=${cell.i}, j=${cell.j}` : '';

  return (
    <div style={{
      position: 'absolute', bottom: 0, left: 0, right: 0,
      background: 'rgba(10,19,28,0.94)',
      borderTop: '1px solid var(--border)',
      backdropFilter: 'blur(4px)',
      padding: '5px 9px 3px',
      pointerEvents: 'auto',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 2 }}>
        <span style={{ fontSize: 10, color: 'var(--text-muted)', flex: 1, letterSpacing: '0.3px' }}>
          Time series · <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-faint)' }}>{label}</span>
        </span>
        <button onClick={onClose} style={{
          background: 'none', border: 'none', color: 'var(--text-faint)',
          cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '0 2px',
        }}>✕</button>
      </div>
      <canvas ref={canvasRef} width={500} height={90}
        style={{ display: 'block', width: '100%', height: 90 }} />
    </div>
  );
}

// Ring buffer helper — returns last HISTORY_LEN values as an array
export function appendHistory(prev, value) {
  const next = prev ? [...prev, value] : [value];
  return next.length > HISTORY_LEN ? next.slice(next.length - HISTORY_LEN) : next;
}
