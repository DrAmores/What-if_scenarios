// Nonlinear shallow-water equations solver (2D, depth-averaged).
// Runs in a Web Worker to keep the UI thread free.
//
// Grid: Arakawa C-grid, j=0=NORTH, i=0=WEST.
//   η[j,i]  – surface elevation (m)
//   u[j,i]  – east-face velocity (m/s), u>0 eastward
//   v[j,i]  – face velocity between row j and row j+1 (m/s), v>0 southward (+j)
//   zb[j,i] – bed elevation (m), negative = below MSL
//
// Time scheme: forward-backward (explicit, first-order).
//   1. u, v updated using old η  (momentum step)
//   2. η updated using new u, v  (continuity step)
//   3. Boundary conditions applied

const G       = 9.81;
const RHO_W   = 1025;
const RHO_AIR = 1.25;
const CD_WIND = 1.2e-3;
const CD_B    = 3.0e-3;
const R_B     = 1e-4;
const NU_H    = 5.0;
const H_MIN   = 0.05;
const V_MAX   = 20.0;
const FR_MAX  = 1.5;   // max Froude number for the face-velocity cap (wet/dry fronts)
const LAND_WALL = 2.0; // bed elevation (m) above which a cell is permanent solid
                       // land (never wets). Caps inundation to the real coastal
                       // band (−0.5…+2 m) and stops a sub-metre surge from
                       // spuriously "flooding" high ground and rendering as a wall.

// ── state ─────────────────────────────────────────────────────────────────────
let nx, ny, dx, dy;
let zb;
let eta, u, v, H, etaPrev;
let simTime = 0;
let dt = 0.5;
let stepsPerBatch = 5;

let forcing = {
  wind_speed: 0, wind_direction: 270,
  pressure_anomaly: 0,
  // Global wave properties (shared by all forced boundaries)
  wave_amplitude: 0.4,  // m
  wave_period:    10,   // minutes
  wave_angle:     0,    // ABSOLUTE compass bearing of wave travel (deg from North,
                        // clockwise): 0=→N, 90=→E, 180=→S, 270=→W. One global
                        // wavefront — every forced edge injects the SAME geographic
                        // wave (consistent across edges).
  // Forcing duration
  tide_duration_mode:  'continuous', // 'continuous' | 'periods' | 'minutes'
  tide_duration_value: 1,            // float — can be <1 for sub-wavelength bursts
  // Per-boundary type: 'wall' | 'open' | 'sponge' | 'forced'
  bnd_south: 'forced',
  bnd_north: 'wall',
  bnd_west:  'wall',
  bnd_east:  'wall',
  // Sponge/forced-sponge width (cells from boundary inward)
  sponge_width: 12,
  // IC
  eta_perturbation: 0,
  ic_type: 'none',
};

let running = false;
let loopHandle = null;

// ── message handler ───────────────────────────────────────────────────────────
self.onmessage = ({ data }) => {
  switch (data.type) {
    case 'init':       doInit(data);    break;
    case 'run':        doRun();         break;
    case 'pause':      doPause();       break;
    case 'reset':      doReset();       break;
    case 'setForcing': forcing = { ...forcing, ...data.forcing }; break;
  }
};

// ── init ──────────────────────────────────────────────────────────────────────
function doInit(data) {
  nx = data.nx;  ny = data.ny;
  dx = data.dx;  dy = data.dy;
  zb = new Float32Array(data.bathy);
  forcing = { ...forcing, ...data.forcing };

  let maxDepth = 0;
  for (let k = 0; k < nx * ny; k++)
    if (zb[k] < 0) maxDepth = Math.max(maxDepth, -zb[k]);
  const c = Math.sqrt(G * Math.max(maxDepth, 1));
  dt = 0.3 * Math.min(dx, dy) / (c * Math.SQRT2);
  stepsPerBatch = Math.max(1, Math.ceil(1.0 / dt));

  allocate();
  applyInitialCondition();
  postResult();
}

function allocate() {
  eta     = new Float32Array(nx * ny);
  u       = new Float32Array(nx * ny);
  v       = new Float32Array(nx * ny);
  H       = new Float32Array(nx * ny);
  etaPrev = new Float32Array(nx * ny);
  simTime = 0;
}

