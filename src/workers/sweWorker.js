// Shallow-water solver (2D, depth-averaged) for Bay Sandbox. Runs in a Web Worker.
// Single file, no imports: the test harness evaluates this text as a function body.
//
// ═══════════════════════════════════════════════════════════════════════════════
// 1. WHAT IS SOLVED
// ═══════════════════════════════════════════════════════════════════════════════
//   ∂u/∂t = −g ∂(η − η̄)/∂x + τx/(ρ H) − r u + ν ∇²u
//   ∂v/∂t = −g ∂(η − η̄)/∂y + τy/(ρ H) − r v + ν ∇²v
//   ∂η/∂t = −∂(H u)/∂x − ∂(H v)/∂y            H = η − zb (total depth)
//   r = (Cd·|U| + r0)/H + rb                    η̄ = −p'/(ρ g) (equilibrium level of
//                                               the atmospheric pressure anomaly)
// What is and is not linear:
//   · NO momentum advection (u·∇u). The only non-linearities are H = h + η in the
//     continuity fluxes and the quadratic bottom friction. So: correct long-wave
//     speed, shoaling, refraction, resonance and (weakly) amplitude dispersion, but no
//     jets or eddies at harbour mouths and no advective tidal asymmetry. Defensible
//     while Fr = |U|/√(gH) ≪ 1, which holds for seiches/meteotsunamis except in the
//     thin wet/dry fringe (where a Froude cap acts; see `diag` in the tick message).
//   · NO Coriolis. With h = 50 m and f = 9.3e-5 s⁻¹ (39.5° N) the Rossby radius is
//     √(gh)/f ≈ 240 km and the inertial period 18.8 h: domains of tens of km and
//     periods of minutes do not feel it. It WOULD matter for tides in domains ≳ 100 km
//     (Kelvin waves, amphidromes): not representable here.
//   · Hydrostatic, non-dispersive (long waves only: wavelength ≫ depth).
//
// Grid: Arakawa C, row-major arrays of nx·ny, index k = j·nx + i.
//   i = 0 is WEST, i grows eastward (x = i·dx);  j = 0 is NORTH, j grows SOUTHWARD (y = j·dy).
//   η[k]  surface elevation at the cell centre (m, positive up, 0 = mean sea level)
//   u[k]  velocity at the EAST face of cell k (between i and i+1), m/s, positive EASTWARD
//   v[k]  velocity at the SOUTH face of cell k (between j and j+1), m/s, positive SOUTHWARD
//   zb[k] bed elevation (m), negative below mean sea level; ≥ LAND_WALL (2 m) never wets
//   The outer ring of cells (i = 0, nx−1; j = 0, ny−1) is a ghost ring: continuity is
//   integrated on 1…nx−2 × 1…ny−2 and the boundary condition lives on the faces
//   between the ring and the interior. Physical lengths between walls are therefore
//   (nx−2)·dx and (ny−2)·dy. dx and dy are used as given (floats, may differ).
//
// Time scheme (order as executed in step()):
//   0. copy u,v → uOld,vOld; face depths; moving-pressure field η̄(t)
//   1. momentum: u,v ← old η (pressure gradient), wind, friction (implicit), viscosity
//      evaluated on uOld/vOld (NOT on half-updated values)
//   2. boundary faces: walls (zero normal face), Flather on open/sponge/forced edges
//   3. continuity: η ← new u,v (forward–backward ⇒ second order in the wave period,
//      measured: order 2.00), positivity clamp η ≥ zb
//   4. ghost ring η, sponge relaxation
//   5. t += dt; probes and accumulated maps
//   Time step (fixed at init): dt = min( cfl/(c·√(1/dx²+1/dy²)), dnum/(ν·(1/dx²+1/dy²)) )
//   with c = √(g·hmax), cfl = 0.5 and dnum = 0.3 (for dx = dy this is
//   min(0.5·dx/(c√2), 0.15·dx²/ν)). The second term protects very small cells.
//   cfl = 0.7 is stable for small-amplitude cases but gave NaN in two extreme wet/dry
//   cases (2 m wave on a beach; −3 m hole over 2 m of water), hence 0.5 (was 0.3).
//   Lateral viscosity: free-slip at land (a blocked lateral neighbour contributes no
//   shear), ν = 'auto' = min(5, 0.01·min(dx,dy)·√(g·hmax)) m²/s unless a number is given.
//
// ═══════════════════════════════════════════════════════════════════════════════
// 2. DIRECTION AND SIGN CONVENTIONS (read this before wiring a control)
// ═══════════════════════════════════════════════════════════════════════════════
//   wind_direction   METEOROLOGICAL: compass bearing the wind comes FROM, degrees
//                    clockwise from North. 0 = from the N (blows southward, piles
//                    water against the SOUTH coast), 270 = from the W (blows eastward).
//                    Same convention as WindArrow.jsx and the "(from)" label.
//   wave_angle       compass bearing the wave travels TOWARD (0 = northward, 90 =
//                    eastward, 180 = southward, 270 = westward). A wave with bearing
//                    329° enters through the SOUTH and EAST edges.
//   pmove_heading    compass bearing the pressure disturbance travels TOWARD (as
//                    wave_angle, NOT as wind_direction).
//   pressure_anomaly, pmove_amplitude   hPa, signed. Negative = low pressure = sea
//                    level RISES: η̄ = −100·Δp/(ρ g) ≈ −0.995 cm per hPa.
//
// ═══════════════════════════════════════════════════════════════════════════════
// 3. BOUNDARIES (forcing.bnd_south | bnd_north | bnd_west | bnd_east)
// ═══════════════════════════════════════════════════════════════════════════════
//   'wall'    no normal flow; ghost η copies the interior.
//   'open'    radiation (Flather/characteristic): u_n = √(g/H)·(η − η_ext), with
//             η_ext = η̄ (the inverted-barometer level; 0 without pressure). It lets
//             waves out AND pulls the mean level back to η_ext (a pure Sommerfeld/Mur
//             condition on η has no reference level and let the basin drift).
//   'sponge'  the same radiation face plus a relaxation layer `sponge_width` cells
//             wide whose strength is set by the wave transit time (μmax = 1·c/(W·Δn)),
//             so absorption does not depend on Δx. Useful for oblique outgoing waves.
//   'forced'  injects the incident plane wave where it ENTERS the domain:
//               η_inc(x,y,t) = A·f(τ),  τ = t − k̂·(x − x0)/c_ref,  f(τ<0) = 0
//               u_n = u_n,inc + s·√(g/H)·(η − η_inc)         (Flather; s = outward sign)
//               u_n,inc = √(g/H)·η_inc·(k̂·n)
//             k̂ = travel direction (wave_angle), x0 = the upwind corner of the domain
//             (the first point the front touches), so every forced edge carries the
//             SAME wave with its phase delay, nothing arrives before the front does,
//             and the reflected wave leaves through the same edge. A 'forced' edge
//             through which the wave LEAVES (or runs parallel) behaves as 'open'.
//             c_ref = √(g·h_ref), h_ref = mean depth of the wet cells of the edges
//             through which the wave enters (or forcing.wave_ref_depth if > 0): one
//             number, because a plane wave needs one phase speed; with variable depth
//             along the edge the wave then refracts inside the domain, as it must.
//             The face velocity uses the LOCAL √(g/H), so the injected elevation
//             amplitude is A in every cell whatever its depth.
//             A uniform pressure_anomaly enters here too (η_ext includes η̄).
//   Corner between two forced edges: each edge applies its own face condition with the
//   same η_inc; the corner ghost cell just takes η_inc. No special treatment needed.
//
// ═══════════════════════════════════════════════════════════════════════════════
// 4. MESSAGES IN  (worker.postMessage({ type, ... }))
// ═══════════════════════════════════════════════════════════════════════════════
//   init       { bathy: ArrayBuffer(Float32, nx·ny), nx, ny, dx, dy [m],
//                forcing?: {...}, options?: {...}, gen?: number }
//              Stops any running loop, allocates, applies the initial condition,
//              answers with 'ready' and one 'tick'.
//   run        start/continue the loop.            pause   stop it.
//   reset      { forcing?, gen? } stop the loop (it does NOT keep running), t = 0,
//              fields, probes' data and maps cleared, initial condition re-applied.
//   step       { n? } advance n steps (default one batch) while paused, then 'tick'.
//   frame      post a 'tick' with the current state now (no stepping).
//   setForcing { forcing: {...} } merge runtime parameters (table in §6).
//   setSpeed   { mode: 'batch' | 'factor' | 'max', factor? }
//              'batch' (default, the historical behaviour): one batch of
//                 ≈ tick_interval simulated seconds per timer turn, one tick per batch.
//              'factor': simulated seconds per real second = factor (1 = real time);
//                 if the machine cannot keep up it runs as fast as it can.
//              'max': as fast as possible (12 ms of stepping per timer turn).
//              In 'factor' and 'max' ticks are posted at most every 30 ms.
//   setProbes  { probes: [{ id, i, j }], interval?: seconds }
//              Replaces the probe list. A probe whose id, i and j are unchanged keeps
//              its record; new ones start at the next sample (`start` in the chunk).
//              Can be sent before init (it is applied by the next init) or before run.
//              `interval` is only honoured while t = 0 (sampling must stay regular);
//              later it is ignored.
//   getSeries  { requestId? } → 'series' with the complete record of every probe.
//   setAnalysis{ maps?: boolean, arrival_threshold?: m,
//                modal?: { periods: [seconds], t1?: s, t2?: s, every?: steps } | null }
//              maps (default true): running max/min of η and arrival time.
//              modal: accumulate a harmonic fit η ≈ mean + a·cos ωt + b·sin ωt over the
//              window [t1, t2] (defaults 0, ∞) for each period (≤ 32).
//   getMaps    { requestId? } → 'maps'.
//   dispose    stop and drop all state (domain change). Later messages except 'init'
//              are ignored. Answers 'disposed'.
//
// ═══════════════════════════════════════════════════════════════════════════════
// 5. MESSAGES OUT
// ═══════════════════════════════════════════════════════════════════════════════
//   tick     { eta, u, v: ArrayBuffer (Float32 copies, transferred), simTime [s], dt [s],
//              gen, step, diag: { capCount, clampCount }   (Froude-cap and positivity-
//              clamp hits since the previous tick: > 0 means the wet/dry limiters act),
//              probes?: <chunk> }                           (only if there are probes)
//   <chunk>  { epoch, t0, dt, from, n, signal: Float32Array, probes: [{ id, i, j,
//              start, from, eta, u, v: Float32Array }] }
//              Samples `from … from+n−1` of the global sample grid; sample m is at
//              t = t0 + m·dt. Chunks are contiguous: appending them reproduces
//              'series' exactly. If `epoch` differs from the one you hold, discard
//              what you have: the record was restarted (init/reset/setProbes at t = 0)
//              or decimated, and this chunk starts again at from = 0.
//              History and decimation: every sample is kept until the record reaches
//              2¹⁷ = 131 072 samples (36 h at 1 s). Then every other sample is dropped
//              (the even ones are kept, no averaging, so sample times stay exact), dt
//              doubles, epoch is bumped and the next chunk resends the whole record.
//              Nothing is ever lost between ticks, however slowly they are consumed.
//              u, v are cell-centre values (average of the two faces), m/s.
//              signal = incident wave η_inc at the reference corner x0 (0 if no wave).
//   series   { requestId, gen, epoch, t0, dt, n, signal, wave: { px, py, c, s0 },
//              probes: [{ id, i, j, start, eta, u, v }] }   probe sample q ↔ global
//              sample start+q. η_inc at cell (i,j) is signal delayed by
//              (px·i·dx + py·j·dy − s0)/c seconds.
//   maps     { requestId, gen, simTime, etaMax, etaMin, tArrival: Float32Array(nx·ny)
//              (NaN where never wet / not arrived), arrival_threshold,
//              modal: [{ period, n, t1, t2, amp, phase, mean: Float32Array }] }
//              η ≈ mean + amp·cos(2πt/period − phase), phase in radians (−π, π].
//   ready    { gen, nx, ny, dx, dy, dt, nu, cfl, stepsPerBatch, probeDt, info }
//   info     { gen, info: { cRef, hRef, entering: {south,north,west,east: bool},
//              ibTarget [m], pmove: { on, etaBar [m], froude } , wavelength [m] } }
//              sent after init and after every setForcing.
//   unstable { gen }   NaN/Inf detected; the loop stops.
//   error    { gen, message }   e.g. invalid grid (dx ≤ 0).
//   disposed { gen }
//   `gen` echoes the number given in the last init/reset (or a counter): the main
//   thread can drop ticks of a previous domain.
//
// ═══════════════════════════════════════════════════════════════════════════════
// 6. PARAMETERS
// ═══════════════════════════════════════════════════════════════════════════════
//   options (init only, they fix dt and sampling):
//     cfl            0.5       fraction of the wave stability limit (≤ 0.95)
//     viscosity      'auto'    lateral eddy viscosity ν (m²/s) or 'auto' (see §1)
//     tick_interval  1         simulated seconds per batch in 'batch' mode
//     probe_interval = batch   seconds between probe samples (rounded to whole steps)
//   forcing (init, reset or setForcing; all optional):
//     wind_speed 0 m/s · wind_direction 270° (FROM)
//     pressure_anomaly 0 hPa   uniform anomaly; acts through open/sponge/forced edges
//                              (ramped with a 3-min time constant). In a basin closed
//                              by four walls it does nothing — that is the physics.
//     wave_amplitude 0.4 m · wave_period 10 min · wave_angle 0° (TOWARD)
//     wave_shape 'sine' | 'broadband' | 'chirp'
//       broadband: sum of equal-amplitude sines with seeded random phases, periods
//         between bb_period_min and bb_period_max, rms = wave_amplitude/√2 (the rms
//         of the sine). Line spacing 1/bb_repeat, so it repeats after bb_repeat.
//       chirp: wave_amplitude·sin(φ(τ)), period sweeping logarithmically from
//         bb_period_max to bb_period_min over bb_repeat, then repeating.
//     bb_period_min 1 min · bb_period_max 30 min · bb_seed 1 · bb_repeat 0 (auto =
//       8·bb_period_max) min
//     wave_ramp_periods 0      smooth start over this many periods (sine only)
//     wave_ref_depth 0 m       0 = automatic h_ref (see §3)
//     tide_duration_mode 'continuous' | 'periods' | 'minutes', tide_duration_value 1
//       length of the wave train, measured along the wave (in τ), so the train is
//       the same on every edge.
//     bnd_south 'forced' · bnd_north/west/east 'wall' · sponge_width 12 cells
//       (sponge_width only acts on 'sponge' edges; 'forced' edges no longer have a
//       relaxation layer, so it does nothing there)
//     friction_cd 3e-3 (quadratic, with the full speed modulus)
//     friction_r0 5e-4 m/s (linear, divided by depth: r0/H; equals the old 1e-4 s⁻¹
//       at H = 5 m, weaker in deep water, stronger in shallow water)
//     friction_rb 0 s⁻¹ (depth-independent linear friction; the old model was 1e-4)
//     pmove_amplitude 0 hPa (0 = off) · pmove_speed 0 m/s · pmove_heading 90° (TOWARD)
//     pmove_width 5000 m       gaussian: p' = Δp·exp(−(s/w)²); front: p' = Δp·½(1 −
//                              tanh(s/w)) (Δp behind the front, 0 ahead), s = distance
//                              ahead of the centre along the heading
//     pmove_shape 'gaussian' | 'front'
//     pmove_cross_width 0 m    0 = infinite band; > 0: gaussian of that half-width
//                              across the track (track through the domain centre)
//     pmove_start null         initial along-track position of the centre relative to
//                              the domain centre (m); null = 3 widths before the
//                              upwind corner (the disturbance starts outside).
//                              The centre is at start + speed·t counted from t = 0:
//                              switching it on in mid-run places it where it would
//                              already be. Set the parameters, then reset.
//     ic_type 'none' | 'gaussian' | 'boundary_S|N|W|E', eta_perturbation 0 m
//       (initial condition; only read at init/reset; never placed on land)

