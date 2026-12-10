// Transformada de ondícula continua con la ondícula de Morlet (Torrence y Compo 1998).
import { fft, nextPow2 } from './fft.js';
import { detrend } from './prep.js';

// Periodo de Fourier equivalente a la escala s: T = fourierFactor · s (1,033 para ω0 = 6).
export const fourierFactor = (omega0 = 6) => 4 * Math.PI / (omega0 + Math.sqrt(2 + omega0 * omega0));

// Devuelve la potencia |W|² (Float32Array de nScales × n; fila j = escala j, de periodo
// corto a largo) y, si keepComplex, también las partes real e imaginaria.
//   periodMin, periodMax  en segundos;  dj = fracción de octava entre escalas
//   Normalización T&C: ψ̂(sω) = π^(−1/4) · sqrt(2π s/dt) · H(ω) · exp(−(sω − ω0)²/2)
//   coi[i]      cono de influencia: periodo máximo fiable en la muestra i (tiempo
//               e-folding √2·s desde cada extremo), en segundos
//   ampFactor   una senoide de amplitud A da |W| = A/2 · π^(−1/4) · sqrt(2π s/dt) en su
//               escala, así que A = sqrt(power) · ampFactor[j]
export function cwtMorlet(x, dt, { omega0 = 6, dj = 0.125, periodMin, periodMax, detrendMode = 'linear', keepComplex = false } = {}) {
  const n = x.length, y = detrend(x, detrendMode);
  const nfft = nextPow2(2 * n);                  // relleno con ceros: evita el enrollado circular
  const ff = fourierFactor(omega0);
  periodMin ??= 4 * dt; periodMax ??= n * dt / 2;
  periodMin = Math.max(periodMin, 2 * dt);
  const s0 = periodMin / ff;
  const J = periodMax > periodMin ? Math.floor(Math.log2(periodMax / periodMin) / dj + 1e-9) : 0;
  const nS = J + 1;
  const xr = new Float64Array(nfft), xi = new Float64Array(nfft);
  xr.set(y); fft(xr, xi);
  const scales = new Float64Array(nS), periods = new Float64Array(nS), ampFactor = new Float64Array(nS);
  const power = new Float32Array(nS * n);
  const wre = keepComplex ? new Float32Array(nS * n) : null, wim = keepComplex ? new Float32Array(nS * n) : null;
  const re = new Float64Array(nfft), im = new Float64Array(nfft);
  const dw = 2 * Math.PI / (nfft * dt), pi14 = Math.pow(Math.PI, -0.25);
  for (let j = 0; j < nS; j++) {
    const s = s0 * Math.pow(2, j * dj);
    scales[j] = s; periods[j] = s * ff;
    const norm = pi14 * Math.sqrt(2 * Math.PI * s / dt);
    ampFactor[j] = 2 / norm;
    re.fill(0); im.fill(0);
    for (let k = 1; k <= nfft / 2; k++) {        // solo frecuencias positivas (ondícula analítica)
      const e = s * k * dw - omega0;
      if (e > 6) break;                          // exp(−18) ≈ 1,5e−8: cola despreciable
      if (e < -6) continue;
      const g = norm * Math.exp(-0.5 * e * e);
      re[k] = xr[k] * g; im[k] = xi[k] * g;
    }
    fft(re, im, true);
    const row = j * n;
    for (let i = 0; i < n; i++) {
      power[row + i] = re[i] * re[i] + im[i] * im[i];
      if (keepComplex) { wre[row + i] = re[i]; wim[row + i] = im[i]; }
    }
  }
  const coi = new Float64Array(n);
  for (let i = 0; i < n; i++) coi[i] = ff / Math.SQRT2 * dt * Math.min(i, n - 1 - i);
  return { power, wre, wim, scales, periods, coi, ampFactor, nScales: nS, n, dt, dj, omega0 };
}

// Amplitud equivalente (en las unidades de la serie) en la escala j y la muestra i.
export const cwtAmplitude = (cwt, j, i) => Math.sqrt(cwt.power[j * cwt.n + i]) * cwt.ampFactor[j];

// Espectro global: media temporal de |W|² por escala, solo dentro del cono de influencia.
// NaN en las escalas que no tienen ninguna muestra fiable.
export function globalWavelet(cwt) {
  const { power, periods, coi, nScales, n } = cwt, g = new Float64Array(nScales);
  for (let j = 0; j < nScales; j++) {
    let s = 0, c = 0;
    for (let i = 0; i < n; i++) if (periods[j] <= coi[i]) { s += power[j * n + i]; c++; }
    g[j] = c ? s / c : NaN;
  }
  return g;
}

// Cresta: en cada instante, la escala de mayor AMPLITUD dentro del cono de influencia.
// Devuelve { period (s, interpolado en log), amp, j } por muestra; period = NaN fuera.
export function waveletRidge(cwt) {
  const { power, periods, coi, ampFactor, nScales, n } = cwt;
  const period = new Float64Array(n).fill(NaN), amp = new Float64Array(n).fill(NaN), idx = new Int32Array(n).fill(-1);
  const A = (j, i) => Math.sqrt(power[j * n + i]) * ampFactor[j];
  for (let i = 0; i < n; i++) {
    let best = -1, bv = 0;
    for (let j = 0; j < nScales && periods[j] <= coi[i]; j++) { const v = A(j, i); if (v > bv) { bv = v; best = j; } }
    if (best < 0) continue;
    idx[i] = best; amp[i] = bv;
    let d = 0;
    if (best > 0 && best < nScales - 1) {
      const a = A(best - 1, i), c = A(best + 1, i), den = a - 2 * bv + c;
      if (den < 0) d = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
    }
    period[i] = periods[best] * Math.pow(2, d * cwt.dj);
  }
  return { period, amp, j: idx };
}
