// Rotated domains: the forcing sent to the solver must be coherent with the GEOMETRY.
//
// The interface and the files keep wave/wind bearings geographic; the solver believes
// that the grid's "up" (−j) is north. The app therefore sends forcingForGrid(forcing,
// rotation) (bearing − rotation). These tests drive the REAL worker with that converted
// forcing and check the result against geography read with geo.gridToLonLat — the same
// function used to place the bathymetry and to read coordinates under the cursor. A sign
// error or an east–west mirror in either half (geometry or forcing) makes them fail,
// because the two halves would disagree. (Checking forcingDefaults.waveEnters alone would
// only test a copy of the worker's rule.) The worker itself is not modified.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, G } from './lib.mjs';
import { gridToLonLat, toGridBearing } from '../src/utils/geo.js';
import { forcingForGrid, waveEnters } from '../src/utils/forcingDefaults.js';

const BOX = { west: 3.24, south: 39.40, east: 3.30, north: 39.43 };
const RAD = Math.PI / 180, R = 6371000, latC = (BOX.south + BOX.north) / 2;
// metres east / north of the box centre for a grid position
const eastNorth = (fx, fy, grid, rot) => {
  const p = gridToLonLat(fx, fy, grid, BOX, rot);
  return { e: (p.lon - (BOX.west + BOX.east) / 2) * RAD * R * Math.cos(latC * RAD), n: (p.lat - latC) * RAD * R };
};
const SIDES = ['south', 'north', 'west', 'east'];
// midpoint of each side of the grid, as a grid position
const sideMid = (s, { nx, ny }) => (s === 'south' ? [nx / 2, ny] : s === 'north' ? [nx / 2, 0] : s === 'west' ? [0, ny / 2] : [nx, ny / 2]);

// Sides through which a wave travelling toward compass bearing `heading` enters a domain
// rotated `rot`, from GEOGRAPHY alone: those whose inward normal has a positive component
// along the direction of travel.
function entersByGeography(heading, rot, grid) {
  const dir = { e: Math.sin(heading * RAD), n: Math.cos(heading * RAD) };
  return SIDES.filter(s => {
    const m = eastNorth(...sideMid(s, grid), grid, rot);         // centre → side midpoint = outward normal
    const inward = -(m.e * dir.e + m.n * dir.n) / Math.hypot(m.e, m.n);
    return inward > 1e-6;
  });
}

const ALL_FORCED = { bnd_south: 'forced', bnd_north: 'forced', bnd_west: 'forced', bnd_east: 'forced', wave_amplitude: 0.1, wave_period: 5 };
const GRID = { nx: 48, ny: 30 };
function solverEntering(heading, rot) {
  const s = mk(GRID.nx, GRID.ny, 100, 100, () => -20, forcingForGrid({ ...ALL_FORCED, wave_angle: heading }, rot));
  const ready = s.messages.find(m => m.type === 'ready');
  assert.ok(ready?.info?.entering, 'the worker did not report through which sides the wave enters');
  return { s, sides: SIDES.filter(k => ready.info.entering[k]) };
}

test('rotation 90 (up = east): a wave heading geographic EAST enters through the BOTTOM side, one heading SOUTH through the LEFT', () => {
  assert.deepEqual(solverEntering(90, 90).sides, ['south']);      // 'south' is the name of the bottom side of the grid
  assert.deepEqual(solverEntering(180, 90).sides, ['west']);      // with an east–west mirror it would be the right side
  assert.deepEqual(solverEntering(0, 90).sides, ['east']);
  assert.deepEqual(solverEntering(270, 90).sides, ['north']);
  // and without rotation nothing changes: bearing 329 enters through south and east (worker header)
  assert.deepEqual(solverEntering(329, 0).sides, ['south', 'east']);
});

test('for any rotation, the sides the solver forces are the ones the wave reaches first on the map (geometry ↔ forcing)', () => {
  for (const rot of [0, 90, -90, 30, -30, 135, 180, -155.5]) {
    for (const heading of [20, 75, 110, 200, 250, 329]) {
      const geo = entersByGeography(heading, rot, GRID);
      const { sides } = solverEntering(heading, rot);
      assert.deepEqual(sides, geo, `rotation ${rot}, heading ${heading}: solver ${sides} vs geography ${geo}`);
      // the map arrows use the same rule
      assert.deepEqual(SIDES.filter(k => waveEnters(k, toGridBearing(heading, rot))), geo);
    }
  }
});

