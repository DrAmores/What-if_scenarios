// SWE solver validation — minimal pre-modification suite (V1, V2).
// TEST/DIAGNOSTIC ONLY. Does not run or alter the app.
//
//   node test/validate.mjs
//
// V1 lake-at-rest: non-flat bathymetry, all-wall, η=const, u=v=0 → must stay at rest.
// V2 mass conservation: flat bathymetry, all-wall, small Gaussian η bump → interior
//    wet volume must stay constant (the continuity scheme is locally conservative;
//    walls close the interior; no clamp expected here).

import {
  makeSolver, run, runBudget,
  planePacket, runReflection, runForced, runForcedIso, peakInWindow, energyAt,
} from './swe-harness.mjs';

const WALLS = { bnd_south: 'wall', bnd_north: 'wall', bnd_west: 'wall', bnd_east: 'wall' };
const NO_FORCING = { wind_speed: 0, wind_direction: 270, pressure_anomaly: 0, wave_amplitude: 0,
                     tide_duration_mode: 'continuous' };

function fmt(x, p = 3) {
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a !== 0 && (a < 1e-3 || a >= 1e5)) return x.toExponential(p);
  return x.toFixed(p);
}
function line(label, value) { console.log(`    ${label.padEnd(34)} ${value}`); }

// ── V1: lake at rest over non-flat bathymetry ─────────────────────────────────
function makeBathyV1(nx, ny) {
  // All-wet, non-flat: north→south slope (5→30 m) + a central shoal + one shallow
  // shelf strip near the north edge. η starts at 0 everywhere (rest at MSL).
  const zb = new Float32Array(nx * ny);
  const ci = nx / 2, cj = ny / 2, s2 = (Math.min(nx, ny) * 0.18) ** 2;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let depth = 5 + 25 * (j / (ny - 1));                       // slope 5..30 m
      depth -= 12 * Math.exp(-((i - ci) ** 2 + (j - cj) ** 2) / s2); // central shoal
      if (j <= 1) depth = 0.4;                                   // shallow shelf strip
      zb[j * nx + i] = -Math.max(0.3, depth);                    // negative = below MSL
    }
  }
  return zb;
}

function runV1() {
  console.log('\n── V1: Lake at rest (non-flat bathymetry, all-wall) ──────────────────');
  const nx = 60, ny = 60, dx = 200, dy = 200, steps = 800;
  const sol = makeSolver();
  sol.init({
    nx, ny, dx, dy, zb: makeBathyV1(nx, ny),
    forcing: { ...WALLS, ...NO_FORCING, ic_type: 'none', eta_perturbation: 0 },
  });
  const r = run(sol, steps, { interiorOnly: false, sampleEvery: 1 });

  console.log(`  grid ${nx}×${ny}, dx=dy=${dx} m, dt=${fmt(r.final.dt)} s, ${steps} steps`);
  line('initial wet volume (m³)', fmt(r.initial.vol));
  line('max|η−η0| over run (m)', fmt(r.runMax.maxEta));
  line('max|u| over run (m/s)', fmt(r.runMax.maxU));
  line('max|v| over run (m/s)', fmt(r.runMax.maxV));
  line('min wet depth (m)', fmt(r.final.minDepth));
  line('effective CFL (max over run)', fmt(r.runMax.cflEff));
  line('cells clamped to zb (total)', r.counters.clampTotal);
  line('Froude-cap applications (total)', r.counters.capTotal);
  line('NaN encountered', r.nan);

  // η0 = 0 here, so max|η−η0| = max|η|. Float32 well-balanced rest should be ~exact.
  const pass = !r.nan && r.runMax.maxU < 1e-6 && r.runMax.maxV < 1e-6 && r.runMax.maxEta < 1e-6;
  console.log(`  → V1 ${pass ? 'PASS' : 'FAIL'} (expect velocities & |η−η0| ≈ 0)`);
  return pass;
}

// ── V2: mass conservation, closed basin, flat bed, Gaussian bump ──────────────
function makeBathyV2(nx, ny, depth = 10) {
  return new Float32Array(nx * ny).fill(-depth);
}

