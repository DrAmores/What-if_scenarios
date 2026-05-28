// Shared simulation colormaps used by SimOverlay and SimColorbar.

export function divergeColor(t) {
  const c = Math.max(-1, Math.min(1, t));
  if (c >= 0) return [255, Math.round(255 * (1 - c)), Math.round(255 * (1 - c))];
  return [Math.round(255 * (1 + c)), Math.round(255 * (1 + c)), 255];
}

export function seqBlueColor(t) {
  const c = Math.max(0, Math.min(1, t));
  return [Math.round(220 * (1 - c)), Math.round(230 * (1 - c)), 255];
}

export function heatColor(t) {
  const c = Math.max(0, Math.min(1, t));
  return [255, Math.round(220 * (1 - c * 0.8)), Math.round(200 * (1 - c))];
}

export function isDiverging(variable) {
  return variable === 'eta' || variable === 'u' || variable === 'v';
}

// Returns [r, g, b] for a value in [lo, hi] for the given variable.
export function simPixelColor(variable, value, lo, hi) {
  if (variable === 'speed' || variable === 'H') {
    const t = hi > lo ? (value - lo) / (hi - lo) : 0;
    return variable === 'speed' ? heatColor(t) : seqBlueColor(t);
  }
  const mid  = (lo + hi) / 2;
  const half = Math.max(Math.abs(hi - mid), Math.abs(lo - mid), 0.001);
  return divergeColor((value - mid) / half);
}

export const VAR_UNITS = { eta: 'm', u: 'm/s', v: 'm/s', speed: 'm/s', H: 'm' };
