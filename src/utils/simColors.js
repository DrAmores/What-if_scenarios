// Paletas del campo simulado y lógica de la escala de color.
//
// DIVERGENTE (η, u, v, máximo y mínimo acumulados): SIEMPRE centrada en cero. Anclas
// generadas en OKLCH (e2e-ui/palette.mjs) con la misma luminosidad en los dos brazos:
// L* 19 32 45 58 71 83 | 97 | 82 69 55 42 30 18 (asimetría ≤ 2,4; la rampa RGB anterior
// tenía 32 frente a 53). Apta para daltónicos: ΔE entre el brazo negativo y el positivo
// ≥ 48 simulando deuteranopía y ≥ 37 con protanopía en todos los niveles.
// SECUENCIALES: viridis (|U| y hora de llegada) y una rampa de azules de luminosidad
// uniforme (H, L* 95 → 15 en pasos de 10).

export const DIVERGING_STOPS = ['#002F5B', '#004C8C', '#016BC1', '#288DED', '#69B1FF', '#ADD3FF', '#F7F6F3',
                                '#FEBDB0', '#F68974', '#DE5A43', '#BD2D14', '#8E1300', '#5D0700'];
export const VIRIDIS_STOPS   = ['#440154', '#482878', '#3E4A89', '#31688E', '#26828E', '#1F9E89', '#35B779', '#6DCD59', '#B4DE2C', '#FDE725'];
export const DEPTH_STOPS     = ['#D3F6FF', '#88E1FE', '#4EC7F4', '#20AAE3', '#028DCB', '#0270AF', '#035493', '#0F3B71', '#0F244D'];
// CÍCLICA (fase de un modo, −180° … 180°): el primer color y el último coinciden, y la
// luminosidad es casi uniforme para que no sugiera máximos donde no los hay.
export const CYCLIC_STOPS    = ['#A8780D', '#D2553B', '#E13B8E', '#B45DD5', '#5E7FE4', '#1E9AB5', '#2DA177', '#7C9A2B', '#A8780D'];

const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

// Tabla de 256 colores (Uint8Array de 768) interpolando linealmente las anclas.
export function makeLut(stops) {
  const rgb = stops.map(hexToRgb);
  const lut = new Uint8Array(256 * 3);
  for (let q = 0; q < 256; q++) {
    const x = (q / 255) * (rgb.length - 1);
    const a = Math.min(rgb.length - 2, Math.floor(x)), f = x - a;
    for (let c = 0; c < 3; c++) lut[q * 3 + c] = Math.round(rgb[a][c] + (rgb[a + 1][c] - rgb[a][c]) * f);
  }
  return lut;
}

const PALETTES = {
  diverging: { stops: DIVERGING_STOPS, lut: makeLut(DIVERGING_STOPS) },
  viridis:   { stops: VIRIDIS_STOPS,   lut: makeLut(VIRIDIS_STOPS) },
  depth:     { stops: DEPTH_STOPS,     lut: makeLut(DEPTH_STOPS) },
  cyclic:    { stops: CYCLIC_STOPS,    lut: makeLut(CYCLIC_STOPS) },
};

// Variables visualizables. `unit` es la unidad base; `source` dice de dónde sale el campo.
export const VARIABLES = {
  eta:     { palette: 'diverging', unit: 'm',   symbol: 'η',      source: 'tick' },
  u:       { palette: 'diverging', unit: 'm/s', symbol: 'u',      source: 'tick' },
  v:       { palette: 'diverging', unit: 'm/s', symbol: 'v',      source: 'tick' },
  speed:   { palette: 'viridis',   unit: 'm/s', symbol: '|U|',    source: 'tick' },
  H:       { palette: 'depth',     unit: 'm',   symbol: 'H',      source: 'tick' },
  etaMax:  { palette: 'diverging', unit: 'm',   symbol: 'η max', source: 'maps' },
  etaMin:  { palette: 'diverging', unit: 'm',   symbol: 'η min', source: 'maps' },
  arrival: { palette: 'viridis',   unit: 's',   symbol: 't',      source: 'maps' },
  // forma de un modo (ajuste armónico acumulado en el worker al periodo elegido en el espectro)
  modalAmp:   { palette: 'viridis', unit: 'm', symbol: 'A',  source: 'maps' },
  modalPhase: { palette: 'cyclic',  unit: '°', symbol: 'φ',  source: 'maps', fixed: [-180, 180] },
};
export const VARIABLE_IDS = Object.keys(VARIABLES);

export const isDiverging = variable => VARIABLES[variable]?.palette === 'diverging';
export const paletteOf   = variable => PALETTES[VARIABLES[variable]?.palette ?? 'diverging'];

// Redondeo hacia arriba a 1, 2 o 5 ×10ⁿ: el límite automático solo cambia a saltos.
export function niceCeil(v) {
  if (!(v > 0)) return 0;
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e;
}

const WET = 0.005;   // m de agua para considerar mojada una celda

