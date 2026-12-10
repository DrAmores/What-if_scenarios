// Real-scenario check of the boundary-resonance finding (TEST/DIAGNOSTIC ONLY).
// Loads a saved .bayscenario.json and runs the SAME forced wave twice, toggling ONLY
// the non-forced sea edges between Wall and Open/Mur, to see whether radiating far
// boundaries collapse the unrealistic amplification (V10/V11 on real bathymetry).
// Does NOT modify the solver. Depends on a local file under ~/Downloads, so it is a
// standalone script, not part of `npm run validate:swe`.
//
//   node test/scenario-resonance.mjs [/path/to/scenario.bayscenario.json] [forceP] [totalP] [wall|open|both]
// The optional 4th arg runs ONE config (so the two can run as parallel processes).

import { makeSolver } from './swe-harness.mjs';
import { readFileSync, existsSync } from 'fs';

const G = 9.81;
const H_MIN = 0.05;   // wet threshold — η/energy metrics count WATER cells only, never
                      // clamped land cells (η=zb on land would otherwise read as huge "η")
const PATH = process.argv[2] || '/mnt/c/Users/amore/Downloads/Cabrera.bayscenario.json';
const FORCE_P = Number(process.argv[3] || 2);
const TOTAL_P = Number(process.argv[4] || 3);
const WHICH   = (process.argv[5] || 'both').toLowerCase();
const COARSEN = Math.max(1, parseInt(process.argv[6] || '1', 10)); // block-average factor

if (!existsSync(PATH)) {
  console.log(`[scenario-resonance] No scenario file at:\n  ${PATH}`);
  console.log('This is a MANUAL diagnostic. Pass a saved .bayscenario.json:');
  console.log('  node test/scenario-resonance.mjs /path/to/your.bayscenario.json [forceP] [totalP] [wall|open|both] [coarsen]');
  console.log('Skipping (this script is not part of `npm run validate:swe`).');
  process.exit(0);   // graceful: not an error when the local file is absent
}
const s = JSON.parse(readFileSync(PATH, 'utf8'));
let { nx, ny, dx, dy } = s.grid;
let zb = Float32Array.from(s.bathymetry);
// Optional NxN block-average coarsening (manual diagnostic only, to keep the (formerly vm-sandbox)
// runtime tractable on large grids). Mean depth per block; halves cell count per factor
// and doubles dt. Blurs narrow features → resonance modes are APPROXIMATE.
if (COARSEN > 1) {
  const f = COARSEN, NX = Math.floor(nx / f), NY = Math.floor(ny / f);
  const zc = new Float32Array(NX * NY);
  for (let J = 0; J < NY; J++) for (let I = 0; I < NX; I++) {
    let sum = 0, c = 0;
    for (let dj = 0; dj < f; dj++) for (let di = 0; di < f; di++) {
      const j = J * f + dj, i = I * f + di;
      if (j < ny && i < nx) { sum += zb[j * nx + i]; c++; }
    }
    zc[J * NX + I] = sum / c;
  }
  zb = zc; nx = NX; ny = NY; dx *= f; dy *= f;
}
const A = s.forcing.wave_amplitude;
const T = s.forcing.wave_period * 60;

function fmt(x, p = 3) {
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a !== 0 && (a < 1e-3 || a >= 1e5)) return x.toExponential(p);
  return x.toFixed(p);
}

// Which boundary sides are NOT forced (the ones we toggle Wall↔Open).
const forcedSides = ['south', 'north', 'west', 'east'].filter(sd => s.forcing['bnd_' + sd] === 'forced');
const toggledSides = ['south', 'north', 'west', 'east'].filter(sd => s.forcing['bnd_' + sd] !== 'forced');

