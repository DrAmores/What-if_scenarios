// The worker as a real thread: the source file is loaded as an ES module inside a
// node:worker_threads Worker (with a 3-line `self` shim), with real timers, real
// structured-clone messages and real transfer lists — the closest thing to the browser
// Web Worker that can run headless here. Checks the contract the app relies on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { WORKER_PATH, isLegacyWorker } from './swe-harness.mjs';

const SHIM = `
const { parentPort, workerData } = require('node:worker_threads');
globalThis.self = { onmessage: null, postMessage: (m, t) => parentPort.postMessage(m, t) };
parentPort.on('message', (d) => { if (self.onmessage) self.onmessage({ data: d }); });
import(workerData.url).then(() => parentPort.postMessage({ type: '__loaded' }));
`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

test('worker thread: init → run → ticks → reset (stops) → dispose, with transferred buffers', async (t) => {
  const w = new Worker(SHIM, { eval: true, workerData: { url: pathToFileURL(WORKER_PATH).href } });
  t.after(() => w.terminate());
  const msgs = [];
  w.on('message', (m) => msgs.push(m));
  const waitFor = async (pred, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const m = msgs.find(pred); if (m) return m; await sleep(5); } throw new Error('timeout'); };
  await waitFor(m => m.type === '__loaded');

  const nx = 80, ny = 60, bathy = new Float32Array(nx * ny).fill(-10);
  // exactly what useSWE.initSolver sends (plus the optional gen)
  w.postMessage({ type: 'init', gen: 5, bathy: bathy.buffer, nx, ny, dx: 10.64, dy: 11.75,
    forcing: { bnd_south: 'forced', wave_amplitude: 0.4, wave_period: 2, ic_type: 'gaussian', eta_perturbation: 0.3 } }, [bathy.buffer]);
  const first = await waitFor(m => m.type === 'tick');
  assert.equal(bathy.byteLength, 0, 'bathymetry buffer was transferred');
  assert.ok(first.eta instanceof ArrayBuffer && first.eta.byteLength === nx * ny * 4);
  assert.equal(first.simTime, 0);
  assert.ok(Math.abs(Math.max(...new Float32Array(first.eta)) - 0.3) < 0.01);
  if (!isLegacyWorker()) { assert.equal(first.gen, 5); assert.ok(msgs.some(m => m.type === 'ready' && m.dt > 0)); }

  w.postMessage({ type: 'setProbes', probes: [{ id: 'p', i: 40, j: 30 }] });
  w.postMessage({ type: 'run' });
  await sleep(300);
  const ticks = msgs.filter(m => m.type === 'tick');
  const tRun = ticks[ticks.length - 1].simTime;
  console.log(`  ${ticks.length} ticks in 300 ms, simTime ${tRun.toFixed(1)} s`);
  assert.ok(ticks.length > 5 && tRun > 1);
  for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i].simTime > ticks[i - 1].simTime);

  w.postMessage({ type: 'reset', gen: 6 });
  await sleep(60);
  const n0 = msgs.filter(m => m.type === 'tick').length;
  await sleep(200);
  const after = msgs.filter(m => m.type === 'tick');
  console.log(`  after reset: ${after.length - n0} more ticks in 200 ms, last simTime ${after[after.length - 1].simTime}`);
  assert.equal(after.length, n0, 'ticks keep arriving after reset');
  assert.equal(after[after.length - 1].simTime, 0);
  assert.equal(after[after.length - 1].gen, 6);

  w.postMessage({ type: 'getSeries', requestId: 9 });
  const ser = await waitFor(m => m.type === 'series' && m.requestId === 9);
  assert.equal(ser.n, 1);
  w.postMessage({ type: 'getMaps', requestId: 10 });
  const mp = await waitFor(m => m.type === 'maps');
  assert.equal(mp.etaMax.length, nx * ny);
  w.postMessage({ type: 'dispose' });
  await waitFor(m => m.type === 'disposed');
});
