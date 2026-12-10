// Pure grid / bounding-box maths shared by the whole data layer (no React, no
// DOM, no import.meta: importable from Node tests).
//
// Conventions: bbox = { west, south, east, north } in degrees (EPSG:4326),
// grid = { nx, ny, dx, dy } with dx/dy in metres as REAL numbers. dx and dy are
// never rounded: resonance periods scale with length, so rounding 6.41 m to 6 m
// shifts every period by 6 %. Round only when displaying (see fmtMetres).
//
// Grid axes: i grows to the RIGHT, j grows DOWNWARD; cell (i, j) has its centre
// at the grid position (i + 0.5, j + 0.5). A grid position (fx, fy) is in cell
// units: fx in 0…nx, fy in 0…ny.
//
// Rotation. `bbox` is always the UNROTATED frame; `rotation` (degrees, clockwise,
// in (−180, 180]) is the compass bearing the grid's "up" (−j) points to. The real
// domain is the bbox turned about its centre in the local metric plane
//   x_east = R·cos(latC)·Δlon,  y_north = R·Δlat      (latC = centre latitude)
// so its size in metres — and therefore dx, dy — does not depend on the rotation.
// With rotation 0: i grows eastward, j = 0 is NORTH and j grows southward, and
// every formula below reduces EXACTLY (bit for bit) to the old linear ones.
// gridToLonLat / lonLatToGrid are the ONLY place where grid positions and
// geographic coordinates are converted; toGridBearing is the only place where a
// compass bearing is converted to grid axes.
import { note, toError } from './messages.js';

export const EARTH_RADIUS = 6371000;          // m, mean radius (the single value used everywhere)
const RAD = Math.PI / 180;

// Limits that keep a grid usable by the solver and the canvas.
export const GRID_LIMITS = {
  minCells: 4,              // per side
  maxCellsPerSide: 2000,
  maxCells: 1_000_000,      // nx*ny
  minCellM: 0.1,            // m
  maxCellM: 100_000,        // m
  maxAspect: 20,            // max(dx/dy, dy/dx)
};
// Smallest cell we let a *download* produce: finer than this no public source
// has data and the solver's time step collapses.
export const MIN_DOWNLOAD_CELL_M = 1;

export function isFiniteNumber(v) { return typeof v === 'number' && Number.isFinite(v); }

// A usable bbox: four finite numbers, west < east, south < north, in range.
export function isValidBbox(b) {
  return !!b && typeof b === 'object'
    && isFiniteNumber(b.west) && isFiniteNumber(b.south)
    && isFiniteNumber(b.east) && isFiniteNumber(b.north)
    && b.east > b.west && b.north > b.south
    && b.south >= -90 && b.north <= 90 && b.west >= -180 && b.east <= 180;
}

// Returns a clean copy { west, south, east, north } or null.
export function normalizeBbox(b) {
  return isValidBbox(b) ? { west: b.west, south: b.south, east: b.east, north: b.north } : null;
}

// Size of the box in metres (width measured along its central parallel).
export function bboxSizeMetres(b) {
  const latC = (b.south + b.north) / 2;
  return {
    width:  EARTH_RADIUS * (b.east - b.west) * RAD * Math.cos(latC * RAD),
    height: EARTH_RADIUS * (b.north - b.south) * RAD,
  };
}

// Cell size of an nx*ny grid laid over a bbox. Not rounded.
export function cellSizeFromBbox(b, nx, ny) {
  const { width, height } = bboxSizeMetres(b);
  return { dx: width / nx, dy: height / ny };
}

// Same for a synthetic domain given by its spans in degrees.
export function cellSizeFromSpan(lonSpan, latSpan, latCenter, nx, ny) {
  return {
    dx: EARTH_RADIUS * Math.abs(lonSpan) * RAD * Math.cos(latCenter * RAD) / nx,
    dy: EARTH_RADIUS * Math.abs(latSpan) * RAD / ny,
  };
}

