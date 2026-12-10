// Headless harness for the SWE solver — TEST/DIAGNOSTIC ONLY.
//
// Loads the real src/workers/sweWorker.js (as text; the worker is written against a
// Web Worker `self`, so we stub it) and drives it step by step. The app is not touched.
//
// Loader. The worker source is evaluated as the body of a `new Function(...)`, so its
// top-level `let`s are ordinary closure variables that V8 optimises (like in a real
// module worker). The previous loader ran it inside a `vm` context, where every
// top-level variable is a property of a foreign global object: same numbers, ~27×
// slower (measured in test/loader.test.mjs, which also asserts bit-identical fields).
// The old loader is still available as { loader: 'vm' } for that comparison.
//
// Which worker: opts.workerPath, or the SWE_WORKER environment variable, or the real
// one. `SWE_WORKER=/path/to/old/sweWorker.js npm test` runs the same suite against an
// older solver — that is how the "fails before / passes after" column was produced.

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import vm from 'vm';

const HERE = dirname(fileURLToPath(import.meta.url));
export const WORKER_PATH = process.env.SWE_WORKER || join(HERE, '..', 'src', 'workers', 'sweWorker.js');

export const G = 9.81;
export const H_MIN = 0.05;   // mirrors the solver's wet threshold (for wet-cell stats)

const SRC_CACHE = new Map();
function workerSource(path) {
  if (!SRC_CACHE.has(path)) SRC_CACHE.set(path, readFileSync(path, 'utf8'));
  return SRC_CACHE.get(path);
}

// True when the worker under test is the pre-fix solver (no documented API block).
// Tests use it only to choose how to ask for "no damping" (text patch vs. options).
export function isLegacyWorker(path = WORKER_PATH) {
  return !workerSource(path).includes('friction_r0');
}

const EXPORTS = `
;return {
  step, postResult, getDiagnostics, setFields,
  __state: () => ({ eta, u, v, simTime, dt, nx, ny }),
  __running: () => running,
};`;

