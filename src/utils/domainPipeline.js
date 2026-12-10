// From "what the user asked for" to "a domain ready to load": the download
// pipeline, without React (the dialog calls it; Node tests call it too).
//
//   const plan = planDownload({ bbox, rotation, nx, ny });
//   const raw  = await downloadRaster(serviceId, plan, { signal });       // WCS
//   const dom  = await finishDomain(raw, { coast, fillDepth, signal });   // WMS coast + fill (+ resample)
//
// `raw` can be kept and handed to finishDomain again (the "retry the coastline"
// button): the raster is not downloaded twice.
//
// ROTATED DOMAINS. The services only know axis-aligned boxes, so for a rotation
// ≠ 0 the unchanged pipeline (WCS raster → WMS coastline mask → fill) runs on the
// ENVELOPE — the axis-aligned box that encloses the rotated domain — on a working
// grid at least as fine as the target, and the result is resampled ONCE onto the
// rotated grid (resampleToRotated). With rotation 0 the working grid IS the
// target grid: nothing is resampled and every number is what it was before
// rotation existed.
import { GRID_LIMITS, bboxSizeMetres, cellSizeFromBbox, checkDownloadBbox, gridToLonLat, isValidBbox, normalizeRotation, rotatedFootprint } from './geo.js';
import { note } from './messages.js';

// Limits of the WORKING grid of a rotated download. It holds up to twice the
// cells of the target (a square at 45°: (√2)² = 2), so it has limits of its own,
// the same figures the solver grid has: the largest grid the dialog offers
// (700 cells on the long side) needs at most 991 × 991 = 982 081 working cells,
// inside them. A larger request (only possible by calling this module directly)
// is not refused: the working grid is coarsened to fit and a warning says so.
export const WORK_GRID_LIMITS = { maxCellsPerSide: GRID_LIMITS.maxCellsPerSide, maxCells: GRID_LIMITS.maxCells };

// What will be requested.
//   target  the grid the user gets: { bbox (unrotated frame), rotation, nx, ny }
//   work    the axis-aligned grid the services are asked for: { bbox, nx, ny }.
//           rotation 0 → identical to the target; otherwise the envelope, with
//           square cells no coarser than the finer side of a target cell.
//   rotated true when a resampling step is needed
//   notices warnings born here ('work-grid-coarse')
export function planDownload({ bbox, rotation = 0, nx, ny }) {
  const rot = normalizeRotation(rotation);
  const target = { bbox: { west: bbox.west, south: bbox.south, east: bbox.east, north: bbox.north }, rotation: rot, nx, ny };
  if (!rot || !isValidBbox(bbox) || !Number.isInteger(nx) || !Number.isInteger(ny))
    return { target, work: { bbox: { ...target.bbox }, nx, ny }, rotated: false, notices: [] };

  const { envelope } = rotatedFootprint(bbox, rot);
  const { dx, dy } = cellSizeFromBbox(bbox, nx, ny);
  const cell = Math.min(dx, dy);
  const { width, height } = bboxSizeMetres(envelope);
  let wnx = Math.max(GRID_LIMITS.minCells, Math.ceil(width / cell - 1e-9));
  let wny = Math.max(GRID_LIMITS.minCells, Math.ceil(height / cell - 1e-9));
  const notices = [];
  const L = WORK_GRID_LIMITS;
  const shrink = Math.max(wnx / L.maxCellsPerSide, wny / L.maxCellsPerSide, Math.sqrt(wnx * wny / L.maxCells));
  if (shrink > 1) {
    wnx = Math.max(GRID_LIMITS.minCells, Math.floor(wnx / shrink));
    wny = Math.max(GRID_LIMITS.minCells, Math.floor(wny / shrink));
    const got = Math.max(width / wnx, height / wny);
    notices.push({ level: 'warning', ...note('work-grid-coarse',
      `The rotated domain would need a working grid larger than the limit: the data were downloaded with cells of ${got.toFixed(1)} m ` +
      `instead of ${cell.toFixed(1)} m, so the detail is coarser than the grid. Use a smaller grid or a smaller box.`,
      { got: Number(got.toFixed(1)), want: Number(cell.toFixed(1)) }) });
  }
  return { target, work: { bbox: envelope, nx: wnx, ny: wny }, rotated: true, notices };
}

// Validate a download BEFORE any request: the box as typed first (so the message
// talks about the user's numbers), then what will really be asked of the service —
// for a rotated domain, the envelope and its working grid.
// Returns the same shape as checkDownloadBbox.
export function checkDownload({ bbox, rotation = 0, nx, ny, service } = {}) {
  const rot = normalizeRotation(rotation);
  if (!rot) return checkDownloadBbox(bbox, { nx, ny, service });
  const own = checkDownloadBbox(bbox, { nx, ny });
  if (!own.ok) return own;
  const { work } = planDownload({ bbox, rotation: rot, nx, ny });
  return checkDownloadBbox(work.bbox, { nx: work.nx, ny: work.ny, service });
}

// Bathymetry raster of the plan's working grid. Throws BathyError.
//   options: as fetchBathymetryDetailed ({ signal, fetchImpl, … })
export async function downloadRaster(serviceId, plan, options = {}) {
  const { fetchBathymetryDetailed } = await import('./bathyApi.js');
  const { bbox, nx, ny } = plan.work;
  const { data, info } = await fetchBathymetryDetailed(serviceId, { ...bbox, nx, ny }, options);
  return { serviceId, plan, data, info };
}

