// Analytical checks of the core scheme: Merian period, convergence order, celerity
// √(gh), Green's law, mass conservation with walls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, volume, period, record, packetX, G, fmt, pct } from './lib.mjs';

// Closed basin, first longitudinal mode. axis 'x' or 'y'. Effective length between the
// zero-flux faces = (n−2)·Δ (the outer ring is ghost).
function merian({ cells, dx, dy = dx, h = 10, axis = 'x', noDamp = false, nPer = 10, A = 0.01, nu }) {
  const nx = axis === 'x' ? cells + 2 : 7, ny = axis === 'x' ? 7 : cells + 2;
  const s = mk(nx, ny, dx, dy, () => -h, {}, { noDamp, nu });
  const e = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
    e[j * nx + i] = A * Math.cos(Math.PI * ((axis === 'x' ? i : j) - 0.5) / cells);
  s.setFields({ eta: e });
  const L = cells * (axis === 'x' ? dx : dy), T = 2 * L / Math.sqrt(G * h);
  const V0 = volume(s);
  const k = axis === 'x' ? 3 * nx + 1 : nx + 3;
  const r = record(s, k, nPer * T);
  return { T, Tn: period(r.ts, r.xs), err: period(r.ts, r.xs) / T - 1, dV: (volume(s) - V0) / V0, dt: s.view().dt };
}

test('Merian: T = 2L/√(gh) within 0.5 % with default parameters (10–160 cells)', () => {
  for (const [cells, dx] of [[10, 400], [20, 200], [40, 100], [80, 50], [160, 25]]) {
    const r = merian({ cells, dx });
    console.log(`  Merian ${cells} cells, Δx=${dx} m: T=${fmt(r.Tn, 2)} s (theory ${fmt(r.T, 2)}), error ${pct(r.err, 3)}, ΔV/V=${r.dV.toExponential(1)}`);
    assert.ok(Math.abs(r.err) < 0.005, `period error ${r.err}`);
    assert.ok(Math.abs(r.dV) < 1e-8, `mass drift ${r.dV}`);
  }
});

test('Merian: no bias when refining (the viscosity no longer speeds the wave up)', () => {
  // L = 400 m; the old in-place diffusion gave −1.7 % at Δx = 5 m and −4.0 % at 2.5 m.
  for (const [cells, dx] of [[40, 10], [80, 5], [160, 2.5]]) {
    const r = merian({ cells, dx, nu: 5 });
    console.log(`  Merian L=400 m, Δx=${dx} m, ν=5 m²/s: error ${pct(r.err, 3)} (dt=${fmt(r.dt, 4)} s)`);
    assert.ok(Math.abs(r.err) < 0.003, `period error ${r.err} at dx=${dx}`);
  }
});

test('Merian: second-order convergence without damping', () => {
  const errs = [16, 32, 64].map(cells => merian({ cells, dx: 4000 / cells, noDamp: true, nPer: 20, A: 0.001 }).err);
  const o1 = Math.log2(errs[0] / errs[1]), o2 = Math.log2(errs[1] / errs[2]);
  console.log(`  period error 16/32/64 cells: ${errs.map(e => pct(e, 4)).join(' / ')}; observed order ${fmt(o1, 2)}, ${fmt(o2, 2)}`);
  assert.ok(o1 > 1.8 && o1 < 2.2 && o2 > 1.8 && o2 < 2.2, `orders ${o1}, ${o2}`);
});

test('Merian on a non-square, non-integer grid (Δx = 10.64 m, Δy = 11.75 m), along x and along y', () => {
  for (const axis of ['x', 'y']) {
    const r = merian({ cells: 60, dx: 10.64, dy: 11.75, h: 8, axis });
    console.log(`  axis ${axis}: T=${fmt(r.Tn, 3)} s (theory ${fmt(r.T, 3)}), error ${pct(r.err, 3)}`);
    assert.ok(Math.abs(r.err) < 0.003, `period error ${r.err} along ${axis}`);
  }
});