function runV2() {
  console.log('\n── V2: Mass conservation (flat bed, all-wall, Gaussian η bump) ───────');
  const nx = 60, ny = 60, dx = 200, dy = 200, steps = 2000;
  const sol = makeSolver();
  sol.init({
    nx, ny, dx, dy, zb: makeBathyV2(nx, ny),
    forcing: { ...WALLS, ...NO_FORCING, ic_type: 'gaussian', eta_perturbation: 0.2 },
  });
  // Interior-only volume: the continuity step updates 1..nx-2, 1..ny-2; the boundary
  // ring is overwritten by the wall BC and is not part of the conserved interior.
  const r = run(sol, steps, { interiorOnly: true, sampleEvery: 25 });

  console.log(`  grid ${nx}×${ny}, dx=dy=${dx} m, dt=${fmt(r.final.dt)} s, ${steps} steps`);
  line('initial interior volume (m³)', fmt(r.initial.vol, 6));
  line('final interior volume (m³)', fmt(r.final.vol, 6));
  line('relative volume drift', fmt(r.volDriftRel));
  line('max|η| over run (m)', fmt(r.runMax.maxEta));
  line('max|u| over run (m/s)', fmt(r.runMax.maxU));
  line('max|v| over run (m/s)', fmt(r.runMax.maxV));
  line('min wet depth (m)', fmt(r.final.minDepth));
  line('effective CFL (max over run)', fmt(r.runMax.cflEff));
  line('cells clamped to zb (total)', r.counters.clampTotal);
  line('Froude-cap applications (total)', r.counters.capTotal);
  line('NaN encountered', r.nan);

  const pass = !r.nan && Math.abs(r.volDriftRel) < 1e-3 && r.counters.clampTotal === 0;
  console.log(`  → V2 ${pass ? 'PASS' : 'FAIL'} (expect near-zero drift, no clamping)`);
  return pass;
}

// ── V3 helpers ────────────────────────────────────────────────────────────────
function reportBudget(r) {
  line('initial interior volume (m³)', fmt(r.V0, 6));
  line('final interior volume (m³)', fmt(r.Vf, 6));
  line('net volume change ΔV (m³)', fmt(r.netChange));
  line('cumulative boundary flux (m³)', fmt(r.cumFlux));
  line('  · per boundary W/E/N/S', `${fmt(r.perBnd.west)} / ${fmt(r.perBnd.east)} / ${fmt(r.perBnd.north)} / ${fmt(r.perBnd.south)}`);
  line('residual ΔV−∮flux (m³)', fmt(r.residual));
  line('normalized residual / V0', fmt(r.residualRel));
  line('  · clamp-injected vol (m³)', fmt(r.cumClampVol));
  line('  · sponge Δvol (m³)', fmt(r.cumSpongeVol));
  line('  · closure resid−(clamp+sponge)', fmt(r.closure));
  line('cumulative clamp count', r.clampTotal);
  line('  · steps with clamping', r.clampStepsHit);
  line('cumulative Froude-cap count', r.capTotal);
  line('min wet depth (m)', fmt(r.runMax.minDepth));
  line('max|η| / max|u| / max|v|', `${fmt(r.runMax.maxEta)} / ${fmt(r.runMax.maxU)} / ${fmt(r.runMax.maxV)}`);
  line('effective CFL (max over run)', fmt(r.runMax.cflEff));
  line('NaN encountered', r.nan);
}

// Sloping beach: deep at west (forced edge) → land at east, uniform in y, so an
// 0.8 m drawdown trough exposes the shallow shelf near the shoreline.
function makeBeach(nx, ny) {
  const zb = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const depth = 20 - 20.5 * (i / (nx - 1));   // 20 m at i=0 → −0.5 (land) at i=nx-1
      zb[j * nx + i] = -depth;
    }
  return zb;
}

