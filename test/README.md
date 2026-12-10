# SWE solver: tests and API

Headless tests for the in-browser shallow-water solver (`src/workers/sweWorker.js`).
They load the **real** worker source (stubbing `self`) and drive it step by step — no app,
no browser, no extra dependencies (`node:test`, Node ≥ 20).

## Run

```bash
npm test                  # regression suite, 83 tests, ≈ 35–40 s (files run in parallel)
npm run validate:swe      # the older diagnostic suite (test/validate.mjs), ≈ 30 s
npm run test:slow         # Portocolom scenario, start-up front + 4 periods, ≈ 2–3 min
node --test test/wind.test.mjs      # one file
SWE_WORKER=/path/to/another/sweWorker.js npm test    # same suite against another worker
```

`SWE_WORKER` is how the "before" column of the change report was produced: the suite was
run against the pre-fix worker and against the current one (see informes/cambios-A-solver.md).

## Files

| file | what it checks |
|------|----------------|
| `swe-harness.mjs` | loader (`makeSolver`) + the drivers used by `validate.mjs` |
| `lib.mjs` | helpers for the `*.test.mjs` files (`mk`, `volume`, `period`, `harbour`, …) |
| `loader.test.mjs` | `new Function` loader == old `vm` loader bit for bit, and ≈ 26× faster |
| `analytic.test.mjs` | Merian period (also on a 10.64 × 11.75 m grid, along x and y), order 2, no bias when refining, √(gh), Green's law, mass with walls |
| `wind.test.mjs` | set-up slope τ/(ρgH) and its sign for wind FROM W, E, N, S, SW; mass with wind |
| `pressure.test.mjs` | inverted barometer with open / sponge / forced edges, nothing with four walls; Proudman a/(1−Fr²) in four directions, Fr = 1 growth, static low, moving front |
| `boundaries.test.mjs` | reflection of open / sponge / forced edges vs Δx and depth, transparent forced edge (standing wave 2A), mean level after a pulse, sponge edge, oblique exit, deep edge cell under a cliff |
| `rotation.test.mjs` | rotated domains: the forcing sent to the solver (bearing − rotation) agrees with the geography read by `geo.gridToLonLat` — sides the wave enters through, where it really arrives first, and the shore the wind piles water against |
| `oblique.test.mjs` | one oblique wave through two forced edges = one straight front (orientation, amplitude A, celerity), and a clean start-up |
| `harbour.test.mjs`, `harbour-fine.test.mjs` | quarter-wave period and grid-independent Q |
| `robust.test.mjs` | wet/dry, steps, random bathymetry, tiny and non-square cells, invalid grid: no NaN |
| `protocol.test.mjs` | real loop: reset / init / dispose while running, `gen`, `step`, speed modes |
| `thread.test.mjs` | the worker source as a real `worker_threads` thread: transferred buffers, ticks, reset stops, series, maps, dispose |
| `probes.test.mjs` | probes in the worker: exact values, chunks == full series, decimation, reset, setProbes before init |
| `maps.test.mjs` | max / min / arrival maps, modal amplitude and phase |
| `broadband.test.mjs` | broadband and chirp forcing: seed, rms, band, propagation; wave-train length |
| `validate.mjs` | older suite V1–V11 (4 PASS/FAIL checks + diagnostics tables) |
| `portocolom.mjs` | slow qualitative run on `Examples/scenario_Portocolom_Original` (optionally writes PNG snapshots) |
| `scenario-resonance.mjs` | manual diagnostic on a local scenario file (see the end) |
| `evidencia/` | logs of the suite before/after the 2026-12 solver changes, Portocolom snapshots (PNG) and the pre-change worker (`sweWorker.antes.js.txt`, usable with `SWE_WORKER=`) |

Every test prints the measured numbers (lines starting with two spaces), so
`npm test 2>&1 | grep '^  '` gives the whole table.

## Loader

`makeSolver(opts)` evaluates the worker text as the body of a `new Function`, so its
top-level variables are closure variables that V8 optimises. The previous loader used a
`vm` context (every top-level variable became a property of a foreign global): identical
numbers, ≈ 26× slower (0.56 vs 14.6 ms/step on 120×80; `loader.test.mjs` asserts
max |Δ| = 0 on η, u, v after 400 steps of a wet/dry + forced + sponge + wind case).
Consequence: **the worker must stay a single file with no `import`/`export`.**