function doReset() { allocate(); applyInitialCondition(); postResult(); }
function doRun()   { if (running) return; running = true; scheduleLoop(); }
function doPause() { running = false; if (loopHandle) { clearTimeout(loopHandle); loopHandle = null; } }

function scheduleLoop() {
  loopHandle = setTimeout(() => {
    if (!running) return;
    for (let s = 0; s < stepsPerBatch; s++) step();
    if (checkStability()) postResult();
    scheduleLoop();
  }, 0);
}

// ── initial condition ─────────────────────────────────────────────────────────
function applyInitialCondition() {
  const amp  = forcing.eta_perturbation || 0;
  const type = forcing.ic_type || 'none';
  if (!amp || type === 'none') return;

  if (type === 'gaussian') {
    const cx = nx / 2, cy = ny / 2;
    const sig2 = (Math.min(nx, ny) * 0.1) ** 2;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        eta[k] = amp * Math.exp(-((i - cx) ** 2 + (j - cy) ** 2) / sig2);
      }
  } else {
    const sigAlong  = Math.min(nx, ny) * 0.35;
    const sigInward = Math.min(nx, ny) * 0.12;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        let dist, along;
        switch (type) {
          case 'boundary_S': dist = ny - 1 - j; along = i - nx / 2; break;
          case 'boundary_N': dist = j;           along = i - nx / 2; break;
          case 'boundary_W': dist = i;           along = j - ny / 2; break;
          case 'boundary_E': dist = nx - 1 - i;  along = j - ny / 2; break;
          default: continue;
        }
        eta[k] = amp
          * Math.exp(-dist  * dist  / (sigInward * sigInward))
          * Math.exp(-along * along / (sigAlong  * sigAlong));
      }
    }
  }
}

// ── stability guard ───────────────────────────────────────────────────────────
function checkStability() {
  for (let k = 0; k < nx * ny; k++) {
    if (!isFinite(eta[k]) || !isFinite(u[k]) || !isFinite(v[k])) {
      self.postMessage({ type: 'unstable' });
      doPause();
      return false;
    }
  }
  return true;
}

// ── global plane-wave geometry (absolute compass bearing) ──────────────────────
// Wave travel direction as a unit vector in solver convention (east=+u, south=+v).
// bearingDeg = compass bearing of travel, clockwise from North:
//   0=→North, 90=→East, 180=→South, 270=→West.
function propagationVector(bearingDeg) {
  const b = bearingDeg * Math.PI / 180;
  return { px: Math.sin(b), py: -Math.cos(b) }; // px=east comp, py=south comp
}

// Component of the global propagation vector along a boundary's INWARD normal.
// >0 ⇒ the wave enters through this edge (forcing is physical); ≤0 ⇒ it leaves.
function inwardNormalComp(side, px, py) {
  switch (side) {
    case 'south': return -py; // inward normal points north (−v)
    case 'north': return  py; // inward normal points south (+v)
    case 'west':  return  px; // inward normal points east  (+u)
    case 'east':  return -px; // inward normal points west  (−u)
  }
  return 0;
}

// Plane-wave phase delay (s) at cell (i,j): η = A·sin(ω·(t − delay)).
// delay = (p̂·r)/c with r = (i·dx east, j·dy south). A single global wavefront, so
// every forced edge injects the SAME geographic wave; the inward + along-boundary
// phase variation both fall straight out of this one expression.
function planeDelay(i, j, px, py, c) {
  return (px * i * dx + py * j * dy) / c;
}

// Mean water depth along a boundary (used for phase speed estimate)
function boundaryMeanDepth(side) {
  let sum = 0, cnt = 0;
  if (side === 'south') {
    for (let i = 0; i < nx; i++) { const h = -zb[(ny-1)*nx+i]; if (h > 0) { sum += h; cnt++; } }
  } else if (side === 'north') {
    for (let i = 0; i < nx; i++) { const h = -zb[i];           if (h > 0) { sum += h; cnt++; } }
  } else if (side === 'west') {
    for (let j = 0; j < ny; j++) { const h = -zb[j*nx];        if (h > 0) { sum += h; cnt++; } }
  } else {
    for (let j = 0; j < ny; j++) { const h = -zb[j*nx+nx-1];  if (h > 0) { sum += h; cnt++; } }
  }
  return cnt > 0 ? sum / cnt : 10;
}