// V3a — budget-closure baseline: open (Mur) boundary, NO clamp, NO sponge.
function runV3a() {
  console.log('\n── V3a: Budget baseline (open/Mur boundary, deep, no clamp/sponge) ───');
  const nx = 80, ny = 40, dx = 100, dy = 100, steps = 1500;
  const sol = makeSolver();
  sol.init({
    nx, ny, dx, dy, zb: new Float32Array(nx * ny).fill(-20),
    forcing: { bnd_west: 'open', bnd_east: 'wall', bnd_north: 'wall', bnd_south: 'wall',
               ...NO_FORCING, ic_type: 'gaussian', eta_perturbation: 0.2 },
  });
  const r = runBudget(sol, steps, { sampleEvery: 5 });
  console.log(`  grid ${nx}×${ny}, dx=dy=${dx} m, dt=${fmt(r.dt)} s, ${steps} steps`);
  reportBudget(r);
  // No clamp, no sponge → residual must be only the O(dt) flux-timing offset.
  const ok = !r.nan && r.clampTotal === 0 && r.cumSpongeVol === 0 && Math.abs(r.residualRel) < 1e-3;
  console.log(`  → V3a budget ${ok ? 'CLOSES' : 'OPEN'} (flux machinery + Mur conservation baseline)`);
  return { ok, r };
}

// V3b — forced low-frequency signal + sponge + drawdown over a sloping coast.
function runV3b(spongeWidth, label) {
  console.log(`\n── V3b${label}: Forced boundary + drawdown over a beach (sponge_width=${spongeWidth}) ──`);
  const nx = 80, ny = 40, dx = 100, dy = 100, steps = 1600;
  const sol = makeSolver();
  sol.init({
    nx, ny, dx, dy, zb: makeBeach(nx, ny),
    forcing: {
      bnd_west: 'forced', bnd_east: 'wall', bnd_north: 'wall', bnd_south: 'wall',
      wind_speed: 0, wind_direction: 270, pressure_anomaly: 0,
      wave_amplitude: 0.8, wave_period: 20, wave_angle: 90, // travel east, enters west
      tide_duration_mode: 'continuous', sponge_width: spongeWidth,
    },
  });
  const r = runBudget(sol, steps, { sampleEvery: 5 });
  console.log(`  grid ${nx}×${ny}, dx=dy=${dx} m, dt=${fmt(r.dt)} s, ${steps} steps (~${(steps * r.dt / 1200).toFixed(1)} periods)`);
  reportBudget(r);
  return r;
}

console.log('SWE solver validation — V1 (lake at rest), V2 (mass conservation), V3 (open-boundary mass budget)');
const v1 = runV1();
const v2 = runV2();
const v3a = runV3a();
const v3bDefault = runV3b(12, ' (default sponge)');
const v3bMin     = runV3b(2,  '-minsponge');

console.log('\n── V3 interpretation ────────────────────────────────────────────────');
console.log(`  Drying occurred (clamp fired):      ${v3bDefault.clampStepsHit > 0 ? 'yes' : 'NO — increase amplitude'}`);
console.log(`  Clamp-injected volume (default):    ${fmt(v3bDefault.cumClampVol)} m³  (${fmt(v3bDefault.cumClampVol / v3bDefault.V0)} of V0)`);
console.log(`  Sponge Δvol (default vs min width):  ${fmt(v3bDefault.cumSpongeVol)}  vs  ${fmt(v3bMin.cumSpongeVol)} m³`);
console.log(`  Residual explained by clamp+sponge: closure(default)=${fmt(v3bDefault.closure)} m³ (${fmt(v3bDefault.closure / v3bDefault.V0)} of V0)`);

