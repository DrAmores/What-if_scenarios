// Wind set-up in a closed basin: slope ∂η/∂x = τ/(ρ g H), piled up on the DOWNWIND
// shore (direction = where the wind comes FROM, meteorological), and conserved mass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, volume, G, fmt, pct } from './lib.mjs';

const nx = 62, ny = 42, dx = 100, h = 5, W = 15;
const theory = 1.25 * 1.2e-3 * W * W / (1025 * G * h);

function windCase(dir) {
  const s = mk(nx, ny, dx, dx, () => -h, { wind_speed: W, wind_direction: dir });
  const st = s.view(), V0 = volume(s);
  let sx = 0, sy = 0, n = 0, worst = 0;
  while (st.simTime, s.view().simTime < 40000) {
    s.step();
    if (s.view().simTime > 20000) {     // mean over the second half (the seiche is still ringing)
      sx += (st.eta[20 * nx + nx - 2] - st.eta[20 * nx + 1]) / ((nx - 3) * dx);          // east − west
      sy += (st.eta[(ny - 2) * nx + 30] - st.eta[nx + 30]) / ((ny - 3) * dx);            // south − north
      n++;
    }
    if (n % 500 === 1) worst = Math.max(worst, Math.abs((volume(s) - V0) / V0));
  }
  worst = Math.max(worst, Math.abs((volume(s) - V0) / V0));
  return { sx: sx / n, sy: sy / n, dV: worst };
}

// expected sign of (east−west, south−north) slopes
const EXPECT = { 270: [+1, 0], 90: [-1, 0], 0: [0, +1], 180: [0, -1] };
const NAME = { 270: 'W', 90: 'E', 0: 'N', 180: 'S' };

for (const dir of [270, 90, 0, 180]) {
  test(`wind from ${dir}° (${NAME[dir]}): set-up slope τ/(ρgH) toward the downwind shore, mass conserved`, () => {
    const r = windCase(dir), [ex, ey] = EXPECT[dir];
    console.log(`  wind FROM ${NAME[dir]} (${dir}°): slope east−west ${r.sx.toExponential(3)}, south−north ${r.sy.toExponential(3)} (theory ±${theory.toExponential(3)}); max |ΔV/V| = ${r.dV.toExponential(1)}`);
    const main = ex ? r.sx * ex : r.sy * ey, other = ex ? r.sy : r.sx;
    assert.ok(main > 0, `water piles up on the wrong side (slope ${main})`);
    assert.ok(Math.abs(main / theory - 1) < 0.02, `slope ${fmt(main / theory, 3)}× theory (${pct(main / theory - 1)})`);
    assert.ok(Math.abs(other) < 0.01 * theory, 'cross slope');
    assert.ok(r.dV < 1e-8, `mass not conserved: ${r.dV}`);
  });
}

test('wind from 225° (SW): both components, water piles up in the NE corner', () => {
  const s = mk(nx, ny, dx, dx, () => -h, { wind_speed: W, wind_direction: 225 });
  s.runTo(40000);
  const e = s.view().eta, ne = e[1 * nx + nx - 2], sw = e[(ny - 2) * nx + 1];
  console.log(`  η NE corner ${fmt(ne)} m, SW corner ${fmt(sw)} m`);
  assert.ok(ne > 0.01 && sw < -0.01);
});