// Build a driver around a fresh solver instance.
//   opts.workerPath  worker source file (default: WORKER_PATH)
//   opts.loader      'function' (default, fast) | 'vm' (old, slow; identical numbers)
//   opts.patch       (src) => src, text patch applied to the source (throws if no-op)
//   opts.timers      { setTimeout, clearTimeout } given to the worker. Default: inert
//                    stubs, so `run` never loops on its own; pass the real ones to
//                    test the message protocol with the real loop.
export function makeSolver(opts = {}) {
  const path = opts.workerPath || WORKER_PATH;
  let src = workerSource(path);
  if (opts.patch) {
    const p = opts.patch(src);
    if (p === src) throw new Error('makeSolver: patch did not apply');
    src = p;
  }
  const messages = [];          // everything the worker posts except ticks
  let lastTick = null, tickCount = 0;
  const listeners = [];
  const self = {
    onmessage: null,
    postMessage: (m) => {
      if (m && m.type === 'tick') { lastTick = m; tickCount++; } else messages.push(m);
      for (const f of listeners) f(m);
    },
  };
  const timers = opts.timers || { setTimeout: () => 0, clearTimeout: () => {} };

  let api;
  if (opts.loader === 'vm') {
    const sandbox = {
      self, Math, Float32Array, Float64Array, Uint8Array, Int32Array, isFinite, console,
      performance, Date, Number, Array, Map, Object, Infinity, NaN,
      setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    api = vm.runInContext(`(function(){${EXPORTS}})()`, sandbox);
  } else {
    api = new Function('self', 'setTimeout', 'clearTimeout', src + EXPORTS)(
      self, timers.setTimeout, timers.clearTimeout);
  }

  let grid = null;   // { nx, ny, dx, dy, zb (Float32Array kept by the harness) }
  const post = (msg) => self.onmessage({ data: msg });

  function init({ nx, ny, dx, dy, zb, forcing, options }) {
    grid = { nx, ny, dx, dy, zb };
    // Pass a COPY of the bathymetry buffer so the harness keeps an authoritative zb.
    post({ type: 'init', nx, ny, dx, dy, bathy: zb.buffer.slice(0), forcing, options });
  }

  // Live views of the solver state (no copy): valid until the next init/reset.
  function view() { return api.__state(); }

  // Copies of η/u/v + simTime/dt (what the old harness obtained through postResult).
  function read() {
    const s = api.__state();
    return { eta: s.eta.slice(), u: s.u.slice(), v: s.v.slice(), simTime: s.simTime, dt: s.dt };
  }

  // Per-step internal counters (reset each step inside the solver).
  function diag() {
    const d = api.getDiagnostics();
    return { clampCount: d.clampCount, capCount: d.capCount, clampMass: d.clampMass, spongeMass: d.spongeMass };
  }

  // Test-only: inject a clean (η,u,v) state (e.g. a plane-wave packet).
  function setFields({ eta, u, v }) { api.setFields(eta, u, v); }

  return {
    init, post, view, read, diag, setFields,
    step: api.step,
    steps(n) { for (let s = 0; s < n; s++) api.step(); },
    // Advance to (at least) simulated time t.
    runTo(t) { const st = api.__state(); const n = Math.ceil((t - st.simTime) / st.dt - 1e-9); for (let s = 0; s < n; s++) api.step(); },
    setForcing: (forcing) => post({ type: 'setForcing', forcing }),
    isRunning: () => api.__running(),
    messages, lastTick: () => lastTick, tickCount: () => tickCount,
    onMessage: (f) => listeners.push(f),
    grid: () => grid,
  };
}

// Build a non-spreading plane-wave packet travelling along bearing `alphaDeg`
// (0=+x east, +90=+y south), a Gaussian ridge in the along-propagation coordinate
// s = x·cosα + y·sinα centred at s0, with the single-characteristic velocity
// (u,v) = √(g/depth)·η·(cosα, sinα) so it propagates one way without splitting.
export function planePacket(grid, { amp, s0Frac, widthCells, alphaDeg, depth }) {
  const { nx, ny, dx, dy } = grid;
  const a = alphaDeg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  const vf = Math.sqrt(G / depth);
  const w = widthCells * Math.min(dx, dy);
  const sMax = (nx - 1) * dx * Math.max(0, ca) + (ny - 1) * dy * Math.max(0, sa)
             + (nx - 1) * dx * Math.max(0, -ca) + (ny - 1) * dy * Math.max(0, -sa);
  const s0 = s0Frac * sMax;
  const eta = new Float32Array(nx * ny), u = new Float32Array(nx * ny), v = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const s = i * dx * ca + j * dy * sa;
      const e = amp * Math.exp(-(((s - s0) / w) ** 2));
      eta[k] = e; u[k] = vf * e * ca; v[k] = vf * e * sa;
    }
  }
  return { eta, u, v };
}

// Energy proxy (interior): Σ ½(g·η² + H·|U|²)·dA, with cell-centred velocities.
// Total domain energy is conserved by walls and only lost where a boundary
// transmits (Mur) or damps (sponge), so E_after/E_before is a reflection metric.
export function domainEnergy({ eta, u, v }, grid) {
  const { nx, ny, dx, dy, zb } = grid, dA = dx * dy;
  let E = 0;
  for (let j = 1; j < ny - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      const H = Math.max(0, eta[k] - zb[k]);
      const uc = 0.5 * (u[k] + u[k - 1]);
      const vc = 0.5 * (v[k] + v[k - nx]);
      E += 0.5 * (G * eta[k] * eta[k] + H * (uc * uc + vc * vc)) * dA;
    }
  }
  return E;
}