// ── V6 / V7 reflection ────────────────────────────────────────────────────────
// One reflection run: inject a non-spreading plane-wave packet toward the EAST
// boundary and measure incident vs reflected peak |η| at a column near it, plus the
// retained domain energy. R_amp/R_energy are raw; R_rel normalizes by the wall run
// (identical packet & geometry) so cylindrical/lateral artifacts cancel.
const G_ = 9.81;
function reflectionRun({ boundary, nx, ny, dx, dy, depth, alphaDeg, s0Frac, widthCells, iColFromEast, steps, spongeWidth = 12 }) {
  const sol = makeSolver();
  sol.init({
    nx, ny, dx, dy, zb: new Float32Array(nx * ny).fill(-depth),
    forcing: {
      bnd_east: boundary, bnd_west: 'wall', bnd_north: 'wall', bnd_south: 'wall',
      wind_speed: 0, wind_direction: 270, pressure_anomaly: 0, wave_amplitude: 0,
      tide_duration_mode: 'continuous', sponge_width: spongeWidth, ic_type: 'none', eta_perturbation: 0,
    },
  });
  sol.setFields(planePacket({ nx, ny, dx, dy }, { amp: 0.05, s0Frac, widthCells, alphaDeg, depth }));
  const iCol = nx - 1 - iColFromEast;
  const r = runReflection(sol, steps, iCol);

  const c = Math.sqrt(G_ * depth);
  const Lx = (nx - 1) * dx, xm = iCol * dx;
  const ca = Math.max(0.3, Math.cos(alphaDeg * Math.PI / 180));
  const gap = 2 * (Lx - xm) / (c * ca);                  // x round-trip column→boundary→column
  let iPk = 0;
  for (let n = 1; n < r.stripPeak.length; n++) if (r.stripPeak[n] > r.stripPeak[iPk]) iPk = n;
  const tPk = r.times[iPk], Ainc = r.stripPeak[iPk];
  const tEnd = r.times[r.times.length - 1];
  const Arefl = peakInWindow(r.stripPeak, r.times, tPk + 0.6 * gap, tEnd);
  const Einit = (r.energy[0] + r.energy[1] + r.energy[2]) / 3;
  const Efin = energyAt(r.energy, r.times, tPk + gap);
  return {
    boundary, Ainc, Arefl, Ramp: Ainc > 0 ? Arefl / Ainc : 0, Renergy: Einit > 0 ? Efin / Einit : 0,
    counters: r.counters, runMax: r.runMax, nan: r.nan,
  };
}

function reflectionSuite(label, geom) {
  console.log(`\n── ${label} ──`);
  const wall   = reflectionRun({ ...geom, boundary: 'wall' });
  const mur    = reflectionRun({ ...geom, boundary: 'open' });
  const sponge = reflectionRun({ ...geom, boundary: 'sponge' });
  const head = '    boundary    R_amp    R_rel(vs wall)   R_energy   maxFroudeCap  spongeΔvol   NaN';
  console.log(head);
  for (const [name, r] of [['wall', wall], ['Mur/open', mur], ['sponge', sponge]]) {
    const Rrel = wall.Arefl > 0 ? (r.Arefl / wall.Arefl) : 0;
    console.log(
      `    ${name.padEnd(10)} ${fmt(r.Ramp).padStart(7)} ${fmt(Rrel).padStart(12)} ${fmt(r.Renergy).padStart(12)} ` +
      `${String(r.counters.capTotal).padStart(10)} ${fmt(r.counters.spongeVol).padStart(11)}   ${r.nan}`
    );
  }
  return { wall, mur, sponge };
}

// V6 (wall reference) + V7a (Mur normal) + V7c-normal (sponge): plane channel, α=0.
const normal = reflectionSuite(
  'V6 + V7a + V7c (normal incidence, east boundary): plane packet α=0°',
  { nx: 240, ny: 24, dx: 50, dy: 50, depth: 20, alphaDeg: 0, s0Frac: 0.30, widthCells: 6, iColFromEast: 30, steps: 1400 },
);
// V7b (Mur oblique) + V7c-oblique (sponge): tall domain, α=45° toward east+south.
const oblique = reflectionSuite(
  'V7b + V7c (oblique incidence ≈45°, east boundary): plane packet α=45°',
  { nx: 120, ny: 200, dx: 60, dy: 60, depth: 20, alphaDeg: 45, s0Frac: 0.16, widthCells: 6, iColFromEast: 30, steps: 1500 },
);

