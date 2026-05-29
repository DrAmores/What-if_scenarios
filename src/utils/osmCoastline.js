// OSM-coastline-conditioned bathymetry.
//
// GEBCO/EMODnet rasters (~450 m / ~115 m) smear the coastline so harbors look
// bad. This module fetches the OSM `natural=coastline` ways inside the domain
// bbox, closes them into land polygons, rasterizes a land/sea mask onto the
// nx*ny grid, and (MVP) produces a clean bathymetry from the mask alone.
//
// === MVP scope ===
// Mask only: sea cells -> uniform depth `-hDefault`, land cells -> `+landElev`.
// The input GEBCO/EMODnet values are ignored. This exercises the full pipeline
// (fetch -> close -> rasterize -> display) before the reconciliation step that
// blends the mask with the real raster depths.
//
// === grid convention ===
// Matches `parseTiff` in bathyApi.js: data[j*nx + i] with row j=0 at NORTH,
// column i=0 at WEST, depth negative = water, positive = land.
//   lon(i) = west  + (i + 0.5) / nx * (east  - west)
//   lat(j) = north - (j + 0.5) / ny * (north - south)

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

// ---------------------------------------------------------------------------
// 1. Fetch coastline ways via Overpass, cached in sessionStorage by bbox.
// ---------------------------------------------------------------------------

function cacheKey({ west, south, east, north }) {
  const r = v => v.toFixed(5);
  return `osm-coast:${r(west)},${r(south)},${r(east)},${r(north)}`;
}

// Returns an array of ways, each `[[lon,lat], ...]` (full OSM node geometry,
// not yet clipped to the bbox).
export async function fetchOsmCoastline(bbox) {
  const key = cacheKey(bbox);
  try {
    const hit = sessionStorage.getItem(key);
    if (hit) return JSON.parse(hit);
  } catch { /* sessionStorage may be unavailable; ignore */ }

  const { west, south, east, north } = bbox;
  // Overpass bbox order is (south,west,north,east).
  const q = `[out:json][timeout:25];way["natural"="coastline"](${south},${west},${north},${east});out geom;`;

  const res = await fetch(OVERPASS_URL, {
    method: 'POST',
    body: 'data=' + encodeURIComponent(q),
  });
  if (!res.ok) throw new Error(`Overpass respondió ${res.status} ${res.statusText}`);
  const json = await res.json();

  const ways = (json.elements || [])
    .filter(el => el.type === 'way' && Array.isArray(el.geometry))
    .map(el => el.geometry.map(p => [p.lon, p.lat]));

  try { sessionStorage.setItem(key, JSON.stringify(ways)); } catch { /* quota */ }
  return ways;
}

// ---------------------------------------------------------------------------
// 1b. Stitch ways into continuous chains.
//     OSM splits a single coastline into many ways that share endpoint nodes
//     (a node may sit *inside* the bbox). Joining them before clipping is
//     essential: an unstitched way ending inside the bbox would snap to a
//     boundary edge during closing and draw a spurious straight chord.
// ---------------------------------------------------------------------------

function ptKey(pt) { return `${pt[0].toFixed(7)},${pt[1].toFixed(7)}`; }

export function stitchWays(ways) {
  const pool = ways.filter(w => w.length >= 2).map(w => w.slice());
  const chains = [];
  while (pool.length) {
    const chain = pool.pop();
    let extended = true;
    while (extended) {
      extended = false;
      if (ptKey(chain[0]) === ptKey(chain[chain.length - 1])) break; // closed loop
      const startK = ptKey(chain[0]);
      const endK   = ptKey(chain[chain.length - 1]);
      for (let i = 0; i < pool.length; i++) {
        const w = pool[i];
        const ws = ptKey(w[0]), we = ptKey(w[w.length - 1]);
        if (we === endK)        { for (let k = w.length - 2; k >= 0; k--) chain.push(w[k]); }
        else if (ws === endK)   { for (let k = 1; k < w.length; k++) chain.push(w[k]); }
        else if (we === startK) { for (let k = w.length - 2; k >= 0; k--) chain.unshift(w[k]); }
        else if (ws === startK) { for (let k = 1; k < w.length; k++) chain.unshift(w[k]); }
        else continue;
        pool.splice(i, 1);
        extended = true;
        break;
      }
    }
    chains.push(chain);
  }
  return chains;
}

