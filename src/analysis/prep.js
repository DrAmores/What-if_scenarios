// Preparación de una serie antes de analizarla: tendencia, ventana, diezmado y recorte.
// Convenciones de toda la librería:
//   x    serie muestreada a paso constante dt (s)
//   f    frecuencia en Hz (ciclos/s); periodo en minutos = 1 / (60 f)

export const DETREND_MODES = ['linear', 'mean', 'none'];
export const WINDOW_TYPES = ['hann', 'hamming', 'boxcar'];

// mode: 'none' | 'mean' | 'linear' (recta de mínimos cuadrados). Devuelve una copia.
export function detrend(x, mode = 'linear') {
  const n = x.length, y = new Float64Array(n);
  if (mode === 'none') { y.set(x); return y; }
  let sx = 0; for (let i = 0; i < n; i++) sx += x[i];
  const mean = n ? sx / n : 0;
  if (mode === 'mean' || n < 3) { for (let i = 0; i < n; i++) y[i] = x[i] - mean; return y; }
  const tm = (n - 1) / 2; let sxy = 0, stt = 0;
  for (let i = 0; i < n; i++) { sxy += (i - tm) * (x[i] - mean); stt += (i - tm) ** 2; }
  const b = sxy / stt;
  for (let i = 0; i < n; i++) y[i] = x[i] - mean - b * (i - tm);
  return y;
}

// Ventana PERIÓDICA (la correcta para análisis espectral, no la simétrica).
export function makeWindow(n, type = 'hann') {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / n;
    w[i] = type === 'hann' ? 0.5 - 0.5 * Math.cos(a)
         : type === 'hamming' ? 0.54 - 0.46 * Math.cos(a)
         : 1;                                   // 'boxcar' (rectangular)
  }
  return w;
}

// Remuestreo por promedio de bloques de q muestras (antialias sencillo). El instante de
// la muestra m resultante es el centro del bloque: t0 + (m·q + (q−1)/2)·dt.
export function decimate(x, q) {
  if (!(q > 1)) return Float64Array.from(x);
  q = Math.floor(q);
  const n = Math.floor(x.length / q), y = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < q; k++) s += x[i * q + k]; y[i] = s / q; }
  return y;
}

// Factor de diezmado para que la serie no pase de maxN muestras.
export const decimationFor = (n, maxN) => Math.max(1, Math.ceil(n / Math.max(1, maxN)));

// Índices [i0, i1) de las muestras con t1 ≤ t ≤ t2 en una serie que empieza en tStart.
export function timeSlice(tStart, dt, n, t1 = -Infinity, t2 = Infinity) {
  if (!(dt > 0) || n <= 0) return [0, 0];
  const i0 = Math.max(0, Math.ceil((t1 - tStart) / dt - 1e-9));
  const i1 = Math.min(n, Math.floor((t2 - tStart) / dt + 1e-9) + 1);
  return i1 > i0 ? [i0, i1] : [0, 0];
}

// Recorta dos series de mismo dt pero distinto origen a su tramo común dentro de [t1, t2].
// Devuelve { a, b, t0, n } con vistas (subarray) alineadas muestra a muestra, o null.
export function alignPair(ta0, a, tb0, b, dt, t1 = -Infinity, t2 = Infinity) {
  if (!(dt > 0)) return null;
  const lo = Math.max(ta0, tb0, t1), hi = Math.min(ta0 + (a.length - 1) * dt, tb0 + (b.length - 1) * dt, t2);
  if (!(hi > lo)) return null;
  const ia = Math.max(0, Math.ceil((lo - ta0) / dt - 1e-6));
  const t0 = ta0 + ia * dt;
  const ib = Math.round((t0 - tb0) / dt);
  if (ib < 0) return null;
  const n = Math.min(Math.floor((hi - t0) / dt + 1e-6) + 1, a.length - ia, b.length - ib);
  if (n < 2) return null;
  return { a: a.subarray(ia, ia + n), b: b.subarray(ib, ib + n), t0, n };
}

// Último instante con señal no nula (el worker pone ceros exactos al acabar un tren de
// ondas). Devuelve null si la señal sigue activa al final del registro o no hay señal.
export function forcingEnd(t, x) {
  const n = x ? x.length : 0;
  if (n < 4) return null;
  let last = -1;
  for (let i = n - 1; i >= 0; i--) if (x[i] !== 0) { last = i; break; }
  if (last < 0 || last >= n - 2) return null;
  return t[last + 1];
}