const G       = 9.81;
const RHO_W   = 1025;
const RHO_AIR = 1.25;
const CD_WIND = 1.2e-3;
const NU_MAX  = 5.0;   // cap of the automatic viscosity (m²/s)
const NU_COEF = 0.01;  // ν_auto = NU_COEF·min(dx,dy)·√(g·hmax)
const H_MIN   = 0.05;
const V_MAX   = 20.0;
const FR_MAX  = 1.5;   // max Froude number for the face-velocity cap (wet/dry fronts)
const LAND_WALL = 2.0; // bed elevation (m) above which a cell is permanent solid
                       // land (never wets). Caps inundation to the real coastal
                       // band (−0.5…+2 m) and stops a sub-metre surge from
                       // spuriously "flooding" high ground and rendering as a wall.
const CFL_DEFAULT = 0.5;     // fraction of the wave stability limit (see §1)
const IB_TAU     = 180;      // s, time constant of the uniform-pressure ramp
const SPONGE_K   = 1;        // sponge strength in transit times: μmax = K·c/(W·Δn)
const PROBE_CAP  = 1 << 17;  // samples per probe before ×2 decimation
const LOOP_BUDGET_MS = 12;   // stepping time per timer turn in 'factor'/'max' modes
const TICK_MIN_MS    = 30;   // minimum real time between ticks in those modes
const SIDES = ['south', 'north', 'west', 'east'];