// Drive a reflection run, sampling per step: domain energy and the peak |η| in a
// measurement column `iCol` (max over j). Returns the time series + run diagnostics.
export function runReflection(sol, nSteps, iCol) {
  const grid = sol.grid();
  const { nx, ny, dx, dy, zb } = grid, dA = dx * dy;
  const energy = [], stripPeak = [], times = [];
  let clampTotal = 0, capTotal = 0, spongeVol = 0, anyNaN = false;
  let maxU = 0, maxV = 0, maxEta = 0, maxWave = 0, dtLast = 0;

  for (let n = 0; n <= nSteps; n++) {
    if (n > 0) {
      sol.step();
      const c = sol.diag();
      clampTotal += c.clampCount; capTotal += c.capCount; spongeVol += c.spongeMass * dA;
    }
    const { eta, u, v, simTime, dt } = sol.read();
    dtLast = dt;
    // Single interior pass: energy + running maxima.
    let E = 0;
    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const k = row + i;
        const e = eta[k]; const ae = e < 0 ? -e : e; if (ae > maxEta) maxEta = ae;
        const au = Math.abs(u[k]); if (au > maxU) maxU = au;
        const av = Math.abs(v[k]); if (av > maxV) maxV = av;
        if (!isFinite(e) || !isFinite(u[k]) || !isFinite(v[k])) anyNaN = true;
        const H = e - zb[k] > 0 ? e - zb[k] : 0;
        const uc = 0.5 * (u[k] + u[k - 1]), vc = 0.5 * (v[k] + v[k - nx]);
        E += 0.5 * (G * e * e + H * (uc * uc + vc * vc)) * dA;
        if (H > 0) { const w = Math.hypot(uc, vc) + Math.sqrt(G * H); if (w > maxWave) maxWave = w; }
      }
    }
    energy.push(E); times.push(simTime);
    let pk = 0;
    for (let j = 0; j < ny; j++) { const a = Math.abs(eta[j * nx + iCol]); if (a > pk) pk = a; }
    stripPeak.push(pk);
  }
  const cflEff = dtLast * maxWave * Math.SQRT2 / Math.min(dx, dy);
  return {
    energy, stripPeak, times,
    counters: { clampTotal, capTotal, spongeVol },
    runMax: { maxU, maxV, maxEta, cflEff }, nan: anyNaN,
  };
}

// Drive a forced run, tracking per step the interior peak |η|, domain energy, the
// peak forced-edge normal velocity (west i=0 face), plus cumulative diagnostics and
// the interior mass budget. Used by the F1/V9 forced-boundary consistency test.
export function runForced(sol, nSteps) {
  const grid = sol.grid();
  const { nx, ny, dx, dy, zb } = grid, dA = dx * dy;
  const maxEtaI = [], energy = [], times = [];
  let clampTotal = 0, capTotal = 0, spongeVol = 0, anyNaN = false;
  let maxBndU = 0, maxWave = 0, dtLast = 0, V0 = 0, Vf = 0;

  for (let n = 0; n <= nSteps; n++) {
    if (n > 0) {
      sol.step();
      const c = sol.diag();
      clampTotal += c.clampCount; capTotal += c.capCount; spongeVol += c.spongeMass * dA;
    }
    const { eta, u, v, simTime, dt } = sol.read();
    dtLast = dt;
    let E = 0, mE = 0, vol = 0;
    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const k = row + i;
        const e = eta[k]; const ae = e < 0 ? -e : e; if (ae > mE) mE = ae;
        if (!isFinite(e) || !isFinite(u[k]) || !isFinite(v[k])) anyNaN = true;
        const H = e - zb[k] > 0 ? e - zb[k] : 0;
        if (H > H_MIN) vol += H * dA;
        const uc = 0.5 * (u[k] + u[k - 1]), vc = 0.5 * (v[k] + v[k - nx]);
        E += 0.5 * (G * e * e + H * (uc * uc + vc * vc)) * dA;
        if (H > 0) { const w = Math.hypot(uc, vc) + Math.sqrt(G * H); if (w > maxWave) maxWave = w; }
      }
    }
    for (let j = 0; j < ny; j++) { const a = Math.abs(u[j * nx]); if (a > maxBndU) maxBndU = a; }
    maxEtaI.push(mE); energy.push(E); times.push(simTime);
    if (n === 0) V0 = vol; Vf = vol;
  }
  const cflEff = dtLast * maxWave * Math.SQRT2 / Math.min(dx, dy);
  return {
    maxEtaI, energy, times,
    counters: { clampTotal, capTotal, spongeVol },
    maxBndU, cflEff, nan: anyNaN, V0, Vf, volDriftRel: V0 > 0 ? (Vf - V0) / V0 : 0,
  };
}

