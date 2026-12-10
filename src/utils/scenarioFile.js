// Save/load a full, reproducible simulation scenario as a single JSON file.
//
// Format (.bayscenario.json), version 3 (= version 2 + `rotation`):
//   {
//     kind: 'bay-sandbox-scenario',
//     version: 2 | 3,                 3 only when the domain is rotated (see below)
//     savedAt: ISO date,
//     name: string|null,              free title shown by the interface
//     grid: { nx, ny, dx, dy },       dx, dy in metres, NOT rounded
//     bbox: { west, south, east, north } | null,   the UNROTATED frame
//     rotation: degrees clockwise,    version 3 only: bearing of the grid's "up"
//                                     (geo.js). Forcing bearings stay geographic.
//     forcing: { … },                 every forcing parameter of the panel,
//                                     INCLUDING the initial condition
//                                     (ic_type, eta_perturbation)
//     sim: { … },                     generic block of solver parameters
//                                     (moving pressure, broadband forcing, CFL…):
//                                     any JSON object, passed through untouched
//     probes: [ { i, j, name? … } ],  time-series probes, cell indices
//     source: { … },                  provenance of the bathymetry (service,
//                                     OSM coastline status, fill depth, cells
//                                     filled without data…): free JSON object
//     bathymetry: [ nx*ny numbers ]   metres, row 0 = north, negative = water
//   }
//
// Versions. A reader refuses any file whose version is newer than it knows, so
// the number is raised ONLY when an older reader would otherwise load the file
// wrongly: a rotated domain is written as version 3 (a version-2 app would ignore
// the angle and place the bathymetry on the unrotated box), and an unrotated one
// is still written as version 2, byte-compatible with the apps already published.
// Versions 1 and 2 are read as rotation 0. A version-3 file without a finite
// `rotation` is rejected rather than loaded unrotated.
//
// Version 1 files ({ kind, version:1, savedAt, grid, bbox, forcing, bathymetry })
// are still read. Differences when reading ANY version:
//   · if the file has a valid bbox, dx/dy are recomputed from it (v1 files
//     stored them rounded to whole metres: 11 × 12 m for a 10.64 × 11.75 m cell);
//   · unknown top-level keys are ignored — that includes the old per-cell
//     "mesh resolution" layer (sizing / mesh / resolution), which no longer exists.
//
// Compression (Int16 + deflate, 815 kB → 100 kB) was considered and left out:
// CompressionStream is asynchronous and importScenario/exportScenario are
// called synchronously by the app; the published examples already travel
// brotli-compressed. Depths are written with centimetre precision (the sources
// do not reach the decimetre), which alone saves about 14 %.
import { cellSizeFromBbox, gridIssue, normalizeBbox, normalizeRotation, GRID_LIMITS, fmtMetres } from './geo.js';
import { DataError, note } from './messages.js';

export const SCENARIO_KIND    = 'bay-sandbox-scenario';
export const SCENARIO_VERSION = 3;            // newest version this app reads
const VERSION_UNROTATED = 2;                  // what is written when rotation is 0
const MAX_ABS_DEPTH = 12000;   // m: deeper than the Mariana Trench / higher than Everest is a corrupt file

// Forcing keys the app knows, with their type. A known key with a wrong value
// is dropped (the panel then uses its default) and reported in `warnings`;
// unknown keys are kept as they are so that newer parameters survive.
const BOUNDARY = ['wall', 'open', 'sponge', 'forced'];
const FORCING_SPEC = {
  wind_speed: 'number', wind_direction: 'number', pressure_anomaly: 'number',
  wave_amplitude: 'number', wave_period: 'positive', wave_angle: 'number',
  tide_duration_mode: ['continuous', 'periods', 'minutes'],
  tide_duration_value: 'positive',
  bnd_south: BOUNDARY, bnd_north: BOUNDARY, bnd_west: BOUNDARY, bnd_east: BOUNDARY,
  sponge_width: 'nonneg',
  ic_type: 'string', eta_perturbation: 'number',
};
// Values written when the caller gives no forcing: no initial perturbation.
export const NEUTRAL_INITIAL_CONDITION = { ic_type: 'none', eta_perturbation: 0 };

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = v => typeof v === 'number' && Number.isFinite(v);

function cleanForcing(forcing, warnings) {
  if (forcing === undefined || forcing === null) return {};
  if (!isObj(forcing)) { warnings.push(note('scenario.forcing-not-object', 'The forcing block is not an object and was ignored.')); return {}; }
  const out = {};
  for (const [k, v] of Object.entries(forcing)) {
    const spec = FORCING_SPEC[k];
    let ok;
    if (spec === 'number')        ok = isNum(v);
    else if (spec === 'positive') ok = isNum(v) && v > 0;
    else if (spec === 'nonneg')   ok = isNum(v) && v >= 0;
    else if (spec === 'string')   ok = typeof v === 'string' && v.length > 0 && v.length < 64;
    else if (Array.isArray(spec)) ok = spec.includes(v);
    else                          ok = v !== undefined && !(typeof v === 'number' && !Number.isFinite(v));
    if (ok) out[k] = v;
    else warnings.push(note('scenario.forcing-invalid', `Forcing parameter "${k}" has an invalid value (${JSON.stringify(v)}) and was ignored.`, { key: k, value: JSON.stringify(v) ?? String(v) }));
  }
  return out;
}

