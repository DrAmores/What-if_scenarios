// Librería de análisis espectral (src/analysis): señales sintéticas de respuesta conocida
// y dos casos con el solver real (cuenca cerrada → modos de Merian; puerto → cuarto de onda).
// Las tolerancias salen de la resolución 1/(N·dt) o del número de segmentos, no de ajustes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fft, detrend, decimate, timeSlice, alignPair, forcingEnd, chi2inv, psdConfidence, coherenceSignificance,
  periodogram, welch, crossSpectrum, multisineTransfer, transferMask, findPeaks, harmonicFit, halfPowerQ,
  cwtMorlet, cwtAmplitude, globalWavelet, waveletRidge, fourierFactor,
  merianPeriods, quarterWavePeriods, rulerBetween,
} from '../src/analysis/index.js';
import { mk, G, fmt } from '../test/lib.mjs';

// generador reproducible (mulberry32) y normales por Box-Muller
function rng(seed) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-300)) * Math.cos(2 * Math.PI * u());
}
const noise = (n, seed, sigma = 1) => { const g = rng(seed), x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = sigma * g(); return x; };
const sine = (n, dt, T, A = 1, ph = 0) => Float64Array.from({ length: n }, (_, i) => A * Math.cos(2 * Math.PI * i * dt / T + ph));
const variance = x => { let m = 0, s = 0; for (const v of x) m += v; m /= x.length; for (const v of x) s += (v - m) ** 2; return s / x.length; };
const wrap = d => ((d + 540) % 360) - 180;

test('fft: ida y vuelta exacta, y un coseno cae en su casilla', () => {
  const n = 256, re = noise(n, 1), im = new Float64Array(n), r0 = re.slice();
  fft(re, im); fft(re, im, true);
  let err = 0; for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(re[i] - r0[i]), Math.abs(im[i]));
  assert.ok(err < 1e-12, `ida y vuelta ${err}`);
  const c = sine(n, 1, n / 8, 3), ci = new Float64Array(n);
  fft(c, ci);
  assert.ok(Math.abs(Math.hypot(c[8], ci[8]) - 3 * n / 2) < 1e-9 && Math.hypot(c[7], ci[7]) < 1e-9);
  assert.throws(() => fft(new Float64Array(12), new Float64Array(12)));
});

test('preparación: detrend, diezmado, recorte por tiempo y alineación de dos series', () => {
  const x = Float64Array.from({ length: 100 }, (_, i) => 2 + 0.5 * i);
  assert.ok(Math.max(...detrend(x, 'linear').map(Math.abs)) < 1e-9);
  assert.ok(Math.abs(detrend(x, 'mean')[0] + 24.75) < 1e-9);
  assert.deepEqual(Array.from(decimate(Float64Array.from([1, 3, 5, 7, 9]), 2)), [2, 6]);
  assert.deepEqual(timeSlice(10, 2, 50, 20, 30), [5, 11]);       // t = 20, 22 … 30
  assert.deepEqual(timeSlice(10, 2, 50, 500, 600), [0, 0]);
  // b empieza 6 s más tarde que a: las muestras alineadas deben coincidir en el tiempo
  const a = Float64Array.from({ length: 40 }, (_, i) => i * 2), b = Float64Array.from({ length: 30 }, (_, i) => 6 + i * 2);
  const p = alignPair(0, a, 6, b, 2, 10, 40);
  assert.equal(p.t0, 10); assert.equal(p.n, 16);
  for (let i = 0; i < p.n; i++) assert.equal(p.a[i], p.b[i]);
  assert.equal(alignPair(0, a, 500, b, 2), null);
  // fin del forzamiento: el primer instante con la señal ya en cero
  const t = Float64Array.from({ length: 50 }, (_, i) => i * 3), s = Float32Array.from({ length: 50 }, (_, i) => (i < 20 ? 1 : 0));
  assert.equal(forcingEnd(t, s), 60);
  assert.equal(forcingEnd(t, new Float32Array(50).fill(1)), null);
});

