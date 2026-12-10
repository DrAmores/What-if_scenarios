// Atmospheric pressure.
//  · uniform anomaly (pressure_anomaly): inverted barometer −Δp/(ρg) wherever the basin
//    is connected to the sea (open, sponge or forced edge); NOTHING in a basin closed
//    by four walls (no gradient, no water to bring in) and mass conserved there.
//  · moving disturbance (pmove_*): forced wave a/(1 − Fr²) (Proudman), in the four
//    directions; linear growth at Fr = 1; static pulse = local inverted barometer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, volume, G, fmt } from './lib.mjs';

const IB = 20 * 100 / (1025 * G);     // 0.1989 m for −20 hPa

function ibCase(f) {
  const nx = 42, ny = 82;
  const s = mk(nx, ny, 100, 100, () => -10, { pressure_anomaly: -20, ...f });
  const st = s.view(), V0 = volume(s), k = 41 * nx + 21;
  let mx = 0;
  while (s.view().simTime < 20000) { s.step(); if (st.eta[k] > mx) mx = st.eta[k]; }
  return { eta: st.eta[k], mx, dV: (volume(s) - V0) / V0 };
}

test('uniform pressure, four walls: no response and no mass change (physically correct)', () => {
  const r = ibCase({});
  console.log(`  walls: η centre = ${fmt(r.eta)} m, ΔV/V = ${r.dV.toExponential(1)}`);
  assert.ok(Math.abs(r.eta) < 1e-6 && Math.abs(r.dV) < 1e-9);
});

for (const [label, f] of [
  ['south open', { bnd_south: 'open' }],
  ['south sponge', { bnd_south: 'sponge' }],
  ['south forced (A = 0), sponge_width 12', { bnd_south: 'forced', wave_angle: 0, sponge_width: 12 }],
  ['south forced (A = 0), sponge_width 2', { bnd_south: 'forced', wave_angle: 0, sponge_width: 2 }],
  ['south forced but the wave leaves (bearing 180°)', { bnd_south: 'forced', wave_angle: 180 }],
  ['south forced with a wave (A = 0.1 m, T = 10 min): mean level', { bnd_south: 'forced', wave_angle: 0, wave_amplitude: 0.1, wave_period: 10, __mean: true }],
]) {
  test(`uniform pressure −20 hPa, ${label}: inverted barometer ${fmt(IB)} m`, () => {
    let r;
    if (f.__mean) {
      const g = { ...f }; delete g.__mean;
      const nx = 42, ny = 82, s = mk(nx, ny, 100, 100, () => -10, { pressure_anomaly: -20, ...g }), st = s.view();
      let sum = 0, n = 0; s.runTo(20000 - 6000);
      while (s.view().simTime < 20000) { s.step(); sum += st.eta[41 * nx + 21]; n++; }   // 10 periods
      r = { eta: sum / n, mx: IB };
    } else r = ibCase(f);
    console.log(`  ${label}: η centre = ${fmt(r.eta)} m (IB ${fmt(IB)}), overshoot max ${fmt(r.mx)} m`);
    assert.ok(Math.abs(r.eta / IB - 1) < 0.02, `level ${r.eta}`);
    assert.ok(r.mx < 1.05 * IB, `overshoot ${r.mx}`);
  });
}

// Travelling gaussian pressure pulse along a 280 km channel, h = 50 m.
function proudman(Fr, heading, noDamp = true) {
  const h = 50, c = Math.sqrt(G * h), w = 10000, dp = -3, a = -(dp * 100) / (1025 * G), dx = 200;
  const ew = heading === 90 || heading === 270, n1 = 1400, n2 = 5;
  const nx = ew ? n1 : n2, ny = ew ? n2 : n1, Ltot = (n1 - 1) * dx, start = -Ltot / 2 + 40000, X = 150000;
  const f = ew ? { bnd_west: 'open', bnd_east: 'open' } : { bnd_north: 'open', bnd_south: 'open' };
  const s = mk(nx, ny, dx, dx, () => -h, { ...f, pmove_amplitude: dp, pmove_speed: Fr * c, pmove_heading: heading, pmove_width: w, pmove_start: start }, { noDamp });
  s.runTo(X / (Fr * c));
  const st = s.view(), sc = start + X;
  // along-track position of index q (x grows east, y grows SOUTH)
  const sign = (heading === 90 || heading === 180) ? 1 : -1;
  let m = 0;
  for (let q = 0; q < n1; q++) {
    const pos = (q * dx - Ltot / 2) * sign;
    if (Math.abs(pos - sc) < 2.5 * w) { const e = ew ? st.eta[2 * nx + q] : st.eta[q * nx + 2]; if (Math.abs(e) > Math.abs(m)) m = e; }
  }
  return { eta: m, theory: Fr === 1 ? 0.4289 * a * X / w : a / (1 - Fr * Fr), a };
}