test('rotation 90: the wave heading east really comes in from the bottom of the grid (free surface, not just flags)', () => {
  const { s } = solverEntering(90, 90);
  s.runTo(60);                                                    // c ≈ 14 m/s: the front has covered ≈ 8 of the 30 rows
  const e = s.view().eta, { nx, ny } = GRID;
  const rowMax = j => { let m = 0; for (let i = 2; i < nx - 2; i++) m = Math.max(m, Math.abs(e[j * nx + i])); return m; };
  assert.ok(rowMax(ny - 3) > 0.01, `nothing near the bottom side: ${rowMax(ny - 3)}`);
  assert.ok(rowMax(2) < 1e-6 && rowMax(Math.floor(ny / 2)) < 1e-6, 'the wave is already at the top/middle: it did not come from the bottom');
  // geographically, the bottom of the grid is the WEST of the domain: an eastward wave comes from the west
  assert.ok(eastNorth(nx / 2, ny, GRID, 90).e < -1000 && Math.abs(eastNorth(nx / 2, ny, GRID, 90).n) < 1e-6);
});

// Wind set-up in a closed flat basin is a tilted plane that rises DOWNWIND, whatever the
// orientation of the basin. Fit η = a·E + b·N over the interior cells using the geographic
// position of every cell (gridToLonLat): the gradient (a, b) must point where the wind blows.
// (BOX is ≈ 5.2 × 3.3 km and the basin 6.2 × 4.2 km: the fit is in BOX metres, a similar,
// nearly isotropic rescaling — enough to tell directions apart, which is what is asserted.)
function windGradient(rot, from, W = 15, h = 5) {
  const nx = 62, ny = 42, dx = 100;
  const s = mk(nx, ny, dx, dx, () => -h, forcingForGrid({ wind_speed: W, wind_direction: from }, rot));
  const acc = new Float64Array(nx * ny); let n = 0;
  while (s.view().simTime < 40000) { s.step(); if (s.view().simTime > 20000 && (n++, true)) { const e = s.view().eta; for (let k = 0; k < acc.length; k++) acc[k] += e[k]; } }
  let see = 0, snn = 0, sen = 0, sez = 0, snz = 0;
  for (let j = 2; j < ny - 2; j++) for (let i = 2; i < nx - 2; i++) {
    const p = eastNorth(i + 0.5, j + 0.5, { nx, ny }, rot), z = acc[j * nx + i] / n;
    see += p.e * p.e; snn += p.n * p.n; sen += p.e * p.n; sez += p.e * z; snz += p.n * z;
  }
  const det = see * snn - sen * sen;
  return { a: (sez * snn - snz * sen) / det, b: (snz * see - sez * sen) / det };
}

for (const [rot, from, name] of [[90, 270, 'W'], [30, 270, 'W'], [-30, 0, 'N'], [135, 225, 'SW']]) {
  test(`rotation ${rot}, wind from ${from}° (${name}): the water piles up on the geographic downwind shore`, () => {
    const r = windGradient(rot, from);
    // geographic unit vector the wind blows TOWARD
    const to = { e: -Math.sin(from * RAD), n: -Math.cos(from * RAD) };
    // slope along the wind and across it (the box used for the geography is not isotropic in
    // solver metres, so compare directions through the two fitted components separately)
    const along = r.a * to.e + r.b * to.n, across = -r.a * to.n + r.b * to.e;
    console.log(`  rotation ${rot}, wind FROM ${name}: fitted gradient east ${r.a.toExponential(2)}, north ${r.b.toExponential(2)}; along the wind ${along.toExponential(2)}, across ${across.toExponential(2)}`);
    assert.ok(along > 0, `water piles up UPWIND (slope along the wind ${along})`);
    assert.ok(Math.abs(across) < 0.25 * along, `the set-up is not aligned with the wind: across ${across}, along ${along}`);
  });
}

test('rotation 90, wind from the W: set-up toward the TOP of the grid (= east) with the theoretical slope', () => {
  const nx = 62, ny = 42, dx = 100, h = 5, W = 15, theory = 1.25 * 1.2e-3 * W * W / (1025 * G * h);
  const s = mk(nx, ny, dx, dx, () => -h, forcingForGrid({ wind_speed: W, wind_direction: 270 }, 90));
  let sy = 0, sx = 0, n = 0;
  while (s.view().simTime < 40000) {
    s.step();
    if (s.view().simTime > 20000) { const e = s.view().eta; sy += (e[1 * nx + 30] - e[(ny - 2) * nx + 30]) / ((ny - 3) * dx); sx += (e[20 * nx + nx - 2] - e[20 * nx + 1]) / ((nx - 3) * dx); n++; }
  }
  const up = sy / n, right = sx / n;                              // top − bottom, right − left
  assert.ok(up > 0, 'water piles up at the bottom: the wind was not turned (or was turned the wrong way)');
  assert.ok(Math.abs(up / theory - 1) < 0.02, `slope ${up / theory}× theory`);
  assert.ok(Math.abs(right) < 0.01 * theory, 'cross slope');
});