test('χ²: cuantiles de tabla, factores del intervalo y significación de la coherencia', () => {
  for (const [p, nu, want] of [[0.95, 10, 18.307], [0.025, 20, 9.591], [0.975, 2, 7.378], [0.5, 1, 0.4549], [0.975, 30, 46.979]]) {
    assert.ok(Math.abs(chi2inv(p, nu) / want - 1) < 1e-3, `chi2inv(${p}, ${nu}) = ${chi2inv(p, nu)}`);
  }
  const [lo, hi] = psdConfidence(2);
  assert.ok(Math.abs(lo - 2 / 7.378) < 1e-3 && Math.abs(hi - 2 / 0.05064) < 0.05);
  assert.ok(Math.abs(coherenceSignificance(16) - (1 - Math.pow(0.05, 1 / 7))) < 1e-12);   // 8 segmentos independientes
  assert.equal(coherenceSignificance(2), 1);
});

test('periodograma: frecuencia y amplitud de un seno, y Parseval', () => {
  const n = 2000, dt = 5, T = 613, A = 0.25;       // periodo que NO cae en una casilla
  const x = sine(n, dt, T, A, 0.7);
  const sp = periodogram(x, dt, { window: 'hann', pad: 4 });
  const pk = findPeaks(sp.f, sp.psd, { smooth: sp.resolution / sp.df });
  const res = 1 / (n * dt);
  console.log(`  seno de ${T} s y ${A} m: pico en ${fmt(pk[0].period, 2)} s (registro de ${n * dt} s), ${pk.length} pico(s)`);
  assert.equal(pk.length, 1, 'un solo pico: los lóbulos laterales no cuentan');
  assert.ok(Math.abs(pk[0].f - 1 / T) < 0.05 * res, `frecuencia ${pk[0].f} frente a ${1 / T}`);
  // amplitud: por ajuste armónico (exacta) e integrando el pico (A²/2 dentro de ±3 resoluciones)
  const fit = harmonicFit(x, dt, pk[0].period);
  assert.ok(Math.abs(fit.amp / A - 1) < 1e-3, `ajuste armónico ${fit.amp}`);
  let area = 0; for (let k = 0; k < sp.f.length; k++) if (Math.abs(sp.f[k] - 1 / T) < 3 * sp.resolution) area += sp.psd[k] * sp.df;
  assert.ok(Math.abs(Math.sqrt(2 * area) / A - 1) < 0.01, `amplitud integrada ${Math.sqrt(2 * area)}`);
  // Parseval: sin ventana ni relleno, Σ psd·df = varianza (exacto)
  const y = noise(1024, 5, 0.3), sq = periodogram(y, dt, { window: 'boxcar', detrendMode: 'mean' });
  let tot = 0; for (const v of sq.psd) tot += v * sq.df;
  assert.ok(Math.abs(tot / variance(y) - 1) < 1e-10, `Parseval ${tot} frente a ${variance(y)}`);
  // con ventana de Hann se conserva en media (la ventana pondera, no escala)
  const sh = welch(noise(1 << 15, 6, 0.3), dt, { nperseg: 1024 });
  let th = 0; for (const v of sh.psd) th += v * sh.df;
  assert.ok(Math.abs(th / 0.09 - 1) < 0.03, `varianza por Welch ${th}`);
});

test('picos: ni lóbulos laterales (ventana rectangular) ni rizado; dos senos cercanos se separan', () => {
  const n = 1500, dt = 4;
  const x = sine(n, dt, 437, 1);
  const sb = periodogram(x, dt, { window: 'boxcar', pad: 8 });
  const raw = findPeaks(sb.f, sb.psd, { count: 99, prominence: 1 });
  const pk = findPeaks(sb.f, sb.psd, { count: 99, smooth: sb.resolution / sb.df });
  console.log(`  ventana rectangular: ${raw.length} máximos locales → ${pk.length} pico(s) con suavizado y prominencia`);
  assert.ok(raw.length > 20 && pk.length === 1);
  const two = sine(n, dt, 600, 1).map((v, i) => v + 0.3 * Math.cos(2 * Math.PI * i * dt / 360));
  const s2 = periodogram(two, dt, { pad: 4 });
  const p2 = findPeaks(s2.f, s2.psd, { smooth: s2.resolution / s2.df });
  assert.equal(p2.length, 2);
  assert.ok(Math.abs(p2[0].period - 600) < 6 && Math.abs(p2[1].period - 360) < 3);
});