// Valor de la variable en la celda k, o NaN si no hay nada que pintar (celda seca).
export function fieldValue(variable, k, f) {
  const { eta, u, v, bathy, maps } = f;
  switch (variable) {
    case 'eta':   return eta[k] - bathy[k] > WET ? eta[k] : NaN;
    case 'H':   { const h = eta[k] - bathy[k]; return h > WET ? h : NaN; }
    case 'u':     return eta[k] - bathy[k] > WET ? u[k] : NaN;
    case 'v':     return eta[k] - bathy[k] > WET ? v[k] : NaN;
    case 'speed': return eta[k] - bathy[k] > WET ? Math.hypot(u[k], v[k]) : NaN;
    // nunca alcanzada / nunca mojada: el worker deja NaN o ±Infinity → sin color
    case 'etaMax': { const x = maps && bathy[k] < 0 ? maps.etaMax[k] : NaN; return Number.isFinite(x) ? x : NaN; }
    case 'etaMin': { const x = maps && bathy[k] < 0 ? maps.etaMin[k] : NaN; return Number.isFinite(x) ? x : NaN; }
    case 'arrival': { const x = maps ? maps.tArrival[k] : NaN; return Number.isFinite(x) ? x : NaN; }
    case 'modalAmp': { const x = maps?.modal?.[0] && bathy[k] < 0 ? maps.modal[0].amp[k] : NaN; return Number.isFinite(x) ? x : NaN; }
    case 'modalPhase': {                         // solo donde la amplitud pasa del 5 % del máximo
      const m = maps?.modal?.[0];
      if (!m || !(bathy[k] < 0) || !(m.amp[k] > 0.05 * modalAmpMax(m))) return NaN;
      return m.phase[k] * 180 / Math.PI;
    }
    default: return NaN;
  }
}

const AMP_MAX = new WeakMap();
function modalAmpMax(m) {
  let v = AMP_MAX.get(m);
  if (v === undefined) { v = 0; for (let k = 0; k < m.amp.length; k++) if (m.amp[k] > v) v = m.amp[k]; AMP_MAX.set(m, v); }
  return v;
}

// Máximo de |valor| sobre las celdas mojadas. Para los campos instantáneos se ignora la
// franja de menos de 30 cm de agua: ahí actúan los limitadores mojado/seco y un pico de
// una sola celda dejaría la escala inservible para todo lo demás.
export function fieldMax(variable, f, n) {
  let m = 0;
  const skipShallow = VARIABLES[variable]?.source === 'tick' && variable !== 'H';
  for (let k = 0; k < n; k++) {
    if (skipShallow && f.eta[k] - f.bathy[k] < 0.3) continue;
    const x = fieldValue(variable, k, f);
    if (x === x) { const a = x < 0 ? -x : x; if (a > m) m = a; }
  }
  return m;
}

// Límite automático que no «respira»: máximo acumulado con decaimiento lento
// (constante de tiempo TAU en tiempo simulado) y redondeado a 1-2-5. Dentro de un ciclo
// de onda el límite no se mueve; si la señal se amortigua, baja al cabo de un buen rato.
const TAU = 3600;
export class AutoScale {
  constructor() { this.key = ''; this.raw = 0; this.t = 0; this.lastStamp = null; this.out = 0; }
  // stamp: identidad del fotograma (para no acumular dos veces en un mismo render)
  update(key, cur, simTime, stamp) {
    if (key !== this.key || simTime < this.t) { this.key = key; this.raw = 0; this.t = simTime; this.lastStamp = null; }
    if (stamp !== this.lastStamp) {
      this.lastStamp = stamp;
      const decay = Math.exp(-Math.max(0, simTime - this.t) / TAU);
      this.raw = Math.max(cur, this.raw * decay);
      this.t = simTime;
      this.out = niceCeil(this.raw);
    }
    return this.out;
  }
}

// Rango final [lo, hi] que comparten el mapa y la barra.
export function resolveRange(variable, limit) {
  const fixed = VARIABLES[variable]?.fixed;
  if (fixed) return { lo: fixed[0], hi: fixed[1] };
  const lim = limit > 0 ? limit : (VARIABLES[variable]?.unit === 's' ? 60 : 0.01);
  return isDiverging(variable) ? { lo: -lim, hi: lim } : { lo: 0, hi: lim };
}

// Pinta el campo en un ImageData nx×ny. Celdas sin valor → transparentes.
export function paintField(px, variable, f, nx, ny, lo, hi) {
  const { lut } = paletteOf(variable);
  const span = hi - lo || 1;
  for (let k = 0; k < nx * ny; k++) {
    const x = fieldValue(variable, k, f);
    const o = k * 4;
    if (x !== x) { px[o + 3] = 0; continue; }
    let t = (x - lo) / span;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const q = (t * 255) | 0;
    px[o] = lut[q * 3]; px[o + 1] = lut[q * 3 + 1]; px[o + 2] = lut[q * 3 + 2]; px[o + 3] = 255;
  }
}

// Colores de las sondas: distinguibles entre sí y sobre la paleta divergente; el
// primero es el ámbar de firma del sitio.
export const PROBE_COLORS = ['#E8A24A', '#3FBFA8', '#B58CE6', '#F2DE5A', '#F27FA8', '#7FD0F2', '#9CCB5B', '#C9C4B8'];