// Drive a forced run capturing the full F1-isolation / V10 metric set in ONE pass:
// interior peak |η| (for the amp & residual ratios), domain energy, the forced-edge
// (WEST, i=0) normal velocity, interior volume drift, AND the interior mass budget
// (cumulative flux + clamp/sponge volumes + closure) so conservation can be checked
// per case. Same metric definitions as runForced; adds the budget from boundaryInflux
// (post-step fields → O(dt) timing offset, identical to runBudget/V3a). The forced
// edge is the west column; cases differ only in bathymetry + far-boundary type +
// sponge width, so all metrics stay directly comparable to F1/V9.
export function runForcedIso(sol, nSteps) {
  const grid = sol.grid();
  const { nx, ny, dx, dy, zb } = grid, dA = dx * dy;
  const maxEtaI = [], energy = [], times = [];
  let clampTotal = 0, capTotal = 0, anyNaN = false;
  let maxBndU = 0, maxWave = 0, dtLast = 0, V0 = 0, Vf = 0;
  let cumFlux = 0, cumClampVol = 0, cumSpongeVol = 0;

  for (let n = 0; n <= nSteps; n++) {
    if (n > 0) {
      sol.step();
      const c = sol.diag();
      clampTotal += c.clampCount; capTotal += c.capCount;
      cumClampVol += c.clampMass * dA; cumSpongeVol += c.spongeMass * dA;
    }
    const s = sol.read();
    const { eta, u, v, simTime, dt } = s;
    dtLast = dt;
    let E = 0, mE = 0, vol = 0;
    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const k = row + i;
        const e = eta[k]; const ae = e < 0 ? -e : e; if (ae > mE) mE = ae;
        if (!isFinite(e) || !isFinite(u[k]) || !isFinite(v[k])) anyNaN = true;
        const H = e - zb[k] > 0 ? e - zb[k] : 0;
        if (H > H_MIN) vol += H * dA;
        const uc = 0.5 * (u[k] + u[k - 1]), vc = 0.5 * (v[k] + v[k - nx]);
        E += 0.5 * (G * e * e + H * (uc * uc + vc * vc)) * dA;
        if (H > 0) { const w = Math.hypot(uc, vc) + Math.sqrt(G * H); if (w > maxWave) maxWave = w; }
      }
    }
    for (let j = 0; j < ny; j++) { const a = Math.abs(u[j * nx]); if (a > maxBndU) maxBndU = a; }
    if (n > 0) cumFlux += boundaryInflux(s, grid).net * dt;
    maxEtaI.push(mE); energy.push(E); times.push(simTime);
    if (n === 0) V0 = vol; Vf = vol;
  }
  const cflEff = dtLast * maxWave * Math.SQRT2 / Math.min(dx, dy);
  const residual = Vf - V0 - cumFlux;
  return {
    maxEtaI, energy, times,
    maxBndU, cflEff, nan: anyNaN, V0, Vf,
    volDriftRel: V0 > 0 ? (Vf - V0) / V0 : 0,
    cumFlux, residual, residualRel: V0 > 0 ? residual / V0 : 0,
    cumClampVol, cumSpongeVol,
    closure: residual - (cumClampVol + cumSpongeVol),
    clampTotal, capTotal,
  };
}

// Peak of a series within a time window [t0,t1].
export function peakInWindow(series, times, t0, t1) {
  let pk = 0;
  for (let n = 0; n < series.length; n++) if (times[n] >= t0 && times[n] <= t1) pk = Math.max(pk, series[n]);
  return pk;
}
// Energy sampled at the time nearest t.
export function energyAt(energy, times, t) {
  let best = 0, bd = Infinity;
  for (let n = 0; n < times.length; n++) { const d = Math.abs(times[n] - t); if (d < bd) { bd = d; best = energy[n]; } }
  return best;
}