// Returns null when the grid is usable, otherwise a coded message
// { code, message, data } (see messages.js) that says what is wrong.
export function gridIssue(g) {
  const L = GRID_LIMITS;
  if (!g || typeof g !== 'object') return note('grid.missing', 'Missing grid metadata.');
  const { nx, ny, dx, dy } = g;
  if (!Number.isInteger(nx) || !Number.isInteger(ny))
    return note('grid.not-integer', `Grid size must be two whole numbers (got nx=${show(nx)}, ny=${show(ny)}).`, { nx: show(nx), ny: show(ny) });
  if (nx < L.minCells || ny < L.minCells)
    return note('grid.too-small', `Grid too small: ${nx}×${ny} cells (minimum ${L.minCells} per side).`, { nx, ny, min: L.minCells });
  if (nx > L.maxCellsPerSide || ny > L.maxCellsPerSide || nx * ny > L.maxCells)
    return note('grid.too-large', `Grid too large: ${nx}×${ny} cells (maximum ${L.maxCellsPerSide} per side and ${L.maxCells.toLocaleString('en')} in total).`,
      { nx, ny, maxSide: L.maxCellsPerSide, maxCells: L.maxCells });
  if (!isFiniteNumber(dx) || !isFiniteNumber(dy) || dx <= 0 || dy <= 0)
    return note('grid.cell-invalid', `Cell size must be two positive numbers in metres (got dx=${show(dx)}, dy=${show(dy)}).`, { dx: show(dx), dy: show(dy) });
  if (Math.min(dx, dy) < L.minCellM)
    return note('grid.cell-too-small', `Cells of ${fmtMetres(Math.min(dx, dy))} m are too small to simulate (minimum ${L.minCellM} m).`,
      { cell: Number(fmtMetres(Math.min(dx, dy))), min: L.minCellM });
  if (Math.max(dx, dy) > L.maxCellM)
    return note('grid.cell-too-large', `Cells of ${fmtMetres(Math.max(dx, dy))} m are too large (maximum ${L.maxCellM / 1000} km).`,
      { cell: Number(fmtMetres(Math.max(dx, dy))), maxKm: L.maxCellM / 1000 });
  if (Math.max(dx / dy, dy / dx) > L.maxAspect)
    return note('grid.elongated', `Cells are too elongated (${fmtMetres(dx)} × ${fmtMetres(dy)} m; maximum ratio ${L.maxAspect}:1).`,
      { dx: Number(fmtMetres(dx)), dy: Number(fmtMetres(dy)), max: L.maxAspect });
  return null;
}

// Same check as plain English text (or null). Kept for callers that only log.
export function gridProblem(g) { return gridIssue(g)?.message ?? null; }

// Throws (DataError) if the grid is unusable; returns a clean { nx, ny, dx, dy }.
export function assertGrid(g) {
  const p = gridIssue(g);
  if (p) throw toError(p);
  return { nx: g.nx, ny: g.ny, dx: g.dx, dy: g.dy };
}

// Decide the cell size of a loaded domain. The bbox is the truth and dx/dy are
// derived from it; a stored dx/dy is only used when there is no bbox (synthetic
// domains). `source` tells which one was used.
export function resolveCellSize({ nx, ny, bbox, dx, dy }) {
  const b = normalizeBbox(bbox);
  if (b) return { ...cellSizeFromBbox(b, nx, ny), bbox: b, source: 'bbox' };
  return { dx, dy, bbox: null, source: 'file' };
}

// Grid whose cells are (nearly) square on the ground: `nLong` cells along the
// longer side of the box (in metres, i.e. with the cos(lat) correction) and the
// other side derived from the aspect ratio.
export function gridForBbox(b, nLong) {
  const { width, height } = bboxSizeMetres(b);
  const min = GRID_LIMITS.minCells;
  if (width >= height) return { nx: nLong, ny: Math.max(min, Math.round(nLong * height / width)) };
  return { ny: nLong, nx: Math.max(min, Math.round(nLong * width / height)) };
}

