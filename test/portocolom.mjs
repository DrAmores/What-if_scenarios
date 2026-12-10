// Slow, qualitative check on a real scenario (not part of `npm test`):
//   node test/portocolom.mjs [scenario.json] [outDir]
// Examples/scenario_Portocolom_Original: 400×280, Δx≈11 m, wave A = 0.4 m, T = 20 min,
// travelling toward 329° (NW), entering through the EAST and SOUTH edges.
//  1. Start-up (t ≈ 73 s and later): is there ONE front perpendicular to the travel
//     direction, or one front per edge? Measured as (a) the share of disturbed water
//     lying ahead of the theoretical plane front and (b) the orientation of ∇η.
//  2. A longer run (4 periods): maximum amplification, limiter activity, NaN, speed.
// With SWE_WORKER=<old worker> it runs the same measurements on the old solver.
// If outDir is given, PNG snapshots of η are written there.
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import zlib from 'zlib';
import { makeSolver, isLegacyWorker, G } from './swe-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const file = process.argv[2] || join(HERE, '..', 'Examples', 'scenario_Portocolom_Original.bayscenario.json');
const outDir = process.argv[3] || null;
const tag = isLegacyWorker() ? 'antes' : 'despues';
const sc = JSON.parse(readFileSync(file, 'utf8'));
const { nx, ny } = sc.grid;
// real cell size from the bounding box (the saved grid has it rounded to whole metres)
let { dx, dy } = sc.grid;
if (sc.bbox && !process.env.ROUNDED_GRID) {
  const R = 6371000, rad = Math.PI / 180, lat = 0.5 * (sc.bbox.south + sc.bbox.north);
  dx = R * Math.cos(lat * rad) * (sc.bbox.east - sc.bbox.west) * rad / nx;
  dy = R * (sc.bbox.north - sc.bbox.south) * rad / ny;
}
const zb = Float32Array.from(sc.bathymetry);
// PORTO_FORCING / PORTO_OPTIONS: JSON merged into the forcing / init options, e.g.
//   PORTO_OPTIONS='{"viscosity":5}' PORTO_FORCING='{"friction_r0":0,"friction_rb":1e-4}'
const F = { ...sc.forcing, ...JSON.parse(process.env.PORTO_FORCING || '{}') }, A = F.wave_amplitude, T = F.wave_period * 60;
const OPT = JSON.parse(process.env.PORTO_OPTIONS || '{}');
console.log(`[${tag}] ${nx}×${ny}, Δx=${dx.toFixed(2)} m, Δy=${dy.toFixed(2)} m; A=${A} m, T=${F.wave_period} min, bearing ${F.wave_angle}°; edges S=${F.bnd_south} N=${F.bnd_north} W=${F.bnd_west} E=${F.bnd_east}`);

