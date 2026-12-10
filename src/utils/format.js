// Formato de cifras, tiempos y unidades para la interfaz (independiente de React).

export function fmtClock(s) {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), ss = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

// Número con el separador decimal del idioma. digits = decimales fijos.
export function fmtNum(v, digits = 2, lang = 'en') {
  if (!Number.isFinite(v)) return '–';
  return v.toLocaleString(lang === 'es' ? 'es-ES' : 'en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
}

// Hasta `sig` cifras significativas, sin ceros de relleno.
export function fmtSig(v, sig = 3, lang = 'en') {
  if (!Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  const d = Math.max(0, Math.min(6, sig - 1 - Math.floor(Math.log10(Math.abs(v)))));
  return Number(v.toFixed(d)).toLocaleString(lang === 'es' ? 'es-ES' : 'en-GB', { maximumFractionDigits: d, useGrouping: false });
}

// Unidad legible según la magnitud: un eje de ±4 mm no debe rotular «0.00 m».
//   base 'm'   → mm | cm | m        base 'm/s' → cm/s | m/s        base 's' → s | min | h
export function pickUnit(maxAbs, base) {
  if (base === 'm') {
    if (maxAbs < 0.02) return { unit: 'mm', k: 1000 };
    if (maxAbs < 1)    return { unit: 'cm', k: 100 };
    return { unit: 'm', k: 1 };
  }
  if (base === 'm/s') {
    if (maxAbs < 0.1) return { unit: 'cm/s', k: 100 };
    return { unit: 'm/s', k: 1 };
  }
  if (base === 's') {
    if (maxAbs < 180)   return { unit: 's', k: 1 };
    if (maxAbs < 10800) return { unit: 'min', k: 1 / 60 };
    return { unit: 'h', k: 1 / 3600 };
  }
  return { unit: base, k: 1 };
}

// Marcas «redondas» entre lo y hi (≈ n).
export function niceTicks(lo, hi, n = 5) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / n, e = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / e;
  const step = (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * e;
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

export function fmtKm(m, lang) {
  return m >= 10000 ? `${fmtNum(m / 1000, 0, lang)} km` : m >= 1000 ? `${fmtNum(m / 1000, 1, lang)} km` : `${fmtNum(m, 0, lang)} m`;
}

export const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function compassIndex(deg) { return Math.round((((deg % 360) + 360) % 360) / 45) % 8; }

export function cssVar(name, fallback = '') {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}