// Net volumetric inflow (m³/s) across each face of the INTERIOR region R =
// {1..nx-2, 1..ny-2}, computed with the SAME face-averaged depth the continuity
// step uses (0.5·(H_a+H_b)·u_face). Sign convention: positive = mass entering R.
// NOTE: evaluated on the post-step fields, so the face depth H is one step newer
// than the H the solver used inside continuity — an O(dt) timing offset. We quantify
// its size with the no-clamp/no-sponge baseline (V3a); if that residual is tiny, the
// reconstruction is trustworthy for attributing V3b's residual.
export function boundaryInflux({ eta, u, v }, grid) {
  const { nx, ny, dx, dy, zb } = grid;
  const H = (i, j) => Math.max(0, eta[j * nx + i] - zb[j * nx + i]);
  let west = 0, east = 0, north = 0, south = 0;
  for (let j = 1; j <= ny - 2; j++) {
    west += 0.5 * (H(1, j) + H(0, j)) * u[j * nx + 0] * dy;                 // u>0 east → into R
    east -= 0.5 * (H(nx - 2, j) + H(nx - 1, j)) * u[j * nx + (nx - 2)] * dy; // u>0 east → out of R
  }
  for (let i = 1; i <= nx - 2; i++) {
    north += 0.5 * (H(i, 1) + H(i, 0)) * v[0 * nx + i] * dx;                 // v>0 south → into R
    south -= 0.5 * (H(i, ny - 2) + H(i, ny - 1)) * v[(ny - 2) * nx + i] * dx; // v>0 south → out of R
  }
  return { west, east, north, south, net: west + east + north + south };
}

// Drive N steps tracking the full mass budget for the interior region R.
//   residual(t) = V(t) − V(0) − ∮ flux dt    (unaccounted mass)
// and the direct attribution residual ≈ clampVol + spongeVol (+ timing offset).
export function runBudget(sol, nSteps, { sampleEvery = 1 } = {}) {
  const grid = sol.grid();
  const dA = grid.dx * grid.dy;
  const s0 = sol.read();
  const V0 = fieldDiagnostics(s0, grid, { interiorOnly: true }).vol;

  let cumFlux = 0, cumW = 0, cumE = 0, cumN = 0, cumS = 0;
  let cumClampVol = 0, cumSpongeVol = 0;
  let clampTotal = 0, capTotal = 0, clampStepsHit = 0;
  let maxU = 0, maxV = 0, maxEta = 0, maxCfl = 0, minDepth = Infinity, anyNaN = false;
  let maxAbsResidualRel = 0;
  let Vf = V0, dtUsed = s0.dt;

  for (let n = 1; n <= nSteps; n++) {
    sol.step();
    const c = sol.diag();
    clampTotal += c.clampCount; capTotal += c.capCount;
    if (c.clampCount > 0) clampStepsHit++;
    cumClampVol  += c.clampMass  * dA;
    cumSpongeVol += c.spongeMass * dA;

    const s = sol.read();
    dtUsed = s.dt;
    const q = boundaryInflux(s, grid);
    cumFlux += q.net * s.dt;
    cumW += q.west * s.dt; cumE += q.east * s.dt; cumN += q.north * s.dt; cumS += q.south * s.dt;

    if (n % sampleEvery === 0 || n === nSteps) {
      const d = fieldDiagnostics(s, grid, { interiorOnly: true });
      Vf = d.vol;
      maxU = Math.max(maxU, d.maxU); maxV = Math.max(maxV, d.maxV); maxEta = Math.max(maxEta, d.maxEta);
      maxCfl = Math.max(maxCfl, d.cflEff);
      if (d.minDepth > 0) minDepth = Math.min(minDepth, d.minDepth);
      if (d.nan) anyNaN = true;
      const resid = d.vol - V0 - cumFlux;
      maxAbsResidualRel = Math.max(maxAbsResidualRel, Math.abs(resid) / V0);
    }
  }

  const residual = Vf - V0 - cumFlux;
  return {
    V0, Vf, netChange: Vf - V0,
    cumFlux, perBnd: { west: cumW, east: cumE, north: cumN, south: cumS },
    residual, residualRel: residual / V0,
    cumClampVol, cumSpongeVol,
    closure: residual - (cumClampVol + cumSpongeVol), // ≈ timing offset if budget explained
    clampTotal, capTotal, clampStepsHit,
    runMax: { maxU, maxV, maxEta, cflEff: maxCfl, minDepth: isFinite(minDepth) ? minDepth : 0 },
    maxAbsResidualRel, nan: anyNaN, dt: dtUsed,
  };
}