`opts`: `workerPath`, `loader: 'function' | 'vm'`, `patch: src => src` (text patch; throws
if it does not apply), `timers: { setTimeout, clearTimeout }` (default: inert stubs — the
loop never runs by itself; pass the real ones to test the message protocol).
Driver: `init`, `post(msg)`, `step()`, `steps(n)`, `runTo(t)`, `view()` (live arrays),
`read()` (copies), `diag()`, `setFields`, `setForcing`, `isRunning()`, `messages`
(everything posted except ticks), `lastTick()`, `tickCount()`, `onMessage(fn)`.

## Worker API

This is the comment block at the top of `src/workers/sweWorker.js` (keep both in step).

```text
═══════════════════════════════════════════════════════════════════════════════
1. WHAT IS SOLVED
═══════════════════════════════════════════════════════════════════════════════
  ∂u/∂t = −g ∂(η − η̄)/∂x + τx/(ρ H) − r u + ν ∇²u
  ∂v/∂t = −g ∂(η − η̄)/∂y + τy/(ρ H) − r v + ν ∇²v
  ∂η/∂t = −∂(H u)/∂x − ∂(H v)/∂y            H = η − zb (total depth)
  r = (Cd·|U| + r0)/H + rb                    η̄ = −p'/(ρ g) (equilibrium level of
                                              the atmospheric pressure anomaly)
What is and is not linear:
  · NO momentum advection (u·∇u). The only non-linearities are H = h + η in the
    continuity fluxes and the quadratic bottom friction. So: correct long-wave
    speed, shoaling, refraction, resonance and (weakly) amplitude dispersion, but no
    jets or eddies at harbour mouths and no advective tidal asymmetry. Defensible
    while Fr = |U|/√(gH) ≪ 1, which holds for seiches/meteotsunamis except in the
    thin wet/dry fringe (where a Froude cap acts; see `diag` in the tick message).
  · NO Coriolis. With h = 50 m and f = 9.3e-5 s⁻¹ (39.5° N) the Rossby radius is
    √(gh)/f ≈ 240 km and the inertial period 18.8 h: domains of tens of km and
    periods of minutes do not feel it. It WOULD matter for tides in domains ≳ 100 km
    (Kelvin waves, amphidromes): not representable here.
  · Hydrostatic, non-dispersive (long waves only: wavelength ≫ depth).

Grid: Arakawa C, row-major arrays of nx·ny, index k = j·nx + i.
  i = 0 is WEST, i grows eastward (x = i·dx);  j = 0 is NORTH, j grows SOUTHWARD (y = j·dy).
  η[k]  surface elevation at the cell centre (m, positive up, 0 = mean sea level)
  u[k]  velocity at the EAST face of cell k (between i and i+1), m/s, positive EASTWARD
  v[k]  velocity at the SOUTH face of cell k (between j and j+1), m/s, positive SOUTHWARD
  zb[k] bed elevation (m), negative below mean sea level; ≥ LAND_WALL (2 m) never wets
  The outer ring of cells (i = 0, nx−1; j = 0, ny−1) is a ghost ring: continuity is
  integrated on 1…nx−2 × 1…ny−2 and the boundary condition lives on the faces
  between the ring and the interior. Physical lengths between walls are therefore
  (nx−2)·dx and (ny−2)·dy. dx and dy are used as given (floats, may differ).

Time scheme (order as executed in step()):
  0. copy u,v → uOld,vOld; face depths; moving-pressure field η̄(t)
  1. momentum: u,v ← old η (pressure gradient), wind, friction (implicit), viscosity
     evaluated on uOld/vOld (NOT on half-updated values)
  2. boundary faces: walls (zero normal face), Flather on open/sponge/forced edges
  3. continuity: η ← new u,v (forward–backward ⇒ second order in the wave period,
     measured: order 2.00), positivity clamp η ≥ zb
  4. ghost ring η, sponge relaxation
  5. t += dt; probes and accumulated maps
  Time step (fixed at init): dt = min( cfl/(c·√(1/dx²+1/dy²)), dnum/(ν·(1/dx²+1/dy²)) )
  with c = √(g·hmax), cfl = 0.5 and dnum = 0.3 (for dx = dy this is
  min(0.5·dx/(c√2), 0.15·dx²/ν)). The second term protects very small cells.
  cfl = 0.7 is stable for small-amplitude cases but gave NaN in two extreme wet/dry
  cases (2 m wave on a beach; −3 m hole over 2 m of water), hence 0.5 (was 0.3).
  Lateral viscosity: free-slip at land (a blocked lateral neighbour contributes no
  shear), ν = 'auto' = min(5, 0.01·min(dx,dy)·√(g·hmax)) m²/s unless a number is given.

═══════════════════════════════════════════════════════════════════════════════
2. DIRECTION AND SIGN CONVENTIONS (read this before wiring a control)
═══════════════════════════════════════════════════════════════════════════════
  wind_direction   METEOROLOGICAL: compass bearing the wind comes FROM, degrees
                   clockwise from North. 0 = from the N (blows southward, piles
                   water against the SOUTH coast), 270 = from the W (blows eastward).
                   Same convention as WindArrow.jsx and the "(from)" label.
  wave_angle       compass bearing the wave travels TOWARD (0 = northward, 90 =
                   eastward, 180 = southward, 270 = westward). A wave with bearing
                   329° enters through the SOUTH and EAST edges.
  pmove_heading    compass bearing the pressure disturbance travels TOWARD (as
                   wave_angle, NOT as wind_direction).
  pressure_anomaly, pmove_amplitude   hPa, signed. Negative = low pressure = sea
                   level RISES: η̄ = −100·Δp/(ρ g) ≈ −0.995 cm per hPa.

═══════════════════════════════════════════════════════════════════════════════
3. BOUNDARIES (forcing.bnd_south | bnd_north | bnd_west | bnd_east)
═══════════════════════════════════════════════════════════════════════════════
  'wall'    no normal flow; ghost η copies the interior.
  'open'    radiation (Flather/characteristic): u_n = √(g/H)·(η − η_ext), with
            η_ext = η̄ (the inverted-barometer level; 0 without pressure). It lets
            waves out AND pulls the mean level back to η_ext (a pure Sommerfeld/Mur
            condition on η has no reference level and let the basin drift).
  'sponge'  the same radiation face plus a relaxation layer `sponge_width` cells
            wide whose strength is set by the wave transit time (μmax = 1·c/(W·Δn)),
            so absorption does not depend on Δx. Useful for oblique outgoing waves.
  'forced'  injects the incident plane wave where it ENTERS the domain:
              η_inc(x,y,t) = A·f(τ),  τ = t − k̂·(x − x0)/c_ref,  f(τ<0) = 0
              u_n = u_n,inc + s·√(g/H)·(η − η_inc)         (Flather; s = outward sign)
              u_n,inc = √(g/H)·η_inc·(k̂·n)
            k̂ = travel direction (wave_angle), x0 = the upwind corner of the domain
            (the first point the front touches), so every forced edge carries the
            SAME wave with its phase delay, nothing arrives before the front does,
            and the reflected wave leaves through the same edge. A 'forced' edge
            through which the wave LEAVES (or runs parallel) behaves as 'open'.
            c_ref = √(g·h_ref), h_ref = mean depth of the wet cells of the edges
            through which the wave enters (or forcing.wave_ref_depth if > 0): one
            number, because a plane wave needs one phase speed; with variable depth
            along the edge the wave then refracts inside the domain, as it must.
            The face velocity uses the LOCAL √(g/H), so the injected elevation
            amplitude is A in every cell whatever its depth.
            A uniform pressure_anomaly enters here too (η_ext includes η̄).
  Corner between two forced edges: each edge applies its own face condition with the
  same η_inc; the corner ghost cell just takes η_inc. No special treatment needed.

═══════════════════════════════════════════════════════════════════════════════
4. MESSAGES IN  (worker.postMessage({ type, ... }))
═══════════════════════════════════════════════════════════════════════════════
  init       { bathy: ArrayBuffer(Float32, nx·ny), nx, ny, dx, dy [m],
               forcing?: {...}, options?: {...}, gen?: number }
             Stops any running loop, allocates, applies the initial condition,
             answers with 'ready' and one 'tick'.
  run        start/continue the loop.            pause   stop it.
  reset      { forcing?, gen? } stop the loop (it does NOT keep running), t = 0,
             fields, probes' data and maps cleared, initial condition re-applied.
  step       { n? } advance n steps (default one batch) while paused, then 'tick'.
  frame      post a 'tick' with the current state now (no stepping).
  setForcing { forcing: {...} } merge runtime parameters (table in §6).
  setSpeed   { mode: 'batch' | 'factor' | 'max', factor? }
             'batch' (default, the historical behaviour): one batch of
                ≈ tick_interval simulated seconds per timer turn, one tick per batch.
             'factor': simulated seconds per real second = factor (1 = real time);
                if the machine cannot keep up it runs as fast as it can.
             'max': as fast as possible (12 ms of stepping per timer turn).
             In 'factor' and 'max' ticks are posted at most every 30 ms.
  setProbes  { probes: [{ id, i, j }], interval?: seconds }
             Replaces the probe list. A probe whose id, i and j are unchanged keeps
             its record; new ones start at the next sample (`start` in the chunk).
             Can be sent before init (it is applied by the next init) or before run.
             `interval` is only honoured while t = 0 (sampling must stay regular);
             later it is ignored.
  getSeries  { requestId? } → 'series' with the complete record of every probe.
  setAnalysis{ maps?: boolean, arrival_threshold?: m,
               modal?: { periods: [seconds], t1?: s, t2?: s, every?: steps } | null }
             maps (default true): running max/min of η and arrival time.
             modal: accumulate a harmonic fit η ≈ mean + a·cos ωt + b·sin ωt over the
             window [t1, t2] (defaults 0, ∞) for each period (≤ 32).
  getMaps    { requestId? } → 'maps'.
  dispose    stop and drop all state (domain change). Later messages except 'init'
             are ignored. Answers 'disposed'.

═══════════════════════════════════════════════════════════════════════════════
5. MESSAGES OUT
═══════════════════════════════════════════════════════════════════════════════
  tick     { eta, u, v: ArrayBuffer (Float32 copies, transferred), simTime [s], dt [s],
             gen, step, diag: { capCount, clampCount }   (Froude-cap and positivity-
             clamp hits since the previous tick: > 0 means the wet/dry limiters act),
             probes?: <chunk> }                           (only if there are probes)
  <chunk>  { epoch, t0, dt, from, n, signal: Float32Array, probes: [{ id, i, j,
             start, from, eta, u, v: Float32Array }] }
             Samples `from … from+n−1` of the global sample grid; sample m is at
             t = t0 + m·dt. Chunks are contiguous: appending them reproduces
             'series' exactly. If `epoch` differs from the one you hold, discard
             what you have: the record was restarted (init/reset/setProbes at t = 0)
             or decimated, and this chunk starts again at from = 0.
             History and decimation: every sample is kept until the record reaches
             2¹⁷ = 131 072 samples (36 h at 1 s). Then every other sample is dropped
             (the even ones are kept, no averaging, so sample times stay exact), dt
             doubles, epoch is bumped and the next chunk resends the whole record.
             Nothing is ever lost between ticks, however slowly they are consumed.
             u, v are cell-centre values (average of the two faces), m/s.
             signal = incident wave η_inc at the reference corner x0 (0 if no wave).
  series   { requestId, gen, epoch, t0, dt, n, signal, wave: { px, py, c, s0 },
             probes: [{ id, i, j, start, eta, u, v }] }   probe sample q ↔ global
             sample start+q. η_inc at cell (i,j) is signal delayed by
             (px·i·dx + py·j·dy − s0)/c seconds.
  maps     { requestId, gen, simTime, etaMax, etaMin, tArrival: Float32Array(nx·ny)
             (NaN where never wet / not arrived), arrival_threshold,
             modal: [{ period, n, t1, t2, amp, phase, mean: Float32Array }] }
             η ≈ mean + amp·cos(2πt/period − phase), phase in radians (−π, π].
  ready    { gen, nx, ny, dx, dy, dt, nu, cfl, stepsPerBatch, probeDt, info }
  info     { gen, info: { cRef, hRef, entering: {south,north,west,east: bool},
             ibTarget [m], pmove: { on, etaBar [m], froude } , wavelength [m] } }
             sent after init and after every setForcing.
  unstable { gen }   NaN/Inf detected; the loop stops.
  error    { gen, message }   e.g. invalid grid (dx ≤ 0).
  disposed { gen }
  `gen` echoes the number given in the last init/reset (or a counter): the main
  thread can drop ticks of a previous domain.

═══════════════════════════════════════════════════════════════════════════════
6. PARAMETERS
═══════════════════════════════════════════════════════════════════════════════
  options (init only, they fix dt and sampling):
    cfl            0.5       fraction of the wave stability limit (≤ 0.95)
    viscosity      'auto'    lateral eddy viscosity ν (m²/s) or 'auto' (see §1)
    tick_interval  1         simulated seconds per batch in 'batch' mode
    probe_interval = batch   seconds between probe samples (rounded to whole steps)
  forcing (init, reset or setForcing; all optional):
    wind_speed 0 m/s · wind_direction 270° (FROM)
    pressure_anomaly 0 hPa   uniform anomaly; acts through open/sponge/forced edges
                             (ramped with a 3-min time constant). In a basin closed
                             by four walls it does nothing — that is the physics.
    wave_amplitude 0.4 m · wave_period 10 min · wave_angle 0° (TOWARD)
    wave_shape 'sine' | 'broadband' | 'chirp'
      broadband: sum of equal-amplitude sines with seeded random phases, periods
        between bb_period_min and bb_period_max, rms = wave_amplitude/√2 (the rms
        of the sine). Line spacing 1/bb_repeat, so it repeats after bb_repeat.
      chirp: wave_amplitude·sin(φ(τ)), period sweeping logarithmically from
        bb_period_max to bb_period_min over bb_repeat, then repeating.
    bb_period_min 1 min · bb_period_max 30 min · bb_seed 1 · bb_repeat 0 (auto =
      8·bb_period_max) min
    wave_ramp_periods 0      smooth start over this many periods (sine only)
    wave_ref_depth 0 m       0 = automatic h_ref (see §3)
    tide_duration_mode 'continuous' | 'periods' | 'minutes', tide_duration_value 1
      length of the wave train, measured along the wave (in τ), so the train is
      the same on every edge.
    bnd_south 'forced' · bnd_north/west/east 'wall' · sponge_width 12 cells
      (sponge_width only acts on 'sponge' edges; 'forced' edges no longer have a
      relaxation layer, so it does nothing there)
    friction_cd 3e-3 (quadratic, with the full speed modulus)
    friction_r0 5e-4 m/s (linear, divided by depth: r0/H; equals the old 1e-4 s⁻¹
      at H = 5 m, weaker in deep water, stronger in shallow water)
    friction_rb 0 s⁻¹ (depth-independent linear friction; the old model was 1e-4)
    pmove_amplitude 0 hPa (0 = off) · pmove_speed 0 m/s · pmove_heading 90° (TOWARD)
    pmove_width 5000 m       gaussian: p' = Δp·exp(−(s/w)²); front: p' = Δp·½(1 −
                             tanh(s/w)) (Δp behind the front, 0 ahead), s = distance
                             ahead of the centre along the heading
    pmove_shape 'gaussian' | 'front'
    pmove_cross_width 0 m    0 = infinite band; > 0: gaussian of that half-width
                             across the track (track through the domain centre)
    pmove_start null         initial along-track position of the centre relative to
                             the domain centre (m); null = 3 widths before the
                             upwind corner (the disturbance starts outside).
                             The centre is at start + speed·t counted from t = 0:
                             switching it on in mid-run places it where it would
                             already be. Set the parameters, then reset.
    ic_type 'none' | 'gaussian' | 'boundary_S|N|W|E', eta_perturbation 0 m
      (initial condition; only read at init/reset; never placed on land)
```

