// Probes recorded inside the worker: regular sampling in simulated time, full history,
// incremental delivery with every tick, complete series on request, no lost samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk } from './lib.mjs';
import { makeSolver } from './swe-harness.mjs';

const REAL = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (h) => clearTimeout(h) };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Consumer exactly as documented in the worker header: append chunks; on a new epoch
// throw everything away (the chunk then starts at 0).
function consumer() {
  const st = { epoch: null, dt: 0, n: 0, signal: [], probes: new Map() };
  return {
    st,
    feed(c) {
      if (!c) return;
      if (c.epoch !== st.epoch) { st.epoch = c.epoch; st.n = 0; st.signal = []; st.probes.clear(); }
      assert.equal(c.from, st.n, 'chunks must be contiguous');
      st.dt = c.dt; st.n = c.from + c.n; st.signal.push(...c.signal);
      for (const p of c.probes) {
        if (!st.probes.has(p.id)) st.probes.set(p.id, { start: p.start, eta: [], u: [], v: [] });
        const q = st.probes.get(p.id);
        assert.equal(p.from, q.start + q.eta.length, 'probe chunk must be contiguous');
        q.eta.push(...p.eta); q.u.push(...p.u); q.v.push(...p.v);
      }
    },
  };
}
const series = (s) => { s.post({ type: 'getSeries', requestId: 7 }); return s.messages.filter(m => m.type === 'series').pop(); };

test('probes: regular sampling, values equal to the fields, t = t0 + m·dt', () => {
  const s = mk(60, 40, 50, 50, () => -10, { ic_type: 'gaussian', eta_perturbation: 0.3 }, { options: { probe_interval: 5 } });
  s.post({ type: 'setProbes', probes: [{ id: 'a', i: 30, j: 20 }, { id: 'b', i: 5, j: 5 }] });
  const st = s.view(), dt = st.dt, every = Math.round(5 / dt), direct = [];
  direct.push([st.eta[20 * 60 + 30], 0.5 * (st.u[20 * 60 + 30] + st.u[20 * 60 + 29]), 0.5 * (st.v[20 * 60 + 30] + st.v[19 * 60 + 30])]);
  for (let n = 1; n <= 40 * every; n++) {
    s.step();
    if (n % every === 0) direct.push([st.eta[20 * 60 + 30], 0.5 * (st.u[20 * 60 + 30] + st.u[20 * 60 + 29]), 0.5 * (st.v[20 * 60 + 30] + st.v[19 * 60 + 30])]);
  }
  const m = series(s);
  assert.equal(m.requestId, 7);
  assert.equal(m.n, 41);
  assert.ok(Math.abs(m.dt - every * dt) < 1e-9 && m.t0 === 0);
  const a = m.probes.find(p => p.id === 'a');
  assert.equal(a.eta.length, 41);
  for (let q = 0; q < 41; q++) {
    assert.equal(a.eta[q], Math.fround(direct[q][0]));
    assert.equal(a.u[q], Math.fround(direct[q][1]));
    assert.equal(a.v[q], Math.fround(direct[q][2]));
  }
  assert.equal(a.eta[0], Math.fround(0.3), 'sample 0 is the initial condition at t = 0');
});

test('probes: incremental chunks in the ticks reproduce getSeries exactly (real loop, slow consumer)', async (t) => {
  const live = []; t.after(() => live.forEach(x => x.post({ type: 'pause' })));   // never leave a loop running
  const s = mk(60, 40, 50, 50, () => -10, { ic_type: 'gaussian', eta_perturbation: 0.3, bnd_south: 'forced', wave_amplitude: 0.1, wave_period: 2 }, { timers: REAL }); live.push(s);
  s.post({ type: 'setProbes', probes: [{ id: 1, i: 30, j: 20 }, { id: 2, i: 10, j: 30 }] });
  const queue = []; s.onMessage(m => { if (m.type === 'tick') queue.push(m.probes); });
  const c = consumer();
  s.post({ type: 'setSpeed', mode: 'max' });
  s.post({ type: 'run' });
  await sleep(150);
  // a third probe arrives mid-run; the consumer has not read anything yet (slow)
  s.post({ type: 'setProbes', probes: [{ id: 1, i: 30, j: 20 }, { id: 2, i: 10, j: 30 }, { id: 3, i: 40, j: 10 }] });
  await sleep(150);
  s.post({ type: 'pause' });
  for (const ch of queue) c.feed(ch);            // drained late, all at once
  const m = series(s);
  console.log(`  ${queue.length} ticks, ${m.n} samples, dt=${m.dt.toFixed(3)} s; probe 3 starts at sample ${m.probes[2].start}`);
  assert.ok(m.n > 50);
  assert.equal(c.st.n, m.n);
  assert.deepEqual(Float32Array.from(c.st.signal), m.signal);
  for (const p of m.probes) {
    const q = c.st.probes.get(p.id);
    assert.equal(q.start, p.start);
    assert.deepEqual(Float32Array.from(q.eta), p.eta);
    assert.deepEqual(Float32Array.from(q.u), p.u);
    assert.deepEqual(Float32Array.from(q.v), p.v);
    assert.equal(p.start + p.eta.length, m.n);
  }
  assert.ok(m.probes[2].start > 0 && m.probes[0].start === 0);
});