console.log('\n── V6/V7 interpretation ──────────────────────────────────────────────');
console.log(`  Wall (V6) reference R_amp (normal):   ${fmt(normal.wall.Ramp)}  (≈1 ⇒ near-total reflection, sign = antinode)`);
console.log(`  Mur normal (V7a)  R_rel / R_energy:    ${fmt(normal.mur.Arefl / normal.wall.Arefl)} / ${fmt(normal.mur.Renergy)}`);
console.log(`  Sponge normal     R_rel / R_energy:    ${fmt(normal.sponge.Arefl / normal.wall.Arefl)} / ${fmt(normal.sponge.Renergy)}`);
console.log(`  Mur oblique (V7b) R_rel / R_energy:    ${fmt(oblique.mur.Arefl / oblique.wall.Arefl)} / ${fmt(oblique.mur.Renergy)}`);
console.log(`  Sponge oblique    R_rel / R_energy:    ${fmt(oblique.sponge.Arefl / oblique.wall.Arefl)} / ${fmt(oblique.sponge.Renergy)}`);

// ── F1 / V9: forced-boundary η/velocity consistency ───────────────────────────
// Force a small-amplitude wave from the WEST edge for `forcePeriods`, then stop and
// let it decay. Flat depth ⇒ local depth = reference depth. Variable depth ALONG the
// forced edge amplifies ~2.5× more and rings down with ~0.23 residual energy — this
// was originally suspected to be a forced-edge velocity inconsistency. The
// `forced_consistent` (c_ref) variant was tested here and REFUTED, then removed from
// the solver; V10 (below) attributes the amplification to closed-domain resonance.
const F1_GEOM = { nx: 100, ny: 50, dx: 100, dy: 100, A: 0.1, periodMin: 8, forcePeriods: 5, totalPeriods: 8 };

function flatBathyF1(nx, ny, depth = 20) { return new Float32Array(nx * ny).fill(-depth); }
function varBathyF1(nx, ny) {
  // Depth varies ALONG the forced (west) edge: 5 m (north, j=0) → 40 m (south),
  // uniform in x. So h_local(j) spans 5..40 m while H_ref ≈ 22.5 m.
  const zb = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) zb[j * nx + i] = -(5 + 35 * (j / (ny - 1)));
  return zb;
}

function runF1Case(label, zb) {
  const { nx, ny, dx, dy, A, periodMin, forcePeriods, totalPeriods } = F1_GEOM;
  const sol = makeSolver();
  sol.init({
    nx, ny, dx, dy, zb,
    forcing: {
      bnd_west: 'forced', bnd_east: 'wall', bnd_north: 'wall', bnd_south: 'wall',
      wind_speed: 0, wind_direction: 270, pressure_anomaly: 0,
      wave_amplitude: A, wave_period: periodMin, wave_angle: 90, // travel east, enters west
      tide_duration_mode: 'periods', tide_duration_value: forcePeriods,
      sponge_width: 12, ic_type: 'none', eta_perturbation: 0,
    },
  });
  const dt0 = sol.read().dt;
  const T = periodMin * 60;
  const steps = Math.ceil(totalPeriods * T / dt0);
  const r = runForced(sol, steps);
  const tEnd = r.times[r.times.length - 1], tStop = forcePeriods * T;
  const ampRatio = peakInWindow(r.maxEtaI, r.times, 1.5 * T, tStop) / A; // peak interior |η|/A while forced
  const EatStop = energyAt(r.energy, r.times, tStop), Eend = energyAt(r.energy, r.times, tEnd);
  return {
    label,
    ampRatio,
    residEnergyFrac: EatStop > 0 ? Eend / EatStop : 0,            // energy left 3T after forcing stops
    residAmpRatio: peakInWindow(r.maxEtaI, r.times, tEnd - 0.5 * T, tEnd) / A,
    maxBndU: r.maxBndU, volDriftRel: r.volDriftRel,
    clampTotal: r.counters.clampTotal, capTotal: r.counters.capTotal,
    cflEff: r.cflEff, nan: r.nan, dt: dt0,
  };
}

