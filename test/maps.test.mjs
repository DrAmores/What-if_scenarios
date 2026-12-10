// Accumulated maps: running max/min of η, arrival time, and the harmonic (modal) fit
// amplitude/phase at a given period over a time window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, G, fmt } from './lib.mjs';

const maps = (s) => { s.post({ type: 'getMaps', requestId: 3 }); return s.messages.filter(m => m.type === 'maps').pop(); };

test('maps: max, min and arrival time of a packet in a channel', () => {
  const nx = 400, ny = 7, dx = 100, h = 10, c = Math.sqrt(G * h);
  const s = mk(nx, ny, dx, dx, () => -h, { bnd_east: 'open' }, { noDamp: true });
  s.post({ type: 'setAnalysis', arrival_threshold: 0.005 });
  const e = new Float32Array(nx * ny), u = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    e[j * nx + i] = 0.01 * Math.exp(-(((i - 60) / 10) ** 2));
    u[j * nx + i] = Math.sqrt(G / h) * 0.01 * Math.exp(-(((i + 0.5 - 60) / 10) ** 2));
  }
  s.setFields({ eta: e, u });
  s.runTo(250 * dx / c);
  const m = maps(s);
  assert.equal(m.requestId, 3);
  const k1 = 3 * nx + 150, k2 = 3 * nx + 250;
  // the packet reaches 0.005 (half its height) 10·√(ln 2) = 8.33 cells before its centre
  const tExp = (x) => ((x - 60 - 8.326) * dx) / c;
  console.log(`  ηmax at cells 150/250: ${fmt(m.etaMax[k1], 5)} / ${fmt(m.etaMax[k2], 5)} m; arrival ${fmt(m.tArrival[k1], 1)} / ${fmt(m.tArrival[k2], 1)} s (expected ${fmt(tExp(150), 1)} / ${fmt(tExp(250), 1)}); ηmin ${m.etaMin[k1].toExponential(1)}`);
  assert.ok(Math.abs(m.etaMax[k1] / 0.01 - 1) < 0.02 && Math.abs(m.etaMax[k2] / 0.01 - 1) < 0.03);
  assert.ok(Math.abs(m.tArrival[k1] - tExp(150)) < 12 && Math.abs(m.tArrival[k2] - tExp(250)) < 15);
  assert.ok(Math.abs((m.tArrival[k2] - m.tArrival[k1]) / (100 * dx / c) - 1) < 0.01, 'arrival-time difference = distance/√(gh)');
  assert.ok(m.etaMin[k1] > -0.001 && m.etaMin[k1] <= 0.0001);
  assert.ok(Number.isNaN(m.tArrival[3 * nx + 395]) || m.tArrival[3 * nx + 395] > 0);
});

test('maps: never-wet land is NaN; reset clears the maps', () => {
  const s = mk(40, 30, 50, 50, (i) => (i < 5 ? 3 : -10), { ic_type: 'gaussian', eta_perturbation: 0.2 });
  s.steps(200);
  let m = maps(s);
  assert.ok(Number.isNaN(m.etaMax[10 * 40 + 2]) && m.etaMax[15 * 40 + 20] > 0.1);
  s.post({ type: 'reset' });
  m = maps(s);
  assert.ok(Number.isNaN(m.etaMax[15 * 40 + 20]));
});

test('modal map: first seiche of a closed basin → amplitude A·|cos(πx/L)|, phase 0 / π', () => {
  const cells = 60, nx = cells + 2, ny = 9, dx = 100, h = 10, A = 0.02;
  const T = 2 * cells * dx / Math.sqrt(G * h);
  const s = mk(nx, ny, dx, dx, () => -h, {}, { noDamp: true });
  const e = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) e[j * nx + i] = 0.01 + A * Math.cos(Math.PI * (i - 0.5) / cells);   // + a mean offset
  s.setFields({ eta: e });
  // window: periods 2…6 (not from t = 0), two analysis periods (the mode and a wrong one)
  s.post({ type: 'setAnalysis', modal: { periods: [T, 0.37 * T], t1: 2 * T, t2: 6 * T } });
  s.runTo(7 * T);
  const m = maps(s), md = m.modal[0];
  let worst = 0, phOK = true;
  for (let i = 1; i <= cells; i++) {
    const k = 4 * nx + i, th = A * Math.abs(Math.cos(Math.PI * (i - 0.5) / cells));
    worst = Math.max(worst, Math.abs(md.amp[k] - th) / A);
    if (th > 0.2 * A) {
      const want = Math.cos(Math.PI * (i - 0.5) / cells) > 0 ? 0 : Math.PI;      // η = ±|a| cos ωt
      const d = Math.abs(Math.atan2(Math.sin(md.phase[k] - want), Math.cos(md.phase[k] - want)));
      if (d > 0.05) phOK = false;
    }
  }
  const off = m.modal[1].amp[4 * nx + 1] / A;
  console.log(`  ${md.n} samples in [${fmt(md.t1, 0)}, ${fmt(md.t2, 0)}] s; max |amp − A|cos||/A = ${fmt(worst, 4)}; mean at the wall ${fmt(md.mean[4 * nx + 1], 4)} m (offset 0.0100); amplitude at the wrong period ${fmt(off, 4)}·A`);
  assert.ok(worst < 0.02, `amplitude map error ${worst}`);
  assert.ok(phOK, 'phase should be 0 on one half and π on the other');
  assert.ok(Math.abs(md.mean[4 * nx + 1] - 0.01) < 5e-4, 'the fit removes the mean');
  assert.ok(off < 0.05, 'no energy at an unrelated period');
});

test('modal map of a forced standing wave: amplitude 2A at the wall, node at λ/4', () => {
  const nx = 202, ny = 7, dx = 100, h = 10, A = 0.05, Tw = 600, c = Math.sqrt(G * h);
  const s = mk(nx, ny, dx, dx, () => -h, { bnd_west: 'forced', wave_angle: 90, wave_amplitude: A, wave_period: Tw / 60 }, { noDamp: true });
  s.post({ type: 'setAnalysis', modal: { periods: [Tw], t1: 10 * Tw, t2: 14 * Tw } });
  s.runTo(14 * Tw + 5);
  const md = maps(s).modal[0];
  const wall = md.amp[3 * nx + nx - 2] / A, iNode = Math.round(nx - 1.5 - (c * Tw / 4) / dx), node = md.amp[3 * nx + iNode] / A;
  console.log(`  amplitude at the wall ${fmt(wall, 3)}·A (2.000), at the node (cell ${iNode}) ${fmt(node, 3)}·A`);
  assert.ok(Math.abs(wall - 2) < 0.03 && node < 0.08);
});