// Validate a download box BEFORE any request is made.
//   service: entry of BATHY_SERVICES (optional) — uses .extent and .maxSpanDeg
// Returns { ok: true } or { ok: false, code, message, data } (key err.bbox.<code>).
//   codes: 'incomplete' | 'inverted' | 'zero-area' | 'out-of-range'
//          | 'cell-too-small' | 'out-of-coverage' | 'too-large'
export function checkDownloadBbox(b, { nx, ny, service } = {}) {
  const bad = (code, message, data = {}) => ({ ok: false, code, message, data });
  if (!b || ![b.west, b.south, b.east, b.north].every(isFiniteNumber))
    return bad('incomplete', 'Fill in the four coordinates of the box (decimal degrees).');
  if (b.east === b.west || b.north === b.south)
    return bad('zero-area', 'The box has zero area: drag a rectangle on the map or type different West/East and South/North values.');
  if (b.east < b.west || b.north < b.south)
    return bad('inverted', 'West must be smaller than East and South smaller than North (swap the values).');
  if (b.south < -90 || b.north > 90 || b.west < -180 || b.east > 180)
    return bad('out-of-range', 'Coordinates out of range: longitude must be within −180…180 and latitude within −90…90 (boxes across the antimeridian are not supported).');
  if (Number.isInteger(nx) && Number.isInteger(ny)) {
    const { dx, dy } = cellSizeFromBbox(b, nx, ny);
    if (Math.min(dx, dy) < MIN_DOWNLOAD_CELL_M)
      return bad('cell-too-small', `With this box the cells would be ${fmtMetres(dx)} × ${fmtMetres(dy)} m. Pick a larger box or a smaller grid (minimum cell ${MIN_DOWNLOAD_CELL_M} m).`,
        { dx: Number(fmtMetres(dx)), dy: Number(fmtMetres(dy)), min: MIN_DOWNLOAD_CELL_M });
  }
  const ex = service?.extent;
  if (ex && (b.west < ex.west || b.east > ex.east || b.south < ex.south || b.north > ex.north))
    return bad('out-of-coverage', `${service.shortLabel ?? service.label} only covers longitude ${ex.west}…${ex.east} and latitude ${ex.south}…${ex.north}. Move the box or use the global source.`,
      { s: service.shortLabel ?? service.label, west: ex.west, east: ex.east, south: ex.south, north: ex.north });
  const maxSpan = service?.maxSpanDeg;
  if (maxSpan) {
    const lon = b.east - b.west, lat = b.north - b.south;
    if (lon > maxSpan.lon || lat > maxSpan.lat)
      return bad('too-large', `Box too large for ${service.shortLabel ?? service.label}: ${lon.toFixed(2)}° × ${lat.toFixed(2)}° (maximum ${maxSpan.lon}° × ${maxSpan.lat}°). Draw a smaller box.`,
        { s: service.shortLabel ?? service.label, lon: Number(lon.toFixed(2)), lat: Number(lat.toFixed(2)), maxLon: maxSpan.lon, maxLat: maxSpan.lat });
  }
  return { ok: true };
}

// Text of a coordinate field → number, or NaN while it is empty or half-typed
// ('', '-', '3.', 'abc'). Never 0 by default: that moved the box to the equator.
// Accepts a decimal comma.
export function parseCoordinate(text) {
  const t = String(text ?? '').trim().replace(',', '.');
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) && !/^[-+]?\d+\.$/.test(t) ? Number(t) : NaN;
}

// Display helper: 11.21 -> "11.2", 6.41 -> "6.4", 450.3 -> "450", 0.75 -> "0.75".
export function fmtMetres(v) {
  if (!isFiniteNumber(v)) return '?';
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(0) : a >= 1 ? v.toFixed(1) : v.toFixed(2);
}

function show(v) { return typeof v === 'string' ? JSON.stringify(v) : String(v); }

// ---------------------------------------------------------------------------
// Rotated domains
// ---------------------------------------------------------------------------

// Any number → degrees in (−180, 180]; not a finite number → 0.
export function normalizeRotation(deg) {
  if (!isFiniteNumber(deg)) return 0;
  let r = deg % 360;
  if (r > 180) r -= 360; else if (r <= -180) r += 360;
  return r === 0 ? 0 : r;          // no −0
}

