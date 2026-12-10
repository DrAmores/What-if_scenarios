// The finest grid of the harbour resonance test (Δx = 12.5 m, 8 cells across the
// harbour): same physical harbour as harbour.test.mjs; Q must stay where it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harbour, fmt } from './lib.mjs';

test('harbour at Δx = 12.5 m: same period and Q as the coarser grids (Q ≈ 25, was 2.3)', () => {
  const r = harbour(12.5, 8, 80);
  console.log(`  Δx=12.5 m: T/T(4L)=${fmt(r.ratio, 3)}, Q=${fmt(r.Q, 1)}`);
  assert.ok(r.ratio > 1.0 && r.ratio < 1.06);
  assert.ok(r.Q > 21 && r.Q < 31, `Q = ${r.Q}`);
});