// ---------------------------------------------------------------------------
// 2. Clip polylines to the bbox (Liang-Barsky per segment, merged).
// ---------------------------------------------------------------------------

function liangBarsky(a, b, bbox) {
  const { west, south, east, north } = bbox;
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - west, east - a[0], a[1] - south, north - a[1]];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;            // parallel & outside
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else          { if (t < t0) return null; if (t < t1) t1 = t; }
    }
  }
  return {
    p0: [a[0] + t0 * dx, a[1] + t0 * dy],
    p1: [a[0] + t1 * dx, a[1] + t1 * dy],
    t0, t1,
  };
}

function approxEqual(a, b, eps) {
  return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;
}

// Clip every way to the bbox. Returns { rings, segments }:
//   rings    – closed loops fully inside the bbox (islands / lakes)
//   segments – open polylines whose endpoints lie on the bbox boundary
export function clipWaysToBbox(ways, bbox) {
  const eps = Math.max(bbox.east - bbox.west, bbox.north - bbox.south) * 1e-7;
  const rings = [];
  const segments = [];

  for (const way of ways) {
    let cur = null;
    for (let k = 0; k + 1 < way.length; k++) {
      const r = liangBarsky(way[k], way[k + 1], bbox);
      if (!r) { cur = null; continue; }
      if (cur && approxEqual(cur[cur.length - 1], r.p0, eps)) {
        cur.push(r.p1);
      } else {
        cur = [r.p0, r.p1];
        segments.push(cur); // tentatively a segment
      }
      if (r.t1 < 1 - 1e-9) cur = null;      // polyline exited the box here
    }
  }

  // Reclassify: a clipped path whose endpoints coincide is a closed ring.
  const open = [];
  for (const s of segments) {
    if (s.length >= 4 && approxEqual(s[0], s[s.length - 1], eps)) rings.push(s);
    else open.push(s);
  }
  return { rings, segments: open };
}

// ---------------------------------------------------------------------------
// 3. Close open segments into land polygons by walking the bbox perimeter.
//    OSM convention: land is on the LEFT of the coastline direction, so to
//    enclose land we continue along the boundary counter-clockwise (CCW).
// ---------------------------------------------------------------------------

// Perimeter coordinate, CCW starting at the SW corner:
//   south edge (W->E) -> east edge (S->N) -> north edge (E->W) -> west edge (N->S)
function perimParam(pt, bbox) {
  const { west, south, east, north } = bbox;
  const w = east - west, h = north - south;
  // Decide which edge by smallest distance to the four edges.
  const dS = Math.abs(pt[1] - south), dN = Math.abs(pt[1] - north);
  const dW = Math.abs(pt[0] - west),  dE = Math.abs(pt[0] - east);
  const m = Math.min(dS, dN, dW, dE);
  if (m === dS) return (pt[0] - west) / w * w;                 // [0, w)
  if (m === dE) return w + (pt[1] - south) / h * h;            // [w, w+h)
  if (m === dN) return w + h + (east - pt[0]) / w * w;         // [w+h, 2w+h)
  return 2 * w + h + (north - pt[1]) / h * h;                  // [2w+h, 2w+2h)
}

function perimCorners(bbox) {
  const { west, south, east, north } = bbox;
  const w = east - west, h = north - south;
  return [
    { p: [west, south], t: 0 },
    { p: [east, south], t: w },
    { p: [east, north], t: w + h },
    { p: [west, north], t: 2 * w + h },
  ];
}

// CCW gap from a to b on a perimeter of length total.
function ccwGap(a, b, total) {
  let g = b - a;
  while (g < 0) g += total;
  return g;
}