test('Welch: ruido blanco plano al nivel 2σ²·dt, grados de libertad y cobertura del intervalo', () => {
  const n = 1 << 16, dt = 2, sigma = 0.5, level = 2 * sigma * sigma * dt;
  const sp = welch(noise(n, 11, sigma), dt, { nperseg: 512 });
  const K = sp.K, nuWant = 36 * K * K / (19 * K - 1);
  assert.ok(Math.abs(sp.nu / nuWant - 1) < 0.02, `nu ${sp.nu} frente a ${nuWant}`);
  // media por tercios de banda: plano dentro de 4 errores típicos (cada tercio promedia ~85·K_ef valores)
  const nf = sp.psd.length, thirds = [0, 1, 2].map(q => { let s = 0, c = 0; for (let k = 1 + Math.floor(q * (nf - 2) / 3); k < 1 + Math.floor((q + 1) * (nf - 2) / 3); k++) { s += sp.psd[k]; c++; } return s / c; });
  const se = 4 * Math.sqrt(2 / sp.nu) / Math.sqrt((nf - 2) / 3 / 1.5);
  let inside = 0;
  for (let k = 1; k < nf - 1; k++) if (level >= sp.psd[k] * sp.ciLo && level <= sp.psd[k] * sp.ciHi) inside++;
  const cover = inside / (nf - 2);
  console.log(`  K = ${K}, ν = ${fmt(sp.nu, 1)}; nivel por tercios ${thirds.map(v => fmt(v / level, 3)).join(' / ')} (teoría 1 ± ${fmt(se, 3)}); cobertura del IC 95 %: ${fmt(100 * cover, 1)} %`);
  for (const v of thirds) assert.ok(Math.abs(v / level - 1) < se, `tercio ${v / level}`);
  assert.ok(Math.abs(cover - 0.95) < 0.02, `cobertura ${cover}`);
  // el ruido no tiene picos «de verdad» con el criterio de prominencia que usa la interfaz
  const noisy = findPeaks(sp.f, sp.psd, { prominence: Math.max(3, Math.sqrt(sp.ciHi / sp.ciLo) * 2), smooth: 1 });
  assert.ok(noisy.length <= 1, `${noisy.length} picos en ruido blanco`);
});

test('espectro cruzado: copia retardada → coherencia 1, ganancia 1 y fase −360·f·τ; ruido independiente → incoherente', () => {
  const n = 1 << 14, dt = 3, d = 5, tau = d * dt;
  const x = noise(n + d, 21), y = x.subarray(0, n), xin = x.subarray(d, d + n);   // y(t) = xin(t − τ)
  const tf = crossSpectrum(xin, y, dt, { nperseg: 1024 });
  let worstPh = 0, minCoh = 1, worstG = 0;
  for (let k = 2; k < tf.f.length / 4; k++) {       // hasta fs/8: el retardo aún es una fracción pequeña del segmento
    worstPh = Math.max(worstPh, Math.abs(wrap(tf.phase[k] + 360 * tf.f[k] * tau)));
    minCoh = Math.min(minCoh, tf.coh[k]); worstG = Math.max(worstG, Math.abs(tf.gain[k] - 1));
  }
  console.log(`  retardo ${tau} s: error máx. de fase ${fmt(worstPh, 2)}°, coherencia mín. ${fmt(minCoh, 4)}, |ganancia − 1| máx. ${fmt(worstG, 3)}`);
  assert.ok(worstPh < 2 && minCoh > 0.98 && worstG < 0.03);
  const k10 = Math.round(1 / (40 * dt) / tf.df);     // f = 1/(40·dt): fase esperada −360·d/40 = −45°
  assert.ok(Math.abs(tf.phase[k10] + 45) < 1.5 && tf.phase[k10] < 0, 'y retrasada → fase negativa');
  // independientes: solo ~5 % de las frecuencias supera el nivel significativo
  const ti = crossSpectrum(noise(n, 31), noise(n, 32), dt, { nperseg: 1024 });
  let over = 0; for (let k = 1; k < ti.f.length - 1; k++) if (ti.coh[k] > ti.cohSig) over++;
  const frac = over / (ti.f.length - 2), ok = transferMask(ti);
  console.log(`  independientes: K = ${ti.K}, nivel significativo ${fmt(ti.cohSig, 3)}, lo supera el ${fmt(100 * frac, 1)} % (esperado ≈ 5 %)`);
  assert.ok(frac < 0.10 && frac > 0.01);
  assert.ok(ok.reduce((a, b) => a + b, 0) === over);
});

