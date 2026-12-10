// One oblique plane wave entering through TWO forced edges must be ONE front:
// straight, with the requested orientation, amplitude A and celerity √(gh).
// Flat bottom; the wave enters through the south and west edges (bearing 30°, 45°,
// 60°: toward the NE) and the measurement ends before anything reflected by the far
// (open) edges can reach the measured region.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, G, fmt } from './lib.mjs';

export function obliqueCase(bearing, { nx = 300, ny = 300, dx = 50, dy = 50, h = 20, Tw = 150, A = 0.1 } = {}) {
  const s = mk(nx, ny, dx, dy, () => -h, {
    bnd_south: 'forced', bnd_west: 'forced', bnd_north: 'open', bnd_east: 'open',
    wave_amplitude: A, wave_period: Tw / 60, wave_angle: bearing, sponge_width: 12,
  }, { noDamp: true });
  const c = Math.sqrt(G * h), om = 2 * Math.PI / Tw;
  const i0 = 20, i1 = 100, j0 = ny - 101, j1 = ny - 21;      // 1–5 km from the SW corner
  const t1 = 520, t2 = t1 + 2 * Tw;
  s.runTo(t1);
  const st = s.view();
  const W = i1 - i0 + 1, Hh = j1 - j0 + 1;
  const sc = new Float64Array(W * Hh), ss = new Float64Array(W * Hh);
  let n = 0;
  while (s.view().simTime < t2 - 1e-9) {
    s.step(); n++;
    const t = s.view().simTime, cc = Math.cos(om * t), sn = Math.sin(om * t);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const e = st.eta[j * nx + i], q = (j - j0) * W + i - i0;
      sc[q] += e * cc; ss[q] += e * sn;
    }
  }
  // complex amplitude z = a + i·b with η ≈ a cos ωt + b sin ωt = |z| cos(ωt − φ), φ = atan2(b, a)
  // For η = A sin(ω(t − s/c)) = A cos(ωt − (k·s + π/2)), φ grows along the travel direction.
  let amin = Infinity, amax = 0, asum = 0, gx = 0, gy = 0, gn = 0, resid = 0;
  const ph = (q) => Math.atan2(ss[q], sc[q]);
  const wrap = (d) => Math.atan2(Math.sin(d), Math.cos(d));
  const gxs = [], gys = [];
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    const q = j * W + i, a = 2 * Math.hypot(sc[q], ss[q]) / n;
    amin = Math.min(amin, a); amax = Math.max(amax, a); asum += a;
    if (i < W - 1 && j < Hh - 1) {
      const dpx = wrap(ph(q + 1) - ph(q)) / dx, dpy = wrap(ph(q + W) - ph(q)) / dy;   // y grows southward
      gx += dpx; gy += dpy; gn++; gxs.push(dpx); gys.push(dpy);
    }
  }
  gx /= gn; gy /= gn;
  // straightness: rms deviation of the local phase gradient direction from the mean
  for (let q = 0; q < gxs.length; q++) {
    const d = wrap(Math.atan2(gxs[q], -gys[q]) - Math.atan2(gx, -gy)); resid += d * d;
  }
  const dirDeg = (Math.atan2(gx, -gy) * 180 / Math.PI + 360) % 360;   // compass bearing of travel
  const cNum = om / Math.hypot(gx, gy);
  return { bearing, dirDeg, err: wrap((dirDeg - bearing) * Math.PI / 180) * 180 / Math.PI,
           rmsDir: Math.sqrt(resid / gxs.length) * 180 / Math.PI,
           aMean: asum / (W * Hh) / A, aMin: amin / A, aMax: amax / A, cNum, c };
}

for (const bearing of [30, 45, 60]) {
  test(`oblique wave through two forced edges, bearing ${bearing}°: one straight front, amplitude A, c = √(gh)`, () => {
    const r = obliqueCase(bearing);
    console.log(`  bearing ${bearing}°: measured ${fmt(r.dirDeg, 2)}° (error ${fmt(r.err, 2)}°, rms of local direction ${fmt(r.rmsDir, 2)}°); ` +
      `amplitude/A mean ${fmt(r.aMean, 3)} [${fmt(r.aMin, 3)} … ${fmt(r.aMax, 3)}]; c = ${fmt(r.cNum, 3)} m/s (√(gh) = ${fmt(r.c, 3)})`);
    assert.ok(Math.abs(r.err) < 2, `front orientation error ${r.err}°`);
    assert.ok(r.rmsDir < 3, `front not straight: rms ${r.rmsDir}°`);
    assert.ok(Math.abs(r.aMean - 1) < 0.05, `mean amplitude ${r.aMean}·A`);
    assert.ok(r.aMin > 0.85 && r.aMax < 1.15, `amplitude range ${r.aMin}…${r.aMax}`);
    assert.ok(Math.abs(r.cNum / r.c - 1) < 0.02, `celerity ${r.cNum}`);
  });
}

// Start-up: before the front reaches a point nothing must happen there, and behind
// the front the field must already be the single plane wave. (The old forcing started
// the whole length of both edges at t = 0, so each edge radiated its own front
// parallel to itself and they crossed at the corner.)
export function startupCase(bearing, tSnap = 300, { nx = 200, ny = 200, dx = 50, h = 20, Tw = 150, A = 0.1 } = {}) {
  const s = mk(nx, ny, dx, dx, () => -h, {
    bnd_south: 'forced', bnd_west: 'forced', bnd_north: 'open', bnd_east: 'open',
    wave_amplitude: A, wave_period: Tw / 60, wave_angle: bearing,
  }, { noDamp: true });
  s.runTo(tSnap);
  const st = s.view(), c = Math.sqrt(G * h), om = 2 * Math.PI / Tw, b = bearing * Math.PI / 180;
  const px = Math.sin(b), py = -Math.cos(b);
  let maxErr = 0, rms = 0, n = 0, maxAhead = 0;
  for (let j = 2; j < ny - 2; j++) for (let i = 2; i < nx - 2; i++) {
    // distance travelled from the upwind (SW) corner (x = 0, y = (ny−1)·dx)
    const sdist = px * i * dx + py * (j - (ny - 1)) * dx;
    const tau = st.simTime - sdist / c;
    const exact = tau > 0 ? A * Math.sin(om * tau) : 0;
    const e = st.eta[j * nx + i], d = Math.abs(e - exact);
    if (d > maxErr) maxErr = d; rms += d * d; n++;
    if (tau < -0.25 * Tw && Math.abs(e) > maxAhead) maxAhead = Math.abs(e);   // > ¼ wavelength ahead of the front
  }
  return { maxErr: maxErr / A, rms: Math.sqrt(rms / n) / A, maxAhead: maxAhead / A, t: st.simTime };
}

for (const bearing of [30, 45, 60]) {
  test(`oblique start-up, bearing ${bearing}°: a single front, nothing ahead of it`, () => {
    const r = startupCase(bearing);
    console.log(`  bearing ${bearing}°, t = ${fmt(r.t, 0)} s: |η − plane wave|/A max ${fmt(r.maxErr, 3)}, rms ${fmt(r.rms, 4)}; max |η|/A more than λ/4 ahead of the front ${fmt(r.maxAhead, 4)}`);
    assert.ok(r.maxAhead < 0.02, `water moving ahead of the front: ${r.maxAhead}·A`);
    assert.ok(r.rms < 0.03, `rms departure from the plane wave ${r.rms}·A`);
    assert.ok(r.maxErr < 0.15, `max departure from the plane wave ${r.maxErr}·A`);
  });
}