// One-way gaussian packet in a channel: speed of the centroid of η².
function celerity({ h, dx, wc, noDamp = false }) {
  const nx = 600, ny = 7;
  const s = mk(nx, ny, dx, dx, () => -h, {}, { noDamp });
  packetX(s, { x0: 100 * dx, w: wc * dx, amp: 0.01, h });
  const st = s.view();
  const cen = () => { let a = 0, b = 0; for (let i = 1; i < nx - 1; i++) { const e = st.eta[3 * nx + i]; a += e * e * i * dx; b += e * e; } return a / b; };
  const amp = () => { let m = 0; for (let i = 1; i < nx - 1; i++) m = Math.max(m, st.eta[3 * nx + i]); return m; };
  const x0 = cen(), t0 = st.simTime;
  s.runTo(350 * dx / Math.sqrt(G * h));
  const c = (cen() - x0) / (s.view().simTime - t0);
  return { c, c0: Math.sqrt(G * h), amp: amp() / 0.01 };
}

test('celerity: a packet travels at √(gh) within 0.5 %', () => {
  for (const [h, dx, wc] of [[10, 100, 10], [50, 100, 10], [10, 10, 10], [100, 250, 10]]) {
    const r = celerity({ h, dx, wc });
    console.log(`  h=${h} m, Δx=${dx} m: c=${fmt(r.c)} m/s, √(gh)=${fmt(r.c0)}, error ${pct(r.c / r.c0 - 1, 3)}, amplitude after 350 cells ${fmt(r.amp, 3)}`);
    assert.ok(Math.abs(r.c / r.c0 - 1) < 0.005, `celerity error ${r.c / r.c0 - 1}`);
  }
});

// Green's law on a linear ramp of 600 cells (the reviewer's case): spatial maximum of
// the packet once its crest is 120 cells into the shallow shelf, over the initial one.
function green({ h1, h2, noDamp }) {
  const dx = 100, ramp = 600, nx = 200 + ramp + 300, ny = 7;
  const depth = (i) => (i < 200 ? h1 : i < 200 + ramp ? h1 + (h2 - h1) * (i - 200) / ramp : h2);
  const s = mk(nx, ny, dx, dx, (i) => -depth(i), {}, { noDamp });
  packetX(s, { x0: 100 * dx, w: 30 * dx, amp: 0.01, h: h1 });
  const st = s.view();
  let mx = 0;
  for (let n = 0; n < 400000; n++) {
    s.step();
    if (n % 10 === 0) {
      let im = 0, m = 0;
      for (let i = 1; i < nx - 1; i++) { const e = st.eta[3 * nx + i]; if (e > m) { m = e; im = i; } }
      if (im >= 200 + ramp + 120) { mx = m; break; }
    }
  }
  return { ratio: mx / 0.01, theory: (h1 / h2) ** 0.25 };
}

test("Green's law: (h1/h2)^¼ within 1 % without friction", () => {
  for (const [h1, h2] of [[100, 10], [50, 5]]) {
    const r = green({ h1, h2, noDamp: true });
    console.log(`  ${h1} → ${h2} m, no friction: ratio ${fmt(r.ratio)} (theory ${fmt(r.theory)}), error ${pct(r.ratio / r.theory - 1)}`);
    assert.ok(Math.abs(r.ratio / r.theory - 1) < 0.01);
  }
});

test("Green's law with DEFAULT friction (diagnostic of the depth-dependent friction)", () => {
  // The old depth-independent R_B = 1e-4 s⁻¹ ate 21 % (100→10 m) and 29 % (50→5 m)
  // over this 60 km ramp. Friction ∝ 1/H leaves deep water almost untouched.
  for (const [h1, h2, tol] of [[100, 10, 0.12], [50, 5, 0.25]]) {
    const r = green({ h1, h2, noDamp: false });
    console.log(`  ${h1} → ${h2} m, default friction: ratio ${fmt(r.ratio)} (theory ${fmt(r.theory)}), ${pct(r.ratio / r.theory - 1)}`);
    assert.ok(r.ratio / r.theory > 1 - tol && r.ratio / r.theory < 1.01);
  }
});

test('mass: closed basin with walls and uneven bottom conserves volume to 1e-8', () => {
  const nx = 60, ny = 50;
  const s = mk(nx, ny, 100, 80, (i, j) => -8 - 4 * Math.sin(i / 6) * Math.cos(j / 5), { ic_type: 'gaussian', eta_perturbation: 0.5 });
  const V0 = volume(s); s.steps(4000);
  const dV = (volume(s) - V0) / V0;
  console.log(`  ΔV/V after 4000 steps = ${dV.toExponential(2)}`);
  assert.ok(Math.abs(dV) < 1e-8);
});
