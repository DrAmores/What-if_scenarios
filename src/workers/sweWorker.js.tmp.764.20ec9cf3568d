// Nonlinear shallow-water equations solver (2D, depth-averaged).
// Runs in a Web Worker to keep the UI thread free.
//
// Grid: Arakawa C-grid.
//   η[j,i]  – surface elevation (m)
//   u[j,i]  – east-face velocity (m/s)
//   v[j,i]  – north-face velocity (m/s)
//   zb[j,i] – bed elevation (m), negative = below MSL
//
// Time scheme: forward-backward (explicit, first-order).
//   1. u, v updated using old η  (momentum step)
//   2. η updated using new u, v  (continuity step)

const G       = 9.81;
const RHO_W   = 1025;
const RHO_AIR = 1.25;
const CD_WIND = 1.2e-3;  // wind drag coefficient
const CD_B    = 3.0e-3;  // quadratic bed drag coefficient
const R_B     = 1e-4;    // residual linear friction (1/s)
const NU_H    = 5.0;     // horizontal eddy viscosity (m²/s)
const H_MIN   = 0.05;    // wet/dry threshold (m)
const V_MAX   = 20.0;    // velocity clip (m/s)

// ── state ────────────────────────────────────────────────────────────────────
let nx, ny, dx, dy;
let zb;
let eta, u, v;
let H;
let simTime = 0;
let dt = 0.5;
let stepsPerBatch = 5;

let forcing = {
  wind_speed: 0, wind_direction: 270,
  pressure_anomaly: 0,
  tide_amplitude: 0.4, tide_period: 12.42,
  // Boundary on which the harmonic η forcing is applied.
  // 'bottom' = j=ny-1 (canvas-down, where the harbor_shelf preset places the shelf)
  // 'top' | 'left' | 'right' = the other three edges; 'all' = legacy behaviour
  tide_boundary: 'bottom',
  // Duration of the harmonic burst:
  //   'continuous' → forcing runs forever
  //   'periods'    → runs for tide_duration_value full periods of T
  //   'minutes'    → runs for tide_duration_value minutes
  // After the burst ends, the harmonic component is clamped to 0 at the
  // boundary cell. Reflections are absorbed by the sponge if enabled below.
  tide_duration_mode:  'continuous',
  tide_duration_value: 1,
  // South-boundary sponge layer (Newtonian relaxation toward the prescribed
  // incoming plane wave). Transparent to the forced wave; absorbs anything
  // that deviates from it (e.g. reflections returning from the harbor).
  sponge_south:       true,
  sponge_south_width: 12,    // cells
  eta_perturbation: 0,
  ic_type: 'gaussian',   // 'gaussian' | 'boundary_S' | 'boundary_N' | 'boundary_W' | 'boundary_E' | 'none'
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

  // CFL-stable dt (gravity wave speed)
  let maxDepth = 0;
  for (let k = 0; k < nx * ny; k++)
    if (zb[k] < 0) maxDepth = Math.max(maxDepth, -zb[k]);
  const c = Math.sqrt(G * Math.max(maxDepth, 1));
  dt = 0.3 * Math.min(dx, dy) / (c * Math.SQRT2);

  // ~1 simulated second per render batch
  stepsPerBatch = Math.max(1, Math.ceil(1.0 / dt));

  allocate();
  applyInitialCondition();
  postResult();
}

function allocate() {
  eta = new Float32Array(nx * ny);
  u   = new Float32Array(nx * ny);
  v   = new Float32Array(nx * ny);
  H   = new Float32Array(nx * ny);
  simTime = 0;
}

function doReset() {
  allocate();
  applyInitialCondition();
  postResult();
}

function doRun() {
  if (running) return;
  running = true;
  scheduleLoop();
}

function doPause() {
  running = false;
  if (loopHandle) { clearTimeout(loopHandle); loopHandle = null; }
}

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
  const type = forcing.ic_type || 'gaussian';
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
    // Gaussian profile along a boundary edge, decaying into the domain
    const sigAlong  = Math.min(nx, ny) * 0.35;  // lateral spread
    const sigInward = Math.min(nx, ny) * 0.12;  // penetration depth
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        let dist, along;
        switch (type) {
          case 'boundary_S': dist = ny - 1 - j; along = i - nx / 2; break;
          case 'boundary_N': dist = j;          along = i - nx / 2; break;
          case 'boundary_W': dist = i;          along = j - ny / 2; break;
          case 'boundary_E': dist = nx - 1 - i; along = j - ny / 2; break;
          default: continue;
        }
        eta[k] = amp
          * Math.exp(-dist   * dist   / (sigInward * sigInward))
          * Math.exp(-along  * along  / (sigAlong  * sigAlong));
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

