// Espectros de Fourier: periodograma, Welch, espectro cruzado (función de transferencia
// y coherencia), detección de picos, ajuste armónico y factor de calidad.
//   PSD unilateral en unidades²/Hz:  Σ psd · df = varianza de la serie.
import { fft, nextPow2 } from './fft.js';
import { detrend, makeWindow } from './prep.js';
import { psdConfidence, coherenceSignificance } from './stats.js';

// Periodograma con ventana. pad: factor de relleno con ceros (interpola el espectro; NO
// mejora la resolución real, que es `resolution` ≈ enbw/(N·dt)).
export function periodogram(x, dt, { detrendMode = 'linear', window = 'hann', pad = 1, level = 0.95 } = {}) {
  const n = x.length, y = detrend(x, detrendMode), w = makeWindow(n, window);
  const nfft = nextPow2(Math.max(2, Math.round(n * pad)));
  const re = new Float64Array(nfft), im = new Float64Array(nfft);
  let sw = 0, sw2 = 0;
  for (let i = 0; i < n; i++) { re[i] = y[i] * w[i]; sw += w[i]; sw2 += w[i] * w[i]; }
  fft(re, im);
  const nf = nfft / 2 + 1, f = new Float64Array(nf), psd = new Float64Array(nf);
  const df = 1 / (nfft * dt), scale = dt / sw2;
  for (let k = 0; k < nf; k++) {
    f[k] = k * df;
    psd[k] = (re[k] * re[k] + im[k] * im[k]) * scale * (k === 0 || k === nfft / 2 ? 1 : 2);
  }
  const [ciLo, ciHi] = psdConfidence(2, level);
  // anchura de banda equivalente de ruido de la ventana, en Hz
  const resolution = n * sw2 / (sw * sw) / (n * dt);
  return { f, psd, df, K: 1, nu: 2, ciLo, ciHi, resolution, nperseg: n, duration: n * dt };
}

// Welch: media de periodogramas de segmentos solapados.
//   nperseg  longitud del segmento (si no es potencia de 2 se rellena con ceros)
//   overlap  fracción de solape; cada segmento se destendencia y se enventana
// nu = grados de libertad equivalentes. Con segmentos independientes nu = 2K; con solape
// están correlados: nu = 2K / (1 + 2 Σ_m (1 − m/K) c_m²), con c_m la correlación de la
// ventana desplazada m pasos (Welch 1967; Hann al 50 %: c_1 = 1/6 → nu ≈ 36K²/(19K − 1)).
export function welch(x, dt, { nperseg = 1024, overlap = 0.5, window = 'hann', detrendMode = 'linear', level = 0.95 } = {}) {
  const n = x.length;
  nperseg = Math.max(2, Math.min(Math.floor(nperseg), n));
  const step = Math.max(1, Math.round(nperseg * (1 - overlap)));
  const K = Math.floor((n - nperseg) / step) + 1;
  const nfft = nextPow2(nperseg), nf = nfft / 2 + 1;
  const w = makeWindow(nperseg, window);
  let sw = 0, sw2 = 0; for (let i = 0; i < nperseg; i++) { sw += w[i]; sw2 += w[i] * w[i]; }
  const psd = new Float64Array(nf), re = new Float64Array(nfft), im = new Float64Array(nfft);
  for (let s = 0; s < K; s++) {
    const seg = detrend(x.subarray(s * step, s * step + nperseg), detrendMode);
    re.fill(0); im.fill(0);
    for (let i = 0; i < nperseg; i++) re[i] = seg[i] * w[i];
    fft(re, im);
    for (let k = 0; k < nf; k++) psd[k] += re[k] * re[k] + im[k] * im[k];
  }
  const df = 1 / (nfft * dt), scale = dt / (sw2 * K), f = new Float64Array(nf);
  for (let k = 0; k < nf; k++) { f[k] = k * df; psd[k] *= scale * (k === 0 || k === nfft / 2 ? 1 : 2); }
  const nu = welchDof(w, sw2, step, K);
  const [ciLo, ciHi] = psdConfidence(nu, level);
  return { f, psd, df, K, nu, ciLo, ciHi, resolution: nperseg * sw2 / (sw * sw) / (nperseg * dt), nperseg, duration: n * dt };
}