// ── state ─────────────────────────────────────────────────────────────────────
let nx = 0, ny = 0, dx = 1, dy = 1;
let zb = null;
let eta, u, v, H, uOld, vOld, Hu, Hv;
let simTime = 0;
let stepCount = 0;
let dt = 0.5;
let nuH = 0;
let cflUsed = 0.5;
let maxDepth = 1;
let stepsPerBatch = 5;
let gen = 0;
let disposed = true;

// ── lightweight diagnostics (counters only; never feed back into the physics) ──
// _diag is reset at the start of each step(); a headless harness reads it through
// getDiagnostics(). clampMass = depth deficit (m) the η≥zb clamp injects this step;
// spongeMass = net η change (m) the sponge relaxation applies this step (both summed
// over cells; × dx·dy gives volume). _tot accumulates the counts between ticks.
let _diag = { clampCount: 0, capCount: 0, clampMass: 0, spongeMass: 0 };
let _tot  = { clampCount: 0, capCount: 0 };
function getDiagnostics() { return _diag; }

// Test-only state-injection hook (the app never calls it). Lets a headless harness
// seed a clean (η,u,v) state, e.g. a one-way plane-wave packet.
function setFields(e, uu, vv) { if (e) eta.set(e); if (uu) u.set(uu); if (vv) v.set(vv); }

const FORCING_DEFAULTS = {
  wind_speed: 0, wind_direction: 270,
  pressure_anomaly: 0,
  wave_amplitude: 0.4,  // m
  wave_period:    10,   // minutes
  wave_angle:     0,    // compass bearing of wave TRAVEL (deg from North, clockwise)
  wave_shape: 'sine',
  bb_period_min: 1, bb_period_max: 30, bb_seed: 1, bb_repeat: 0,
  wave_ramp_periods: 0,
  wave_ref_depth: 0,
  tide_duration_mode:  'continuous', // 'continuous' | 'periods' | 'minutes'
  tide_duration_value: 1,
  bnd_south: 'forced', bnd_north: 'wall', bnd_west: 'wall', bnd_east: 'wall',
  sponge_width: 12,
  friction_cd: 3.0e-3, friction_r0: 5.0e-4, friction_rb: 0,
  pmove_amplitude: 0, pmove_speed: 0, pmove_heading: 90, pmove_width: 5000,
  pmove_shape: 'gaussian', pmove_cross_width: 0, pmove_start: null,
  eta_perturbation: 0, ic_type: 'none',
};
let forcing = { ...FORCING_DEFAULTS };

// Quantities derived from `forcing` (recomputed by refreshDerived, not every step).
let wv = { on: false, px: 0, py: -1, c: 10, hRef: 10, s0: 0, A: 0, omega: 0, T: 600,
           dur: Infinity, ramp: 0, shape: 'sine', table: null, tabDt: 1, tabN: 0 };
let bnd = { south: 0, north: 0, west: 0, east: 0 };   // 0 wall, 1 open, 2 sponge, 3 forced (entering)
let spongeC = { south: 10, north: 10, west: 10, east: 10 };
let tauX = 0, tauY = 0;        // wind stress (N/m²), x eastward, y SOUTHWARD
let ibTarget = 0, ibNow = 0;   // uniform inverted-barometer level (m): target and ramped
let pm = { on: false, a: 0, U: 0, px: 1, py: 0, w: 5000, front: false, sc0: 0,
           table: null, tabInv: 1, tabHalf: 1, key: '' };
let etaBarM = null;   // moving-pressure equilibrium level per cell (m); zeros when off
let pmS = null;       // along-track coordinate per cell (m, relative to domain centre)
let pmCross = null;   // cross-track factor per cell (or null)
let tableKey = '';

let running = false;
let loopHandle = null;
let dirty = false;             // state advanced since the last tick was posted
let speed = { mode: 'batch', factor: 1 };
let wallAnchor = 0, simAnchor = 0, lastPost = 0;

// ── probes ────────────────────────────────────────────────────────────────────
let probes = [];        // { id, i, j, k, start, cap, eta, u, v }
let pN = 0;             // global number of samples taken
let pEvery = 1;         // steps between samples
let pEpoch = 0;         // bumped by each decimation
let pSent = 0;          // global samples already delivered in tick chunks
let pSig = new Float32Array(1024);
let pendingProbes = null;   // probe list received before init

// ── accumulated maps ──────────────────────────────────────────────────────────
let mapsOn = true;
let arrThr = 0.01;
let etaMax = null, etaMin = null, tArr = null;
let modal = null;   // { periods, t1, t2, every, n, om[], Sc[],Ss[],Scc[],Sss[],Scs[], sumE, sumC[], sumS[] }
let modalSpec = null;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// ── message handler ───────────────────────────────────────────────────────────
self.onmessage = ({ data }) => {
  if (disposed && data.type !== 'init' && data.type !== 'setProbes' &&
      data.type !== 'setAnalysis' && data.type !== 'setSpeed' && data.type !== 'setForcing') return;
  switch (data.type) {
    case 'init':        doInit(data);    break;
    case 'run':         doRun();         break;
    case 'pause':       doPause();       break;
    case 'reset':       doReset(data);   break;
    case 'step':        doStep(data);    break;
    case 'frame':       postResult();    break;
    case 'setForcing':
      forcing = { ...forcing, ...data.forcing };
      if (!disposed) { refreshDerived(); postInfo(); }
      break;
    case 'setSpeed':    setSpeed(data);  break;
    case 'setProbes':   setProbes(data); break;
    case 'getSeries':   postSeries(data); break;
    case 'setAnalysis': setAnalysis(data); break;
    case 'getMaps':     postMaps(data);  break;
    case 'dispose':     doDispose();     break;
  }
};

// ── init / reset / dispose ────────────────────────────────────────────────────
function doInit(data) {
  doPauseSilently();
  gen = (typeof data.gen === 'number') ? data.gen : gen + 1;
  const ok = data.nx >= 3 && data.ny >= 3 && data.dx > 0 && data.dy > 0 &&
             isFinite(data.dx) && isFinite(data.dy) && data.bathy;
  if (!ok) {
    disposed = true;
    self.postMessage({ type: 'error', gen, message: 'init: invalid grid (need nx,ny ≥ 3 and dx,dy > 0)' });
    return;
  }
  nx = data.nx;  ny = data.ny;
  dx = data.dx;  dy = data.dy;
  zb = new Float32Array(data.bathy);
  forcing = { ...forcing, ...data.forcing };
  const opt = data.options || {};

  maxDepth = 0;
  for (let k = 0; k < nx * ny; k++)
    if (zb[k] < 0) maxDepth = Math.max(maxDepth, -zb[k]);
  maxDepth = Math.max(maxDepth, 1);
  const c = Math.sqrt(G * maxDepth);
  const inv2 = 1 / (dx * dx) + 1 / (dy * dy);
  nuH = (typeof opt.viscosity === 'number' && opt.viscosity >= 0)
    ? opt.viscosity
    : Math.min(NU_MAX, NU_COEF * Math.min(dx, dy) * c);
  cflUsed = (opt.cfl > 0 && opt.cfl <= 0.95) ? opt.cfl : CFL_DEFAULT;
  const dtWave = cflUsed / (c * Math.sqrt(inv2));
  const dtDiff = nuH > 0 ? 0.3 / (nuH * inv2) : Infinity;
  dt = Math.min(dtWave, dtDiff);
  const tickInt = opt.tick_interval > 0 ? opt.tick_interval : 1.0;
  stepsPerBatch = Math.max(1, Math.ceil(tickInt / dt));
  pEvery = opt.probe_interval > 0 ? Math.max(1, Math.round(opt.probe_interval / dt)) : stepsPerBatch;

  disposed = false;
  if (pendingProbes) {
    // list received while there was no domain: build it now; resetState() samples t = 0
    probes = [];
    applyProbeList(pendingProbes);
    if (pendingProbes.interval > 0) pEvery = Math.max(1, Math.round(pendingProbes.interval / dt));
    pendingProbes = null;
  } else {
    probes = probes.filter(p => p.i < nx && p.j < ny).map(p => ({ ...p, k: p.j * nx + p.i }));
  }
  resetState();
  self.postMessage({
    type: 'ready', gen, nx, ny, dx, dy, dt, nu: nuH, cfl: cflUsed,
    stepsPerBatch, probeDt: pEvery * dt, info: derivedInfo(),
  });
  postResult();
}

