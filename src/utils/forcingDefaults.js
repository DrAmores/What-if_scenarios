// Valores por defecto del forzamiento que maneja la interfaz (unidades y convenios en la
// cabecera de workers/sweWorker.js) y de las opciones del solver que van en `sim`.
import { toGridBearing } from './geo.js';

export const DEFAULT_FORCING = {
  // onda incidente
  wave_shape: 'sine', wave_amplitude: 0.4, wave_period: 10, wave_angle: 0,
  tide_duration_mode: 'continuous', tide_duration_value: 2, wave_ramp_periods: 0,
  bb_period_min: 1, bb_period_max: 30, bb_seed: 1, bb_repeat: 0,
  // viento (dirección DE la que viene)
  wind_speed: 0, wind_direction: 270,
  // presión uniforme y perturbación móvil (rumbo HACIA el que viaja)
  pressure_anomaly: 0,
  pmove_amplitude: 0, pmove_speed: 15, pmove_heading: 90, pmove_width: 5000,
  pmove_shape: 'gaussian', pmove_cross_width: 0,
  // contornos
  bnd_south: 'forced', bnd_north: 'wall', bnd_west: 'wall', bnd_east: 'wall', sponge_width: 12,
  // física
  friction_cd: 0.003, friction_r0: 0.0005,
  // condición inicial (solo se lee al inicializar o reiniciar)
  ic_type: 'none', eta_perturbation: 0.5,
};

export const DEFAULT_SIM = {
  viscosity: 'auto',            // 'auto' | número (m²/s) — exige inicializar
  speed: 'batch',               // 'batch' | 'max' | número (factor)
  arrival_threshold: 0.01,      // m
  variable: 'eta',
  scale_mode: 'auto',           // 'auto' | 'fixed'
  scale_fixed: {},              // { [variable]: límite }
};

// Cambios que no surten efecto hasta reiniciar (posición de la perturbación contada
// desde t = 0, condición inicial).
export const RESET_KEYS = ['ic_type', 'eta_perturbation', 'pmove_amplitude', 'pmove_speed', 'pmove_heading',
  'pmove_width', 'pmove_shape', 'pmove_cross_width'];

export const SIDES = [
  { id: 'north', key: 'bnd_north' }, { id: 'west', key: 'bnd_west' },
  { id: 'east', key: 'bnd_east' }, { id: 'south', key: 'bnd_south' },
];

export const G = 9.81;

// Profundidad media de las celdas mojadas (m, positiva) y nº de celdas mojadas.
export function bathyStats(bathy) {
  let s = 0, n = 0, deepest = 0;
  for (let k = 0; k < bathy.length; k++) {
    const z = bathy[k];
    if (z < 0) { s -= z; n++; if (-z > deepest) deepest = -z; }
  }
  return { meanDepth: n ? s / n : 0, wetCells: n, maxDepth: deepest };
}

// Copia src sobre dst (misma longitud). Fuera de los componentes a propósito: el array
// de batimetría es un búfer mutable compartido con useGrid.
export function copyInto(dst, src) { dst.set(src); }

// Rumbos del forzamiento. En la interfaz y en los ficheros SIEMPRE son geográficos
// (respecto al norte verdadero); el solver cree que «arriba» de la rejilla es el norte.
export const BEARING_KEYS = ['wave_angle', 'wind_direction', 'pmove_heading'];

// Forzamiento tal como hay que dárselo al worker en un dominio girado `rotation` grados:
// los tres rumbos pasan a ejes de rejilla (rumbo − giro, geo.toGridBearing). Con giro 0
// devuelve el MISMO objeto. Nunca se guarda: se deriva al enviar.
export function forcingForGrid(forcing, rotation = 0) {
  if (!rotation || !forcing) return forcing;
  const out = { ...forcing };
  for (const k of BEARING_KEYS) if (typeof out[k] === 'number') out[k] = toGridBearing(out[k], rotation);
  return out;
}

// ¿Entra la onda por este lado de la rejilla? `theta` = rumbo HACIA el que viaja EN EJES
// DE REJILLA (grados; 0 = hacia arriba): para un rumbo geográfico, pásalo antes por
// geo.toGridBearing. Misma cuenta que el worker.
export function waveEnters(side, theta) {
  const r = theta * Math.PI / 180;
  const px = Math.sin(r), py = -Math.cos(r);   // x este, y sur
  const inward = side === 'south' ? -py : side === 'north' ? py : side === 'west' ? px : -px;
  return inward > 1e-6;
}
export const MAX_PROBES = 8;