// Resample an axis-aligned raster (the working grid) onto a rotated grid.
//   src     { data: Float32Array, filled: Uint8Array|null } on work = { bbox, nx, ny }
//   target  { bbox, rotation, nx, ny }
// Each target cell centre is located with geo.gridToLonLat (the same function the
// interface uses to read coordinates). Wet or dry is decided by the NEAREST
// source cell, and the depth is interpolated bilinearly using only the
// neighbours of that same kind (weights renormalised), so the coastline is not
// smeared: a wet cell never takes height from land and vice versa. `filled` is
// taken from the nearest cell.
export function resampleToRotated(src, work, target) {
  const { nx, ny, bbox, rotation } = target;
  const w = work.nx, h = work.ny, wb = work.bbox, sd = src.data, sf = src.filled;
  const data = new Float32Array(nx * ny), filled = sf ? new Uint8Array(nx * ny) : null;
  const kx = w / (wb.east - wb.west), ky = h / (wb.north - wb.south);
  const clamp = (v, hi) => (v < 0 ? 0 : v > hi ? hi : v);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const { lon, lat } = gridToLonLat(i + 0.5, j + 0.5, target, bbox, rotation);
      const ex = (lon - wb.west) * kx, ey = (wb.north - lat) * ky;        // position on the working grid, in cells
      const n = clamp(Math.floor(ey), h - 1) * w + clamp(Math.floor(ex), w - 1);
      const wet = sd[n] < 0;
      const sx = clamp(ex - 0.5, w - 1), sy = clamp(ey - 0.5, h - 1);     // in units of cell centres
      const x0 = Math.min(w - 1, Math.floor(sx)), y0 = Math.min(h - 1, Math.floor(sy));
      const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
      const fx = sx - x0, fy = sy - y0;
      let sum = 0, wsum = 0;
      const take = (k, wt) => { const v = sd[k]; if (wt > 0 && (v < 0) === wet) { sum += wt * v; wsum += wt; } };
      take(y0 * w + x0, (1 - fx) * (1 - fy)); take(y0 * w + x1, fx * (1 - fy));
      take(y1 * w + x0, (1 - fx) * fy);       take(y1 * w + x1, fx * fy);
      const k = j * nx + i;
      data[k] = wsum > 0 ? sum / wsum : sd[n];
      if (filled) filled[k] = sf[n];
    }
  }
  return { data, filled };
}

// Coastline step on a downloaded raster and, for a rotated plan, the resampling.
// Resolves to
//   { data, nx, ny, bbox, rotation, notices, info: { bathy, osm, filled }, source }
// everything on the TARGET grid: for a rotated domain `filled` and the "sea
// cells filled" statistics (osm.stats, the 'sea-filled' notice and its level,
// source.sea_cells_filled) are recomputed after resampling, so they count cells
// of the grid the user sees.
// notices: [{ level: 'info' | 'warning', code, message, data }] (see notices.js);
// source: provenance block written into scenario files.
// Only a cancellation rejects (code 'aborted').
//   options: { coast (default true), fillDepth, signal, onStage('coastline'),
//              wms: options for fetchCoastLineImage (tests) }
export async function finishDomain(raw, { coast = true, fillDepth, signal, onStage, wms } = {}) {
  const { serviceId, plan, data, info } = raw;
  const { target, work } = plan;
  const notices = [...plan.notices, ...info.warnings.map(w => ({ level: 'warning', ...w }))];
  let out = data, osm = { status: 'off', source: null, code: null, message: '', stats: null, tried: [] }, filled = null;
  if (coast) {
    onStage?.('coastline');
    const { applyOsmCoastlineMask } = await import('./osmCoastline.js');
    const r = await applyOsmCoastlineMask(data, { bbox: work.bbox, nx: work.nx, ny: work.ny, fillDepth, signal, wms });
    out = r.data; osm = r.osm; filled = r.filled;
  }
  if (plan.rotated) {
    // also when the coastline is off or unavailable: the raster still has to be turned
    const r = resampleToRotated({ data: out, filled }, work, target);
    out = r.data; filled = r.filled;
    if (osm.status === 'applied') {
      const { fillStats, appliedMessage } = await import('./osmCoastline.js');
      const stats = fillStats(out, filled, target.nx, target.ny, osm.stats.fillDepth);
      osm = { ...osm, stats, workStats: osm.stats, message: appliedMessage(stats) };
    }
  }
  // every coastline notice says which server was used (data.source) and which failed (data.tried)
  const cdata = { source: osm.source, tried: osm.tried };
  if (osm.status === 'unavailable')
    notices.push({ level: 'warning', ...note('osm-unavailable', osm.message, cdata) });
  else if (osm.status === 'no-coastline')
    notices.push({ level: 'info', ...note('osm-no-coastline', osm.message, cdata) });
  else if (osm.stats?.seaFilled > 0)
    notices.push({ level: osm.stats.seaFillSignificant ? 'warning' : 'info', ...note('sea-filled', osm.message, { stats: osm.stats, ...cdata }) });
  return {
    data: out, nx: target.nx, ny: target.ny, bbox: target.bbox, rotation: target.rotation,
    notices,
    info: { bathy: info, osm, filled },              // filled: Uint8Array|null, 1 = water without data
    source: {
      service: serviceId,
      osm_coastline: osm.status,
      osm_coastline_source: osm.source ?? null,      // 'emodnet-wms' | null (older files may name another)
      fill_depth_m: osm.stats ? osm.stats.fillDepth : null,
      sea_cells_filled: osm.stats ? osm.stats.seaFilled : null,
    },
  };
}