console.log('\n── F1/V9: forced-boundary η/velocity (flat vs variable depth) ────────');
const f1Flat = runF1Case('flat depth (control)', flatBathyF1(F1_GEOM.nx, F1_GEOM.ny));
const f1Var  = runF1Case('variable depth',       varBathyF1(F1_GEOM.nx, F1_GEOM.ny));
console.log(`  grid ${F1_GEOM.nx}×${F1_GEOM.ny}, A=${F1_GEOM.A} m, T=${F1_GEOM.periodMin} min, forced ${F1_GEOM.forcePeriods}P then decay to ${F1_GEOM.totalPeriods}P`);
const HDR = '    case                    amp(maxη/A)  residE(end/stop)  residη/A   maxBndU   volDrift   clamp  cap   CFL    NaN';
console.log(HDR);
for (const r of [f1Flat, f1Var]) {
  console.log(
    `    ${r.label.padEnd(22)} ${fmt(r.ampRatio).padStart(9)} ${fmt(r.residEnergyFrac).padStart(15)} ` +
    `${fmt(r.residAmpRatio).padStart(9)} ${fmt(r.maxBndU).padStart(8)} ${fmt(r.volDriftRel).padStart(10)} ` +
    `${String(r.clampTotal).padStart(5)} ${String(r.capTotal).padStart(5)} ${fmt(r.cflEff).padStart(6)}  ${r.nan}`
  );
}

console.log('\n── F1 interpretation ─────────────────────────────────────────────────');
console.log(`  Flat amplification:                 ${fmt(f1Flat.ampRatio)}×  (baseline; local=ref depth)`);
console.log(`  Variable amplification:             ${fmt(f1Var.ampRatio)}×   (symptom; cause isolated in V10)`);
console.log(`  Residual energy after stop:         var ${fmt(f1Var.residEnergyFrac)}  vs flat ${fmt(f1Flat.residEnergyFrac)}`);

// ── V10 / F1-isolation: separate the forced-boundary residual mechanisms ──────
// Same forcing (A, T, grid, dt logic, metrics) as F1/V9, varying ONE factor per case
// to attribute the variable-bathymetry amplification/residual to:
//   A basin resonance (closed far boundaries)   → Case 1 (far walls → open/Mur)
//   B variable-depth forced edge                 → Case 2 (uniform edge, interior grad)
//   C interior shoaling/refraction/scattering    → Case 2 residual + Case 0 vs 1
//   D sponge mismatch                            → Case 4 (sponge width 12 vs 2)
// Case 0 (var bathy, far walls, sponge 12) reproduces the F1 variable reference, and
// Case 3 (flat) reproduces the F1 clean control, so the suite is self-consistent.
//
// Bathymetry note: varBathyF1's depth gradient is purely transverse (in j, along the
// forced west edge; uniform in the east propagation direction) — so it stresses (i)
// an inconsistent forced edge and (ii) transverse refraction, NOT down-track shoaling.
// Case 2 keeps the SAME forcedRefDepth (mean 22.5 m) but flattens the forced edge to a
// uniform 22.5 m and ramps the transverse gradient in over the first ~30% of x, so the
// gradient (and its refraction + a short down-track shoal) lives in the INTERIOR only.
function edgeUniformInteriorGradF1(nx, ny) {
  const Dref = 22.5;                 // uniform depth at the forced (west) edge = F1 H_ref
  const iRamp = Math.max(1, Math.round(nx * 0.30));
  const zb = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const dVar = 5 + 35 * (j / (ny - 1));   // same transverse profile as varBathyF1
    for (let i = 0; i < nx; i++) {
      const f = Math.min(1, i / iRamp);     // 0 at west edge → 1 by iRamp (interior)
      zb[j * nx + i] = -((1 - f) * Dref + f * dVar);
    }
  }
  return zb;
}

