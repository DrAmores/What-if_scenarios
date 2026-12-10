// Del registro de las sondas a los resultados que pintan las pestañas. Funciones puras
// (sin React): se llaman desde useMemo.
import {
  timeSlice, decimate, decimationFor, detrend, alignPair, periodogram, welch, crossSpectrum, multisineTransfer, transferMask,
  findPeaks, harmonicFit, halfPowerQ, cwtMorlet, globalWavelet, waveletRidge,
  merianPeriods, quarterWavePeriods,
} from '../../analysis/index.js';

export const VAR = {
  eta:   { sym: 'η',   base: 'm',   get: (s, q) => s.eta[q] },
  u:     { sym: 'u',   base: 'm/s', get: (s, q) => s.u[q] },
  v:     { sym: 'v',   base: 'm/s', get: (s, q) => s.v[q] },
  speed: { sym: '|U|', base: 'm/s', get: (s, q) => Math.hypot(s.u[q], s.v[q]) },
};

const MAX_SPEC = 16384, MAX_WAV = 1024;

export const seriesDt = (s, dt) => (s.t.length > 1 ? s.t[1] - s.t[0] : dt || 1);

// Valores de la variable elegida en el tramo [t1, t2], diezmados a ≤ maxN muestras.
// Devuelve { x: Float64Array, dt, t0 } o null si el tramo tiene menos de 32 muestras.
export function segmentValues(s, variable, dt, t1, t2, maxN = MAX_SPEC) {
  const n = s.t.length;
  if (n < 32) return null;
  const d = seriesDt(s, dt);
  const [i0, i1] = timeSlice(s.t[0], d, n, t1, t2);
  if (i1 - i0 < 32) return null;
  const def = VAR[variable] ?? VAR.eta, raw = new Float64Array(i1 - i0);
  for (let q = i0; q < i1; q++) raw[q - i0] = def.get(s, q);
  const k = decimationFor(raw.length, maxN);
  return { x: k > 1 ? decimate(raw, k) : raw, dt: d * k, t0: s.t[i0] + (k - 1) / 2 * d };
}

// Espectro de una sonda. opts: { method: 'periodogram' | 'welch', window, detrend, segments }
export function computeSpectrum(s, variable, dt, t1, t2, opts) {
  const seg = segmentValues(s, variable, dt, t1, t2);
  if (!seg) return null;
  const { x } = seg, n = x.length;
  const sp = opts.method === 'welch'
    ? welch(x, seg.dt, { nperseg: Math.max(16, Math.floor(2 * n / (opts.segments + 1))), window: opts.window, detrendMode: opts.detrend })
    : periodogram(x, seg.dt, { window: opts.window, detrendMode: opts.detrend, pad: 4 });
  // picos: por encima de T_tramo/3 el registro no contiene bastantes ciclos
  const span = opts.method === 'welch' ? sp.nperseg * seg.dt : sp.duration;
  const fmin = 3 / span;
  const prominence = opts.method === 'welch' ? Math.max(3, 2 * Math.sqrt(sp.ciHi / sp.ciLo)) : 10;
  const peaks = findPeaks(sp.f, sp.psd, { fmin, fmax: 0.4 / seg.dt, count: 4, prominence, smooth: sp.resolution / sp.df });
  // amplitud por ajuste armónico: solo dice algo con líneas espectrales (periodograma de
  // una señal determinista); en un espectro continuo promediado no hay «la» amplitud
  if (opts.method !== 'welch') {
    const y = detrend(x, opts.detrend === 'none' ? 'mean' : opts.detrend);
    for (const p of peaks) p.amp = harmonicFit(y, seg.dt, p.period).amp;
  }
  return { ...sp, peaks, dt: seg.dt, n, fmin, span };
}

// Marcas teóricas de la «regla»: [{ label, period (s) }]
export function theoryMarks(ruler) {
  if (!ruler || ruler.kind === 'off' || !(ruler.L > 0 && ruler.h > 0)) return [];
  const list = ruler.kind === 'merian' ? merianPeriods(ruler.L, ruler.h, 3) : quarterWavePeriods(ruler.L, ruler.h, 3);
  return list.map(m => ({ label: `${ruler.kind === 'merian' ? 'M' : 'Q'}${m.n}`, period: m.period, n: m.n }));
}

// Marca más cercana a un periodo (en log) y cociente medido/teórico.
export function nearestMark(period, marks) {
  let best = null;
  for (const m of marks) { const d = Math.abs(Math.log(period / m.period)); if (!best || d < best.d) best = { ...m, d, ratio: period / m.period }; }
  return best && best.d < Math.log(1.35) ? best : null;
}

