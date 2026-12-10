// The fast loader (`new Function`) must run exactly the same solver as the old `vm`
// loader: bit-identical fields on a non-trivial case (wet/dry beach + forced edge +
// sponge + wind), and it must be much faster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSolver } from './swe-harness.mjs';

function build(loader) {
  const nx = 120, ny = 80, dx = 37.5, dy = 41.25;
  const zb = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
    zb[j * nx + i] = -12 + 14 * (1 - j / (ny - 1)) + 1.5 * Math.sin(i / 7) * Math.cos(j / 5); // beach up to +3 m at the north
  const s = makeSolver({ loader });
  s.init({ nx, ny, dx, dy, zb, forcing: {
    bnd_south: 'forced', bnd_north: 'wall', bnd_west: 'sponge', bnd_east: 'open',
    wave_amplitude: 0.5, wave_period: 4, wave_angle: 20, wind_speed: 12, wind_direction: 230,
    pressure_anomaly: -5, ic_type: 'gaussian', eta_perturbation: 0.3, sponge_width: 10,
  } });
  return s;
}

test('loader: new Function == vm (bit-identical) and faster', () => {
  const N = 400;
  const a = build('function'), b = build('vm');
  let t0 = performance.now(); a.steps(N); const tf = performance.now() - t0;
  t0 = performance.now(); b.steps(N); const tv = performance.now() - t0;
  const A = a.view(), B = b.view();
  let d = 0, m = 0;
  for (let k = 0; k < A.eta.length; k++) {
    d = Math.max(d, Math.abs(A.eta[k] - B.eta[k]), Math.abs(A.u[k] - B.u[k]), Math.abs(A.v[k] - B.v[k]));
    m = Math.max(m, Math.abs(A.eta[k]));
  }
  console.log(`  loader: function ${(tf / N).toFixed(3)} ms/step, vm ${(tv / N).toFixed(3)} ms/step (x${(tv / tf).toFixed(1)}); max|Δ| = ${d}; max|η| = ${m.toFixed(3)} m`);
  assert.equal(d, 0);
  assert.ok(m > 0.05 && Number.isFinite(m));
  assert.ok(tv / tf > 3, 'function loader should be several times faster');
});