test('transferencia de un resonador: pico de ganancia Q en f0, fase −90° y Q por anchura a media potencia', () => {
  // y = H·x construido en frecuencia: H = 1 / (1 − (f/f0)² + i·f/(f0·Q))
  const n = 1 << 15, dt = 10, f0 = 1 / 600, Q = 8;
  const xr = noise(n, 41), xi = new Float64Array(n), x = xr.slice();
  fft(xr, xi);
  for (let k = 0; k < n; k++) {
    const f = (k <= n / 2 ? k : k - n) / (n * dt), a = 1 - (f / f0) ** 2, b = f / (f0 * Q), den = a * a + b * b;
    const r = xr[k], i = xi[k];
    xr[k] = (r * a + i * b) / den; xi[k] = (i * a - r * b) / den;
  }
  fft(xr, xi, true);
  const tf = crossSpectrum(x, xr, dt, { nperseg: 4096 });
  const ok = transferMask(tf, { fmin: 1 / 3000, fmax: 1 / 120 });
  const pk = findPeaks(tf.f, tf.gain, { mask: ok, prominence: 1.5, smooth: 1 })[0];
  const q = halfPowerQ(tf.f, tf.gain, pk.k, { mask: ok });
  console.log(`  K = ${tf.K}; pico en ${fmt(pk.period / 60, 2)} min (10,00), ganancia ${fmt(pk.value, 2)} (Q = ${Q}), fase ${fmt(tf.phase[pk.k], 1)}°, Q medido ${fmt(q.Q, 2)}; resolución/anchura = ${fmt(tf.resolution / (f0 / Q), 2)}`);
  assert.ok(Math.abs(pk.period / 600 - 1) < 0.03);
  assert.ok(Math.abs(pk.value / Q - 1) < 0.10, `ganancia ${pk.value}`);
  assert.ok(Math.abs(tf.phase[pk.k] + 90) < 12, `fase ${tf.phase[pk.k]}`);
  assert.ok(Math.abs(q.Q / Q - 1) < 0.15, `Q ${q.Q}`);
  // a periodos largos el resonador sigue a la entrada: ganancia 1 y fase 0
  const kLow = Math.round(1 / 3000 / tf.df);
  assert.ok(Math.abs(tf.gain[kLow] - 1) < 0.08 && Math.abs(tf.phase[kLow]) < 6);
});

test('entrada periódica (peine de banda ancha) y resonador de Q alto: por periodos de repetición la ganancia es exacta; Welch con segmentos cortos la subestima', () => {
  // peine de periodo P = 240 min con líneas k = 8 … 120 (periodos de 30 a 2 min), como el del solver
  const P = 14400, dt = 7.3, f0 = 1 / 600, Q = 25, n = Math.round(4.4 * P / dt), g = rng(61);
  const H = f => { const a = 1 - (f / f0) ** 2, b = f / (f0 * Q), d = a * a + b * b; return [a / d, -b / d]; };
  const x = new Float64Array(n), y = new Float64Array(n);
  for (let k = 8; k <= 120; k++) {
    const w = 2 * Math.PI * k / P, ph = Math.PI * g(), [hr, hi] = H(k / P), gm = Math.hypot(hr, hi), ga = Math.atan2(hi, hr);
    for (let i = 0; i < n; i++) { x[i] += 0.01 * Math.cos(w * i * dt + ph); y[i] += 0.01 * gm * Math.cos(w * i * dt + ph + ga); }
  }
  const tf = multisineTransfer(x, y, dt, P, { kmin: 8, kmax: 120 });
  let worstG = 0, worstPh = 0;
  for (let k = 8; k <= 120; k++) {
    const [hr, hi] = H(k / P);
    worstG = Math.max(worstG, Math.abs(tf.gain[k] / Math.hypot(hr, hi) - 1));
    worstPh = Math.max(worstPh, Math.abs(wrap(tf.phase[k] - Math.atan2(hi, hr) * 180 / Math.PI)));
  }
  const w8 = crossSpectrum(x, y, dt, { nperseg: Math.floor(0.45 * P / dt) }), kw = Math.round(f0 / w8.df);   // segmentos < P: no separan las líneas
  console.log(`  K = ${tf.K} periodos de ${tf.nperseg} muestras (P/dt = ${fmt(P / dt, 2)}); error máx. de ganancia ${fmt(100 * worstG, 2)} %, de fase ${fmt(worstPh, 2)}°; en f0: ganancia ${fmt(tf.gain[24], 2)} (Q = ${Q}), fase ${fmt(tf.phase[24], 1)}°, γ² ${fmt(tf.coh[24], 4)} · Welch con segmentos de 0,45·P: ganancia ${fmt(w8.gain[kw], 2)}, γ² ${fmt(w8.coh[kw], 2)}`);
  assert.equal(tf.K, 4);
  assert.ok(worstG < 0.06 && worstPh < 3, `ganancia ${worstG}, fase ${worstPh}`);   // P/dt no es entero: media muestra de desajuste
  assert.ok(Math.abs(tf.gain[24] / Q - 1) < 0.03 && Math.abs(tf.phase[24] + 90) < 2 && tf.coh[24] > 0.999);
  assert.ok(w8.gain[kw] < 0.8 * Q && w8.coh[kw] < 0.9, 'Welch con segmentos más cortos que P mezcla líneas de fase opuesta: subestima el pico y pierde coherencia');
  assert.equal(multisineTransfer(x.subarray(0, 1000), y.subarray(0, 1000), dt, P), null);
});

