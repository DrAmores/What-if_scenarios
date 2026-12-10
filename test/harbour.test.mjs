// Quarter-wave resonance of a channel harbour (L = 1000 m, 100 m wide, h = 5 m) open
// to a 20 m shelf with radiating S/W/E edges. Free ring-down from η0 = A·cos(πy/2L).
//   · period: 4L/√(gh) plus the mouth correction (1.00–1.06)
//   · quality factor Q: must NOT depend on the grid (the old no-slip ν = 5 m²/s gave
//     Q = 7.8 / 4.5 / 2.9 / 2.3 for Δx = 100 / 50 / 25 / 12.5 m)
import test from 'node:test';
import assert from 'node:assert/strict';
import { harbour, fmt } from './lib.mjs';

// Δx = 12.5 m (the slowest) runs in harbour-fine.test.mjs so the two files go in parallel.
const GRIDS = [[100, 1, 10], [50, 2, 20], [25, 4, 40]];

test('harbour: quarter-wave period and grid-independent Q (default parameters)', () => {
  const res = GRIDS.map(([dx, w, Lc]) => ({ dx, ...harbour(dx, w, Lc) }));
  for (const r of res) console.log(`  Δx=${r.dx} m: T/T(4L)=${fmt(r.ratio, 3)}, Q=${fmt(r.Q, 1)}`);
  const Qs = res.map(r => r.Q), Qm = Qs.reduce((a, b) => a + b) / Qs.length;
  for (const r of res) {
    assert.ok(r.ratio > 1.0 && r.ratio < 1.06, `T/T4L = ${r.ratio} at dx=${r.dx}`);
    assert.ok(Math.abs(r.Q / Qm - 1) < 0.15, `Q = ${r.Q} at dx=${r.dx}, mean ${Qm}`);
  }
  assert.ok(Qm > 20, `Q should be radiation-limited (≈ 25–30), got ${Qm}`);
});

test('harbour: Q with fixed ν = 5 m²/s (free slip) and with ν = 0, for reference', () => {
  for (const nu of [5, 0]) {
    const Qs = GRIDS.slice(0, nu ? 3 : 2).map(([dx, w, Lc]) => harbour(dx, w, Lc, { nu }).Q);
    console.log(`  ν=${nu} m²/s: Q = ${Qs.map(q => fmt(q, 1)).join(' / ')} (Δx = 100 / 50${nu ? ' / 25' : ''} m)`);
    const Qm = Qs.reduce((a, b) => a + b) / Qs.length;
    for (const q of Qs) assert.ok(Math.abs(q / Qm - 1) < 0.15);
  }
});