// Ondícula de una sonda: escalograma en amplitud, cresta y espectro global.
export function computeWavelet(s, variable, dt, t1, t2) {
  const seg = segmentValues(s, variable, dt, t1, t2, MAX_WAV);
  if (!seg || seg.x.length < 48) return null;
  const n = seg.x.length, dur = n * seg.dt;
  const periodMin = Math.max(4 * seg.dt, 30), periodMax = dur / 2;
  if (!(periodMax > 2 * periodMin)) return null;
  const cw = cwtMorlet(seg.x, seg.dt, { periodMin, periodMax, dj: 0.1 });
  const g = globalWavelet(cw), ridge = waveletRidge(cw);
  const gAmp = new Float64Array(cw.nScales);
  for (let j = 0; j < cw.nScales; j++) gAmp[j] = Math.sqrt(g[j]) * cw.ampFactor[j];
  let amax = 0;                                   // máximo de amplitud dentro del cono
  for (let j = 0; j < cw.nScales; j++) {
    const row = j * n, af = cw.ampFactor[j], p = cw.periods[j];
    for (let i = 0; i < n; i++) if (p <= cw.coi[i]) { const a = Math.sqrt(cw.power[row + i]) * af; if (a > amax) amax = a; }
  }
  return { cw, ridge, gAmp, amax, t0: seg.t0, dt: seg.dt, n, periodMin: cw.periods[0], periodMax: cw.periods[cw.nScales - 1] };
}

// Función de transferencia entre una entrada { t0, eta } y una sonda de salida (siempre η).
//   input     { t0, eta } con el mismo dt que la sonda
//   segments  nº de segmentos de Welch, o 'P' / 'auto' para usar un periodo de repetición
//             del forzamiento por segmento (multisineTransfer) cuando el registro alcanza
//   repeat    periodo de repetición del forzamiento de banda ancha (s), o Infinity
//   band      [Tmin, Tmax] forzados (s), o null
export function computeTransfer(input, out, dt, t1, t2, { segments = 8, mode = 'auto', window = 'hann', repeat = Infinity, band = null } = {}) {
  if (!input || !out || out.t.length < 64 || input.eta.length < 64) return null;
  const d = seriesDt(out, dt);
  const pair = alignPair(input.t0, input.eta, out.t[0], out.eta, d, t1, t2);
  if (!pair || pair.n < 128) return null;
  const k = decimationFor(pair.n, MAX_SPEC), dtd = d * k;
  const x = decimate(pair.a, k), y = decimate(pair.b, k), n = Math.min(x.length, y.length);
  const canLines = Number.isFinite(repeat) && !!band && n * dtd >= 1.25 * repeat;
  let tf = null;
  if (canLines && mode !== 'welch') tf = multisineTransfer(x.subarray(0, n), y.subarray(0, n), dtd, repeat, { kmin: repeat / band[1] - 1e-6, kmax: repeat / band[0] + 1e-6 });
  if (!tf) {
    let nperseg = Math.max(32, Math.floor(2 * n / (segments + 1)));
    if (repeat / dtd < nperseg) nperseg = Math.max(32, Math.floor(repeat / dtd));
    tf = crossSpectrum(x.subarray(0, n), y.subarray(0, n), dtd, { nperseg, window });
  }
  const fmin = Math.max(tf.lines ? 0 : 2 / (tf.nperseg * dtd), band ? 1 / band[1] : 0) * 0.999, fmax = Math.min(0.4 / dtd, band ? 1 / band[0] : Infinity) * 1.001;
  const mask = transferMask(tf, { fmin, fmax, floor: 1e-3 });
  const peaks = findPeaks(tf.f, tf.gain, { mask, prominence: 1.25, smooth: tf.lines ? 0 : 1, count: 3, floor: 0.05 });
  for (const p of peaks) { p.phase = tf.phase[p.k]; p.coh = tf.coh[p.k]; p.q = halfPowerQ(tf.f, tf.gain, p.k, { mask }); }
  peaks.sort((a, b) => b.period - a.period);      // el modo fundamental, primero
  let gmax = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && tf.gain[i] > gmax) gmax = tf.gain[i];
  return { ...tf, mask, peaks, gmax, dt: dtd, n, fmin, fmax, canLines, t0: pair.t0, t1: pair.t0 + (pair.n - 1) * d };
}