test('ondícula: cresta en el periodo y la amplitud de un seno; cono de influencia', () => {
  const n = 1024, dt = 10, T = 600, A = 0.4;
  const cw = cwtMorlet(sine(n, dt, T, A), dt, { periodMin: 60, periodMax: 3600, dj: 1 / 12 });
  const rd = waveletRidge(cw), mid = n >> 1;
  console.log(`  seno de ${T} s y ${A} m: cresta en ${fmt(rd.period[mid], 1)} s con amplitud ${fmt(rd.amp[mid], 4)} m; ${cw.nScales} escalas`);
  assert.ok(Math.abs(Math.log2(rd.period[mid] / T)) < cw.dj / 2, 'periodo dentro de media escala');
  assert.ok(Math.abs(rd.amp[mid] / A - 1) < 0.02);
  assert.ok(Math.abs(fourierFactor(6) - 1.033) < 5e-4);
  // cono: periodo fiable = factor/√2 · distancia al extremo más cercano; simétrico
  assert.ok(Math.abs(cw.coi[100] - fourierFactor() / Math.SQRT2 * 100 * dt) < 1e-9 && cw.coi[0] === 0 && Math.abs(cw.coi[100] - cw.coi[n - 101]) < 1e-9);
  // dentro del cono la amplitud es fiel; en el borde mismo se pierde (≈ la mitad): por eso se vela
  const jT = cw.periods.findIndex(p => p >= T) - 1, iIn = Math.ceil(T / (fourierFactor() / Math.SQRT2 * dt)) + 2;
  assert.ok(Math.abs(cwtAmplitude(cw, jT, iIn) / A - 1) < 0.15, `dentro del cono ${cwtAmplitude(cw, jT, iIn)}`);
  assert.ok(cwtAmplitude(cw, jT, 0) / A < 0.65, `en el borde ${cwtAmplitude(cw, jT, 0)}`);
  assert.ok(Number.isNaN(rd.period[0]));
  // espectro global: máximo en la escala del seno, y NaN donde ninguna muestra es fiable
  const g = globalWavelet(cw); let jb = 0; for (let j = 1; j < cw.nScales; j++) if (g[j] * cw.ampFactor[j] ** 2 > (g[jb] * cw.ampFactor[jb] ** 2 || 0)) jb = j;
  assert.ok(Math.abs(Math.log2(cw.periods[jb] / T)) <= cw.dj);
  const cl = cwtMorlet(sine(256, dt, T, A), dt, { periodMin: 60, periodMax: 2400 });
  assert.ok(Number.isNaN(globalWavelet(cl)[cl.nScales - 1]));
  // normalización: ruido blanco → E|W|² = σ² en todas las escalas
  const cn = cwtMorlet(noise(4096, 51, 1), 1, { periodMin: 8, periodMax: 256, detrendMode: 'mean' }), gn = globalWavelet(cn);
  const mean = gn.reduce((a, b) => a + b, 0) / gn.length;
  assert.ok(Math.abs(mean - 1) < 0.12, `E|W|² = ${mean}`);
});