// Single reference depth for the global phase speed c=√(g·h): mean wet depth over
// all currently-forced boundaries, so the injected wavelength λ=cT is the same for
// every forced edge. Falls back to the domain wet mean.
function forcedRefDepth() {
  const sides = ['south', 'north', 'west', 'east'];
  let sum = 0, cnt = 0;
  for (const side of sides) {
    if (forcing['bnd_' + side] !== 'forced') continue;
    sum += boundaryMeanDepth(side); cnt++;
  }
  if (cnt > 0) return sum / cnt;
  let s2 = 0, c2 = 0;
  for (let k = 0; k < nx * ny; k++) if (zb[k] < 0) { s2 += -zb[k]; c2++; }
  return c2 > 0 ? s2 / c2 : 10;
}

// Total water depth at the face between cells a and b, matching the
// 0.5*(H[a]+H[b]) average the continuity step uses. Floored at H_MIN so it can
// safely sit in a flux denominator.
function faceDepth(a, b) {
  return Math.max(H_MIN, 0.5 * (Math.max(0, eta[a] - zb[a]) + Math.max(0, eta[b] - zb[b])));
}

// ── one timestep ──────────────────────────────────────────────────────────────
function step() {
  const T_seconds = forcing.wave_period * 60;
  const omega     = 2 * Math.PI / T_seconds;
  const A         = forcing.wave_amplitude;
  const bearing   = forcing.wave_angle || 0;

  let tideOn = true;
  if (forcing.tide_duration_mode === 'periods') {
    if (simTime >= forcing.tide_duration_value * T_seconds) tideOn = false;
  } else if (forcing.tide_duration_mode === 'minutes') {
    if (simTime >= forcing.tide_duration_value * 60)        tideOn = false;
  }
  const etaIB = -(forcing.pressure_anomaly * 100) / (RHO_W * G);

  // Global plane wave shared by all forced edges.
  const pv   = propagationVector(bearing);
  const wave = { px: pv.px, py: pv.py, c: Math.sqrt(G * forcedRefDepth()), A, omega, etaIB };

  const windRad = (270 - forcing.wind_direction) * (Math.PI / 180);
  const wSpd    = forcing.wind_speed;
  const tauX    = RHO_AIR * CD_WIND * wSpd * wSpd * Math.cos(windRad);
  const tauY    = RHO_AIR * CD_WIND * wSpd * wSpd * Math.sin(windRad);

  // Save η before this step for Mur OBC
  etaPrev.set(eta);

  // Cell-centre total depths
  for (let k = 0; k < nx * ny; k++)
    H[k] = Math.max(0, eta[k] - zb[k]);

  // ── Step 1: momentum ──────────────────────────────────────────────────────
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;

      // u at east face (between i and i+1)
      if (i < nx - 1) {
        const kE = k + 1;
        const Hf = Math.max(eta[k], eta[kE]) - Math.max(zb[k], zb[kE]);
        if (Hf < H_MIN || zb[k] >= LAND_WALL || zb[kE] >= LAND_WALL) {
          u[k] = 0;
        } else {
          const pgx  = -G * (eta[kE] - eta[k]) / dx;
          const wind = tauX / (RHO_W * Hf);
          let diff = 0;
          if (i > 0 && i < nx - 2)
            diff += NU_H * (u[k + 1] - 2 * u[k] + u[k - 1]) / (dx * dx);
          if (j > 0 && j < ny - 1)
            diff += NU_H * (u[k + nx] - 2 * u[k] + u[k - nx]) / (dy * dy);
          const r = CD_B * Math.abs(u[k]) / Hf + R_B;
          u[k] = (u[k] + dt * (pgx + wind + diff)) / (1 + dt * r);
          // Froude cap: on a thin overtopping layer the explicit pressure term can
          // fling the velocity to V_MAX (20 m/s), which renders as a bogus "wall"
          // along the coast/edges. Limit speed to FR_MAX·√(g·Hf) (still V_MAX in
          // deep water, where √(g·Hf) ≳ V_MAX).
          const cap = Math.min(V_MAX, FR_MAX * Math.sqrt(G * Hf));
          if (u[k] >  cap) u[k] =  cap;
          if (u[k] < -cap) u[k] = -cap;
        }
      } else {
        u[k] = 0; // east domain edge
      }

      // v at face between row j and row j+1 (j+1 is array-south)
      if (j < ny - 1) {
        const kS = k + nx;
        const Hf = Math.max(eta[k], eta[kS]) - Math.max(zb[k], zb[kS]);
        if (Hf < H_MIN || zb[k] >= LAND_WALL || zb[kS] >= LAND_WALL) {
          v[k] = 0;
        } else {
          const pgy  = -G * (eta[kS] - eta[k]) / dy;
          const wind = tauY / (RHO_W * Hf);
          let diff = 0;
          if (i > 0 && i < nx - 1)
            diff += NU_H * (v[k + 1] - 2 * v[k] + v[k - 1]) / (dx * dx);
          if (j > 0 && j < ny - 2)
            diff += NU_H * (v[k + nx] - 2 * v[k] + v[k - nx]) / (dy * dy);
          const r = CD_B * Math.abs(v[k]) / Hf + R_B;
          v[k] = (v[k] + dt * (pgy + wind + diff)) / (1 + dt * r);
          const cap = Math.min(V_MAX, FR_MAX * Math.sqrt(G * Hf));
          if (v[k] >  cap) v[k] =  cap;
          if (v[k] < -cap) v[k] = -cap;
        }
      } else {
        v[k] = 0; // outside south domain edge
      }
    }
  }

  // Wall velocity corrections: zero normal face at wall boundaries
  if (forcing.bnd_south === 'wall')
    for (let i = 0; i < nx; i++) v[(ny-2)*nx+i] = 0; // face between ny-2 and ny-1
  if (forcing.bnd_north === 'wall')
    for (let i = 0; i < nx; i++) v[i] = 0;            // face between j=0 and j=1
  if (forcing.bnd_west === 'wall')
    for (let j = 0; j < ny; j++) u[j*nx] = 0;         // face between i=0 and i=1
  // east: u[j,nx-1]=0 already set above

  // ── Step 2: continuity ────────────────────────────────────────────────────
  for (let j = 1; j < ny - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      const HuE = 0.5 * (H[k] + H[k + 1])  * u[k];
      const HuW = 0.5 * (H[k] + H[k - 1])  * u[k - 1];
      const HvN = 0.5 * (H[k] + H[k + nx]) * v[k];       // face toward array-south
      const HvS = 0.5 * (H[k] + H[k - nx]) * v[k - nx];  // face toward array-north
      eta[k] -= dt * ((HuE - HuW) / dx + (HvN - HvS) / dy);
      if (eta[k] < zb[k]) eta[k] = zb[k];
    }
  }

  // ── Boundary conditions ───────────────────────────────────────────────────
  applyBoundaries(tideOn, wave);

  simTime += dt;
}