function resetState() {
  const n = nx * ny;
  eta  = new Float32Array(n);
  u    = new Float32Array(n);
  v    = new Float32Array(n);
  H    = new Float32Array(n);
  uOld = new Float32Array(n);
  vOld = new Float32Array(n);
  Hu   = new Float32Array(n);
  Hv   = new Float32Array(n);
  etaBarM = new Float32Array(n);
  pmS = null; pmCross = null; pm.key = '';
  // Dry land starts with η = bed (no water), so the positivity clamp has nothing to do.
  for (let k = 0; k < n; k++) if (zb[k] > 0) eta[k] = zb[k];
  simTime = 0; stepCount = 0; ibNow = 0;
  _tot.clampCount = 0; _tot.capCount = 0;
  refreshDerived();
  applyInitialCondition();
  // probes: keep the list, clear the data
  pN = 0; pEpoch++; pSent = 0;
  for (const p of probes) { p.start = 0; }
  etaMax = new Float32Array(n).fill(NaN);
  etaMin = new Float32Array(n).fill(NaN);
  tArr   = new Float32Array(n).fill(NaN);
  buildModal();
  sampleProbes();
  simAnchor = 0; wallAnchor = now();
}

function doReset(data) {
  doPauseSilently();
  if (data && typeof data.gen === 'number') gen = data.gen;
  if (data && data.forcing) forcing = { ...forcing, ...data.forcing };
  resetState();
  postInfo();
  postResult();
}

function doDispose() {
  doPauseSilently();
  disposed = true;
  zb = eta = u = v = H = uOld = vOld = Hu = Hv = etaBarM = pmS = pmCross = null;
  etaMax = etaMin = tArr = null; modal = null;
  nx = ny = 0;
  self.postMessage({ type: 'disposed', gen });
}

function doRun() {
  if (running) return;
  running = true;
  simAnchor = simTime; wallAnchor = now();
  scheduleLoop();
}
function doPauseSilently() {
  running = false;
  if (loopHandle) { clearTimeout(loopHandle); loopHandle = null; }
}
function doPause() {
  doPauseSilently();
  if (dirty && !disposed && checkStability()) postResult();   // publish the final state
}
function doStep(data) {
  if (running) return;
  const n = (data && data.n > 0) ? Math.floor(data.n) : stepsPerBatch;
  for (let s = 0; s < n; s++) step();
  if (checkStability()) postResult();
}
function setSpeed(data) {
  const mode = (data.mode === 'factor' || data.mode === 'max') ? data.mode : 'batch';
  speed = { mode, factor: data.factor > 0 ? data.factor : 1 };
  simAnchor = simTime; wallAnchor = now();
}

function scheduleLoop() {
  loopHandle = setTimeout(loopBody, 0);
}
function loopBody() {
  if (!running) return;
  if (speed.mode === 'batch') {
    for (let s = 0; s < stepsPerBatch; s++) step();
    if (checkStability()) postResult();
  } else {
    const t0 = now();
    let target = Infinity;
    if (speed.mode === 'factor') {
      target = simAnchor + speed.factor * (t0 - wallAnchor) / 1000;
      // Cannot keep up (more than one budget behind): slide the anchor instead of
      // accumulating a debt that would later be paid as a burst.
      // (never below 1.5·dt: with a coarse grid dt can exceed factor·0.25 s and the clamped
      // target would stay short of one step for ever — the loop never advanced)
      const maxLag = Math.max(speed.factor * 0.25, 1.5 * dt);
      if (target - simTime > maxLag) { simAnchor = simTime + maxLag; wallAnchor = t0; target = simAnchor; }
    }
    let n = 0;
    while (simTime + dt <= target || target === Infinity) {
      step(); n++;
      if ((n & 3) === 0 && now() - t0 > LOOP_BUDGET_MS) break;
    }
    if (n > 0 && now() - lastPost >= TICK_MIN_MS) {
      if (!checkStability()) return;
      postResult();
    }
  }
  scheduleLoop();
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
        if (zb[k] >= 0) continue;                    // never put water on land
        eta[k] = amp * Math.exp(-((i - cx) ** 2 + (j - cy) ** 2) / sig2);
      }
  } else {
    const sigAlong  = Math.min(nx, ny) * 0.35;
    const sigInward = Math.min(nx, ny) * 0.12;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (zb[k] >= 0) continue;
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
      self.postMessage({ type: 'unstable', gen });
      doPauseSilently();
      return false;
    }
  }
  return true;
}

// ── derived forcing quantities ────────────────────────────────────────────────
// Wave travel direction as a unit vector in solver axes (x east, y SOUTH).
// bearingDeg = compass bearing of travel, clockwise from North.
function propagationVector(bearingDeg) {
  const b = bearingDeg * Math.PI / 180;
  return { px: Math.sin(b), py: -Math.cos(b) };
}

// Component of a travel vector along a boundary's INWARD normal.
// >0 ⇒ it enters through this edge; ≤0 ⇒ it leaves (or runs parallel).
function inwardNormalComp(side, px, py) {
  switch (side) {
    case 'south': return -py; // inward normal points north (−y)
    case 'north': return  py;
    case 'west':  return  px;
    case 'east':  return -px;
  }
  return 0;
}