// ── one timestep ──────────────────────────────────────────────────────────────
function step() {
  // Harmonic boundary forcing — gated by the duration mode.
  const T_seconds = forcing.tide_period * 60; // tide_period in minutes
  let tideOn = true;
  if (forcing.tide_duration_mode === 'periods') {
    if (simTime >= forcing.tide_duration_value * T_seconds) tideOn = false;
  } else if (forcing.tide_duration_mode === 'minutes') {
    if (simTime >= forcing.tide_duration_value * 60)        tideOn = false;
  }
  const tideEta = tideOn
    ? forcing.tide_amplitude * Math.sin(2 * Math.PI * simTime / T_seconds)
    : 0;
  const etaIB   = -(forcing.pressure_anomaly * 100) / (RHO_W * G);

  // Wind stress components (oceanographic "from" → math direction)
  const windRad = (270 - forcing.wind_direction) * (Math.PI / 180);
  const wSpd    = forcing.wind_speed;
  const tauX    = RHO_AIR * CD_WIND * wSpd * wSpd * Math.cos(windRad);
  const tauY    = RHO_AIR * CD_WIND * wSpd * wSpd * Math.sin(windRad);

  // Cell-centre total depths
  for (let k = 0; k < nx * ny; k++)
    H[k] = Math.max(0, eta[k] - zb[k]);

  // ── Step 1: momentum (update u, v from old η) ─────────────────────────────
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;

      // u at east face
      if (i < nx - 1) {
        const kE = k + 1;
        // Wet/dry face: open the face when the higher water surface stands
        // above the higher bed (sill) by more than H_MIN. This lets water
        // spill from a wet cell into a drier/lower neighbour — so dried cells
        // can REWET and surges can overtop land — while still blocking flow
        // when both surfaces sit below the sill (no spurious water↔land
        // gradient at rest). Hf is the depth over the sill, used everywhere a
        // face depth is needed.
        const Hf = Math.max(eta[k], eta[kE]) - Math.max(zb[k], zb[kE]);
        if (Hf < H_MIN) {
          u[k] = 0;
        } else {
          const pgx  = -G * (eta[kE] - eta[k]) / dx;
          const wind = tauX / (RHO_W * Hf);
          let diff = 0;
          if (i > 0 && i < nx - 2)
            diff += NU_H * (u[k + 1] - 2 * u[k] + u[k - 1]) / (dx * dx);
          if (j > 0 && j < ny - 1)
            diff += NU_H * (u[k + nx] - 2 * u[k] + u[k - nx]) / (dy * dy);
          // Semi-implicit friction: unconditionally stable regardless of dt/H
          const r = CD_B * Math.abs(u[k]) / Hf + R_B;
          u[k] = (u[k] + dt * (pgx + wind + diff)) / (1 + dt * r);
          if (u[k] >  V_MAX) u[k] =  V_MAX;
          if (u[k] < -V_MAX) u[k] = -V_MAX;
        }
      } else {
        u[k] = 0; // east wall
      }

      // v at north face — same wet/dry sill treatment as the east face.
      if (j < ny - 1) {
        const kN = k + nx;
        const Hf = Math.max(eta[k], eta[kN]) - Math.max(zb[k], zb[kN]);
        if (Hf < H_MIN) {
          v[k] = 0;
        } else {
          const pgy  = -G * (eta[kN] - eta[k]) / dy;
          const wind = tauY / (RHO_W * Hf);
          let diff = 0;
          if (i > 0 && i < nx - 1)
            diff += NU_H * (v[k + 1] - 2 * v[k] + v[k - 1]) / (dx * dx);
          if (j > 0 && j < ny - 2)
            diff += NU_H * (v[k + nx] - 2 * v[k] + v[k - nx]) / (dy * dy);
          const r = CD_B * Math.abs(v[k]) / Hf + R_B;
          v[k] = (v[k] + dt * (pgy + wind + diff)) / (1 + dt * r);
          if (v[k] >  V_MAX) v[k] =  V_MAX;
          if (v[k] < -V_MAX) v[k] = -V_MAX;
        }
      } else {
        v[k] = 0; // north wall
      }
    }
  }

  // West/south wall: allow only outflow
  for (let j = 0; j < ny; j++) u[j * nx] = Math.max(0, u[j * nx]);
  for (let i = 0; i < nx; i++) v[i]      = Math.max(0, v[i]);

  // ── Step 2: continuity (update η from new u, v) ───────────────────────────
  for (let j = 1; j < ny - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      const HuE = 0.5 * (H[k] + H[k + 1])  * u[k];
      const HuW = 0.5 * (H[k] + H[k - 1])  * u[k - 1];
      const HvN = 0.5 * (H[k] + H[k + nx]) * v[k];
      const HvS = 0.5 * (H[k] + H[k - nx]) * v[k - nx];
      eta[k] -= dt * ((HuE - HuW) / dx + (HvN - HvS) / dy);
      if (eta[k] < zb[k]) eta[k] = zb[k]; // wetting/drying floor
    }
  }

  // ── South-boundary sponge: damp deviations from the prescribed plane wave ──
  // For a wave forced at j=ny-1 with η = A·sin(ωt) on a flat shelf of depth
  // h_shelf (sampled from the bathymetry at the south boundary), the incoming
  // plane wave at row j is η_p(j,t) = A·sin(ω·(t − τ(j))) where
  // τ(j) = (ny-1-j)·dy / c_shelf and the associated north–south velocity is
  // v_p(j,t) = −η_p · √(g/h_shelf). The sponge relaxes (η, v, u) toward
  // (η_p, v_p, 0) with a quadratic profile peaking at the boundary side.
  // When the forcing burst is off, the target is just rest (η_p=v_p=0).
  if (forcing.sponge_south) {
    const W = Math.min(forcing.sponge_south_width || 12, ny - 2);
    const MU_MAX = 0.05;          // 1/s — moderate damping
    const iC = Math.floor(nx / 2);
    const h_loc = Math.max(1, -zb[(ny - 1) * nx + iC]);
    const c_loc = Math.sqrt(G * h_loc);
    const omega = 2 * Math.PI / T_seconds;
    const vFactor = Math.sqrt(G / h_loc);
    for (let dj = 1; dj < W; dj++) {
      const j  = ny - 1 - dj;
      const tt = 1 - dj / W;                  // 1 near boundary, ~0 at inner edge
      const mu = MU_MAX * tt * tt;
      const sigma = 1 - dt * mu;
      if (sigma <= 0) continue;
      const tau   = dj * dy / c_loc;
      const wave  = tideOn ? forcing.tide_amplitude * Math.sin(omega * (simTime - tau)) : 0;
      const eta_p = wave;
      const v_p   = -wave * vFactor;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        eta[k] = eta_p + (eta[k] - eta_p) * sigma;
        v[k]   = v_p   + (v[k]   - v_p)   * sigma;
        u[k]  *= sigma;                       // alongshore — relax toward 0
      }
    }
  }

  // ── Open boundary: tidal η on wet edge cells of the selected side ──────────
  // Default 'bottom' targets the meteotsunami scenario: the wave enters from the
  // shelf (j=ny-1) and propagates north into the harbor mouth.
  const bndEta = tideEta + etaIB;
  const side = forcing.tide_boundary || 'bottom';
  if (side === 'top' || side === 'all') {
    for (let i = 0; i < nx; i++)
      if (zb[i] < 0) eta[i] = bndEta;
  }
  if (side === 'bottom' || side === 'all') {
    const j = ny - 1;
    for (let i = 0; i < nx; i++)
      if (zb[j*nx + i] < 0) eta[j*nx + i] = bndEta;
  }
  if (side === 'left' || side === 'all') {
    for (let j = 1; j < ny - 1; j++)
      if (zb[j*nx] < 0) eta[j*nx] = bndEta;
  }
  if (side === 'right' || side === 'all') {
    for (let j = 1; j < ny - 1; j++)
      if (zb[j*nx + nx-1] < 0) eta[j*nx + nx-1] = bndEta;
  }

  simTime += dt;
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