function welchDof(w, sw2, step, K) {
  const nperseg = w.length;
  let corr = 0;
  for (let m = 1; m < K && m * step < nperseg; m++) {
    let c = 0; for (let i = 0; i + m * step < nperseg; i++) c += w[i] * w[i + m * step];
    c /= sw2; corr += (1 - m / K) * c * c;
  }
  return 2 * K / (1 + 2 * corr);
}

// Espectro cruzado por Welch entre x (entrada, p. ej. sonda exterior u onda incidente) e
// y (salida, sonda interior).
//   gain   = |Pxy| / Pxx          estimador H1 de |H(f)|: el factor de amplificación
//   gainA  = sqrt(Pyy / Pxx)      cociente de amplitudes (no descuenta lo incoherente)
//   coh    = |Pxy|² / (Pxx·Pyy)   coherencia cuadrática (solo tiene sentido con K > 1)
//   phase  = arg(Pxy), en grados  > 0: y adelantada respecto a x. Una copia retardada
//                                 y(t) = x(t − τ) da phase = −360·f·τ; un resonador en
//                                 su pico, −90°.
//   cohSig = coherencia mínima significativa al nivel pedido
export function crossSpectrum(x, y, dt, { nperseg = 1024, overlap = 0.5, window = 'hann', detrendMode = 'linear', level = 0.95 } = {}) {
  const n = Math.min(x.length, y.length);
  nperseg = Math.max(2, Math.min(Math.floor(nperseg), n));
  const step = Math.max(1, Math.round(nperseg * (1 - overlap)));
  const K = Math.floor((n - nperseg) / step) + 1;
  const nfft = nextPow2(nperseg), nf = nfft / 2 + 1;
  const w = makeWindow(nperseg, window);
  let sw = 0, sw2 = 0; for (let i = 0; i < nperseg; i++) { sw += w[i]; sw2 += w[i] * w[i]; }
  const Pxx = new Float64Array(nf), Pyy = new Float64Array(nf), Cr = new Float64Array(nf), Ci = new Float64Array(nf);
  const xr = new Float64Array(nfft), xi = new Float64Array(nfft), yr = new Float64Array(nfft), yi = new Float64Array(nfft);
  for (let s = 0; s < K; s++) {
    const a = detrend(x.subarray(s * step, s * step + nperseg), detrendMode);
    const b = detrend(y.subarray(s * step, s * step + nperseg), detrendMode);
    xr.fill(0); xi.fill(0); yr.fill(0); yi.fill(0);
    for (let i = 0; i < nperseg; i++) { xr[i] = a[i] * w[i]; yr[i] = b[i] * w[i]; }
    fft(xr, xi); fft(yr, yi);
    for (let k = 0; k < nf; k++) {
      Pxx[k] += xr[k] * xr[k] + xi[k] * xi[k];
      Pyy[k] += yr[k] * yr[k] + yi[k] * yi[k];
      Cr[k] += xr[k] * yr[k] + xi[k] * yi[k];    // conj(X)·Y
      Ci[k] += xr[k] * yi[k] - xi[k] * yr[k];
    }
  }
  const df = 1 / (nfft * dt), scale = 2 * dt / (sw2 * K);
  const f = new Float64Array(nf), gain = new Float64Array(nf), gainA = new Float64Array(nf),
        coh = new Float64Array(nf), phase = new Float64Array(nf);
  for (let k = 0; k < nf; k++) {
    f[k] = k * df;
    const c2 = Cr[k] * Cr[k] + Ci[k] * Ci[k];
    gain[k]  = Pxx[k] > 0 ? Math.sqrt(c2) / Pxx[k] : NaN;
    gainA[k] = Pxx[k] > 0 ? Math.sqrt(Pyy[k] / Pxx[k]) : NaN;
    coh[k]   = Pxx[k] > 0 && Pyy[k] > 0 ? c2 / (Pxx[k] * Pyy[k]) : NaN;
    phase[k] = Math.atan2(Ci[k], Cr[k]) * 180 / Math.PI;
    Pxx[k] *= scale; Pyy[k] *= scale;
  }
  const nu = welchDof(w, sw2, step, K);
  return { f, Pxx, Pyy, gain, gainA, coh, phase, K, nu, df, cohSig: coherenceSignificance(nu, level),
           resolution: nperseg * sw2 / (sw * sw) / (nperseg * dt), nperseg, duration: n * dt };
}