// Sum and count of wet depths along a boundary ghost row/column.
function boundaryDepthSum(side) {
  let sum = 0, cnt = 0;
  if (side === 'south') {
    for (let i = 0; i < nx; i++) { const h = -zb[(ny-1)*nx+i]; if (h > 0) { sum += h; cnt++; } }
  } else if (side === 'north') {
    for (let i = 0; i < nx; i++) { const h = -zb[i];           if (h > 0) { sum += h; cnt++; } }
  } else if (side === 'west') {
    for (let j = 0; j < ny; j++) { const h = -zb[j*nx];        if (h > 0) { sum += h; cnt++; } }
  } else {
    for (let j = 0; j < ny; j++) { const h = -zb[j*nx+nx-1];   if (h > 0) { sum += h; cnt++; } }
  }
  return { sum, cnt };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tabulated unit signal for 'broadband' and 'chirp' (periodic, linear interpolation).
function buildSignalTable() {
  const shape = forcing.wave_shape;
  const Tmin = Math.max(1e-3, Math.min(forcing.bb_period_min, forcing.bb_period_max)) * 60;
  const Tmax = Math.max(forcing.bb_period_min, forcing.bb_period_max) * 60;
  const P = (forcing.bb_repeat > 0 ? forcing.bb_repeat * 60 : 8 * Tmax);
  const key = [shape, Tmin, Tmax, P, forcing.bb_seed].join('|');
  if (key === tableKey && wv.table) return;
  tableKey = key;
  const n = Math.min(400000, Math.max(64, Math.ceil(P / (Tmin / 40))));
  const tab = new Float32Array(n + 1);
  const tabDt = P / n;
  if (shape === 'chirp') {
    // log sweep of the period from Tmax to Tmin: f(t) = f0·(f1/f0)^(t/P)
    const f0 = 1 / Tmax, f1 = 1 / Tmin, L = Math.log(f1 / f0);
    for (let m = 0; m <= n; m++) {
      const t = m * tabDt;
      const ph = L > 1e-12 ? 2 * Math.PI * f0 * P * (Math.exp(L * t / P) - 1) / L : 2 * Math.PI * f0 * t;
      tab[m] = Math.sin(ph);
    }
    tab[n] = tab[0];
  } else {
    const rnd = mulberry32(forcing.bb_seed | 0);
    let k0 = Math.max(1, Math.ceil(P / Tmax - 1e-9)), k1 = Math.max(k0, Math.floor(P / Tmin + 1e-9));
    const stride = Math.max(1, Math.ceil((k1 - k0 + 1) / 2000));
    const acc = new Float64Array(n);
    let lines = 0;
    for (let k = k0; k <= k1; k += stride) {
      const ph = 2 * Math.PI * rnd(), w = 2 * Math.PI * k / n;
      for (let m = 0; m < n; m++) acc[m] += Math.sin(w * m + ph);
      lines++;
    }
    // rms of the sum of `lines` unit sines = √(lines/2); scale to rms 1/√2 (that of a
    // unit sine), so wave_amplitude means "same variance as a sine of that amplitude".
    const s = 1 / Math.sqrt(lines);
    for (let m = 0; m < n; m++) tab[m] = acc[m] * s;
    tab[n] = tab[0];
  }
  wv.table = tab; wv.tabDt = tabDt; wv.tabN = n;
}

function refreshDerived() {
  // wind (meteorological FROM convention → stress points to dir+180°)
  const th = forcing.wind_direction * Math.PI / 180;
  const tau = RHO_AIR * CD_WIND * forcing.wind_speed * forcing.wind_speed;
  tauX = -tau * Math.sin(th);    // from W (270°) → +x (east)
  tauY =  tau * Math.cos(th);    // from N (0°)   → +y (south); v > 0 is southward

  ibTarget = -(forcing.pressure_anomaly * 100) / (RHO_W * G);

  // incident wave
  const pv = propagationVector(forcing.wave_angle || 0);
  const T  = Math.max(1e-6, forcing.wave_period * 60);
  let hs = 0, hc = 0;
  for (const side of SIDES) {
    const type = forcing['bnd_' + side] || 'wall';
    let code = type === 'wall' ? 0 : type === 'open' ? 1 : type === 'sponge' ? 2 : 1;
    if (type === 'forced' && inwardNormalComp(side, pv.px, pv.py) > 1e-6) {
      code = 3;
      const d = boundaryDepthSum(side); hs += d.sum; hc += d.cnt;
    }
    bnd[side] = code;
    const d = boundaryDepthSum(side);
    spongeC[side] = Math.sqrt(G * (d.cnt > 0 ? d.sum / d.cnt : 10));
  }
  let hRef = forcing.wave_ref_depth > 0 ? forcing.wave_ref_depth : (hc > 0 ? hs / hc : 0);
  if (!(hRef > 0)) {
    let s2 = 0, c2 = 0;
    for (let k = 0; k < nx * ny; k++) if (zb[k] < 0) { s2 += -zb[k]; c2++; }
    hRef = c2 > 0 ? s2 / c2 : 10;
  }
  const X = (nx - 1) * dx, Y = (ny - 1) * dy;
  const s0 = Math.min(0, pv.px * X, pv.py * Y, pv.px * X + pv.py * Y);   // upwind corner
  let dur = Infinity;
  if (forcing.tide_duration_mode === 'periods')      dur = forcing.tide_duration_value * T;
  else if (forcing.tide_duration_mode === 'minutes') dur = forcing.tide_duration_value * 60;
  const shape = (forcing.wave_shape === 'broadband' || forcing.wave_shape === 'chirp') ? forcing.wave_shape : 'sine';
  wv.px = pv.px; wv.py = pv.py; wv.hRef = hRef; wv.c = Math.sqrt(G * hRef); wv.s0 = s0;
  wv.A = forcing.wave_amplitude || 0; wv.T = T; wv.omega = 2 * Math.PI / T; wv.dur = dur;
  wv.ramp = shape === 'sine' ? Math.max(0, forcing.wave_ramp_periods || 0) * T : 0;
  wv.shape = shape;
  wv.on = wv.A !== 0 && (bnd.south === 3 || bnd.north === 3 || bnd.west === 3 || bnd.east === 3);
  if (shape !== 'sine') buildSignalTable();

  // moving pressure disturbance
  const a = -(forcing.pmove_amplitude * 100) / (RHO_W * G);
  const w = Math.max(1e-3, forcing.pmove_width || 0);
  const ph = propagationVector(forcing.pmove_heading || 0);
  const wasOn = pm.on;
  pm.on = a !== 0;
  pm.a = a; pm.U = forcing.pmove_speed || 0; pm.px = ph.px; pm.py = ph.py; pm.w = w;
  pm.front = forcing.pmove_shape === 'front';
  if (pm.on) {
    const cross = forcing.pmove_cross_width > 0 ? forcing.pmove_cross_width : 0;
    const key = [ph.px, ph.py, w, pm.front, cross].join('|');
    if (key !== pm.key || !pmS) {
      pm.key = key;
      const n = nx * ny, xc = 0.5 * X, yc = 0.5 * Y;
      pmS = new Float32Array(n);
      pmCross = cross > 0 ? new Float32Array(n) : null;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const rx = i * dx - xc, ry = j * dy - yc;
        pmS[j * nx + i] = ph.px * rx + ph.py * ry;
        if (pmCross) { const q = (-ph.py * rx + ph.px * ry) / cross; pmCross[j * nx + i] = Math.exp(-q * q); }
      }
      // profile table over ξ ∈ [−6w, 6w]
      const M = 2048; pm.tabHalf = 6 * w; pm.tabInv = M / (12 * w);
      pm.table = new Float32Array(M + 2);
      for (let m = 0; m <= M + 1; m++) {
        const xi = (-6 * w + m / pm.tabInv) / w;
        pm.table[m] = pm.front ? 0.5 * (1 - Math.tanh(xi)) : Math.exp(-xi * xi);
      }
    }
    const half = 0.5 * (Math.abs(ph.px) * X + Math.abs(ph.py) * Y);   // upwind corner at −half
    pm.sc0 = (typeof forcing.pmove_start === 'number') ? forcing.pmove_start : -half - 3 * w;
  } else if (wasOn && etaBarM) {
    etaBarM.fill(0);
  }
}

function derivedInfo() {
  return {
    cRef: wv.c, hRef: wv.hRef, wavelength: wv.c * wv.T,
    entering: { south: bnd.south === 3, north: bnd.north === 3, west: bnd.west === 3, east: bnd.east === 3 },
    ibTarget,
    pmove: { on: pm.on, etaBar: pm.a, froude: pm.U / Math.sqrt(G * maxDepth), start: pm.sc0 },
  };
}
function postInfo() { self.postMessage({ type: 'info', gen, info: derivedInfo() }); }

// Unit incident signal f(τ) (τ = time since the front passed), 0 outside the train.
function unitSignal(tau) {
  if (tau < 0 || tau > wv.dur) return 0;
  if (wv.shape === 'sine') {
    const s = Math.sin(wv.omega * tau);
    if (tau < wv.ramp) { const r = Math.sin(0.5 * Math.PI * tau / wv.ramp); return s * r * r; }
    return s;
  }
  const P = wv.tabN * wv.tabDt;
  const x = (tau % P) / wv.tabDt, m = Math.floor(x), f = x - m;
  return wv.table[m] + (wv.table[m + 1] - wv.table[m]) * f;
}
// Incident wave elevation at grid position (fi, fj) (fractional cell indices allowed).
function incAt(fi, fj, t) {
  return wv.A * unitSignal(t - (wv.px * fi * dx + wv.py * fj * dy - wv.s0) / wv.c);
}

