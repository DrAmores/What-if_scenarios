// Broadband and chirp boundary forcing (for transfer functions): reproducible with the
// seed, band-limited, with the documented rms, and it actually enters the domain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, G, fmt } from './lib.mjs';

// Run a channel forced at the west edge and return the worker's own record of the
// incident signal plus a probe in the interior.
function runBB(forcing, tEnd = 7200, interval = 5) {
  const nx = 240, ny = 5, dx = 50, h = 20;      // λ(2 min) = 34 cells
  const s = mk(nx, ny, dx, dx, () => -h, { bnd_west: 'forced', bnd_east: 'open', wave_angle: 90, wave_amplitude: 0.1, ...forcing }, { noDamp: true, options: { probe_interval: interval } });
  s.post({ type: 'setProbes', probes: [{ id: 'in', i: 120, j: 2 }] });
  s.runTo(tEnd);
  s.post({ type: 'getSeries' });
  const m = s.messages.filter(x => x.type === 'series').pop();
  return { m, delay: (120 * dx - m.wave.s0) / m.wave.c, c: Math.sqrt(G * h) };
}
const rms = (a) => Math.sqrt(a.reduce((q, x) => q + x * x, 0) / a.length);
// amplitude of the Fourier component of period T (s) in a record sampled every dt
function comp(x, dt, T) { let c = 0, s = 0; for (let n = 0; n < x.length; n++) { c += x[n] * Math.cos(2 * Math.PI * n * dt / T); s += x[n] * Math.sin(2 * Math.PI * n * dt / T); } return 2 * Math.hypot(c, s) / x.length; }

const BB = { wave_shape: 'broadband', bb_period_min: 2, bb_period_max: 15, bb_seed: 7, bb_repeat: 120 };

test('broadband: same seed → identical signal; another seed → different', () => {
  const a = runBB(BB, 1800).m.signal, b = runBB(BB, 1800).m.signal, c = runBB({ ...BB, bb_seed: 8 }, 1800).m.signal;
  assert.deepEqual(a, b);
  let diff = 0; for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i] - c[i]));
  assert.ok(diff > 0.01);
});

test('broadband: rms = A/√2 over the repeat time, lines only inside [Tmin, Tmax], equal amplitudes', () => {
  const { m } = runBB(BB, 7200);                       // exactly one repeat (120 min)
  const x = Array.from(m.signal).slice(0, Math.round(7200 / m.dt));
  const r = rms(x), P = 7200;
  // lines are at P/k, k = 8 … 60
  const inBand = [8, 20, 33, 47, 60].map(k => comp(x, m.dt, P / k));
  const outBand = [3, 6, 70, 90].map(k => comp(x, m.dt, P / k));
  const offLine = comp(x, m.dt, P / 20.5);
  console.log(`  rms ${fmt(r)} m (A/√2 = ${fmt(0.1 / Math.SQRT2)}); line amplitudes in band ${inBand.map(v => fmt(v, 4)).join(', ')} (expected ${fmt(0.1 / Math.sqrt(53), 4)}); out of band ${outBand.map(v => v.toExponential(1)).join(', ')}`);
  assert.ok(Math.abs(r / (0.1 / Math.SQRT2) - 1) < 0.01);
  for (const v of inBand) assert.ok(Math.abs(v / (0.1 / Math.sqrt(53)) - 1) < 0.03, `line amplitude ${v}`);
  for (const v of outBand) assert.ok(v < 5e-4, `out-of-band ${v}`);
  assert.ok(offLine < 0.02);
});

test('broadband: the interior sees the same signal delayed by distance/c (it really enters)', () => {
  const { m, delay } = runBB(BB, 3600, 2);
  const lag = Math.round(delay / m.dt), e = m.probes[0].eta;
  let num = 0, d1 = 0, d2 = 0, worst = 0;
  for (let n = lag + 50; n < m.n; n++) { const a = e[n], b = m.signal[n - lag]; num += a * b; d1 += a * a; d2 += b * b; worst = Math.max(worst, Math.abs(a - b)); }
  const corr = num / Math.sqrt(d1 * d2), gain = Math.sqrt(d1 / d2);
  console.log(`  delay ${fmt(delay, 1)} s; correlation ${fmt(corr, 4)}, gain ${fmt(gain, 3)}, max |Δ| ${fmt(worst, 4)} m`);
  assert.ok(corr > 0.995 && Math.abs(gain - 1) < 0.02);
});

test('chirp: amplitude A, period sweeps from Tmax to Tmin', () => {
  const { m } = runBB({ wave_shape: 'chirp', bb_period_min: 2, bb_period_max: 15, bb_repeat: 120 }, 7200, 2);
  const x = Array.from(m.signal);
  const mx = Math.max(...x.map(Math.abs));
  const up = []; for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0 && i * m.dt < 7150) up.push(i * m.dt);   // stop before the sweep restarts
  const early = up[1] - up[0], late = up[up.length - 1] - up[up.length - 2];
  console.log(`  max |signal| ${fmt(mx, 4)} m; second period ${fmt(early / 60, 2)} min, last period ${fmt(late / 60, 2)} min (sweep 15 → 2 min)`);
  assert.ok(Math.abs(mx - 0.1) < 0.002);
  assert.ok(early > 9 * 60 && early < 15 * 60 && late > 1.95 * 60 && late < 2.2 * 60);
});

test("sine: wave train of N periods is measured along the wave (ends cleanly), 'wave_ramp_periods' softens the start", () => {
  const { m } = runBB({ wave_shape: 'sine', wave_period: 5, tide_duration_mode: 'periods', tide_duration_value: 2 }, 1500, 2);
  const x = Array.from(m.signal), iEnd = Math.round(600 / m.dt);
  assert.ok(Math.max(...x.slice(iEnd + 1).map(Math.abs)) === 0, 'signal after the train');
  assert.ok(Math.abs(Math.max(...x.slice(0, iEnd)) - 0.1) < 1e-3);
  const m2 = runBB({ wave_shape: 'sine', wave_period: 5, wave_ramp_periods: 2 }, 1500, 2).m;
  assert.ok(Math.max(...Array.from(m2.signal).slice(0, Math.round(150 / m2.dt))) < 0.03, 'ramped start');
  assert.ok(Math.abs(Math.max(...Array.from(m2.signal)) - 0.1) < 1e-3, 'full amplitude after the ramp');
});