function cleanProbes(probes, nx, ny, warnings) {
  if (probes === undefined || probes === null) return [];
  if (!Array.isArray(probes)) { warnings.push(note('scenario.probes-not-list', 'The probes block is not a list and was ignored.')); return []; }
  const out = [];
  probes.forEach((p, n) => {
    if (isObj(p) && Number.isInteger(p.i) && Number.isInteger(p.j) && p.i >= 0 && p.i < nx && p.j >= 0 && p.j < ny)
      out.push({ ...p });
    else warnings.push(note('scenario.probe-invalid', `Probe ${n + 1} is outside the grid or malformed and was ignored.`, { n: n + 1 }));
  });
  return out;
}

// Plain object ready for JSON.stringify. Throws if the data cannot be saved
// faithfully (invalid grid, NaN/Infinity in the bathymetry).
export function buildScenarioObject({ grid, bbox, rotation, forcing, bathy, sim, probes, source, name } = {}) {
  const gp = gridIssue(grid);
  if (gp) throw new DataError('scenario.save-grid', `Cannot save the scenario: ${gp.message}`, { why: gp });
  if (!bathy || bathy.length !== grid.nx * grid.ny)
    throw new DataError('scenario.save-length', `Cannot save the scenario: the bathymetry has ${bathy?.length ?? 0} values and the grid ${grid.nx * grid.ny} cells.`,
      { have: bathy?.length ?? 0, need: grid.nx * grid.ny });
  const bathymetry = new Array(bathy.length);
  for (let k = 0; k < bathy.length; k++) {
    const v = bathy[k];
    if (!Number.isFinite(v))
      throw new DataError('scenario.save-nan', `Cannot save the scenario: the bathymetry has a non-numeric value at cell ${k} (row ${Math.floor(k / grid.nx)}, column ${k % grid.nx}).`,
        { k, row: Math.floor(k / grid.nx), col: k % grid.nx });
    bathymetry[k] = Math.round(v * 100) / 100;       // centimetres
  }
  const w = [];
  const box = normalizeBbox(bbox);
  if (rotation !== undefined && rotation !== null && !(typeof rotation === 'number' && Number.isFinite(rotation)))
    throw new DataError('scenario.save-rotation', `Cannot save the scenario: the rotation is not a number (${String(rotation)}).`, { value: String(rotation) });
  const rot = box ? normalizeRotation(rotation ?? 0) : 0;     // without a box there is nothing to rotate
  return {
    kind:    SCENARIO_KIND,
    version: rot ? SCENARIO_VERSION : VERSION_UNROTATED,
    savedAt: new Date().toISOString(),
    name:    typeof name === 'string' && name ? name : null,
    grid:    { nx: grid.nx, ny: grid.ny, dx: grid.dx, dy: grid.dy },
    bbox:    box,
    ...(rot ? { rotation: rot } : {}),
    forcing: { ...NEUTRAL_INITIAL_CONDITION, ...cleanForcing(forcing, w) },
    sim:     isObj(sim) ? sim : {},
    probes:  cleanProbes(probes, grid.nx, grid.ny, w),
    source:  isObj(source) ? source : {},
    bathymetry,
  };
}

// Returns a Blob ready to download.
export function exportScenario(args) {
  return new Blob([JSON.stringify(buildScenarioObject(args))], { type: 'application/json' });
}

// Parse and validate a scenario. Throws DataError (coded, see messages.js).
// Returns
//   { grid: { nx, ny, dx, dy }, bbox, rotation, forcing, bathy: Float32Array,
//     sim, probes, source, name, version, savedAt,
//     cellSizeSource: 'bbox' | 'file',   where dx/dy came from
//     storedCell: { dx, dy } | null,     what the file said, if it differs
//     warnings: [{ code, message, data }] }   things ignored or corrected (messages.js)
export function importScenario(text) {
  let obj;
  try { obj = JSON.parse(text); }
  catch {
    if (/^\s*</.test(String(text)))
      throw new DataError('scenario.html', 'This is a web page, not a scenario file (the file was probably not found).');
    throw new DataError('scenario.not-json', 'Invalid scenario file (not valid JSON).');
  }
  return parseScenarioObject(obj);
}