// Función de transferencia con una entrada PERIÓDICA de periodo P (el forzamiento de
// «banda ancha» del simulador es una suma de senoides de periodos P/k: un peine de
// líneas). Welch con segmentos más cortos que la memoria del resonador (≈ Q·T/π) pierde
// coherencia justo en el pico; aquí cada segmento dura exactamente un periodo de
// repetición, sin ventana: la entrada y la respuesta estacionaria son periódicas en el
// segmento, no hay fugas y H se evalúa solo en las líneas f_k = k/P.
//   skip   fracción de P que se descarta al principio (transitorio de arranque); los K
//          segmentos son los últimos K periodos enteros del registro
// Devuelve lo mismo que crossSpectrum (con f[k] = k/P, df = resolution = 1/P y
// lines: true), o null si el registro no llega a (1 + skip)·P.
export function multisineTransfer(x, y, dt, P, { kmin = 1, kmax = Infinity, skip = 0.25, level = 0.95 } = {}) {
  const n = Math.min(x.length, y.length), N = Math.round(P / dt);
  const K = Math.floor((n * dt - skip * P) / P + 1e-9);
  if (!(P > 0) || N < 16 || K < 1 || K * N > n) return null;
  const start = n - K * N;
  kmin = Math.max(1, Math.ceil(kmin)); kmax = Math.min(Math.floor(kmax), Math.floor(N / 2) - 1);
  if (kmax < kmin) return null;
  const nf = kmax + 2;
  const f = new Float64Array(nf), Pxx = new Float64Array(nf), Pyy = new Float64Array(nf), gain = new Float64Array(nf).fill(NaN),
        gainA = new Float64Array(nf).fill(NaN), coh = new Float64Array(nf).fill(NaN), phase = new Float64Array(nf).fill(NaN);
  const mx = new Float64Array(K), my = new Float64Array(K);
  for (let s = 0; s < K; s++) {
    let a = 0, b = 0;
    for (let i = 0; i < N; i++) { a += x[start + s * N + i]; b += y[start + s * N + i]; }
    mx[s] = a / N; my[s] = b / N;
  }
  const scale = 2 * dt / (N * K);
  for (let k = 0; k < nf; k++) f[k] = k / P;
  for (let k = kmin; k <= kmax; k++) {
    const w = 2 * Math.PI * k * dt / P, cw = Math.cos(w), sw = Math.sin(w);
    let pxx = 0, pyy = 0, cr = 0, ci = 0;
    for (let s = 0; s < K; s++) {
      const i0 = start + s * N;
      let c = Math.cos(w * i0), sn = Math.sin(w * i0), xr = 0, xi = 0, yr = 0, yi = 0;
      for (let i = 0; i < N; i++) {
        const a = x[i0 + i] - mx[s], b = y[i0 + i] - my[s];
        xr += a * c; xi -= a * sn; yr += b * c; yi -= b * sn;
        const t = c * cw - sn * sw; sn = sn * cw + c * sw; c = t;
      }
      pxx += xr * xr + xi * xi; pyy += yr * yr + yi * yi;
      cr += xr * yr + xi * yi; ci += xr * yi - xi * yr;
    }
    const c2 = cr * cr + ci * ci;
    if (pxx > 0) { gain[k] = Math.sqrt(c2) / pxx; gainA[k] = Math.sqrt(pyy / pxx); }
    if (pxx > 0 && pyy > 0) coh[k] = c2 / (pxx * pyy);
    phase[k] = Math.atan2(ci, cr) * 180 / Math.PI;
    Pxx[k] = pxx * scale; Pyy[k] = pyy * scale;
  }
  const nu = 2 * K;
  return { f, Pxx, Pyy, gain, gainA, coh, phase, K, nu, df: 1 / P, cohSig: K > 1 ? coherenceSignificance(nu, level) : 0,
           resolution: 1 / P, nperseg: N, duration: K * N * dt, lines: true, tStart: start * dt };
}

