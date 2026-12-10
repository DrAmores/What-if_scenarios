// OSM-coastline-conditioned bathymetry.
//
// GEBCO/EMODnet rasters (~450 m / ~115 m) smear the coastline so harbors look
// bad. This module takes the OpenStreetMap coastline as drawn by the EMODnet
// WMS (coastWms.js: OSM data, served by EMODnet), turns it into a land/sea mask
// on the nx*ny grid and reconciles it with the raster: the mask decides
// land/sea, the raster gives the depths, and sea cells the raster does not see
// get an EXPLICIT fill depth chosen by the user (never an invented average).
//
// The coastline comes ONLY from that WMS. The old vector route (the
// `natural=coastline` ways from a public Overpass server, stitched, clipped and
// rasterised here) was removed: that server bans clients, and the WMS serves the
// same data. Scenario files written by older versions may still say
// `osm_coastline_source: "overpass"`; that is only a label now.
//
// === grid convention ===
// Matches `parseTiff` in bathyApi.js: data[j*nx + i] with row j=0 at NORTH,
// column i=0 at WEST, depth negative = water, positive = land.
//   lon(i) = west  + (i + 0.5) / nx * (east  - west)
//   lat(j) = north - (j + 0.5) / ny * (north - south)
// (for a rotated domain this module works on the axis-aligned ENVELOPE grid;
// the result is resampled afterwards, see domainPipeline.js).

// ---------------------------------------------------------------------------
// 1. Reconcile the OSM mask with the bathy raster.
//    The mask is authoritative for land/sea; depths come from the raster where
//    it has them. Sea cells the raster gives as land (or as exact 0 = "no
//    data") have NO real depth: they get the explicit `fillDepth`.
// ---------------------------------------------------------------------------

export const SEA_MIN_DEPTH = 0.5; // m; forced minimum depth in any mask=sea cell
export const LAND_MIN_ELEV = 0.5; // m; forced minimum elevation in any mask=land cell
// Depth given to sea cells without data when the user does not choose one.
// Deliberately shallow: these cells are harbours and the shore band, and a
// deep invented value (the old domain average gave −21 m inside Portocolom,
// where the real depth is −1.8 m) shortens the periods by a factor of three.
export const DEFAULT_FILL_DEPTH = 2; // m
// Above this share of sea cells without data the result deserves a warning.
export const FILL_WARN_FRACTION = 0.3;
// …and so does a patch without data deeper than this fraction of the domain side.
export const FILL_WARN_GAP = 1 / 8;

// Fill the `unknown` cells of `values` in place.
//   seed   number → every unknown cell starts at exactly that value;
//          'mean' → at the mean of the known in-domain cells (or `fallback`).
//   iters  Jacobi passes over the unknown cells, with the known in-domain cells
//          as fixed values. Each pass carries information exactly one cell (in
//          every direction alike), so with few passes the fill only blends into
//          real data along its rim and stays at the seed everywhere else.
// Returns the number of cells filled.
export function relaxFill(values, inDomain, unknown, nx, ny, { seed = 'mean', iters = 120, fallback = 0 } = {}) {
  let seedValue = seed;
  if (seed === 'mean') {
    let sum = 0, cnt = 0;
    for (let k = 0; k < values.length; k++) {
      if (inDomain[k] && !unknown[k]) { sum += values[k]; cnt++; }
    }
    seedValue = cnt ? sum / cnt : fallback;
  }
  let count = 0;
  for (let k = 0; k < values.length; k++) if (unknown[k]) count++;
  if (!count) return 0;
  const idxs = new Int32Array(count);
  for (let k = 0, n = 0; k < values.length; k++) if (unknown[k]) { values[k] = seedValue; idxs[n++] = k; }

  const next = new Float32Array(count);
  for (let it = 0; it < iters; it++) {
    for (let q = 0; q < count; q++) {
      const k = idxs[q], i = k % nx, j = (k / nx) | 0;
      let s = 0, n = 0;
      if (i > 0      && inDomain[k - 1])  { s += values[k - 1];  n++; }
      if (i < nx - 1 && inDomain[k + 1])  { s += values[k + 1];  n++; }
      if (j > 0      && inDomain[k - nx]) { s += values[k - nx]; n++; }
      if (j < ny - 1 && inDomain[k + nx]) { s += values[k + nx]; n++; }
      next[q] = n ? s / n : values[k];
    }
    for (let q = 0; q < count; q++) values[idxs[q]] = next[q];
  }
  return count;
}