### `useSWE()` (src/hooks/useSWE.js)

State: `eta`, `uField`, `vField` (Float32Array of the last tick), `simTime` (s),
`isRunning`, `isReady`, `unstable`, `info` (dt, ν, c_ref, which edges inject, …),
`diag` (`{ capCount, clampCount }` of the last tick), `seriesVersion` (bumped when probe
samples arrive).
Actions that already existed (same signatures, new optional arguments):
`initSolver(bathy, nx, ny, dx, dy, forcing, options?)`, `start()`, `pause()`,
`reset(forcing?)`, `setForcing(forcing)`.
New: `stepOnce(n?)`, `setSpeed(mode, factor?)`, `setProbes(list, interval?)`,
`getProbeSeries()` (record accumulated from the tick chunks), `requestSeries()` and
`requestMaps()` (Promises of the worker's `series` / `maps` messages),
`setAnalysis(cfg)`, `dispose()`. Ticks of a previous init/reset are dropped by `gen`.

## Known limits (measured)

- Oblique exit through a radiating edge reflects like any first-order condition,
  (1−cos θ)/(1+cos θ) in amplitude: ≈ 0.31 for a steady wave leaving at 45° through two
  open edges, ≈ 0.21 with a 24-cell sponge (`boundaries.test.mjs`).
- The positivity clamp is not mass-conserving when cells dry: +2.6 % of the volume in
  the extreme case "0.2 m of water under a 40 m/s wind" (`robust.test.mjs`, case H).
- `cfl` 0.7 gives NaN in two extreme wet/dry cases; the default is 0.5.
- A plane wave on variable depth refracts: the single front is exact on a flat bottom
  and a good approximation while the edge depth is close to `h_ref`.

## Key numerical finding (V10/V11)

> Historical notes from before the solver changes (boundaries were Mur + clamped forcing,
> ν = 5 m²/s no-slip). With the current solver `validate.mjs` gives: far walls 5.03×,
> far open 1.22× (V11 still passes), flat 1.99×. The conclusions below still hold.

The large η over-amplification with variable bathymetry is a **closed-domain resonance
artefact**, not a forced-boundary velocity/η inconsistency:

- variable bathy, far **walls**: amplification ≈ 4.96×, residual energy ≈ 0.229;
- same bathy, far boundaries **open/Mur**: ≈ 1.17×, residual ≈ 1.8e-4 (−77%);
- a uniform forced edge + interior gradient does **not** fix it (≈ 6.14×) → the variable
  forced edge is not the cause.

The experimental `forced_consistent` flag (tested to address the refuted hypothesis) was
**removed** from the solver. Mur radiates well at near-normal incidence but reflects
~25% of energy at 45° (V7b).

## Real-scenario caveat (Cabrera) — Open/Mur is not a universal fix

V10/V11 are an **idealized rectangular box** where all four far edges are walls and the
amplification *is* the box mode, so opening them collapses it. A real-bathymetry check on
Cabrera (`scenario-resonance.mjs`, 400×280, A=0.4 m, bearing 34°, forced N+W, toggling the
non-forced S+E edges Wall↔Open) does **not** show the same collapse:

- Open/Mur radiates the signal at the toggled S+E boundaries: edge `|η|/A` drops
  ~1.64 → 0.66;
- but the **interior** peak amplification stays ~3–5× A in both configs (peak at the same
  interior focal cell), i.e. it is interior bathymetric/island-harbour resonance, not S+E
  wall reflection.

Conclusion: Open/Mur is **useful and physically appropriate for open-sea truncation
boundaries**, but it is **not** a universal fix for real bathymetry/geometric resonance.
Defaults are unchanged (Wall stays correct for real coastline); the SimPanel hint guides
users to pick Open on genuine open-sea edges. Future work: compare against observations or
higher-resolution / finer-dt runs; test Ciutadella separately; consider a Flather-type
boundary or a better absorber only in a later phase.

## Manual diagnostic: `scenario-resonance.mjs` (untracked)

Compares a saved scenario with non-forced sea edges as Wall vs Open/Mur. It depends on a
**local** `*.bayscenario.json` (e.g. under `~/Downloads`), so it is **git-ignored** and is
**not** part of `npm run validate:swe`. It exits gracefully if the file is missing.

```bash
node test/scenario-resonance.mjs /path/to/your.bayscenario.json [forceP] [totalP] [wall|open|both]
```