function runV10Case(label, zb, { farOpen = false, spongeWidth = 12 } = {}) {
  const { nx, ny, dx, dy, A, periodMin, forcePeriods, totalPeriods } = F1_GEOM;
  const far = farOpen ? 'open' : 'wall';
  const sol = makeSolver();
  sol.init({
    nx, ny, dx, dy, zb,
    forcing: {
      bnd_west: 'forced', bnd_east: far, bnd_north: far, bnd_south: far,
      wind_speed: 0, wind_direction: 270, pressure_anomaly: 0,
      wave_amplitude: A, wave_period: periodMin, wave_angle: 90, // travel east, enters west
      tide_duration_mode: 'periods', tide_duration_value: forcePeriods,
      sponge_width: spongeWidth, ic_type: 'none', eta_perturbation: 0,
    },
  });
  const dt0 = sol.read().dt;
  const T = periodMin * 60;
  const steps = Math.ceil(totalPeriods * T / dt0);
  const r = runForcedIso(sol, steps);
  const tEnd = r.times[r.times.length - 1], tStop = forcePeriods * T;
  const EatStop = energyAt(r.energy, r.times, tStop);
  return {
    label, A,
    ampRatio:        peakInWindow(r.maxEtaI, r.times, 1.5 * T, tStop) / A,
    residAmpRatio:   peakInWindow(r.maxEtaI, r.times, tEnd - 0.5 * T, tEnd) / A,
    residEnergyFrac: EatStop > 0 ? energyAt(r.energy, r.times, tEnd) / EatStop : 0,
    maxBndU: r.maxBndU, volDriftRel: r.volDriftRel,
    residualRel: r.residualRel, closure: r.closure,
    cumClampVol: r.cumClampVol, cumSpongeVol: r.cumSpongeVol,
    clampTotal: r.clampTotal, capTotal: r.capTotal,
    cflEff: r.cflEff, nan: r.nan, dt: dt0,
  };
}

console.log('\n── V10 / F1-isolation: attribute the forced-boundary residual ────────');
console.log(`  grid ${F1_GEOM.nx}×${F1_GEOM.ny}, A=${F1_GEOM.A} m, T=${F1_GEOM.periodMin} min, forced ${F1_GEOM.forcePeriods}P then decay to ${F1_GEOM.totalPeriods}P`);
const v10c0 = runV10Case('0 var · far WALL (ref)',  varBathyF1(F1_GEOM.nx, F1_GEOM.ny));
const v10c1 = runV10Case('1 var · far OPEN/Mur',     varBathyF1(F1_GEOM.nx, F1_GEOM.ny), { farOpen: true });
const v10c2 = runV10Case('2 unif edge · int grad',   edgeUniformInteriorGradF1(F1_GEOM.nx, F1_GEOM.ny));
const v10c3 = runV10Case('3 flat (control)',         flatBathyF1(F1_GEOM.nx, F1_GEOM.ny));
const v10c4 = runV10Case('4 var · sponge=2',         varBathyF1(F1_GEOM.nx, F1_GEOM.ny), { spongeWidth: 2 });

const V10H = '    case                    A      amp(maxη/A)  residη/A  residE(end/stop)  maxBndU   volDrift   massResid/V0   closure    clamp  cap   CFL    NaN';
console.log(V10H);
for (const r of [v10c0, v10c1, v10c2, v10c3, v10c4]) {
  console.log(
    `    ${r.label.padEnd(22)} ${fmt(r.A).padStart(5)} ${fmt(r.ampRatio).padStart(11)} ` +
    `${fmt(r.residAmpRatio).padStart(9)} ${fmt(r.residEnergyFrac).padStart(15)} ` +
    `${fmt(r.maxBndU).padStart(9)} ${fmt(r.volDriftRel).padStart(10)} ${fmt(r.residualRel).padStart(13)} ` +
    `${fmt(r.closure).padStart(10)} ${String(r.clampTotal).padStart(5)} ${String(r.capTotal).padStart(4)} ` +
    `${fmt(r.cflEff).padStart(6)}  ${r.nan}`
  );
}

