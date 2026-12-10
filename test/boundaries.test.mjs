// Open boundaries: reflection coefficient at normal incidence for 'open', 'sponge' and
// a 'forced' edge with no wave (what the reflected wave meets on its way out), for
// several Δx and depths; the mean level after a pulse; the sponge edge; oblique exit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, packetX, G, fmt } from './lib.mjs';

// Gaussian packet (half-width wc cells) sent against the EAST edge; R = reflected/incident,
// normalised by what a wall returns over the same path (removes friction losses).
function reflection(type, dx, h, { sw = 12, wc = 10, forcing = {} } = {}) {
  const run = (t) => {
    const nx = 500, ny = 12;
    const s = mk(nx, ny, dx, dx, () => -h, { bnd_east: t, sponge_width: sw, ...forcing });
    packetX(s, { x0: 350 * dx, w: wc * dx, amp: 0.01, h });
    s.runTo(300 * dx / Math.sqrt(G * h));
    const e = s.view().eta; let m = 0;
    for (let i = 150; i < 450; i++) { const q = e[6 * nx + i]; if (Math.abs(q) > Math.abs(m)) m = q; }
    return m / 0.01;
  };
  const raw = run(type), wall = run('wall');
  return { raw, rel: raw / wall };
}

const GRID = [[10, 10], [50, 10], [200, 10], [1000, 10], [50, 100]];

for (const [type, lim] of [['open', 0.03], ['sponge', 0.05]]) {
  test(`reflection at normal incidence, '${type}': |R| < ${lim * 100} % for every Δx and depth`, () => {
    for (const [dx, h] of GRID) {
      const r = reflection(type, dx, h);
      console.log(`  ${type}, Δx=${dx} m, h=${h} m: R = ${fmt(r.raw)} (relative to a wall ${fmt(r.rel)})`);
      assert.ok(Math.abs(r.raw) < lim, `R = ${r.raw}`);
    }
  });
}

test("reflection of an outgoing wave at a 'forced' edge once the wave train has ended: |R| < 3 %", () => {
  // The old clamped edge (η = 0 and u = 0 + fixed-time sponge) returned +38 % at Δx = 11 m.
  for (const [dx, h] of [[11, 10], [50, 10], [50, 50], [200, 10]]) {
    const r = reflection('forced', dx, h, { forcing: { wave_angle: 270, wave_amplitude: 0.4, wave_period: 10, tide_duration_mode: 'minutes', tide_duration_value: 1e-6 } });
    console.log(`  forced (train ended), Δx=${dx} m, h=${h} m: R = ${fmt(r.raw)} (relative ${fmt(r.rel)})`);
    assert.ok(Math.abs(r.rel) < 0.03, `R = ${r.rel}`);
  }
});

test("reflected wave leaves through a 'forced' edge WHILE it is injecting (wall at the far end)", () => {
  // Channel, forced west (wave travelling east), wall east. With a transparent forced
  // edge the steady state is a pure standing wave of amplitude 2A at the wall, however
  // long it runs. A reflecting forced edge would make it grow or beat.
  const nx = 202, ny = 7, dx = 100, h = 10, A = 0.05, Tw = 600;
  const s = mk(nx, ny, dx, dx, () => -h, { bnd_west: 'forced', wave_angle: 90, wave_amplitude: A, wave_period: Tw / 60 }, { noDamp: true });
  const st = s.view(), k = 3 * nx + nx - 2, out = [];
  for (let p = 0; p < 4; p++) {
    let m = 0; const t1 = (10 + 10 * p) * Tw;
    s.runTo(t1 - Tw);
    while (s.view().simTime < t1) { s.step(); m = Math.max(m, Math.abs(st.eta[k])); }
    out.push(m / A);
  }
  console.log(`  amplitude at the wall / A after 10, 20, 30, 40 periods: ${out.map(x => fmt(x, 3)).join(', ')} (ideal 2.000)`);
  for (const x of out) assert.ok(Math.abs(x - 2) < 0.06, `standing-wave amplitude ${x}·A`);
});

function meanLevel(s) {
  const { nx, ny } = s, e = s.view().eta; let m = 0, n = 0;
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { m += e[j * nx + i]; n++; }
  return m / n;
}

test('open edge: the mean level returns to zero after a pulse (no drift)', () => {
  // 10 cm pulse next to the open south edge of a basin closed on the other three
  // sides. The old Mur condition left +4.5…+4.7 cm for good.
  const nx = 160, ny = 110, dx = 20;
  const s = mk(nx, ny, dx, dx, () => -20, { bnd_south: 'open', ic_type: 'boundary_S', eta_perturbation: 0.1 });
  const out = [];
  for (const tm of [10, 40, 60]) { s.runTo(tm * 60); out.push(meanLevel(s)); }
  console.log(`  mean level at 10 / 40 / 60 min: ${out.map(x => (100 * x).toFixed(3)).join(' / ')} cm`);
  assert.ok(Math.abs(out[1]) < 0.002 && Math.abs(out[2]) < 0.001);
});