function onBoundary(pt, bbox, eps) {
  const { west, south, east, north } = bbox;
  return Math.abs(pt[0] - west) < eps || Math.abs(pt[0] - east) < eps ||
         Math.abs(pt[1] - south) < eps || Math.abs(pt[1] - north) < eps;
}

export function closeLandPolygons(segmentsIn, bbox) {
  const { west, south, east, north } = bbox;
  const w = east - west, h = north - south;
  const total = 2 * (w + h);
  const corners = perimCorners(bbox);
  const rings = [];

  // Drop dangling segments: a coastline that terminates inside the bbox (a
  // data gap, or a chain that couldn't be stitched). Both endpoints must lie
  // on the boundary for the perimeter walk to close it correctly.
  const eps = Math.max(w, h) * 1e-6;
  const segments = segmentsIn.filter(
    s => onBoundary(s[0], bbox, eps) && onBoundary(s[s.length - 1], bbox, eps)
  );

  const used = new Array(segments.length).fill(false);

  for (let start = 0; start < segments.length; start++) {
    if (used[start]) continue;
    const ring = [];
    let cur = start;
    let guard = 0;

    while (guard++ < segments.length + 2) {
      used[cur] = true;
      const seg = segments[cur];
      ring.push(...seg);                       // entry -> exit
      const exitP = perimParam(seg[seg.length - 1], bbox);

      // Find the next unused segment whose entry is the nearest CCW point.
      let next = -1, bestGap = Infinity;
      for (let j = 0; j < segments.length; j++) {
        if (used[j]) continue;
        const g = ccwGap(exitP, perimParam(segments[j][0], bbox), total);
        if (g < bestGap) { bestGap = g; next = j; }
      }
      const startGap = ccwGap(exitP, perimParam(segments[start][0], bbox), total);

      const targetGap = next >= 0 && bestGap < startGap ? bestGap : startGap;
      // Insert any bbox corners crossed while walking CCW from exitP.
      const crossed = corners
        .map(c => ({ p: c.p, g: ccwGap(exitP, c.t, total) }))
        .filter(c => c.g > 1e-12 && c.g < targetGap - 1e-12)
        .sort((a, b) => a.g - b.g);
      for (const c of crossed) ring.push(c.p);

      if (next >= 0 && bestGap < startGap) { cur = next; continue; }
      break;                                   // closed back to start
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

// ---------------------------------------------------------------------------
// 4. Rasterize the land/sea mask. land = inside an odd number of rings.
// ---------------------------------------------------------------------------

function pointInRings(lon, lat, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const hit = (yi > lat) !== (yj > lat) &&
        lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
      if (hit) inside = !inside;
    }
  }
  return inside;
}

// Returns a Uint8Array (1 = land, 0 = sea), or null if there is no coastline
// (caller decides what to do with a fully-land or fully-sea domain).
export function rasterizeCoastlineMask(rings, { bbox, nx, ny }) {
  if (!rings.length) return null;
  const { west, south, east, north } = bbox;
  const mask = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const lat = north - ((j + 0.5) / ny) * (north - south);
    for (let i = 0; i < nx; i++) {
      const lon = west + ((i + 0.5) / nx) * (east - west);
      mask[j * nx + i] = pointInRings(lon, lat, rings) ? 1 : 0;
    }
  }
  return mask;
}

// ---------------------------------------------------------------------------
// 5. Reconcile the OSM mask with the bathy raster.
//    The mask is authoritative for land/sea; depths come from the raster.
//    Cells where the two disagree are filled by Laplace relaxation from the
//    correct-type neighbours, so the conflict band blends smoothly instead of
//    jumping to a uniform value.
// ---------------------------------------------------------------------------

const SEA_MIN_DEPTH = 0.5; // m; forced minimum depth in any mask=sea cell
const LAND_MIN_ELEV = 0.5; // m; forced minimum elevation in any mask=land cell