test('ondícula: salto de periodo (10 → 6 min) y barrido continuo se siguen en el tiempo', () => {
  const dt = 10, n = 1440;                          // 4 h
  const x = Float64Array.from({ length: n }, (_, i) => (i < n / 2 ? 0.3 * Math.sin(2 * Math.PI * i * dt / 600) : 0.1 * Math.sin(2 * Math.PI * i * dt / 360)));
  const cw = cwtMorlet(x, dt, { periodMin: 120, periodMax: 2400, dj: 1 / 12 }), rd = waveletRidge(cw);
  const a = rd.period[n >> 2], b = rd.period[3 * n >> 2];
  console.log(`  salto: cresta en ${fmt(a / 60, 2)} min a t = 1 h y ${fmt(b / 60, 2)} min a t = 3 h (amplitudes ${fmt(rd.amp[n >> 2], 3)} y ${fmt(rd.amp[3 * n >> 2], 3)} m)`);
  assert.ok(Math.abs(Math.log2(a / 600)) < cw.dj && Math.abs(Math.log2(b / 360)) < cw.dj);
  assert.ok(Math.abs(rd.amp[n >> 2] / 0.3 - 1) < 0.03 && Math.abs(rd.amp[3 * n >> 2] / 0.1 - 1) < 0.03);
  // el periodograma del registro entero da los dos picos sin decir cuándo ocurre cada uno
  const sp = periodogram(x, dt, { pad: 4 }), pk = findPeaks(sp.f, sp.psd, { smooth: sp.resolution / sp.df });
  assert.equal(pk.length, 2);
  // barrido: periodo instantáneo de 20 a 5 min, lineal en frecuencia
  const f1 = 1 / 1200, f2 = 1 / 300, Ttot = n * dt;
  const ch = Float64Array.from({ length: n }, (_, i) => { const t = i * dt; return Math.sin(2 * Math.PI * (f1 * t + 0.5 * (f2 - f1) * t * t / Ttot)); });
  const rc = waveletRidge(cwtMorlet(ch, dt, { periodMin: 120, periodMax: 2400, dj: 1 / 12 }));
  for (const q of [0.3, 0.5, 0.7]) {
    const i = Math.round(q * n), Tinst = 1 / (f1 + (f2 - f1) * q);
    assert.ok(Math.abs(rc.period[i] / Tinst - 1) < 0.08, `barrido en ${q}: ${rc.period[i]} frente a ${Tinst}`);
  }
});

test('teoría: Merian, cuarto de onda y regla sobre la batimetría', () => {
  const c = Math.sqrt(G * 10);
  assert.deepEqual(merianPeriods(6000, 10, 2).map(m => m.period), [12000 / c, 6000 / c]);
  assert.deepEqual(quarterWavePeriods(1000, 10, 3).map(m => m.period), [4000 / c, 4000 / (3 * c), 4000 / (5 * c)]);
  assert.deepEqual(merianPeriods(0, 10), []);
  // regla: fondo plano → hEff = h; dos tramos de 4 y 16 m → el tiempo de viaje manda
  const nx = 40, ny = 5, grid = { nx, ny, dx: 50, dy: 50 };
  const flat = new Float32Array(nx * ny).fill(-9), r = rulerBetween(2, 2, 32, 2, grid, flat);
  assert.ok(Math.abs(r.L - 1500) < 1e-9 && Math.abs(r.hEff - 9) < 1e-6 && r.land === 0);
  const two = Float32Array.from({ length: nx * ny }, (_, k) => (k % nx < 20 ? -4 : -16)), r2 = rulerBetween(0, 2, 40, 2, grid, two);
  const want = 1000 / Math.sqrt(G * 4) + 1000 / Math.sqrt(G * 16);
  assert.ok(Math.abs(r2.travel / want - 1) < 0.03, `tiempo de viaje ${r2.travel} frente a ${want}`);
  assert.ok(r2.hEff > 4 && r2.hEff < 10);            // (2/(1/2 + 1/4))² = 7,1 m, no la media 10 m
});

// ── con el solver real ──────────────────────────────────────────────────────────
function probeSeries(s, probes, tEnd, interval) {
  s.post({ type: 'setProbes', probes, interval });
  s.runTo(tEnd);
  s.post({ type: 'getSeries' });
  return s.messages.filter(m => m.type === 'series').pop();
}