// How far the unknown cells are from data: { max, isolated }.
//   max       largest distance (cells, 4-neighbour steps through unknown cells)
//             from an unknown cell to the nearest known in-domain cell;
//   isolated  unknown cells that cannot reach any known cell (enclosed pools).
export function maxGapToKnown(inDomain, unknown, nx, ny) {
  const N = nx * ny, dist = new Int32Array(N).fill(-1);
  let queue = [], total = 0;
  for (let k = 0; k < N; k++) {
    if (unknown[k]) total++;
    else if (inDomain[k]) { dist[k] = 0; queue.push(k); }
  }
  if (!total) return { max: 0, isolated: 0 };
  let reached = 0, d = 0, max = 0;
  while (queue.length) {
    const next = [];
    d++;
    for (const k of queue) {
      const i = k % nx, j = (k / nx) | 0;
      if (i > 0      && unknown[k - 1]  && dist[k - 1]  < 0) { dist[k - 1]  = d; next.push(k - 1); }
      if (i < nx - 1 && unknown[k + 1]  && dist[k + 1]  < 0) { dist[k + 1]  = d; next.push(k + 1); }
      if (j > 0      && unknown[k - nx] && dist[k - nx] < 0) { dist[k - nx] = d; next.push(k - nx); }
      if (j < ny - 1 && unknown[k + nx] && dist[k + nx] < 0) { dist[k + nx] = d; next.push(k + nx); }
    }
    if (next.length) max = d;
    reached += next.length;
    queue = next;
  }
  return { max, isolated: total - reached };
}

// Clean a user-supplied fill depth (positive metres). Falls back to the default.
export function normalizeFillDepth(v) {
  const d = Math.abs(Number(v));
  return Number.isFinite(d) && d > 0 ? Math.max(SEA_MIN_DEPTH, d) : DEFAULT_FILL_DEPTH;
}