// Local metric frame of a (possibly rotated) domain.
function frame(bbox, rotation) {
  const latC = (bbox.south + bbox.north) / 2, lonC = (bbox.west + bbox.east) / 2;
  const t = rotation * RAD;
  return {
    lonC, latC, cos: Math.cos(t), sin: Math.sin(t),
    kx: EARTH_RADIUS * RAD * Math.cos(latC * RAD),     // metres per degree of longitude
    ky: EARTH_RADIUS * RAD,                            // metres per degree of latitude
    ...bboxSizeMetres(bbox),
  };
}

// Grid position (fx, fy) → { lon, lat }, or null when the domain has no bbox.
// The centre of cell (i, j) is gridToLonLat(i + 0.5, j + 0.5, …).
export function gridToLonLat(fx, fy, grid, bbox, rotation = 0) {
  if (!bbox) return null;
  if (!rotation)                   // the formulas used before rotation existed, verbatim
    return {
      lon: bbox.west + (fx / grid.nx) * (bbox.east - bbox.west),
      lat: bbox.north - (fy / grid.ny) * (bbox.north - bbox.south),
    };
  const f = frame(bbox, rotation);
  const xr = (fx / grid.nx - 0.5) * f.width;          // metres to the RIGHT of the centre
  const yu = (0.5 - fy / grid.ny) * f.height;         // metres UP from the centre
  return {
    lon: f.lonC + (xr * f.cos + yu * f.sin) / f.kx,   // "up" points to bearing θ: (sin θ, cos θ) in (east, north)
    lat: f.latC + (-xr * f.sin + yu * f.cos) / f.ky,
  };
}

// { lon, lat } → grid position { fx, fy } (not clamped: may fall outside 0…nx, 0…ny).
export function lonLatToGrid(lon, lat, grid, bbox, rotation = 0) {
  if (!bbox) return null;
  if (!rotation)
    return {
      fx: (lon - bbox.west) / (bbox.east - bbox.west) * grid.nx,
      fy: (bbox.north - lat) / (bbox.north - bbox.south) * grid.ny,
    };
  const f = frame(bbox, rotation);
  const e = (lon - f.lonC) * f.kx, n = (lat - f.latC) * f.ky;
  return {
    fx: ((e * f.cos - n * f.sin) / f.width + 0.5) * grid.nx,
    fy: (0.5 - (e * f.sin + n * f.cos) / f.height) * grid.ny,
  };
}

// The four corners of the domain, in grid order (top-left, top-right,
// bottom-right, bottom-left), and the axis-aligned box that encloses them.
// With rotation 0 the envelope is the bbox itself (same numbers).
export function rotatedFootprint(bbox, rotation = 0) {
  const g = { nx: 1, ny: 1 };
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([fx, fy]) => gridToLonLat(fx, fy, g, bbox, rotation));
  const lons = corners.map(c => c.lon), lats = corners.map(c => c.lat);
  return {
    corners,
    envelope: rotation
      ? { west: Math.min(...lons), south: Math.min(...lats), east: Math.max(...lons), north: Math.max(...lats) }
      : { west: bbox.west, south: bbox.south, east: bbox.east, north: bbox.north },
  };
}

// Compass bearing (degrees clockwise from geographic north) → bearing relative to
// the grid's "up", in 0…360. This is what the solver understands: it believes
// that "up" is north. With rotation 0 the value is returned untouched.
export function toGridBearing(bearing, rotation = 0) {
  if (!rotation) return bearing;
  return (((bearing - rotation) % 360) + 360) % 360;
}

// Compass bearing a side of the grid faces (outward normal). Sides keep their
// historical names: north = top, east = right, south = bottom, west = left.
const SIDE_OFFSET = { north: 0, east: 90, south: 180, west: 270 };
export function sideBearing(side, rotation = 0) {
  return (((SIDE_OFFSET[side] + rotation) % 360) + 360) % 360;
}
