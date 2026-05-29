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
  wave_angle:     0,    // degrees from inward normal, +θ tilts eastward (S/N) or northward (W/E)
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

// ── wave velocity for oblique incidence ───────────────────────────────────────
// theta_deg: angle from inward normal. Positive = eastward tilt for S/N boundaries,
//            northward tilt for W/E boundaries.
// Returns {u, v} in solver convention: u>0=east, v>0=south(+j).
function waveVelocity(side, etaVal, h, theta_deg) {
  const theta = theta_deg * Math.PI / 180;
  const vf = Math.sqrt(G / Math.max(h, 0.1));
  const ct = Math.cos(theta), st = Math.sin(theta);
  switch (side) {
    case 'south': return { u:  vf * etaVal * st, v: -vf * etaVal * ct }; // wave enters northward
    case 'north': return { u:  vf * etaVal * st, v:  vf * etaVal * ct }; // wave enters southward
    case 'west':  return { u:  vf * etaVal * ct, v: -vf * etaVal * st }; // wave enters eastward
    case 'east':  return { u: -vf * etaVal * ct, v: -vf * etaVal * st }; // wave enters westward
  }
  return { u: 0, v: 0 };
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
  const theta     = forcing.wave_angle || 0;

  let tideOn = true;
  if (forcing.tide_duration_mode === 'periods') {
    if (simTime >= forcing.tide_duration_value * T_seconds) tideOn = false;
  } else if (forcing.tide_duration_mode === 'minutes') {
    if (simTime >= forcing.tide_duration_value * 60)        tideOn = false;
  }
  const tideEta = tideOn ? A * Math.sin(omega * simTime) : 0;
  const etaIB   = -(forcing.pressure_anomaly * 100) / (RHO_W * G);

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
  applyBoundaries(tideOn, tideEta, etaIB, A, omega, theta);

  simTime += dt;
}

// ── boundary dispatch ─────────────────────────────────────────────────────────
function applyBoundaries(tideOn, tideEta, etaIB, A, omega, theta) {
  const sides = ['south', 'north', 'west', 'east'];
  for (const side of sides) {
    const type = forcing['bnd_' + side] || 'wall';
    if (type === 'wall') {
      applyWallEta(side);
    } else if (type === 'open') {
      applyMurOBC(side);
    } else if (type === 'sponge') {
      applySponge(side, false, A, omega, theta);
    } else { // 'forced'
      const bndEta = tideEta + etaIB;
      forceBoundaryEta(side, bndEta, theta);
      applySponge(side, tideOn, A, omega, theta);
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
function applySponge(side, tideOn, A, omega, theta) {
  const isNS    = (side === 'south' || side === 'north');
  const maxW    = isNS ? Math.floor(ny / 3) : Math.floor(nx / 3);
  const W       = Math.min(Math.max(2, forcing.sponge_width || 12), maxW);
  const MU_MAX  = 0.05;
  const dn      = isNS ? dy : dx;
  const isForced = forcing['bnd_' + side] === 'forced';
  const h_bnd   = boundaryMeanDepth(side);
  const c_bnd   = Math.sqrt(G * h_bnd);
  const len     = isNS ? nx : ny;

  for (let d = 1; d < W; d++) {
    const mu    = MU_MAX * ((W - d) / W) ** 2;
    const sigma = Math.max(0, 1 - dt * mu);
    const delay = d * dn / c_bnd;

    for (let s = 0; s < len; s++) {
      let k;
      if      (side === 'south') k = (ny - 1 - d) * nx + s;
      else if (side === 'north') k = d * nx + s;
      else if (side === 'west')  k = s * nx + d;
      else                       k = s * nx + (nx - 1 - d);

      if (zb[k] >= 0) continue;   // never relax land cells

      let te = 0, tu = 0, tv = 0;
      if (isForced) {
        te = tideOn ? A * Math.sin(omega * (simTime - delay)) : 0;
        // Velocity target from the LOCAL depth: u = √(g/h_local)·η gives a flux
        // h_local·u = √(g·h_local)·η = c·η consistent with the cell's own depth.
        const wv = waveVelocity(side, te, -zb[k], theta);
        tu = wv.u; tv = wv.v;
      }

      eta[k] = te + (eta[k] - te) * sigma;
      u[k]   = tu + (u[k]   - tu) * sigma;
      v[k]   = tv + (v[k]   - tv) * sigma;
    }
  }
}

// Prescribe η and the adjacent normal-face velocity at a forced boundary.
//
// The normal velocity is set to deliver the physical incoming flux
//   q = c·η·cosθ   with   c = √(g·h_local)
// through the *same* face the continuity step integrates, i.e. dividing by the
// continuity face depth Hf = ½(H_bnd + H_inner). Prescribing the velocity from a
// (basin-mean) depth instead let a shallow boundary cell next to a deep interior
// cell inject H_inner·√(g/h)·η ≫ c·η of spurious mass. The tangential component
// keeps the √(g/h_local)·η·sinθ form (it crosses no boundary face). On flat
// bathymetry Hf ≈ h_local and this reduces to the previous waveVelocity() form.
function forceBoundaryEta(side, bndEta, theta) {
  const th = theta * Math.PI / 180, ct = Math.cos(th), st = Math.sin(th);

  if (side === 'south') {
    for (let i = 0; i < nx; i++) {
      const k = (ny-1)*nx+i, ki = (ny-2)*nx+i;
      if (zb[k] >= 0) continue;
      const h = -zb[k], vf = Math.sqrt(G / Math.max(h, 0.1));
      eta[k] = bndEta;
      v[ki]  = -Math.sqrt(G * h) * bndEta * ct / faceDepth(k, ki); // inward = northward (−v)
      u[k]   =  vf * bndEta * st;                                  // tangential
    }
  } else if (side === 'north') {
    for (let i = 0; i < nx; i++) {
      const k = i, ki = nx + i;
      if (zb[k] >= 0) continue;
      const h = -zb[k], vf = Math.sqrt(G / Math.max(h, 0.1));
      eta[k] = bndEta;
      v[i]   =  Math.sqrt(G * h) * bndEta * ct / faceDepth(k, ki); // inward = southward (+v)
      u[k]   =  vf * bndEta * st;
    }
  } else if (side === 'west') {
    for (let j = 0; j < ny; j++) {
      const k = j*nx, ki = j*nx + 1;
      if (zb[k] >= 0) continue;
      const h = -zb[k], vf = Math.sqrt(G / Math.max(h, 0.1));
      eta[k] = bndEta;
      u[k]   =  Math.sqrt(G * h) * bndEta * ct / faceDepth(k, ki); // inward = eastward (+u)
      v[k]   = -vf * bndEta * st;
    }
  } else { // east
    for (let j = 0; j < ny; j++) {
      const k = j*nx+nx-1, ki = j*nx+nx-2;
      if (zb[k] >= 0) continue;
      const h = -zb[k], vf = Math.sqrt(G / Math.max(h, 0.1));
      eta[k] = bndEta;
      u[ki]  = -Math.sqrt(G * h) * bndEta * ct / faceDepth(k, ki); // inward = westward (−u)
      v[k]   = -vf * bndEta * st;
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