// Build the reconciled bathymetry.
//   options: { fillDepth (m, positive; default DEFAULT_FILL_DEPTH), blendIters }
// Returns { data, filled, stats }:
//   data    Float32Array, same convention as the input
//   filled  Uint8Array per cell: 1 = sea cell WITHOUT real depth (set from
//           fillDepth), 2 = land cell the raster gave as water, 0 = real data
//   stats   { cells, seaCells, landCells, seaFilled, seaFilledFraction,
//             seaFilledMaxGap, seaFilledIsolated, seaFillSignificant,
//             landFilled, fillDepth, seaWithData }
//           seaFilledMaxGap = how far (in cells, through water) the worst
//           filled cell is from a cell with real depth: a few cells is the
//           shore band, dozens is a harbour the source does not see at all.
//           seaFilledIsolated = filled cells in pools with no data at all.
export function reconcileBathyWithMask(bathy, mask, nx, ny, options = {}) {
  const N = nx * ny;
  const out = Float32Array.from(bathy);
  const filled = new Uint8Array(N);
  const fillDepth = normalizeFillDepth(options.fillDepth);
  const blendIters = Number.isInteger(options.blendIters) ? options.blendIters : 6;

  // Land fill: mask says land but raster says water (<0). Land elevation does
  // not enter the solver beyond being dry, so the old smooth fill is kept.
  const landDomain = new Uint8Array(N), landUnknown = new Uint8Array(N);
  let landCells = 0;
  for (let k = 0; k < N; k++) {
    if (mask[k]) { landCells++; landDomain[k] = 1; if (out[k] < 0) { landUnknown[k] = 1; filled[k] = 2; } }
  }
  const landFilled = relaxFill(out, landDomain, landUnknown, nx, ny, { seed: 'mean', iters: 30, fallback: LAND_MIN_ELEV });

  // Sea fill: mask says sea but the raster has no depth there. `>= 0` and not
  // `> 0`: EMODnet returns exact 0 where it has no data, and NaN must not pass.
  const seaDomain = new Uint8Array(N), seaUnknown = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    if (!mask[k]) { seaDomain[k] = 1; if (!(out[k] < 0)) { seaUnknown[k] = 1; filled[k] = 1; } }
  }
  const gap = maxGapToKnown(seaDomain, seaUnknown, nx, ny);
  const seaFilled = relaxFill(out, seaDomain, seaUnknown, nx, ny, { seed: -fillDepth, iters: blendIters });

  // Clamp: enforce mask sign + minimum sea depth / land elevation. This also
  // deepens very shallow cells (raster ~-0.1 m) so wetting/drying doesn't
  // treat them as nearly dry.
  for (let k = 0; k < N; k++) {
    if (mask[k]) { if (!(out[k] >= LAND_MIN_ELEV)) out[k] = LAND_MIN_ELEV; }
    else         { if (!(out[k] <= -SEA_MIN_DEPTH)) out[k] = -SEA_MIN_DEPTH; }
  }
  const seaCells = N - landCells;
  const seaFilledFraction = seaCells ? seaFilled / seaCells : 0;
  return {
    data: out, filled,
    stats: {
      cells: N, seaCells, landCells,
      seaFilled, seaWithData: seaCells - seaFilled,
      seaFilledFraction,
      // Heuristic for the interface: a large share of the water, or a patch
      // reaching deep (an eighth of the domain) away from any real depth.
      seaFillSignificant: seaFilledFraction > FILL_WARN_FRACTION || gap.max > Math.max(nx, ny) * FILL_WARN_GAP,
      seaFilledMaxGap: gap.max, seaFilledIsolated: gap.isolated, landFilled, fillDepth,
    },
  };
}


// Statistics of a reconciled bathymetry, counted on the grid given (same fields
// and same definitions as the `stats` of reconcileBathyWithMask, which it
// reproduces exactly on that function's own output). Used after resampling a
// rotated domain, so that warnings count cells of the grid the user sees.
//   data    reconciled bathymetry (sea < 0, land > 0)
//   filled  Uint8Array as returned by reconcileBathyWithMask (1 = sea without
//           depth, 2 = land the raster gave as water)
export function fillStats(data, filled, nx, ny, fillDepth) {
  const N = nx * ny;
  const seaDomain = new Uint8Array(N), seaUnknown = new Uint8Array(N);
  let seaCells = 0, seaFilled = 0, landFilled = 0;
  for (let k = 0; k < N; k++) {
    if (data[k] < 0) { seaCells++; seaDomain[k] = 1; if (filled[k] === 1) { seaUnknown[k] = 1; seaFilled++; } }
    else if (filled[k] === 2) landFilled++;
  }
  const gap = maxGapToKnown(seaDomain, seaUnknown, nx, ny);
  const seaFilledFraction = seaCells ? seaFilled / seaCells : 0;
  return {
    cells: N, seaCells, landCells: N - seaCells,
    seaFilled, seaWithData: seaCells - seaFilled,
    seaFilledFraction,
    seaFillSignificant: seaFilledFraction > FILL_WARN_FRACTION || gap.max > Math.max(nx, ny) * FILL_WARN_GAP,
    seaFilledMaxGap: gap.max, seaFilledIsolated: gap.isolated, landFilled, fillDepth: normalizeFillDepth(fillDepth),
  };
}

// ---------------------------------------------------------------------------
// 2. Top-level entry point.
// ---------------------------------------------------------------------------