// Máscara de fiabilidad de una función de transferencia: coherencia significativa y
// entrada con energía (Pxx por encima de una fracción de su máximo en la banda).
export function transferMask(tf, { fmin = 0, fmax = Infinity, floor = 1e-3, minCoh } = {}) {
  const { f, Pxx, coh } = tf, n = f.length, ok = new Uint8Array(n);
  const thr = Math.max(minCoh ?? 0, tf.K > 1 ? tf.cohSig : 0);
  let pmax = 0;
  for (let k = 1; k < n; k++) if (f[k] >= fmin && f[k] <= fmax && Pxx[k] > pmax) pmax = Pxx[k];
  for (let k = 1; k < n; k++) ok[k] = f[k] >= fmin && f[k] <= fmax && Pxx[k] > floor * pmax && coh[k] >= thr ? 1 : 0;
  return ok;
}

// Picos de un espectro. Un máximo local no basta: los lóbulos laterales de la ventana y
// el rizado del relleno con ceros también lo son. Por eso:
//   1. se suaviza la curva con una media móvil de ±smooth muestras (pásese la resolución
//      real en muestras, resolution/df): los nulos entre lóbulos se rellenan y la falda
//      de un pico queda monótona;
//   2. se exige PROMINENCIA: el pico debe sobresalir un factor `prominence` sobre el más
//      alto de los dos valles que lo separan de algo mayor (o del borde);
//   3. se descarta lo que quede por debajo de `floor` veces el pico mayor.
// La posición se afina sobre la curva original con una parábola en log.
// Devuelve [{ k, f, period, value, prominence }] ordenados de mayor a menor.
export function findPeaks(f, psd, { fmin = 0, fmax = Infinity, count = 5, prominence = 3, smooth = 0, floor = 1e-4, mask = null } = {}) {
  const n = f.length, out = [];
  const usable = k => k >= 0 && k < n && (!mask || mask[k]) && psd[k] > 0 && Number.isFinite(psd[k]) && f[k] >= fmin && f[k] <= fmax;
  const h = Math.max(0, Math.round(smooth));
  const y = new Float64Array(n).fill(NaN);
  for (let k = 0; k < n; k++) {
    if (!usable(k)) continue;
    if (!h) { y[k] = psd[k]; continue; }
    let s = 0, c = 0;
    for (let j = k - h; j <= k + h; j++) if (usable(j)) { s += psd[j]; c++; }
    y[k] = s / c;
  }
  const ok = k => k >= 0 && k < n && y[k] === y[k];
  let top = 0;
  for (let k = 0; k < n; k++) if (ok(k) && y[k] > top) top = y[k];
  for (let k = 0; k < n; k++) {
    if (!ok(k) || y[k] < floor * top) continue;
    const l = ok(k - 1) ? y[k - 1] : -Infinity, r = ok(k + 1) ? y[k + 1] : -Infinity;
    if (!(y[k] > l && y[k] >= r) || (l === -Infinity && r === -Infinity)) continue;
    let lmin = y[k], rmin = y[k];
    for (let j = k - 1; ok(j) && y[j] <= y[k]; j--) if (y[j] < lmin) lmin = y[j];
    for (let j = k + 1; ok(j) && y[j] <= y[k]; j++) if (y[j] < rmin) rmin = y[j];
    const prom = y[k] / Math.max(lmin, rmin, Number.MIN_VALUE);
    if (prom < prominence) continue;
    let kp = k;                                   // máximo de la curva original cerca del suavizado
    for (let j = k - h; j <= k + h; j++) if (usable(j) && psd[j] > psd[kp]) kp = j;
    let fp = f[kp];
    if (usable(kp - 1) && usable(kp + 1)) {
      const a = Math.log(psd[kp - 1]), b = Math.log(psd[kp]), c = Math.log(psd[kp + 1]);
      const den = a - 2 * b + c;
      if (den < 0) fp = f[kp] + Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) * (f[kp + 1] - f[kp]);
    }
    if (out.length && out[out.length - 1].k === kp) continue;
    out.push({ k: kp, f: fp, period: 1 / fp, value: psd[kp], prominence: prom });
  }
  return out.sort((p, q) => q.value - p.value).slice(0, count);
}