// ── boundary dispatch ─────────────────────────────────────────────────────────
function applyBoundaries(tideOn, wave) {
  const sides = ['south', 'north', 'west', 'east'];
  for (const side of sides) {
    const type = forcing['bnd_' + side] || 'wall';
    if (type === 'wall') {
      applyWallEta(side);
    } else if (type === 'open') {
      applyMurOBC(side);
    } else if (type === 'sponge') {
      applySponge(side, false, wave);
    } else { // 'forced'
      // Only inject where the global wave actually enters. If the bearing makes the
      // wave LEAVE this edge (or run parallel), forcing it is unphysical → let it
      // radiate out (Mur) instead. BoundaryArrows flags the same edges in the UI.
      if (inwardNormalComp(side, wave.px, wave.py) > 1e-6) {
        forceBoundaryEta(side, wave, tideOn);
        applySponge(side, tideOn, wave);
      } else {
        applyMurOBC(side);
      }
    }
  }
}

// Zero-gradient extrapolation for wall boundary η rows/columns.
// Skip land edge cells: copying the interior η onto a dry edge cell whose bed is
// LOWER than the (clamped η = bed) of a high interior land cell would create a
// column of spurious "water" rendered as a wall along the entire edge. Land edge
// cells keep their own η (= bed), so H = 0 and the overlay masks them.
function applyWallEta(side) {
  if (side === 'south') {
    for (let i = 0; i < nx; i++) { const b = (ny-1)*nx+i; if (zb[b] >= 0) continue; eta[b] = eta[(ny-2)*nx+i]; }
  } else if (side === 'north') {
    for (let i = 0; i < nx; i++) { if (zb[i] >= 0) continue; eta[i] = eta[nx+i]; }
  } else if (side === 'west') {
    for (let j = 0; j < ny; j++) { const b = j*nx; if (zb[b] >= 0) continue; eta[b] = eta[j*nx+1]; }
  } else {
    for (let j = 0; j < ny; j++) { const b = j*nx+nx-1; if (zb[b] >= 0) continue; eta[b] = eta[j*nx+nx-2]; }
  }
}