// ── one timestep ──────────────────────────────────────────────────────────────
function step() {
  _diag.clampCount = 0; _diag.capCount = 0; _diag.clampMass = 0; _diag.spongeMass = 0;
  const n = nx * ny;
  const t = simTime;
  const idx = 1 / dx, idy = 1 / dy;
  const nux = nuH * idx * idx, nuy = nuH * idy * idy;
  const cd = forcing.friction_cd, r0 = forcing.friction_r0, rb = forcing.friction_rb;
  const wx = tauX / RHO_W, wy = tauY / RHO_W;
  const pmOn = pm.on;

  // uniform pressure: ramp the reference level (first-order lag, exact in dt)
  ibNow += (ibTarget - ibNow) * (1 - Math.exp(-dt / IB_TAU));

  // moving pressure: equilibrium level η̄(x,y,t)
  if (pmOn) {
    const sc = pm.sc0 + pm.U * t, half = pm.tabHalf, inv = pm.tabInv, tab = pm.table, a = pm.a;
    const behind = pm.front ? a : 0;
    for (let k = 0; k < n; k++) {
      const xi = pmS[k] - sc;
      let val;
      if (xi <= -half) val = behind;
      else if (xi >= half) val = 0;
      else { const x = (xi + half) * inv, m = x | 0; val = a * (tab[m] + (tab[m + 1] - tab[m]) * (x - m)); }
      etaBarM[k] = pmCross ? val * pmCross[k] : val;
    }
  }

  uOld.set(u); vOld.set(v);

  // Cell-centre total depths and face depths (0 = blocked face)
  for (let k = 0; k < n; k++) H[k] = Math.max(0, eta[k] - zb[k]);
  for (let j = 0; j < ny; j++) {
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      const k = row + i;
      if (i < nx - 1) {
        const kE = k + 1;
        const hf = Math.max(eta[k], eta[kE]) - Math.max(zb[k], zb[kE]);
        Hu[k] = (hf < H_MIN || zb[k] >= LAND_WALL || zb[kE] >= LAND_WALL) ? 0 : hf;
      } else Hu[k] = 0;
      if (j < ny - 1) {
        const kS = k + nx;
        const hf = Math.max(eta[k], eta[kS]) - Math.max(zb[k], zb[kS]);
        Hv[k] = (hf < H_MIN || zb[k] >= LAND_WALL || zb[kS] >= LAND_WALL) ? 0 : hf;
      } else Hv[k] = 0;
    }
  }

  // ── Step 1: momentum ──────────────────────────────────────────────────────
  // u at the east face of (i,j)
  for (let j = 0; j < ny; j++) {
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      const k = row + i;
      const Hf = Hu[k];
      if (Hf === 0) { u[k] = 0; continue; }
      const kE = k + 1;
      let acc = -G * (eta[kE] - eta[k]) * idx + wx / Hf;
      if (pmOn) acc += G * (etaBarM[kE] - etaBarM[k]) * idx;
      const uc = uOld[k];
      if (nuH > 0) {
        // along the flow: real neighbours (a blocked face is a real zero);
        // across the flow: a blocked neighbour is a free-slip wall (no shear).
        const uW = i > 0 ? uOld[k - 1] : uc;
        const uE = i < nx - 2 ? uOld[k + 1] : uc;
        const uN = (j > 0 && Hu[k - nx] > 0) ? uOld[k - nx] : uc;
        const uS = (j < ny - 1 && Hu[k + nx] > 0) ? uOld[k + nx] : uc;
        acc += nux * (uE - 2 * uc + uW) + nuy * (uS - 2 * uc + uN);
      }
      // friction with the full speed modulus (v averaged to the u face)
      const vb = j > 0 ? 0.25 * (vOld[k] + vOld[kE] + vOld[k - nx] + vOld[kE - nx])
                       : 0.5 * (vOld[k] + vOld[kE]);
      const r = (cd * Math.sqrt(uc * uc + vb * vb) + r0) / Hf + rb;
      let un = (uc + dt * acc) / (1 + dt * r);
      // Froude cap: on a thin overtopping layer the explicit pressure term can fling
      // the velocity to V_MAX; limit it to FR_MAX·√(g·Hf) (still V_MAX in deep water).
      const cap = Math.min(V_MAX, FR_MAX * Math.sqrt(G * Hf));
      if (un >  cap) { un =  cap; _diag.capCount++; }
      else if (un < -cap) { un = -cap; _diag.capCount++; }
      u[k] = un;
    }
  }
  // v at the south face of (i,j)
  for (let j = 0; j < ny; j++) {
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      const k = row + i;
      const Hf = Hv[k];
      if (Hf === 0) { v[k] = 0; continue; }
      const kS = k + nx;
      let acc = -G * (eta[kS] - eta[k]) * idy + wy / Hf;
      if (pmOn) acc += G * (etaBarM[kS] - etaBarM[k]) * idy;
      const vc = vOld[k];
      if (nuH > 0) {
        const vN = j > 0 ? vOld[k - nx] : vc;
        const vS = j < ny - 2 ? vOld[k + nx] : vc;
        const vW = (i > 0 && Hv[k - 1] > 0) ? vOld[k - 1] : vc;
        const vE = (i < nx - 1 && Hv[k + 1] > 0) ? vOld[k + 1] : vc;
        acc += nux * (vE - 2 * vc + vW) + nuy * (vS - 2 * vc + vN);
      }
      const ub = i > 0 ? 0.25 * (uOld[k] + uOld[k - 1] + uOld[kS] + uOld[kS - 1])
                       : 0.5 * (uOld[k] + uOld[kS]);
      const r = (cd * Math.sqrt(vc * vc + ub * ub) + r0) / Hf + rb;
      let vn = (vc + dt * acc) / (1 + dt * r);
      const cap = Math.min(V_MAX, FR_MAX * Math.sqrt(G * Hf));
      if (vn >  cap) { vn =  cap; _diag.capCount++; }
      else if (vn < -cap) { vn = -cap; _diag.capCount++; }
      v[k] = vn;
    }
  }

  // ── Step 2: boundary faces ────────────────────────────────────────────────
  for (let s = 0; s < 4; s++) boundaryFace(SIDES[s], t);

  // ── Step 3: continuity ────────────────────────────────────────────────────
  const tNew = t + dt;
  const acc = mapsOn;
  for (let j = 1; j < ny - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      const HuE = 0.5 * (H[k] + H[k + 1])  * u[k];
      const HuW = 0.5 * (H[k] + H[k - 1])  * u[k - 1];
      const HvS = 0.5 * (H[k] + H[k + nx]) * v[k];        // south face
      const HvN = 0.5 * (H[k] + H[k - nx]) * v[k - nx];   // north face
      let e = eta[k] - dt * ((HuE - HuW) * idx + (HvS - HvN) * idy);
      if (e < zb[k]) { _diag.clampMass += zb[k] - e; e = zb[k]; _diag.clampCount++; }
      eta[k] = e;
      if (acc && e - zb[k] > H_MIN) {
        if (!(e <= etaMax[k])) etaMax[k] = e;     // also true while NaN
        if (!(e >= etaMin[k])) etaMin[k] = e;
        if (tArr[k] !== tArr[k] && (e > arrThr || e < -arrThr)) tArr[k] = tNew;
      }
    }
  }

  // ── Step 4: ghost ring and sponge ─────────────────────────────────────────
  for (let s = 0; s < 4; s++) boundaryGhost(SIDES[s], tNew);
  for (let s = 0; s < 4; s++) if (bnd[SIDES[s]] === 2) applySponge(SIDES[s]);

  simTime = tNew;
  stepCount++;
  dirty = true;
  _tot.clampCount += _diag.clampCount; _tot.capCount += _diag.capCount;

  if (stepCount % pEvery === 0) sampleProbes();   // the sample grid advances even with no probes
  if (modal && stepCount % modal.every === 0 && simTime >= modal.t1 && simTime <= modal.t2) accumulateModal();
}

// Geometry of one boundary: for the s-th cell along `side`, the ghost cell, the
// adjacent interior cell, the index of the normal face and the outward sign.
//   south: face v[(ny−2)·nx+i] (outward +v)     north: face v[i]        (outward −v)
//   west:  face u[j·nx]        (outward −u)     east:  face u[j·nx+nx−2] (outward +u)