// Amplitud y fase de una componente de periodo conocido por mínimos cuadrados (análisis
// armónico de una frecuencia): x ≈ mean + a·cos(ωt) + b·sin(ωt), t = i·dt.
export function harmonicFit(x, dt, period) {
  const w = 2 * Math.PI / period, n = x.length;
  let sc = 0, ss = 0, scc = 0, sss = 0, scs = 0, sx = 0, sxc = 0, sxs = 0;
  for (let i = 0; i < n; i++) {
    const c = Math.cos(w * i * dt), s = Math.sin(w * i * dt);
    sc += c; ss += s; scc += c * c; sss += s * s; scs += c * s; sx += x[i]; sxc += x[i] * c; sxs += x[i] * s;
  }
  const A = [[n, sc, ss], [sc, scc, scs], [ss, scs, sss]], B = [sx, sxc, sxs];   // sistema normal 3×3 (Cramer)
  const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const rep = c => A.map((r, i) => r.map((v, j) => (j === c ? B[i] : v)));
  const D = det(A);
  if (!(Math.abs(D) > 0)) return { amp: NaN, phase: NaN, mean: NaN };
  const a = det(rep(1)) / D, b = det(rep(2)) / D;
  return { amp: Math.hypot(a, b), phase: Math.atan2(b, a) * 180 / Math.PI, mean: det(rep(0)) / D };
}

// Factor de calidad de un pico por su anchura a media potencia: Q = f0 / (f2 − f1), con
// f1 y f2 los cruces de y = y(k)/ratio a cada lado (interpolados). Para una curva de
// GANANCIA (amplitud) ratio = √2; para una PSD (potencia) ratio = 2.
// Devuelve null si algún cruce cae fuera de los datos válidos.
export function halfPowerQ(f, y, k, { ratio = Math.SQRT2, mask = null } = {}) {
  const lvl = y[k] / ratio, n = f.length;
  const ok = j => (!mask || mask[j]) && Number.isFinite(y[j]);
  let f1 = NaN, f2 = NaN;
  for (let j = k; j > 0; j--) {
    if (!ok(j - 1)) break;
    if (y[j - 1] < lvl) { f1 = f[j - 1] + (lvl - y[j - 1]) / (y[j] - y[j - 1]) * (f[j] - f[j - 1]); break; }
  }
  for (let j = k; j < n - 1; j++) {
    if (!ok(j + 1)) break;
    if (y[j + 1] < lvl) { f2 = f[j] + (y[j] - lvl) / (y[j] - y[j + 1]) * (f[j + 1] - f[j]); break; }
  }
  if (!(f2 > f1)) return null;
  const f0 = f[k];
  return { Q: f0 / (f2 - f1), f1, f2, width: f2 - f1 };
}
