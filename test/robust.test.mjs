// Wet/dry, abrupt bathymetry and extreme inputs (the §2.9 battery of the review):
// no NaN, bounded levels and — where the basin is closed — conserved mass.
// These also guard the larger time step (cfl 0.7) and the diffusive dt limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, volume, fmt } from './lib.mjs';
import { makeSolver } from './swe-harness.mjs';

function run(nx, ny, dx, dy, zf, forcing, T, extra) {
  const s = mk(nx, ny, dx, dy, zf, forcing, extra), st = s.view();
  const N = Math.round(T / st.dt), V0 = volume(s);
  let caps = 0, clampV = 0, mxE = 0, mxU = 0, nan = false;
  for (let n = 0; n < N; n++) {
    s.step();
    const d = s.diag(); caps += d.capCount; if (n > 0) clampV += d.clampMass * dx * dy;
    if (n % 50 === 0 || n === N - 1) for (let k = 0; k < nx * ny; k++) {
      const e = st.eta[k];
      if (!isFinite(e) || !isFinite(st.u[k]) || !isFinite(st.v[k])) nan = true;
      if (s.zb[k] < 0 && Math.abs(e) > mxE) mxE = Math.abs(e);
      const a = Math.max(Math.abs(st.u[k]), Math.abs(st.v[k])); if (a > mxU) mxU = a;
    }
  }
  return { dt: st.dt, N, nan, mxE, mxU, caps, clampV, dV: (volume(s) - V0) / V0 };
}

const beach = (i, j) => -10 + 12 * Math.max(0, 60 - j) / 60;      // 10 m deep in the south, +2 m at j = 0
const stepB = (i, j) => (j > 40 ? -200 : -1);
const rnd = (() => { let x = 1; return () => { x = (x * 16807) % 2147483647; return x / 2147483647; }; })();
const rz = new Float32Array(6400).map(() => -30 * rnd() + 1);
const island = (i, j) => (Math.hypot(i - 40, j - 40) < 15 ? 3 - Math.hypot(i - 40, j - 40) * 0.4 : -8);

const CASES = [
  ['A closed beach to +2 m, gaussian 1 m',          80, 80, 50, 50, beach, { ic_type: 'gaussian', eta_perturbation: 1 }, 6000, { maxE: 1.2, mass: 1e-7 }],
  ['B beach, forced S A=0.5 m T=10 min',            80, 80, 50, 50, beach, { bnd_south: 'forced', wave_amplitude: 0.5, wave_period: 10 }, 3600, { maxE: 3 }],
  ['C beach, forced S A=2 m T=5 min',               80, 80, 50, 50, beach, { bnd_south: 'forced', wave_amplitude: 2, wave_period: 5 }, 3600, { maxE: 9 }],
  ['D step 200→1 m, forced S A=0.5 m T=10 min',     80, 80, 50, 50, stepB, { bnd_south: 'forced', wave_amplitude: 0.5, wave_period: 10 }, 3600, { maxE: 4 }],
  ['E step 200→1 m, forced S A=2 m T=2 min',        80, 80, 50, 50, stepB, { bnd_south: 'forced', wave_amplitude: 2, wave_period: 2 }, 3600, { maxE: 12 }],
  ['F random bathymetry −29…+1 m, gaussian 1 m',    80, 80, 50, 50, (i, j) => rz[j * 80 + i], { ic_type: 'gaussian', eta_perturbation: 1 }, 6000, { maxE: 1.5, mass: 2e-2 }],
  ['G flat 0.2 m, gaussian 0.5 m',                  80, 80, 50, 50, () => -0.2, { ic_type: 'gaussian', eta_perturbation: 0.5 }, 6000, { maxE: 0.6, mass: 1e-7 }],
  ['H flat 0.2 m, wind 40 m/s from W (closed)',     80, 80, 50, 50, () => -0.2, { wind_speed: 40, wind_direction: 270 }, 6000, { maxE: 2, mass: 5e-2 }],
  ['I gaussian −3 m over 2 m',                      80, 80, 50, 50, () => -2, { ic_type: 'gaussian', eta_perturbation: -3 }, 6000, { maxE: 3, mass: 1e-3 }],
  ['J cells of 1 m, h = 5 m, gaussian 0.5 m',       80, 80, 1, 1, () => -5, { ic_type: 'gaussian', eta_perturbation: 0.5 }, 60, { maxE: 0.6, mass: 1e-7 }],
  ['J2 cells of 1 m, h = 1 m, ν = 5 m²/s',          80, 80, 1, 1, () => -1, { ic_type: 'gaussian', eta_perturbation: 0.3 }, 60, { maxE: 0.4, mass: 1e-7 }, { nu: 5 }],
  ['J3 cells of 2 m, h = 5 m, ν = 5 m²/s',          80, 80, 2, 2, () => -5, { ic_type: 'gaussian', eta_perturbation: 0.5 }, 120, { maxE: 0.6, mass: 1e-7 }, { nu: 5 }],
  ['J4 cells 0.37 × 0.21 m, h = 0.5 m',             80, 80, 0.37, 0.21, () => -0.5, { ic_type: 'gaussian', eta_perturbation: 0.1 }, 20, { maxE: 0.12, mass: 1e-7 }],
  ['K lake at rest, island + beach, 8 000 steps',   80, 80, 50, 50, island, {}, 8e3 * 2.0, { maxE: 1e-12, mass: 1e-12 }],
  ['L period 0.1 min, forced S A=0.4 m',            80, 80, 50, 50, () => -10, { bnd_south: 'forced', wave_amplitude: 0.4, wave_period: 0.1 }, 600, { maxE: 1.5 }],
  ['M Portocolom-like 10.64 × 11.75 m, forced S+E', 120, 100, 10.64, 11.75, (i, j) => -25 + 27 * Math.max(0, 70 - j) / 70 + 2 * Math.sin(i / 9), { bnd_south: 'forced', bnd_east: 'forced', wave_amplitude: 0.4, wave_period: 5, wave_angle: 329 }, 1500, { maxE: 4 }],
];

for (const [label, nx, ny, dx, dy, zf, forcing, T, lim, extra] of CASES) {
  test(`robust: ${label}`, () => {
    const r = run(nx, ny, dx, dy, zf, forcing, T, extra);
    console.log(`  ${label}: dt=${fmt(r.dt, 4)} s, ${r.N} steps, NaN=${r.nan}, max|η|=${fmt(r.mxE, 3)} m, max|u|=${fmt(r.mxU, 2)} m/s, Froude caps=${r.caps}, clamp volume=${r.clampV.toExponential(2)} m³, ΔV/V=${r.dV.toExponential(2)}`);
    assert.equal(r.nan, false, 'NaN');
    assert.ok(r.mxE <= lim.maxE, `max|η| ${r.mxE} > ${lim.maxE}`);
    if (lim.mass !== undefined) assert.ok(Math.abs(r.dV) <= lim.mass, `ΔV/V ${r.dV}`);
  });
}

test('robust: invalid grid (dx = 0) is rejected with an error message, not a hang', { skip: false }, () => {
  const s = makeSolver();
  s.init({ nx: 10, ny: 10, dx: 0, dy: 5, zb: new Float32Array(100).fill(-5), forcing: {} });
  assert.ok(s.messages.some(m => m.type === 'error'), 'no error message');
  s.post({ type: 'run' });                      // must be ignored
  assert.equal(s.isRunning(), false);
});