function runConfig(label, farType) {
  const sol = makeSolver();
  const forcing = { ...s.forcing, tide_duration_mode: 'periods', tide_duration_value: FORCE_P };
  for (const sd of toggledSides) forcing['bnd_' + sd] = farType; // only non-forced edges change
  sol.init({ nx, ny, dx, dy, zb, forcing });

  const dt = sol.read().dt;
  const tStop = FORCE_P * T;
  const steps = Math.ceil(TOTAL_P * T / dt);
  const sampleEvery = Math.max(1, Math.floor(steps / 240));

  // Edge band = outer 10 cells along the toggled (non-forced) sea edges; a reflection
  // antinode there marks a trapping wall, a small signal marks a radiating boundary.
  const BAND = 10;
  const inBand = (i, j) => toggledSides.some(sd =>
    (sd === 'south' && j >= ny - BAND) || (sd === 'north' && j < BAND) ||
    (sd === 'west' && i < BAND)        || (sd === 'east' && i >= nx - BAND));

  let maxEta = 0, maxU = 0, maxV = 0, clamp = 0, cap = 0, nan = false;
  const times = [], etaS = [], enS = [], edgeS = [];
  let pkI = 0, pkJ = 0;

  for (let n = 0; n <= steps; n++) {
    if (n > 0) { sol.step(); const c = sol.diag(); clamp += c.clampCount; cap += c.capCount; }
    if (n === 0 || n % sampleEvery === 0 || n === steps) {
      const { eta, u, v, simTime } = sol.read();
      let mE = 0, mU = 0, mV = 0, E = 0, mEdge = 0;
      for (let j = 1; j < ny - 1; j++) {
        const row = j * nx;
        for (let i = 1; i < nx - 1; i++) {
          const k = row + i; const e = eta[k];
          if (!isFinite(e) || !isFinite(u[k]) || !isFinite(v[k])) nan = true;
          const au = Math.abs(u[k]); if (au > mU) mU = au;   // vel is 0 on land (LAND_WALL)
          const av = Math.abs(v[k]); if (av > mV) mV = av;
          const H = e - zb[k] > 0 ? e - zb[k] : 0;
          if (H > H_MIN) {                                   // WATER only — skip clamped land
            const ae = e < 0 ? -e : e;
            if (ae > mE) mE = ae;
            if (ae > maxEta) { maxEta = ae; pkI = i; pkJ = j; }
            const uc = 0.5 * (u[k] + u[k - 1]), vc = 0.5 * (v[k] + v[k - nx]);
            E += 0.5 * (G * e * e + H * (uc * uc + vc * vc)) * dx * dy;
            if (inBand(i, j) && ae > mEdge) mEdge = ae;
          }
        }
      }
      if (mE > maxEta) maxEta = mE;
      if (mU > maxU) maxU = mU; if (mV > maxV) maxV = mV;
      times.push(simTime); etaS.push(mE); enS.push(E); edgeS.push(mEdge);
    }
  }

  const near = (t) => { let b = 0, bd = Infinity; for (let n = 0; n < times.length; n++) { const d = Math.abs(times[n] - t); if (d < bd) { bd = d; b = n; } } return b; };
  let ampPeak = 0, residPeak = 0, edgePeak = 0;
  const tEnd = times[times.length - 1];
  for (let n = 0; n < times.length; n++) {
    if (times[n] >= 1.5 * T && times[n] <= tStop) { ampPeak = Math.max(ampPeak, etaS[n]); edgePeak = Math.max(edgePeak, edgeS[n]); }
    if (times[n] >= tEnd - 0.5 * T) residPeak = Math.max(residPeak, etaS[n]);
  }
  const EatStop = enS[near(tStop)], Eend = enS[near(tEnd)];
  return {
    label, ampRatio: ampPeak / A, peakAbs: maxEta, edgeRatio: edgePeak / A,
    residEnergyFrac: EatStop > 0 ? Eend / EatStop : 0, residAmpRatio: residPeak / A,
    maxU, maxV, clamp, cap, nan, dt, steps, pkI, pkJ,
  };
}

console.log(`Scenario: ${PATH}`);
console.log(`  grid ${nx}×${ny}, dx=${dx} dy=${dy} m · A=${A} m, T=${s.forcing.wave_period} min, bearing ${s.forcing.wave_angle}°`);
console.log(`  forced edges: ${forcedSides.join('+') || '(none)'} · toggled (non-forced) edges: ${toggledSides.join('+')}`);
console.log(`  forcing ${FORCE_P}P then decay to ${TOTAL_P}P\n`);

const H = '  config                 amp(maxη/A)  peak|η|(m)  edge|η|/A  residη/A  residE(end/stop)  max|u|  max|v|  clamp     cap     NaN';
function printRow(r) {
  console.log(
    `  ${r.label.padEnd(22)} ${fmt(r.ampRatio).padStart(9)} ${fmt(r.peakAbs).padStart(11)} ${fmt(r.edgeRatio).padStart(10)} ` +
    `${fmt(r.residAmpRatio).padStart(9)} ${fmt(r.residEnergyFrac).padStart(15)} ${fmt(r.maxU).padStart(7)} ${fmt(r.maxV).padStart(7)} ` +
    `${String(r.clamp).padStart(7)} ${String(r.cap).padStart(7)}   ${r.nan}`
  );
  console.log(`    peak |η| at (i,j)=(${r.pkI},${r.pkJ}) [i=0 west, j=0 north] · dt=${fmt(r.dt)} s · ${r.steps} steps`);
}

if (WHICH === 'wall' || WHICH === 'both') { const r = runConfig('A non-forced = WALL', 'wall'); console.log(H); printRow(r); }
if (WHICH === 'open' || WHICH === 'both') { const r = runConfig('B non-forced = OPEN', 'open'); if (WHICH === 'open') console.log(H); printRow(r); }