test('solver: cuenca cerrada → los picos del espectro caen en los modos de Merian', () => {
  const cells = 60, nx = cells + 2, ny = 5, dx = 100, h = 10, L = cells * dx;
  const s = mk(nx, ny, dx, dx, () => -h, {}, { noDamp: true, options: { probe_interval: 10 } });
  // condición inicial asimétrica: excita los modos 1, 2 y 3
  const e = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const xi = (i - 0.5) / cells; e[j * nx + i] = 0.02 * Math.cos(Math.PI * xi) + 0.012 * Math.cos(2 * Math.PI * xi) + 0.008 * Math.cos(3 * Math.PI * xi); }
  s.setFields({ eta: e });
  const T1 = 2 * L / Math.sqrt(G * h);
  const m = probeSeries(s, [{ id: 'w', i: 1, j: 2 }], 24 * T1);
  const x = Float64Array.from(m.probes[0].eta), sp = periodogram(x, m.dt, { pad: 4 });
  const pk = findPeaks(sp.f, sp.psd, { smooth: sp.resolution / sp.df }).sort((a, b) => b.period - a.period);
  const th = merianPeriods(L, h, 6);
  console.log(`  ${x.length} muestras cada ${fmt(m.dt, 2)} s; picos ${pk.map(p => fmt(p.period, 1)).join(' / ')} s; Merian ${th.map(q => fmt(q.period, 1)).join(' / ')} s`);
  // la rejilla discreta deja además algo de energía en los modos 4 y 5: también son de Merian
  assert.ok(pk.length >= 3 && pk.length <= 5, `${pk.length} picos`);
  for (let q = 0; q < pk.length; q++) assert.ok(Math.abs(pk[q].period / th[q].period - 1) < 0.01, `modo ${q + 1}: ${pk[q].period} frente a ${th[q].period}`);
  const a1 = harmonicFit(detrend(x, 'mean'), m.dt, pk[0].period).amp;
  assert.ok(Math.abs(a1 / 0.02 - 1) < 0.03, `amplitud del modo 1 en la pared: ${a1}`);
});

test('solver: puerto abierto a la plataforma → pico en el cuarto de onda (1,00–1,06 · 4L/√(gh)) y ondícula persistente', () => {
  // misma geometría que harbour() de test/lib.mjs en la rejilla gruesa: L = 1000 m, h = 5 m
  const dx = 100, Lc = 10, h = 5, hOut = 20, nx = 161, ny = Lc + 10 + 120, j0 = 10, j1 = 10 + Lc, i0 = 80;
  const zf = (i, j) => (j >= j1 ? -hOut : (j >= j0 && i === i0 ? -h : 5));
  const s = mk(nx, ny, dx, dx, zf, { bnd_south: 'open', bnd_west: 'open', bnd_east: 'open' }, { options: { probe_interval: 5 } });
  const e = s.view().eta.slice();
  for (let j = j0; j < j1; j++) e[j * nx + i0] = 0.01 * Math.cos(Math.PI * (j - j0 + 0.5) / (2 * Lc));
  s.setFields({ eta: e });
  const T0 = quarterWavePeriods(Lc * dx, h, 1)[0].period;
  const m = probeSeries(s, [{ id: 'head', i: i0, j: j0 }, { id: 'out', i: i0, j: j1 + 3 }], 10 * T0);
  const x = Float64Array.from(m.probes[0].eta);
  const sp = periodogram(x, m.dt, { window: 'boxcar', pad: 8 });            // decaimiento libre: sin ventana que lo anule
  const pk = findPeaks(sp.f, sp.psd, { smooth: sp.resolution / sp.df, fmax: 1 / 60 })[0];
  const cw = cwtMorlet(x, m.dt, { periodMin: 120, periodMax: 3 * T0, dj: 1 / 12 }), rd = waveletRidge(cw);
  const at = q => Math.round(q * T0 / m.dt);
  console.log(`  T(4L) = ${fmt(T0, 1)} s; pico del espectro en ${fmt(pk.period, 1)} s (×${fmt(pk.period / T0, 3)}); cresta de la ondícula ×${fmt(rd.period[at(3)] / T0, 3)} a 3 periodos y ×${fmt(rd.period[at(6)] / T0, 3)} a 6, amplitud ${fmt(rd.amp[at(3)] * 1000, 2)} → ${fmt(rd.amp[at(6)] * 1000, 2)} mm`);
  assert.ok(pk.period / T0 > 1.0 && pk.period / T0 < 1.06, `T/T4L = ${pk.period / T0}`);
  for (const q of [3, 6]) assert.ok(Math.abs(rd.period[at(q)] / T0 - 1.03) < 0.07, `cresta a ${q} periodos`);
  assert.ok(rd.amp[at(6)] < rd.amp[at(3)] && rd.amp[at(6)] > 0.2 * rd.amp[at(3)], 'el modo persiste y decae');
});