// Mur 1st-order radiation OBC: outgoing waves exit without reflection.
// η_new[bnd] = η_prev[inner] + ((r-1)/(r+1)) * (η[inner] - η_prev[bnd])
// where r = c·dt/dn, inner = adjacent interior cell.
function applyMurOBC(side) {
  const isNS = (side === 'south' || side === 'north');
  const dn   = isNS ? dy : dx;
  if (side === 'south') {
    for (let i = 0; i < nx; i++) {
      const ib = (ny-1)*nx+i, ii = (ny-2)*nx+i;
      if (zb[ib] >= 0) continue;             // skip land boundary cells
      eta[ib] = etaPrev[ii] + murCoeff(ib, dn) * (eta[ii] - etaPrev[ib]);
    }
  } else if (side === 'north') {
    for (let i = 0; i < nx; i++) {
      const ib = i, ii = nx+i;
      if (zb[ib] >= 0) continue;
      eta[ib] = etaPrev[ii] + murCoeff(ib, dn) * (eta[ii] - etaPrev[ib]);
    }
  } else if (side === 'west') {
    for (let j = 0; j < ny; j++) {
      const ib = j*nx, ii = j*nx+1;
      if (zb[ib] >= 0) continue;
      eta[ib] = etaPrev[ii] + murCoeff(ib, dn) * (eta[ii] - etaPrev[ib]);
    }
  } else {
    for (let j = 0; j < ny; j++) {
      const ib = j*nx+nx-1, ii = j*nx+nx-2;
      if (zb[ib] >= 0) continue;
      eta[ib] = etaPrev[ii] + murCoeff(ib, dn) * (eta[ii] - etaPrev[ib]);
    }
  }
}

function murCoeff(k, dn) {
  const h = Math.max(0.5, -zb[k]);
  const r = Math.min(2, Math.sqrt(G * h) * dt / dn);
  return (r - 1) / (r + 1);
}

// Newtonian sponge layer (W cells wide from boundary inward).
// For 'forced' boundaries, targets the incoming plane wave (anomaly-target).
// For 'sponge' boundaries, targets rest.
// μ peaks at the boundary and fades quadratically toward the interior.
function applySponge(side, tideOn, wave) {
  const isNS     = (side === 'south' || side === 'north');
  const maxW     = isNS ? Math.floor(ny / 3) : Math.floor(nx / 3);
  const W        = Math.min(Math.max(2, forcing.sponge_width || 12), maxW);
  const MU_MAX   = 0.05;
  const len      = isNS ? nx : ny;
  const isForced = forcing['bnd_' + side] === 'forced';
  const { px, py, c, A, omega } = wave;

  for (let d = 1; d < W; d++) {
    const mu    = MU_MAX * ((W - d) / W) ** 2;
    const sigma = Math.max(0, 1 - dt * mu);

    for (let s = 0; s < len; s++) {
      let i, j;
      if      (side === 'south') { i = s;          j = ny - 1 - d; }
      else if (side === 'north') { i = s;          j = d;          }
      else if (side === 'west')  { i = d;          j = s;          }
      else                       { i = nx - 1 - d; j = s;          }
      const k = j * nx + i;

      if (zb[k] >= 0) continue;   // never relax land cells

      let te = 0, tu = 0, tv = 0;
      if (isForced) {
        // Same global plane wave as the boundary row: the phase delay carries both
        // the inward propagation and the along-boundary tilt (oblique incidence).
        te = tideOn ? A * Math.sin(omega * (simTime - planeDelay(i, j, px, py, c))) : 0;
        // Velocity target from the LOCAL depth: |vel| = √(g/h_local)·η along p̂ gives
        // a flux consistent with the cell's own depth.
        const vf = Math.sqrt(G / Math.max(-zb[k], 0.1));
        tu = vf * te * px;
        tv = vf * te * py;
      }

      eta[k] = te + (eta[k] - te) * sigma;
      u[k]   = tu + (u[k]   - tu) * sigma;
      v[k]   = tv + (v[k]   - tv) * sigma;
    }
  }
}