// Normal-face condition, applied after the momentum step.
// The characteristic relation needs the scattered elevation D = η − η_ext AT THE FACE
// and at the half time level of the velocity. D is known at cell centres at time t; for
// an outgoing wave, D(face, t+dt/2) = D(x_face − c·dt/2, t), so it is taken by linear
// extrapolation from the two interior cells next to the edge: D_i + ½(1−r)(D_i − D_i2),
// r = c·dt/Δn. This second-order placement cuts the reflection at normal incidence
// from ≈ 1.3 % to a few per mille.
function boundaryFace(side, t) {
  const code = bnd[side];
  const isNS = side === 'south' || side === 'north';
  const len  = isNS ? nx : ny;
  const arr  = isNS ? v : u;
  const Hf_  = isNS ? Hv : Hu;
  const dn   = isNS ? dy : dx;
  const sgn  = (side === 'south' || side === 'east') ? 1 : -1;
  const comp = isNS ? wv.py : wv.px;       // incident-wave velocity component on this axis
  const forced = code === 3 && wv.on;
  // step from the interior cell next to the edge to the second one, in index and in (i,j)
  const dk = side === 'south' ? -nx : side === 'north' ? nx : side === 'west' ? 1 : -1;
  const di = side === 'west' ? 1 : side === 'east' ? -1 : 0;
  const dj = side === 'south' ? -1 : side === 'north' ? 1 : 0;
  for (let s = 0; s < len; s++) {
    let kf, ki, fi, fj, ii, ij;   // face index, interior cell, face position, interior position
    if (side === 'south')      { ki = (ny - 2) * nx + s; kf = ki;      fi = s; fj = ny - 1.5; ii = s; ij = ny - 2; }
    else if (side === 'north') { ki = nx + s;            kf = s;       fi = s; fj = 0.5;      ii = s; ij = 1; }
    else if (side === 'west')  { ki = s * nx + 1;        kf = s * nx;  fi = 0.5; fj = s;      ii = 1; ij = s; }
    else                       { ki = s * nx + nx - 2;   kf = ki;      fi = nx - 1.5; fj = s; ii = nx - 2; ij = s; }
    if (code === 0) { arr[kf] = 0; continue; }          // wall: no normal flow
    const Hf = Hf_[kf];
    if (Hf === 0) { arr[kf] = 0; continue; }
    const cf = Math.sqrt(G / Hf);
    const k2 = ki + dk;
    let D = eta[ki] - ibNow - etaBarM[ki];
    let D2 = eta[k2] - ibNow - etaBarM[k2];
    let un = 0;
    if (forced) {
      D  -= incAt(ii, ij, t);
      D2 -= incAt(ii + di, ij + dj, t);
      un = cf * incAt(fi, fj, t + 0.5 * dt) * comp;
    }
    if (H[k2] > H_MIN) {
      const r = Math.min(1, cf * Hf * dt / dn);        // c·dt/Δn with c = √(g·Hf)
      D += 0.5 * (1 - r) * (D - D2);
    }
    un += sgn * cf * D;
    const cap = Math.min(V_MAX, FR_MAX * Math.sqrt(G * Hf));
    if (un > cap) { un = cap; _diag.capCount++; } else if (un < -cap) { un = -cap; _diag.capCount++; }
    arr[kf] = un;
  }
}

// Ghost ring, applied after continuity.
//  η: walls → zero gradient. Radiating edges → external level at the ghost cell plus
//     the interior departure from it (zero gradient of the scattered part).
//     Land ghost cells keep their own η (= bed): copying the interior onto them would
//     paint a wall of spurious "water" along the edge. And if the INTERIOR neighbour is
//     dry (its η is its bed, not a water level) nothing is copied from it: a deep ghost
//     cell next to a cliff would otherwise receive the cliff's height as water.
//  tangential velocity along the ring: copied from the interior row (zero normal
//     gradient). It enters no flux; it is what the lateral viscosity and the display see.
function boundaryGhost(side, t) {
  const code = bnd[side];
  const isNS = side === 'south' || side === 'north';
  const len  = isNS ? nx : ny;
  const tang = isNS ? u : v;
  const Ht   = isNS ? Hu : Hv;
  const forced = code === 3 && wv.on;
  for (let s = 0; s < len; s++) {
    let kg, ki, gi, gj, ii, ij;
    if (side === 'south')      { kg = (ny - 1) * nx + s; ki = kg - nx; gi = s; gj = ny - 1; ii = s; ij = ny - 2; }
    else if (side === 'north') { kg = s;                 ki = kg + nx; gi = s; gj = 0;      ii = s; ij = 1; }
    else if (side === 'west')  { kg = s * nx;            ki = kg + 1;  gi = 0; gj = s;      ii = 1; ij = s; }
    else                       { kg = s * nx + nx - 1;   ki = kg - 1;  gi = nx - 1; gj = s; ii = nx - 2; ij = s; }
    tang[kg] = Ht[kg] > 0 ? tang[ki] : 0;
    if (zb[kg] >= 0) continue;
    const innerWet = eta[ki] - zb[ki] > H_MIN;
    let e;
    if (code === 0) {
      if (!innerWet) continue;
      e = eta[ki];
    } else {
      e = ibNow + etaBarM[kg];
      if (forced) e += incAt(gi, gj, t);
      if (innerWet) {
        e += eta[ki] - ibNow - etaBarM[ki];
        if (forced) e -= incAt(ii, ij, t);
      }
    }
    eta[kg] = e > zb[kg] ? e : zb[kg];
  }
}

// Relaxation layer of a 'sponge' edge (cells 1…W−1 from the edge; the edge face itself
// radiates, see boundaryFace). η → external level, velocity → 0. μ peaks at the edge,
// fades quadratically inward, and is scaled by the wave transit time of the layer.
function applySponge(side) {
  const isNS = (side === 'south' || side === 'north');
  const maxW = isNS ? Math.floor(ny / 3) : Math.floor(nx / 3);
  const W    = Math.min(Math.max(2, forcing.sponge_width || 12), Math.max(2, maxW));
  const dn   = isNS ? dy : dx;
  const muMax = SPONGE_K * spongeC[side] / (W * dn);
  const len  = isNS ? nx : ny;

  for (let d = 1; d < W; d++) {
    const mu    = muMax * ((W - d) / W) ** 2;
    const sigma = Math.exp(-dt * mu);
    for (let s = 0; s < len; s++) {
      let i, j;
      if      (side === 'south') { i = s;          j = ny - 1 - d; }
      else if (side === 'north') { i = s;          j = d;          }
      else if (side === 'west')  { i = d;          j = s;          }
      else                       { i = nx - 1 - d; j = s;          }
      const k = j * nx + i;
      if (zb[k] >= 0) continue;   // never relax land cells
      const te = ibNow + etaBarM[k];
      const eOld = eta[k];
      eta[k] = te + (eOld - te) * sigma;
      _diag.spongeMass += eta[k] - eOld;          // measurement only
      u[k] *= sigma;
      v[k] *= sigma;
    }
  }
}

// ── probes ────────────────────────────────────────────────────────────────────
function setProbes(data) {
  if (disposed) { pendingProbes = data; return; }   // applied by the next init
  applyProbeList(data);
  if (stepCount === 0) {
    // Nothing recorded beyond t = 0: the interval may still change, and the first
    // sample is retaken with the new list.
    if (data.interval > 0) pEvery = Math.max(1, Math.round(data.interval / dt));
    pN = 0; pSent = 0; pEpoch++;
    for (const p of probes) p.start = 0;
    sampleProbes();
  }
}

// Build the probe list from a setProbes message, keeping the record of any probe
// whose id and cell are unchanged. Takes no sample.
function applyProbeList(data) {
  const list = Array.isArray(data.probes) ? data.probes : [];
  const next = [];
  for (const q of list) {
    const i = Math.min(nx - 1, Math.max(0, Math.round(q.i)));
    const j = Math.min(ny - 1, Math.max(0, Math.round(q.j)));
    const old = probes.find(p => p.id === q.id && p.i === i && p.j === j);
    if (old) { next.push(old); continue; }
    next.push({ id: q.id, i, j, k: j * nx + i, start: pN, cap: 0, eta: null, u: null, v: null });
  }
  probes = next;
}

function probeEnsure(p, need) {
  if (p.cap >= need) return;
  const cap = Math.min(PROBE_CAP, Math.max(1024, p.cap * 2, need));
  const e = new Float32Array(cap), uu = new Float32Array(cap), vv = new Float32Array(cap);
  if (p.eta) { e.set(p.eta); uu.set(p.u); vv.set(p.v); }
  p.eta = e; p.u = uu; p.v = vv; p.cap = cap;
}

