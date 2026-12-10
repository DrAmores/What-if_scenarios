// Message protocol with the REAL loop (real timers): reset/init/dispose while running,
// generation tags, single-step, speed control.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk } from './lib.mjs';

const REAL = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (h) => clearTimeout(h) };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const basin = (forcing = {}, extra = {}) =>
  mk(60, 40, 50, 50, () => -10, { ic_type: 'gaussian', eta_perturbation: 0.3, ...forcing }, { timers: REAL, ...extra });

test('reset while running: the worker stops and stays at t = 0', async (t) => {
  const live = []; t.after(() => live.forEach(x => x.post({ type: 'pause' })));   // never leave a loop running
  const s = basin(); live.push(s);
  s.post({ type: 'run' });
  await sleep(120);
  const tRun = s.view().simTime;
  assert.ok(tRun > 0, 'the loop did not run');
  s.post({ type: 'reset' });
  assert.equal(s.view().simTime, 0);
  await sleep(150);
  console.log(`  ran to t=${tRun.toFixed(1)} s; 150 ms after reset: t=${s.view().simTime} s, running=${s.isRunning()}`);
  assert.equal(s.isRunning(), false, 'worker still running after reset');
  assert.equal(s.view().simTime, 0, 'time advanced after reset');
  // and Run works again
  s.post({ type: 'run' }); await sleep(60);
  assert.ok(s.view().simTime > 0);
  s.post({ type: 'pause' });
});

test('init while running: the old loop stops (a new domain does not start by itself)', async (t) => {
  const live = []; t.after(() => live.forEach(x => x.post({ type: 'pause' })));   // never leave a loop running
  const s = basin(); live.push(s);
  s.post({ type: 'run' });
  await sleep(60);
  s.init({ nx: 30, ny: 30, dx: 20, dy: 20, zb: new Float32Array(900).fill(-5), forcing: { ic_type: 'none' } });
  await sleep(120);
  console.log(`  120 ms after re-init: t=${s.view().simTime} s, running=${s.isRunning()}`);
  assert.equal(s.isRunning(), false);
  assert.equal(s.view().simTime, 0);
});

test('pause stops the clock; step advances exactly n steps', async (t) => {
  const live = []; t.after(() => live.forEach(x => x.post({ type: 'pause' })));   // never leave a loop running
  const s = basin(); live.push(s);
  s.post({ type: 'run' }); await sleep(60); s.post({ type: 'pause' });
  const t0 = s.view().simTime; await sleep(80);
  assert.equal(s.view().simTime, t0);
  const dt = s.view().dt;
  s.post({ type: 'step', n: 7 });
  assert.ok(Math.abs(s.view().simTime - (t0 + 7 * dt)) < 1e-6 * (t0 + 1));
  assert.equal(s.lastTick().step, Math.round((t0 + 7 * dt) / dt));
});

test('dispose: stops, drops the state, ignores run until the next init; gen tags', async (t) => {
  const live = []; t.after(() => live.forEach(x => x.post({ type: 'pause' })));   // never leave a loop running
  const s = basin(); live.push(s);
  s.post({ type: 'run' }); await sleep(40);
  s.post({ type: 'dispose' });
  const ticks = s.tickCount();
  assert.ok(s.messages.some(m => m.type === 'disposed'));
  s.post({ type: 'run' }); s.post({ type: 'step' }); s.post({ type: 'reset' }); s.post({ type: 'getMaps' });
  await sleep(80);
  assert.equal(s.isRunning(), false);
  assert.equal(s.tickCount(), ticks, 'ticks after dispose');
  // a new init with an explicit generation number brings it back
  s.post({ type: 'init', gen: 42, nx: 20, ny: 20, dx: 10, dy: 10, bathy: new Float32Array(400).fill(-3).buffer, forcing: {} });
  assert.equal(s.lastTick().gen, 42);
  assert.ok(s.messages.some(m => m.type === 'ready' && m.gen === 42 && m.dt > 0));
  s.post({ type: 'reset', gen: 43 });
  assert.equal(s.lastTick().gen, 43);
});

test('speed: factor mode follows the requested simulated-seconds-per-real-second', async (t) => {
  const live = []; t.after(() => live.forEach(x => x.post({ type: 'pause' })));   // never leave a loop running
  const s = basin(); live.push(s);
  s.post({ type: 'setSpeed', mode: 'factor', factor: 200 });
  s.post({ type: 'run' });
  const w0 = performance.now(); await sleep(500);
  s.post({ type: 'pause' });
  const rate = s.view().simTime / ((performance.now() - w0) / 1000);
  console.log(`  factor 200 → measured ${rate.toFixed(0)} simulated s per real s`);
  assert.ok(rate > 150 && rate < 230, `rate ${rate}`);
  // the final state is published on pause
  assert.equal(s.lastTick().simTime, s.view().simTime);
});

test("speed: 'max' is faster than the default 'batch' mode on a small grid", async (t) => {
  const live = []; t.after(() => live.forEach(x => x.post({ type: 'pause' })));   // never leave a loop running
  const rate = async (mode) => {
    const s = basin(); live.push(s);
    if (mode) s.post({ type: 'setSpeed', mode });
    s.post({ type: 'run' }); await sleep(300); s.post({ type: 'pause' });
    return s.view().simTime / 0.3;
  };
  const rb = await rate(null), rm = await rate('max');
  console.log(`  batch (default) ${rb.toFixed(0)}× real time, max ${rm.toFixed(0)}×`);
  assert.ok(rm > 2 * rb);
});

test('tick keeps its historical shape (eta, u, v ArrayBuffers, simTime, dt) plus optional fields', () => {
  const s = basin();
  const t = s.lastTick();
  assert.ok(t.eta instanceof ArrayBuffer && t.u instanceof ArrayBuffer && t.v instanceof ArrayBuffer);
  assert.equal(t.eta.byteLength, 60 * 40 * 4);
  assert.equal(t.simTime, 0); assert.ok(t.dt > 0);
  assert.ok(typeof t.gen === 'number' && t.diag && typeof t.diag.capCount === 'number');
});

test('the gaussian initial condition is never placed on land', () => {
  const s = mk(60, 40, 50, 50, (i) => (i > 28 && i < 33 ? 0.3 : -10), { ic_type: 'gaussian', eta_perturbation: 1 });
  const e = s.view().eta;
  let bad = 0; for (let k = 0; k < e.length; k++) if (s.zb[k] >= 0 && e[k] > s.zb[k] + 1e-6) bad++;
  assert.equal(bad, 0, `${bad} land cells start with water on them`);
});