test('moving pressure: forced wave a/(1 − Fr²) for Fr = 0.5, 0.8, 1.5 (eastward)', () => {
  for (const Fr of [0.5, 0.8, 1.5]) {
    const r = proudman(Fr, 90);
    console.log(`  Fr=${Fr}: η = ${fmt(r.eta)} m, a/(1−Fr²) = ${fmt(r.theory)} m (a = ${fmt(r.a)}), ratio ${fmt(r.eta / r.theory, 3)}`);
    assert.ok(Math.abs(r.eta / r.theory - 1) < 0.01);
  }
});

test('moving pressure: same answer heading E, W, N and S (no sign slip on the y axis)', () => {
  for (const heading of [90, 270, 0, 180]) {
    const r = proudman(0.8, heading);
    console.log(`  heading ${heading}°: η = ${fmt(r.eta)} m, theory ${fmt(r.theory)}, ratio ${fmt(r.eta / r.theory, 3)}`);
    assert.ok(Math.abs(r.eta / r.theory - 1) < 0.01);
  }
});

test('moving pressure at Fr = 1 (Proudman resonance): linear growth 0.429·a·X/w', () => {
  const r0 = proudman(1, 90, true), r1 = proudman(1, 90, false);
  console.log(`  no friction: η = ${fmt(r0.eta)} m (theory ${fmt(r0.theory)}, ratio ${fmt(r0.eta / r0.theory, 3)}); default friction: ${fmt(r1.eta)} m (ratio ${fmt(r1.eta / r1.theory, 3)})`);
  assert.ok(Math.abs(r0.eta / r0.theory - 1) < 0.05);
  assert.ok(r1.eta / r1.theory > 0.9 && r1.eta / r1.theory < 1.05);
});

test('static gaussian low (speed 0) in an open channel: local inverted barometer', () => {
  const nx = 600, ny = 5, dx = 200, w = 10000;
  const s = mk(nx, ny, dx, dx, () => -50, { bnd_west: 'open', bnd_east: 'open', pmove_amplitude: -20, pmove_speed: 0, pmove_heading: 90, pmove_width: w, pmove_start: 0 });
  s.runTo(30000);
  const e = s.view().eta, centre = e[2 * nx + 300], edge = e[2 * nx + 2];
  console.log(`  η centre ${fmt(centre)} m, near the edge ${fmt(edge)} m, difference ${fmt(centre - edge)} (IB ${fmt(IB)})`);
  assert.ok(Math.abs((centre - edge) / IB - 1) < 0.02);
  assert.ok(Math.abs(centre / IB - 1) < 0.03, 'with radiating edges the level under the low is the IB itself');
});

test('pressure front (shape "front") started at rest, Fr = 0.5: forced step + the two free waves', () => {
  // p' = Δp behind the front. Linear solution from rest (front at 0 at t = 0):
  //   between the backward free wave (−ct) and the front (Ut):  η = a/(2(1+Fr))
  //   between the front (Ut) and the forward free wave (ct):     η = −a/(2(1−Fr))
  const h = 50, c = Math.sqrt(G * h), nx = 1400, ny = 5, dx = 200, dp = -3, a = -(dp * 100) / (1025 * G), Fr = 0.5;
  const s = mk(nx, ny, dx, dx, () => -h, { bnd_west: 'open', bnd_east: 'open', pmove_amplitude: dp, pmove_speed: Fr * c, pmove_heading: 90, pmove_width: 2000, pmove_shape: 'front', pmove_start: 0 }, { noDamp: true });
  s.runTo(60000 / c);                       // front at +30 km, free waves at ±60 km
  const e = s.view().eta, ic = 2 * nx + (nx - 1) / 2;
  const behind = e[Math.round(ic + 15000 / dx)], ahead = e[Math.round(ic + 45000 / dx)], far = e[Math.round(ic + 90000 / dx)];
  console.log(`  behind the front ${fmt(behind)} m (theory ${fmt(a / (2 * (1 + Fr)))}), between front and free wave ${fmt(ahead)} m (theory ${fmt(-a / (2 * (1 - Fr)))}), beyond ${fmt(far, 5)} m`);
  assert.ok(Math.abs(behind / (a / (2 * (1 + Fr))) - 1) < 0.03);
  assert.ok(Math.abs(ahead / (-a / (2 * (1 - Fr))) - 1) < 0.03);
  assert.ok(Math.abs(far) < 1e-4);
});