test("'sponge' edge: the edge row is not frozen and does not feed the basin", () => {
  // IC 'boundary_E' (0.5 m against the east edge) with the east edge as sponge: the old
  // edge row stayed at 0.500 m for ever and filled the basin (+0.088 m at 10 700 s).
  const nx = 160, ny = 60, dx = 50;
  const s = mk(nx, ny, dx, dx, () => -10, { bnd_east: 'sponge', ic_type: 'boundary_E', eta_perturbation: 0.5 });
  s.runTo(10700);
  const edge = s.view().eta[30 * nx + nx - 1], m = meanLevel(s);
  console.log(`  after 10 700 s: edge cell ${fmt(edge)} m, basin mean ${fmt(m)} m`);
  assert.ok(Math.abs(edge) < 0.005 && Math.abs(m) < 0.005);
});

// Oblique exit, measured with a steady plane wave: it enters through the S and W
// forced edges (bearing 45°) and leaves through the N and E edges of type `type`.
// Whatever those edges send back makes a standing pattern, so the amplitude is no
// longer uniform: R ≈ (a_max − a_min)/(a_max + a_min) over the central region.
function obliqueSteady(type, bearing = 45) {
  const nx = 160, ny = 160, dx = 50, h = 20, Tw = 150, A = 0.1, om = 2 * Math.PI / Tw;
  const s = mk(nx, ny, dx, dx, () => -h, {
    bnd_south: 'forced', bnd_west: 'forced', bnd_north: type, bnd_east: type,
    wave_amplitude: A, wave_period: Tw / 60, wave_angle: bearing, sponge_width: 24,
  }, { noDamp: true });
  const st = s.view(), i0 = 40, i1 = 120, W = i1 - i0 + 1;
  s.runTo(2400);
  const sc = new Float64Array(W * W), ss = new Float64Array(W * W);
  let n = 0;
  while (s.view().simTime < 2400 + 2 * Tw - 1e-9) {
    s.step(); n++;
    const t = s.view().simTime, c = Math.cos(om * t), sn = Math.sin(om * t);
    for (let j = i0; j <= i1; j++) for (let i = i0; i <= i1; i++) { const e = st.eta[j * nx + i], q = (j - i0) * W + i - i0; sc[q] += e * c; ss[q] += e * sn; }
  }
  let mn = Infinity, mx = 0;
  for (let q = 0; q < W * W; q++) { const a = 2 * Math.hypot(sc[q], ss[q]) / n / A; if (a < mn) mn = a; if (a > mx) mx = a; }
  return { mn, mx, R: (mx - mn) / (mx + mn) };
}

test('oblique exit of a steady plane wave at 45°: open vs sponge (diagnostic with loose bounds)', () => {
  const o = obliqueSteady('open'), sp = obliqueSteady('sponge');
  console.log(`  open: amplitude/A ${fmt(o.mn, 3)}…${fmt(o.mx, 3)} → R ≈ ${fmt(o.R, 3)};  sponge (24 cells): ${fmt(sp.mn, 3)}…${fmt(sp.mx, 3)} → R ≈ ${fmt(sp.R, 3)}  [characteristic edge at 45°: (1−cos θ)/(1+cos θ) = 0.172]`);
  assert.ok(o.R < 0.4, `open at 45°: R ≈ ${o.R}`);   // two edges at 45°: ≈ 2 × 0.17
  assert.ok(sp.R < o.R, `the sponge should help at oblique incidence: ${sp.R} vs ${o.R}`);
});

test('deep edge cell whose interior neighbour is dry land: the sea stays at rest', () => {
  // Found on the Portocolom scenario: a −14 m cell of the south edge row under a cliff.
  // Copying the "level" of the dry interior cell (its bed, +5.6 m) onto the edge cell
  // put a 5.6 m column of water there (u = 20 m/s along the edge).
  for (const type of ['wall', 'open', 'sponge', 'forced']) {
    const nx = 40, ny = 30;
    const zf = (i, j) => ((j === ny - 2 || j === ny - 3) && i >= 10 && i <= 14 ? 5.6 : -14);   // cliff just inside the south edge
    const s = mk(nx, ny, 11, 12, zf, { bnd_south: type, bnd_east: type, wave_amplitude: 0, wave_angle: 0 });
    s.steps(600);
    const st = s.view(); let mxE = 0, mxU = 0;
    for (let k = 0; k < nx * ny; k++) if (s.zb[k] < 0) { mxE = Math.max(mxE, Math.abs(st.eta[k])); mxU = Math.max(mxU, Math.abs(st.u[k]), Math.abs(st.v[k])); }
    console.log(`  south edge '${type}': max |η| = ${mxE.toExponential(2)} m, max |u| = ${mxU.toExponential(2)} m/s`);
    assert.ok(mxE < 1e-9 && mxU < 1e-9, `${type}: water set in motion from rest (η ${mxE}, u ${mxU})`);
  }
});