// Gauss-Seidel Laplace fill. Cells with `unknown[k]` are solved from their
// in-domain neighbours; cells in-domain but not unknown act as Dirichlet BCs.
// Unknowns are seeded with the mean of the fixed values (or `fallback` if there
// are none), then relaxed in place.
function relaxFill(values, inDomain, unknown, nx, ny, { iters = 120, fallback = 0 }) {
  let sum = 0, cnt = 0;
  for (let k = 0; k < values.length; k++) {
    if (inDomain[k] && !unknown[k]) { sum += values[k]; cnt++; }
  }
  const seed = cnt ? sum / cnt : fallback;
  const idxs = [];
  for (let k = 0; k < values.length; k++) if (unknown[k]) { values[k] = seed; idxs.push(k); }
  if (!idxs.length) return;

  for (let it = 0; it < iters; it++) {
    for (const k of idxs) {
      const i = k % nx, j = (k / nx) | 0;
      let s = 0, n = 0;
      if (i > 0      && inDomain[k - 1])  { s += values[k - 1];  n++; }
      if (i < nx - 1 && inDomain[k + 1])  { s += values[k + 1];  n++; }
      if (j > 0      && inDomain[k - nx]) { s += values[k - nx]; n++; }
      if (j < ny - 1 && inDomain[k + nx]) { s += values[k + nx]; n++; }
      if (n) values[k] = s / n;
    }
  }
}

// Build the reconciled bathymetry: keep raster depths where mask & raster agree,
// fill the conflict band from same-type neighbours, then clamp to enforce the
// mask sign plus a minimum sea depth / land elevation everywhere.
export function reconcileBathyWithMask(bathy, mask, nx, ny, { hDefault = 10 } = {}) {
  const N = nx * ny;
  const out = Float32Array.from(bathy);

  // Land fill: mask says land but raster says water (<0).
  const landDomain = new Uint8Array(N), landUnknown = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    if (mask[k]) { landDomain[k] = 1; if (out[k] < 0) landUnknown[k] = 1; }
  }
  relaxFill(out, landDomain, landUnknown, nx, ny, { fallback: LAND_MIN_ELEV });

  // Sea fill: mask says sea but raster says land (>0).
  const seaDomain = new Uint8Array(N), seaUnknown = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    if (!mask[k]) { seaDomain[k] = 1; if (out[k] > 0) seaUnknown[k] = 1; }
  }
  relaxFill(out, seaDomain, seaUnknown, nx, ny, { fallback: -hDefault });

  // Clamp: enforce mask sign + minimum sea depth / land elevation. This also
  // deepens shallow dárseas (e.g. raster ~-0.1 m) so wetting/drying doesn't
  // treat them as nearly dry.
  for (let k = 0; k < N; k++) {
    if (mask[k]) { if (out[k] < LAND_MIN_ELEV)  out[k] = LAND_MIN_ELEV; }
    else         { if (out[k] > -SEA_MIN_DEPTH) out[k] = -SEA_MIN_DEPTH; }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Top-level entry point.
// ---------------------------------------------------------------------------

// Fetch + close + rasterize the OSM coastline, then reconcile it with the input
// bathy raster (mask = land/sea truth, raster = depths). On any failure
// (Overpass down, no coastline) returns the original bathy so loading never
// blocks. `hDefault` is only a fallback sea depth used if the raster has no
// water cell at all inside the domain.
export async function applyOsmCoastlineMask(bathy, { bbox, nx, ny, hDefault = 10 }) {
  const ways = await fetchOsmCoastline(bbox);
  const chains = stitchWays(ways);
  const { rings: islandRings, segments } = clipWaysToBbox(chains, bbox);
  const landRings = islandRings.concat(closeLandPolygons(segments, bbox));
  const mask = rasterizeCoastlineMask(landRings, { bbox, nx, ny });
  if (!mask) return bathy; // no coastline in view; keep raster as-is

  return reconcileBathyWithMask(bathy, mask, nx, ny, { hDefault });
}