// Prescribe η and the adjacent normal-face velocity at a forced boundary so that
// it injects the SINGLE global plane wave (bearing = forcing.wave_angle, from N).
//
// η carries the full along-boundary + inward phase via planeDelay(), so the same
// geographic wave is reconstructed regardless of which edge is forced. The normal
// face velocity delivers the physical flux q = c_local·η·n̂ through the *same* face
// the continuity step integrates (÷ Hf = ½(H_bnd+H_inner)); prescribing it from a
// basin-mean depth instead let a shallow edge next to a deep interior over-inject
// mass. The tangential component keeps the local plane-wave value √(g/h_local)·η·t̂
// (it crosses no boundary face). px,py are the global travel-direction components
// (east, south); the normal axis is v for S/N edges and u for W/E edges.
function forceBoundaryEta(side, wave, tideOn) {
  const { px, py, c, A, omega, etaIB } = wave;
  const etaAt = (i, j) =>
    (tideOn ? A * Math.sin(omega * (simTime - planeDelay(i, j, px, py, c))) : 0) + etaIB;

  if (side === 'south') {
    for (let i = 0; i < nx; i++) {
      const k = (ny-1)*nx+i, ki = (ny-2)*nx+i;
      if (zb[k] >= 0) continue;
      const h = -zb[k], cl = Math.sqrt(G * h), vf = Math.sqrt(G / Math.max(h, 0.1));
      const e = etaAt(i, ny - 1);
      eta[k] = e;
      v[ki]  = cl * e * py / faceDepth(k, ki); // normal (south axis), flux-corrected
      u[k]   = vf * e * px;                     // tangential (east axis)
    }
  } else if (side === 'north') {
    for (let i = 0; i < nx; i++) {
      const k = i, ki = nx + i;
      if (zb[k] >= 0) continue;
      const h = -zb[k], cl = Math.sqrt(G * h), vf = Math.sqrt(G / Math.max(h, 0.1));
      const e = etaAt(i, 0);
      eta[k] = e;
      v[i]   = cl * e * py / faceDepth(k, ki);
      u[k]   = vf * e * px;
    }
  } else if (side === 'west') {
    for (let j = 0; j < ny; j++) {
      const k = j*nx, ki = j*nx + 1;
      if (zb[k] >= 0) continue;
      const h = -zb[k], cl = Math.sqrt(G * h), vf = Math.sqrt(G / Math.max(h, 0.1));
      const e = etaAt(0, j);
      eta[k] = e;
      u[k]   = cl * e * px / faceDepth(k, ki); // normal (east axis), flux-corrected
      v[k]   = vf * e * py;                     // tangential (south axis)
    }
  } else { // east
    for (let j = 0; j < ny; j++) {
      const k = j*nx+nx-1, ki = j*nx+nx-2;
      if (zb[k] >= 0) continue;
      const h = -zb[k], cl = Math.sqrt(G * h), vf = Math.sqrt(G / Math.max(h, 0.1));
      const e = etaAt(nx - 1, j);
      eta[k] = e;
      u[ki]  = cl * e * px / faceDepth(k, ki);
      v[k]   = vf * e * py;
    }
  }
}

// ── post result ───────────────────────────────────────────────────────────────
function postResult() {
  const etaCopy = new Float32Array(eta);
  const uCopy   = new Float32Array(u);
  const vCopy   = new Float32Array(v);
  self.postMessage(
    { type: 'tick', eta: etaCopy.buffer, u: uCopy.buffer, v: vCopy.buffer, simTime, dt },
    [etaCopy.buffer, uCopy.buffer, vCopy.buffer]
  );
}