test('probes: decimation ×2 at the cap keeps exact times and loses no history', () => {
  // Same worker with the cap lowered to 64 samples so the test is fast.
  const nx = 40, ny = 20, zb = new Float32Array(nx * ny).fill(-10);
  const s = makeSolver({ patch: src => src.replace('const PROBE_CAP  = 1 << 17;', 'const PROBE_CAP  = 64;') });
  s.init({ nx, ny, dx: 50, dy: 50, zb, forcing: { bnd_south: 'wall', ic_type: 'gaussian', eta_perturbation: 0.2 }, options: { probe_interval: 0.001 } });   // every step
  s.post({ type: 'setProbes', probes: [{ id: 'p', i: 20, j: 10 }] });
  const st = s.view(), k = 10 * nx + 20, direct = [st.eta[k]];
  const c = consumer();
  for (let n = 1; n <= 300; n++) {
    s.step(); direct.push(st.eta[k]);
    if (n % 37 === 0) s.post({ type: 'frame' });              // ask for a tick (with its probe chunk)
    if (n % 37 === 0) c.feed(s.lastTick().probes);
  }
  s.post({ type: 'getSeries' });
  const m = s.messages.filter(x => x.type === 'series').pop();
  const stride = Math.round(m.dt / st.dt);
  console.log(`  300 steps with cap 64: ${m.n} samples kept, stride ${stride} steps, epoch ${m.epoch}`);
  assert.ok(stride === 8 && m.n <= 64 && m.n >= 32);
  for (let q = 0; q < m.n; q++) assert.equal(m.probes[0].eta[q], Math.fround(direct[q * stride]), `sample ${q}`);
  assert.equal((m.n - 1) * stride, Math.floor(300 / stride) * stride, 'history reaches the present');
  // the incremental consumer, fed up to step 296, holds a prefix of the same record
  const q = c.st.probes.get('p');
  assert.equal(c.st.epoch, m.epoch);
  for (let i = 0; i < q.eta.length; i++) assert.equal(q.eta[i], m.probes[0].eta[i]);
});

test('probes: reset clears the record and keeps the list; signal = incident wave at the reference corner', () => {
  const s = mk(60, 40, 50, 50, () => -10, { bnd_south: 'forced', wave_amplitude: 0.2, wave_period: 1, wave_angle: 0 }, { options: { probe_interval: 3 } });
  s.post({ type: 'setProbes', probes: [{ id: 'x', i: 30, j: 38 }] });
  s.runTo(200);
  let m = series(s);
  const tq = 20 * m.dt, exp = 0.2 * Math.sin(2 * Math.PI * tq / 60);
  assert.ok(Math.abs(m.signal[20] - exp) < 1e-6, `signal ${m.signal[20]} vs ${exp}`);
  s.post({ type: 'reset' });
  m = series(s);
  assert.equal(m.n, 1); assert.equal(m.probes.length, 1); assert.equal(m.probes[0].eta.length, 1);
});

test('probes: setProbes before init (fresh worker) and after dispose is applied by the next init', () => {
  const zb = new Float32Array(40 * 20).fill(-10);
  const s = makeSolver();
  s.post({ type: 'setProbes', probes: [{ id: 'early', i: 20, j: 10 }], interval: 4 });   // no domain yet
  s.init({ nx: 40, ny: 20, dx: 50, dy: 50, zb, forcing: { bnd_south: 'wall', ic_type: 'gaussian', eta_perturbation: 0.2 } });
  s.steps(50);
  let m = series(s);
  const every = Math.round(4 / s.view().dt);
  assert.equal(m.probes.length, 1);
  assert.ok(Math.abs(m.dt - every * s.view().dt) < 1e-9, 'interval given before init is honoured');
  assert.equal(m.n, 1 + Math.floor(50 / every));
  assert.equal(m.probes[0].eta[0], Math.fround(0.2));
  s.post({ type: 'dispose' });
  s.post({ type: 'setProbes', probes: [{ id: 'late', i: 5, j: 5 }] });
  s.init({ nx: 40, ny: 20, dx: 50, dy: 50, zb, forcing: { ic_type: 'none' } });
  s.steps(10);
  m = series(s);
  assert.deepEqual(m.probes.map(p => p.id), ['late']);
  assert.equal(m.probes[0].start, 0);
  // an interval sent in mid-run is ignored (sampling stays regular)
  const dt0 = m.dt;
  s.post({ type: 'setProbes', probes: [{ id: 'late', i: 5, j: 5 }], interval: 100 });
  s.steps(10);
  assert.equal(series(s).dt, dt0);
});