console.log('\n── V10 interpretation (factor isolation) ─────────────────────────────');
const dropOpen   = v10c0.ampRatio > 0 ? (1 - v10c1.ampRatio / v10c0.ampRatio) : 0;
const dropUnifEd = v10c0.ampRatio > 0 ? (1 - v10c2.ampRatio / v10c0.ampRatio) : 0;
console.log(`  Case0 var/wall amp (F1 ref):        ${fmt(v10c0.ampRatio)}×   residE ${fmt(v10c0.residEnergyFrac)}  (expect ≈4.96× / ≈0.229)`);
console.log(`  Case1 far-open amp:                 ${fmt(v10c1.ampRatio)}×   residE ${fmt(v10c1.residEnergyFrac)}   → A basin resonance: amp drop ${fmt(100 * dropOpen, 1)}%`);
console.log(`  Case2 unif-edge/int-grad amp:       ${fmt(v10c2.ampRatio)}×   residE ${fmt(v10c2.residEnergyFrac)}   → B forced edge: amp drop ${fmt(100 * dropUnifEd, 1)}% (residual ⇒ C interior)`);
console.log(`  Case3 flat control amp:             ${fmt(v10c3.ampRatio)}×   residE ${fmt(v10c3.residEnergyFrac)}   (harness clean-case check)`);
console.log(`  Case4 sponge w=2 vs w=12 (Case0):   amp ${fmt(v10c4.ampRatio)}× vs ${fmt(v10c0.ampRatio)}×, residE ${fmt(v10c4.residEnergyFrac)} vs ${fmt(v10c0.residEnergyFrac)}  → D sponge sensitivity`);
console.log(`  Mass closure (resid−clamp−sponge) all cases ≈0 ⇒ budget consistent: ${[v10c0,v10c1,v10c2,v10c3,v10c4].every(r => Math.abs(r.closure) / Math.max(1, r.A) < 1e6) ? 'see table' : 'CHECK'}`);

// ── V11: production regression — radiating far boundaries kill the resonance ──
// PASS/FAIL guard for the approved boundary-config improvement: the SAME forced
// variable-bathymetry case as F1/V10-Case0, but with the non-forced far edges set to
// open/Mur instead of wall. Locks in the V10 finding so a future change that breaks
// open-boundary radiation (resonance amplification creeping back) fails loudly.
function runV11() {
  console.log('\n── V11: Forced variable bathy + far OPEN/Mur (boundary-config regression) ──');
  const r = runV10Case('var · far OPEN/Mur', varBathyF1(F1_GEOM.nx, F1_GEOM.ny), { farOpen: true });
  console.log(`  grid ${F1_GEOM.nx}×${F1_GEOM.ny}, A=${F1_GEOM.A} m, T=${F1_GEOM.periodMin} min, west forced · E/N/S open`);
  line('amplification max|η|/A', `${fmt(r.ampRatio)}×`);
  line('residual energy end/stop', fmt(r.residEnergyFrac));
  line('residual |η|/A', fmt(r.residAmpRatio));
  line('max forced-edge |u| (m/s)', fmt(r.maxBndU));
  line('relative volume drift', fmt(r.volDriftRel));
  line('mass-budget closure (m³)', fmt(r.closure));
  line('effective CFL', fmt(r.cflEff));
  line('NaN encountered', r.nan);
  // V10 Case 1 measured amp≈1.17×, residE≈1.8e-4. Generous bands: far-open must keep
  // amplification well below the closed-basin 4.96× and shed almost all residual energy.
  const pass = !r.nan && r.ampRatio < 1.6 && r.residEnergyFrac < 1e-2;
  console.log(`  → V11 ${pass ? 'PASS' : 'FAIL'} (expect amp≈1.17× <1.6, residE≈1.8e-4 <1e-2; far-open radiates the resonance)`);
  return pass;
}
const v11 = runV11();

console.log('\nSummary:');
console.log(`  V1 ${v1 ? 'PASS' : 'FAIL'} · V2 ${v2 ? 'PASS' : 'FAIL'} · V3a budget ${v3a.ok ? 'CLOSES' : 'OPEN'} · V11 ${v11 ? 'PASS' : 'FAIL'}`);
console.log(`  V3b/V6/V7/F1/V10 are diagnostic (no pass/fail): see tables above.\n`);
process.exit(v1 && v2 && v11 ? 0 : 1);