// The one coastline source: the OSM coastline drawn by the EMODnet WMS
// (coastWms.js). Fast, world-wide, same host as the bathymetry.
export const COAST_SOURCES = ['emodnet-wms'];

// Get the OSM coastline, turn it into a land/sea mask and reconcile it with the
// input bathy raster. Never fails because of the coastline service: it resolves to
//   { data, filled, osm }
// where osm = { status, source, code, message, stats, tried }:
//   status 'applied'      mask applied; stats as in reconcileBathyWithMask
//          'no-coastline' the service answered and there is no coastline in the
//                         box (all sea or all land): raster returned as is
//          'unavailable'  the service failed (code = its error code): raster
//                         returned AS IS, coastline NOT enforced — the interface
//                         must say so and offer to retry
//   source  'emodnet-wms', or null when status is 'unavailable'
//   tried   [{ source, ok, code, message }]
// `data` is the input array itself when status is not 'applied'.
// Only a cancellation (options.signal) rejects, with code 'aborted'.
//   options: { bbox, nx, ny, fillDepth, signal,
//              wms   options for fetchCoastLineImage (fetchImpl, decodeImpl…) }
export async function applyOsmCoastlineMask(bathy, { bbox, nx, ny, fillDepth, signal, wms = {} }) {
  const src = COAST_SOURCES[0], label = COAST_SOURCE_LABEL[src];
  let mask;
  try {
    const { fetchCoastLineImage, coastMaskFromLineImage } = await import('./coastWms.js');
    const img = await fetchCoastLineImage(bbox, nx, ny, { signal, ...wms });
    mask = coastMaskFromLineImage(img.data, img.width, img.height, { bathy, nx, ny }).mask;
  } catch (e) {
    if (e?.code === 'aborted') throw e;
    const tried = [{ source: src, ok: false, code: e?.code ?? 'error', message: e?.message ?? String(e) }];
    return {
      data: bathy, filled: null,
      osm: {
        status: 'unavailable', source: null, code: tried[0].code, stats: null, tried,
        message: `OSM coastline not available. ${label}: ${tried[0].message} The raster is used as it is, without the coastline correction.`,
      },
    };
  }
  const tried = [{ source: src, ok: true, code: null, message: '' }];
  if (!mask)
    return {
      data: bathy, filled: null,
      osm: {
        status: 'no-coastline', source: src, code: null, stats: null, tried,
        message: `There is no OpenStreetMap coastline inside this box (source: ${label}): the raster is used as it is.`,
      },
    };

  const { data, filled, stats } = reconcileBathyWithMask(bathy, mask, nx, ny, { fillDepth });
  return { data, filled, osm: { status: 'applied', source: src, code: null, stats, tried, message: appliedMessage(stats) } };
}

// English sentence of an applied coastline (fallback text of the notice).
export function appliedMessage(stats) { return `${describeFill(stats)} Coastline source: ${COAST_SOURCE_LABEL[COAST_SOURCES[0]]}.`; }

export const COAST_SOURCE_LABEL = { 'emodnet-wms': 'EMODnet WMS (OSM)' };

// One sentence (English; the interface has its own, by code) about the cells
// filled without data.
export function describeFill(stats) {
  if (!stats || !stats.seaFilled) return 'OSM coastline applied: every water cell has a depth from the source.';
  const pct = 100 * stats.seaFilledFraction;
  const share = pct >= 1 ? `${Math.round(pct)} %` : 'less than 1 %';
  return `OSM coastline applied. ${stats.seaFilled.toLocaleString('en')} water cells (${share} of the water) have no depth ` +
         `in the source and were set to ${stats.fillDepth} m.` +
         (stats.seaFillSignificant
           ? ` The largest patch without data reaches ${stats.seaFilledMaxGap} cells away from the nearest real depth: ` +
             'there the depth is a guess, not data. Set the real depth of that area, or use a finer source.'
           : '');
}
