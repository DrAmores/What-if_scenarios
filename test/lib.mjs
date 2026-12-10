// Small helpers shared by the *.test.mjs files (grid builders, measurements).
import { makeSolver, isLegacyWorker, G } from './swe-harness.mjs';
export { G };

export const LEGACY = isLegacyWorker();

export const WALLS = {
  bnd_south: 'wall', bnd_north: 'wall', bnd_west: 'wall', bnd_east: 'wall',
  wave_amplitude: 0, wind_speed: 0, pressure_anomaly: 0, ic_type: 'none', eta_perturbation: 0,
};

const rep = (s, a, b) => { if (!s.includes(a)) throw new Error('no match: ' + a); return s.replace(a, b); };
// "No damping" on the pre-fix worker needs a text patch (its constants were hard-wired).
const legacyNoDamp = s => rep(rep(rep(s, 'const R_B     = 1e-4', 'const R_B = 0'),
  'const CD_B    = 3.0e-3', 'const CD_B=0'), 'const NU_H    = 5.0', 'const NU_H = 0');
const legacyNu = nu => s => rep(s, 'const NU_H    = 5.0', 'const NU_H = ' + nu);
export const NO_FRICTION = { friction_cd: 0, friction_r0: 0, friction_rb: 0 };

// Build and initialise a solver. zbFn(i,j) → bed elevation.
//   extra.noDamp   no friction and no viscosity
//   extra.nu       viscosity (number) — otherwise the worker default
//   extra.options  init options;  extra.timers, extra.loader → makeSolver
export function mk(nx, ny, dx, dy, zbFn, forcing = {}, extra = {}) {
  const zb = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) zb[j * nx + i] = zbFn(i, j);
  let patch, options = { ...(extra.options || {}) }, f = { ...WALLS, ...forcing };
  if (extra.noDamp) {
    if (LEGACY) patch = legacyNoDamp; else { options.viscosity = 0; f = { ...f, ...NO_FRICTION }; }
  } else if (typeof extra.nu === 'number') {
    if (LEGACY) patch = legacyNu(extra.nu); else options.viscosity = extra.nu;
  }
  const s = makeSolver({ patch, timers: extra.timers, loader: extra.loader });
  s.init({ nx, ny, dx, dy, zb, forcing: f, options });
  Object.assign(s, { zb, nx, ny, dx, dy });
  return s;
}

// Interior water volume (cells 1…n−2), m³.
export function volume(s) {
  const { nx, ny, dx, dy, zb } = s, e = s.view().eta; let V = 0;
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const k = j * nx + i; V += Math.max(0, e[k] - zb[k]); }
  return V * dx * dy;
}

// Period from zero up-crossings of a (mean-removed) series.
export function period(ts, xs) {
  const z = [], m = xs.reduce((a, b) => a + b, 0) / xs.length;
  for (let n = 1; n < xs.length; n++) {
    const a = xs[n - 1] - m, b = xs[n] - m;
    if (a < 0 && b >= 0) z.push(ts[n - 1] + (ts[n] - ts[n - 1]) * (-a) / (b - a));
  }
  return z.length < 2 ? NaN : (z[z.length - 1] - z[0]) / (z.length - 1);
}

export function peaks(ts, xs) {
  const p = [];
  for (let n = 1; n < xs.length - 1; n++) if (xs[n] > xs[n - 1] && xs[n] >= xs[n + 1] && xs[n] > 0) p.push([ts[n], xs[n]]);
  return p;
}

// Record η at cell k every step while advancing to time tEnd.
export function record(s, k, tEnd) {
  const st = s.view(), ts = [], xs = [];
  const n = Math.ceil(tEnd / st.dt);
  for (let q = 0; q < n; q++) { s.step(); ts.push(s.view().simTime); xs.push(st.eta[k]); }
  return { ts, xs };
}

// One-way gaussian packet travelling +x (η and u = √(g/h)·η at the staggered face).
export function packetX(s, { x0, w, amp, h, dir = 1 }) {
  const { nx, ny, dx } = s, e = new Float32Array(nx * ny), u = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    e[k] = amp * Math.exp(-(((i * dx - x0) / w) ** 2));
    u[k] = dir * Math.sqrt(G / h) * amp * Math.exp(-((((i + 0.5) * dx - x0) / w) ** 2));
  }
  s.setFields({ eta: e, u });
}

export const fmt = (x, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : String(x));
export const pct = (x, d = 2) => (100 * x).toFixed(d) + ' %';

// Quarter-wave ring-down of a channel harbour (L = Lc·dx long, w cells wide, h = 5 m)
// open to a 20 m shelf with radiating S/W/E edges. Returns T/T(4L) and Q.
export function harbour(dx, w, Lc, extra = {}) {
  const h = 5, hOut = 20, nx = 161, ny = Lc + 10 + 120, j0 = 10, j1 = 10 + Lc;
  const i0 = 80 - (w >> 1), i1 = i0 + w - 1;
  const zf = (i, j) => (j >= j1 ? -hOut : (j >= j0 && i >= i0 && i <= i1 ? -h : 5));
  const s = mk(nx, ny, dx, dx, zf, { bnd_south: 'open', bnd_west: 'open', bnd_east: 'open' }, extra);
  const e = s.view().eta.slice();
  for (let j = j0; j < j1; j++) for (let i = i0; i <= i1; i++) e[j * nx + i] = 0.01 * Math.cos(Math.PI * (j - j0 + 0.5) / (2 * Lc));
  s.setFields({ eta: e });
  const T = 4 * Lc * dx / Math.sqrt(G * h);
  const r = record(s, j0 * nx + i0, 6 * T);
  const pk = peaks(r.ts, r.xs).filter(p => p[1] > 1e-5);
  const dec = Math.log(pk[0][1] / pk[pk.length - 1][1]) / (pk.length - 1);
  return { ratio: period(r.ts, r.xs) / T, Q: Math.PI / dec };
}