// Compute the field-derived diagnostics from a state snapshot + the grid/bathymetry.
// interiorOnly=true restricts volume/extrema to the cells the continuity step updates
// (1..nx-2, 1..ny-2), excluding the boundary ring that the BC routines overwrite.
export function fieldDiagnostics({ eta, u, v, dt }, grid, { interiorOnly = false } = {}) {
  const { nx, ny, dx, dy, zb } = grid;
  const cellA = dx * dy;
  const i0 = interiorOnly ? 1 : 0, i1 = interiorOnly ? nx - 1 : nx;
  const j0 = interiorOnly ? 1 : 0, j1 = interiorOnly ? ny - 1 : ny;

  let vol = 0, wetCount = 0;
  let maxEta = 0, maxU = 0, maxV = 0;
  let minDepth = Infinity, maxWaveSpeed = 0, nan = false;

  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      const k = j * nx + i;
      if (!isFinite(eta[k]) || !isFinite(u[k]) || !isFinite(v[k])) nan = true;
      const ae = Math.abs(eta[k]); if (ae > maxEta) maxEta = ae;
      const au = Math.abs(u[k]);   if (au > maxU)   maxU   = au;
      const av = Math.abs(v[k]);   if (av > maxV)   maxV   = av;
      const H = Math.max(0, eta[k] - zb[k]);
      if (H > H_MIN) {
        vol += H * cellA;
        wetCount++;
        if (H < minDepth) minDepth = H;
        const sp = Math.hypot(u[k], v[k]) + Math.sqrt(G * H);   // |U| + √(gH)
        if (sp > maxWaveSpeed) maxWaveSpeed = sp;
      }
    }
  }
  // Effective 2D CFL number: dt·(|U|+√(gH))_max·√2 / min(dx,dy).
  const cflEff = dt * maxWaveSpeed * Math.SQRT2 / Math.min(dx, dy);
  return {
    vol, wetCount, maxEta, maxU, maxV,
    minDepth: wetCount ? minDepth : 0,
    cflEff, dt, nan,
  };
}

// Drive N steps, tracking running maxima of the field diagnostics and accumulating
// the internal counters (which the solver resets every step).
export function run(sol, nSteps, { interiorOnly = false, sampleEvery = 1 } = {}) {
  const grid = sol.grid();
  const s0 = sol.read();
  const d0 = fieldDiagnostics(s0, grid, { interiorOnly });

  let maxU = 0, maxV = 0, maxEta = 0, maxCfl = 0, minDepth = Infinity;
  let clampTotal = 0, clampMax = 0, capTotal = 0, capMax = 0, anyNaN = false;

  for (let n = 1; n <= nSteps; n++) {
    sol.step();
    const c = sol.diag();
    clampTotal += c.clampCount; clampMax = Math.max(clampMax, c.clampCount);
    capTotal   += c.capCount;   capMax   = Math.max(capMax,   c.capCount);
    if (n % sampleEvery === 0 || n === nSteps) {
      const s = sol.read();
      const d = fieldDiagnostics(s, grid, { interiorOnly });
      maxU = Math.max(maxU, d.maxU);
      maxV = Math.max(maxV, d.maxV);
      maxEta = Math.max(maxEta, d.maxEta);
      maxCfl = Math.max(maxCfl, d.cflEff);
      minDepth = Math.min(minDepth, d.minDepth || Infinity);
      if (d.nan) anyNaN = true;
    }
  }
  const sF = sol.read();
  const dF = fieldDiagnostics(sF, grid, { interiorOnly });

  return {
    initial: d0, final: dF,
    runMax: { maxU, maxV, maxEta, cflEff: maxCfl, minDepth: isFinite(minDepth) ? minDepth : 0 },
    counters: { clampTotal, clampMax, capTotal, capMax },
    nan: anyNaN || dF.nan,
    volDriftRel: d0.vol > 0 ? (dF.vol - d0.vol) / d0.vol : 0,
  };
}