export function parseScenarioObject(obj) {
  if (!isObj(obj) || obj.kind !== SCENARIO_KIND)
    throw new DataError('scenario.not-scenario', 'Not a Bay Sandbox scenario file.');
  const { version } = obj;
  if (!Number.isInteger(version) || version < 1)
    throw new DataError('scenario.bad-version', `Scenario file without a valid format version (found ${JSON.stringify(version)}).`, { found: JSON.stringify(version) ?? String(version) });
  if (version > SCENARIO_VERSION)
    throw new DataError('scenario.newer', `This scenario was saved with a newer version of Bay Sandbox (format ${version}; this app reads up to ${SCENARIO_VERSION}). Reload the page to get the latest app.`,
      { version, max: SCENARIO_VERSION });

  const warnings = [];
  const g = obj.grid;
  if (!isObj(g)) throw new DataError('scenario.no-grid', 'Scenario file missing grid metadata.');
  const { nx, ny } = g;
  const L = GRID_LIMITS;
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < L.minCells || ny < L.minCells)
    throw new DataError('scenario.grid-size', `Invalid grid size in the scenario: nx=${JSON.stringify(nx)}, ny=${JSON.stringify(ny)} (two whole numbers ≥ ${L.minCells} are required).`,
      { nx: JSON.stringify(nx) ?? String(nx), ny: JSON.stringify(ny) ?? String(ny), min: L.minCells });
  if (nx > L.maxCellsPerSide || ny > L.maxCellsPerSide || nx * ny > L.maxCells)
    throw new DataError('scenario.grid-too-large', `Grid too large in the scenario: ${nx}×${ny} cells.`, { nx, ny });

  // Cell size: the bbox is the truth, dx/dy are derived from it.
  let bbox = null;
  if (obj.bbox !== null && obj.bbox !== undefined) {
    bbox = normalizeBbox(obj.bbox);
    if (!bbox && !(isObj(obj.bbox) && Object.keys(obj.bbox).length === 0))
      warnings.push(note('scenario.bbox-invalid', 'The geographic box of the scenario is invalid and was ignored.'));
  }
  let dx = g.dx, dy = g.dy, cellSizeSource = 'file', storedCell = null;
  if (bbox) {
    ({ dx, dy } = cellSizeFromBbox(bbox, nx, ny));
    cellSizeSource = 'bbox';
    if (isNum(g.dx) && isNum(g.dy) && (Math.abs(g.dx - dx) > 1e-6 * dx || Math.abs(g.dy - dy) > 1e-6 * dy)) {
      storedCell = { dx: g.dx, dy: g.dy };
      if (Math.abs(g.dx - dx) > 0.005 * dx || Math.abs(g.dy - dy) > 0.005 * dy)
        warnings.push(note('scenario.cell-recomputed', `Cell size recomputed from the geographic box: ${fmtMetres(dx)} × ${fmtMetres(dy)} m (the file said ${fmtMetres(g.dx)} × ${fmtMetres(g.dy)} m).`,
          { dx: Number(fmtMetres(dx)), dy: Number(fmtMetres(dy)), fdx: Number(fmtMetres(g.dx)), fdy: Number(fmtMetres(g.dy)) }));
    }
  }
  // Rotation: only version 3 carries it, and there it is mandatory and finite.
  let rotation = 0;
  if (version >= 3) {
    if (typeof obj.rotation !== 'number' || !Number.isFinite(obj.rotation))
      throw new DataError('scenario.bad-rotation', `Scenario file with an invalid rotation (${JSON.stringify(obj.rotation) ?? String(obj.rotation)}): it cannot be placed on the map.`,
        { value: JSON.stringify(obj.rotation) ?? String(obj.rotation) });
    rotation = normalizeRotation(obj.rotation);
    if (rotation && !bbox) {
      warnings.push(note('scenario.rotation-no-bbox', `The scenario has a rotation (${rotation}°) but no geographic box: the rotation was ignored.`, { rotation }));
      rotation = 0;
    }
  }
  const gp = gridIssue({ nx, ny, dx, dy });
  if (gp) throw new DataError('scenario.invalid', `Invalid scenario: ${gp.message}`, { why: gp });

  const b = obj.bathymetry;
  if (!Array.isArray(b))
    throw new DataError('scenario.no-bathy', 'Scenario file without a bathymetry array.');
  if (b.length !== nx * ny)
    throw new DataError('scenario.length', `Scenario bathymetry length mismatch (expected ${nx}×${ny} = ${nx * ny} values, got ${b.length}).`, { nx, ny, need: nx * ny, have: b.length });
  const bathy = new Float32Array(b.length);
  for (let k = 0; k < b.length; k++) {
    const v = b[k];
    // typeof check first: Number(null) would be 0 and silently become sea level
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > MAX_ABS_DEPTH)
      throw new DataError('scenario.bad-value', `Scenario bathymetry has an invalid value at cell ${k} (row ${Math.floor(k / nx)}, column ${k % nx}): ${JSON.stringify(v) ?? String(v)}. Every value must be a number in metres.`,
        { k, row: Math.floor(k / nx), col: k % nx, value: JSON.stringify(v) ?? String(v) });
    bathy[k] = v;
  }

  return {
    grid: { nx, ny, dx, dy },
    bbox,
    rotation,
    forcing: cleanForcing(obj.forcing, warnings),
    bathy,
    sim:     isObj(obj.sim) ? obj.sim : {},
    probes:  cleanProbes(obj.probes, nx, ny, warnings),
    source:  isObj(obj.source) ? obj.source : {},
    name:    typeof obj.name === 'string' ? obj.name : null,
    version,
    savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : null,
    cellSizeSource, storedCell,
    warnings,
  };
}