function crc32(buf) { let c, crc = ~0; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function snapshot(eta, name, lim) {
  if (!outDir) return;
  mkdirSync(outDir, { recursive: true });
  const rgb = Buffer.alloc(nx * ny * 3);
  for (let k = 0; k < nx * ny; k++) {
    let r, g, b;
    if (zb[k] >= 0 && eta[k] - zb[k] < 0.05) { r = 205; g = 195; b = 170; }        // land
    else { const x = Math.max(-1, Math.min(1, eta[k] / lim)); if (x >= 0) { r = 255; g = b = Math.round(255 * (1 - x)); } else { b = 255; r = g = Math.round(255 * (1 + x)); } }
    rgb[3 * k] = r; rgb[3 * k + 1] = g; rgb[3 * k + 2] = b;
  }
  writeFileSync(join(outDir, name), png(nx, ny, rgb));
}

const b = F.wave_angle * Math.PI / 180, px = Math.sin(b), py = -Math.cos(b);
const X = (nx - 1) * dx, Y = (ny - 1) * dy, s0 = Math.min(0, px * X, py * Y, px * X + py * Y);

function frontMetrics(s, cRef) {
  const st = s.view(), t = st.simTime;
  let dist = 0, ahead = 0, gxx = 0, gyy = 0, gxy = 0;
  for (let j = 2; j < ny - 2; j++) for (let i = 2; i < nx - 2; i++) {
    const k = j * nx + i;
    if (zb[k] > -5) continue;                         // open water only
    const e = st.eta[k];
    if (Math.abs(e) > 0.02 * A) {
      dist++;
      const sAlong = px * i * dx + py * j * dy - s0;  // distance from the upwind corner along the travel direction
      if (sAlong > cRef * t + 0.05 * cRef * T) ahead++;   // more than λ/20 ahead of the plane front
    }
    if (zb[k + 1] < -5 && zb[k - 1] < -5 && zb[k + nx] < -5 && zb[k - nx] < -5) {
      const gx = (st.eta[k + 1] - st.eta[k - 1]) / (2 * dx), gy = (st.eta[k + nx] - st.eta[k - nx]) / (2 * dy);
      gxx += gx * gx; gyy += gy * gy; gxy += gx * gy;
    }
  }
  // principal axis of ∇η (the normal to the crests), as a compass bearing modulo 180°
  const th = 0.5 * Math.atan2(2 * gxy, gxx - gyy);            // angle from +x (east) toward +y (south)
  let brg = (Math.atan2(Math.cos(th), -Math.sin(th)) * 180 / Math.PI + 360) % 180;
  const want = F.wave_angle % 180;
  let d = brg - want; if (d > 90) d -= 180; if (d < -90) d += 180;
  const lam1 = 0.5 * (gxx + gyy) + Math.hypot(0.5 * (gxx - gyy), gxy), lam2 = gxx + gyy - lam1;
  return { t, dist, ahead, share: dist ? ahead / dist : 0, axis: brg, err: d, aniso: lam1 > 0 ? 1 - lam2 / lam1 : 0 };
}

// ── 1. start-up ───────────────────────────────────────────────────────────────
{
  const s = makeSolver();
  s.init({ nx, ny, dx, dy, zb, forcing: F, options: OPT });
  const info = s.messages.find(m => m.type === 'ready');
  let hs = 0, hc = 0;      // the old solver's reference depth: mean of the two forced edges' mean depths
  const edge = (f) => { let a = 0, n = 0; f((k) => { if (zb[k] < 0) { a += -zb[k]; n++; } }); return n ? a / n : 10; };
  hs += edge(cb => { for (let i = 0; i < nx; i++) cb((ny - 1) * nx + i); }); hc++;
  hs += edge(cb => { for (let j = 0; j < ny; j++) cb(j * nx + nx - 1); }); hc++;
  const cRef = info ? info.info.cRef : Math.sqrt(G * hs / hc);
  console.log(`  dt=${s.view().dt.toFixed(4)} s; c_ref=${cRef.toFixed(2)} m/s (h_ref=${(cRef * cRef / G).toFixed(1)} m)${info ? `; ν=${info.nu.toFixed(2)} m²/s` : ''}`);
  for (const t of [73, 150, 300]) {
    s.runTo(t);
    const m = frontMetrics(s, cRef);
    console.log(`  t=${m.t.toFixed(0)} s: disturbed open-water cells ${m.dist}, of which ahead of the plane front ${m.ahead} (${(100 * m.share).toFixed(1)} %); crest-normal axis ${m.axis.toFixed(1)}° (wanted ${F.wave_angle % 180}°, error ${m.err.toFixed(1)}°), anisotropy ${m.aniso.toFixed(2)}`);
    snapshot(s.view().eta, `portocolom-${tag}-t${String(t).padStart(3, '0')}s.png`, A);
  }
}

// ── 2. four periods ───────────────────────────────────────────────────────────
if (!process.env.SKIP_LONG) {
  const s = makeSolver();
  s.init({ nx, ny, dx, dy, zb, forcing: F, options: OPT });
  const st = s.view(), N = Math.ceil(4 * T / st.dt);
  const mx = new Float32Array(nx * ny);
  let caps = 0, clampV = 0, nan = false;
  const w0 = performance.now();
  for (let n = 0; n < N; n++) {
    s.step();
    const d = s.diag(); caps += d.capCount; if (n > 0) clampV += d.clampMass * dx * dy;
    if (n % 20 === 0) for (let k = 0; k < nx * ny; k++) { const e = st.eta[k]; if (e !== e) nan = true; if (e - zb[k] > 0.5 && Math.abs(e) > mx[k]) mx[k] = Math.abs(e); }
  }
  const ms = (performance.now() - w0) / N;
  let m = 0, km = 0; for (let k = 0; k < nx * ny; k++) if (mx[k] > m) { m = mx[k]; km = k; }
  const at = (i, j) => (mx[j * nx + i] / A).toFixed(2);
  console.log(`  4 periods: ${N} steps, ${ms.toFixed(2)} ms/step (${(st.dt / ms * 1000).toFixed(0)}× real time), NaN=${nan}`);
  console.log(`  max|η|/A (cells with > 0.5 m of water) = ${(m / A).toFixed(2)} at (${km % nx},${(km / nx) | 0}), bed ${zb[km].toFixed(1)} m; at (178,164): ${at(178, 164)}; at (136,197): ${at(136, 197)}`);
  console.log(`  Froude caps ${caps} (${(caps / N).toFixed(1)} per step), clamp volume ${clampV.toExponential(2)} m³`);
  snapshot(mx, `portocolom-${tag}-max.png`, 4 * A);
}