// Keep every other sample (even global indices). The sample grid stays exact and
// uniform: t = m·(pEvery·dt). No averaging: the record is oversampled by orders of
// magnitude with respect to any resolved wave, so aliasing is not an issue, and point
// samples keep their exact times.
function decimateProbes() {
  for (const p of probes) {
    const ns = (p.start + 1) >> 1;             // first even global index ≥ start, halved
    const cnt = (pN >> 1) - ns;
    for (let q = 0; q < cnt; q++) {
      const src = 2 * (ns + q) - p.start;
      p.eta[q] = p.eta[src]; p.u[q] = p.u[src]; p.v[q] = p.v[src];
    }
    p.start = ns;
  }
  for (let m = 0; m < (pN >> 1); m++) pSig[m] = pSig[2 * m];
  pN >>= 1; pEvery *= 2; pEpoch++; pSent = 0;
}

function sampleProbes() {
  if (pN >= PROBE_CAP) {
    decimateProbes();
    if (stepCount % pEvery !== 0) return;      // this instant fell off the coarser grid
  }
  if (pSig.length <= pN) { const s = new Float32Array(Math.min(PROBE_CAP, pSig.length * 2)); s.set(pSig); pSig = s; }
  pSig[pN] = wv.on ? wv.A * unitSignal(simTime) : 0;
  for (const p of probes) {
    const q = pN - p.start;
    probeEnsure(p, q + 1);
    const k = p.k;
    p.eta[q] = eta[k];
    p.u[q] = p.i > 0 ? 0.5 * (u[k] + u[k - 1]) : u[k];
    p.v[q] = p.j > 0 ? 0.5 * (v[k] + v[k - nx]) : v[k];
  }
  pN++;
}

function probeChunk(from) {
  return {
    epoch: pEpoch, t0: 0, dt: pEvery * dt, from, n: pN - from,
    signal: pSig.slice(from, pN),
    probes: probes.map(p => {
      const f = Math.max(from, p.start);
      return { id: p.id, i: p.i, j: p.j, start: p.start, from: f,
               eta: p.eta ? p.eta.slice(f - p.start, pN - p.start) : new Float32Array(0),
               u:   p.u   ? p.u.slice(f - p.start, pN - p.start)   : new Float32Array(0),
               v:   p.v   ? p.v.slice(f - p.start, pN - p.start)   : new Float32Array(0) };
    }),
  };
}

function postSeries(data) {
  const c = probeChunk(0);
  self.postMessage({
    type: 'series', requestId: data && data.requestId, gen,
    epoch: c.epoch, t0: c.t0, dt: c.dt, n: c.n, signal: c.signal,
    wave: { px: wv.px, py: wv.py, c: wv.c, s0: wv.s0 },
    probes: c.probes.map(p => ({ id: p.id, i: p.i, j: p.j, start: p.start, eta: p.eta, u: p.u, v: p.v })),
  });
}

// ── accumulated maps ──────────────────────────────────────────────────────────
function setAnalysis(data) {
  if (typeof data.maps === 'boolean') mapsOn = data.maps;
  if (data.arrival_threshold > 0) arrThr = data.arrival_threshold;
  if ('modal' in data) { modalSpec = data.modal || null; if (!disposed) buildModal(); }
}

function buildModal() {
  modal = null;
  if (!modalSpec || !Array.isArray(modalSpec.periods)) return;
  const periods = modalSpec.periods.filter(p => p > 0).slice(0, 32);
  if (!periods.length) return;
  const K = periods.length, n = nx * ny;
  const tmin = Math.min(...periods);
  modal = {
    periods, K,
    t1: modalSpec.t1 > 0 ? modalSpec.t1 : 0,
    t2: modalSpec.t2 > 0 ? modalSpec.t2 : Infinity,
    every: modalSpec.every > 0 ? Math.floor(modalSpec.every) : Math.max(1, Math.floor(tmin / (24 * dt))),
    n: 0, tFirst: NaN, tLast: NaN,
    om: periods.map(p => 2 * Math.PI / p),
    Sc: new Float64Array(K), Ss: new Float64Array(K), Scc: new Float64Array(K),
    Sss: new Float64Array(K), Scs: new Float64Array(K),
    sumE: new Float32Array(n),
    sumC: periods.map(() => new Float32Array(n)),
    sumS: periods.map(() => new Float32Array(n)),
  };
}

function accumulateModal() {
  const m = modal, n = nx * ny;
  if (m.n === 0) m.tFirst = simTime;
  m.tLast = simTime; m.n++;
  const sumE = m.sumE;
  for (let k = 0; k < n; k++) sumE[k] += eta[k];
  for (let q = 0; q < m.K; q++) {
    const c = Math.cos(m.om[q] * simTime), s = Math.sin(m.om[q] * simTime);
    m.Sc[q] += c; m.Ss[q] += s; m.Scc[q] += c * c; m.Sss[q] += s * s; m.Scs[q] += c * s;
    const sc = m.sumC[q], ss = m.sumS[q];
    for (let k = 0; k < n; k++) { const e = eta[k]; sc[k] += e * c; ss[k] += e * s; }
  }
}

// Least-squares fit η ≈ mean + a·cos ωt + b·sin ωt per cell. The 3×3 normal matrix is
// the same for every cell, so it is inverted once per period.
function solveModal() {
  const out = [];
  if (!modal || modal.n < 3) return out;
  const m = modal, n = nx * ny, N = m.n;
  for (let q = 0; q < m.K; q++) {
    const a11 = N, a12 = m.Sc[q], a13 = m.Ss[q], a22 = m.Scc[q], a23 = m.Scs[q], a33 = m.Sss[q];
    const c11 = a22 * a33 - a23 * a23, c12 = a13 * a23 - a12 * a33, c13 = a12 * a23 - a13 * a22;
    const c22 = a11 * a33 - a13 * a13, c23 = a12 * a13 - a11 * a23, c33 = a11 * a22 - a12 * a12;
    const det = a11 * c11 + a12 * c12 + a13 * c13;
    const amp = new Float32Array(n), phase = new Float32Array(n), mean = new Float32Array(n);
    if (Math.abs(det) > 1e-9 * N * N * N) {
      const id = 1 / det, sc = m.sumC[q], ss = m.sumS[q];
      for (let k = 0; k < n; k++) {
        if (zb[k] >= LAND_WALL) { amp[k] = NaN; phase[k] = NaN; mean[k] = NaN; continue; }
        const b1 = m.sumE[k], b2 = sc[k], b3 = ss[k];
        const mu = (c11 * b1 + c12 * b2 + c13 * b3) * id;
        const a  = (c12 * b1 + c22 * b2 + c23 * b3) * id;
        const b  = (c13 * b1 + c23 * b2 + c33 * b3) * id;
        mean[k] = mu; amp[k] = Math.sqrt(a * a + b * b); phase[k] = Math.atan2(b, a);
      }
    } else { amp.fill(NaN); phase.fill(NaN); mean.fill(NaN); }
    out.push({ period: m.periods[q], n: N, t1: m.tFirst, t2: m.tLast, amp, phase, mean });
  }
  return out;
}

function postMaps(data) {
  const mx = etaMax.slice(), mn = etaMin.slice(), ta = tArr.slice();
  const md = solveModal();
  const transfer = [mx.buffer, mn.buffer, ta.buffer];
  for (const q of md) transfer.push(q.amp.buffer, q.phase.buffer, q.mean.buffer);
  self.postMessage({
    type: 'maps', requestId: data && data.requestId, gen, simTime,
    etaMax: mx, etaMin: mn, tArrival: ta, arrival_threshold: arrThr, modal: md,
  }, transfer);
}

// ── post result ───────────────────────────────────────────────────────────────
function postResult() {
  const etaCopy = new Float32Array(eta);
  const uCopy   = new Float32Array(u);
  const vCopy   = new Float32Array(v);
  const msg = {
    type: 'tick', eta: etaCopy.buffer, u: uCopy.buffer, v: vCopy.buffer, simTime, dt,
    gen, step: stepCount, diag: { capCount: _tot.capCount, clampCount: _tot.clampCount },
  };
  _tot.capCount = 0; _tot.clampCount = 0;
  if (probes.length && pSent < pN) { msg.probes = probeChunk(pSent); pSent = pN; }
  dirty = false;
  lastPost = now();
  self.postMessage(msg, [etaCopy.buffer, uCopy.buffer, vCopy.buffer]);
}

// Hooks for the headless test harness (test/swe-harness.mjs). The app never uses them.
self.__swe = { step, getDiagnostics, setFields };
