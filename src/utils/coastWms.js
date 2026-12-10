// Coastline from the EMODnet WMS: the OpenStreetMap coastline, already drawn.
//
// https://ows.emodnet-bathymetry.eu/wms (layer `coastlines`, style
// `coastline_osm`) answers in a fraction of a second, world-wide, with CORS
// headers, on a host the site's CSP already allows. It does not give vectors:
// it gives a transparent PNG with the coastline as an antialiased grey line one
// pixel wide. This module turns that LINE into a land/sea MASK on the model
// grid (1 = land, 0 = sea, row 0 = north):
//
//   1. the line pixels are a barrier;
//   2. the rest of the image is split into 4-connected regions (a 4-connected
//      fill cannot slip through the diagonal steps of an 8-connected line);
//   3. regions that face each other across the line are of opposite kind — a
//      coastline always has land on one side and water on the other — so the
//      regions are two-coloured, longest shared stretch of line first;
//   4. which colour is water is decided by the bathymetry raster, all regions
//      voting together. So an islet the raster does not see is still land (it
//      is across the line from the sea) and a harbour the raster gives as land
//      is still water;
//   5. each grid cell takes the kind of the majority of its sub-pixels.
//
// The mask logic is pure (RGBA in, Uint8Array out): no DOM, no network.
import { isValidBbox } from './geo.js';

export const COAST_WMS_URL = 'https://ows.emodnet-bathymetry.eu/wms';
export const COAST_WMS_LAYER = 'coastlines';
export const COAST_WMS_STYLE = 'coastline_osm';

// Sub-pixels per grid cell (per side) and the largest image we ask for.
// 2800×2000 was measured to answer in 1.1 s; we stay below that area.
export const COAST_MAX_SCALE = 4;
export const COAST_MAX_SIDE = 2400;
// A pixel belongs to the line when its alpha reaches this value. The line is
// antialiased: across its width the alpha adds up to ~255, split between two
// pixels, so the stronger of the two always has ≥ 127 and the line stays
// 8-connected at any threshold up to that. 64 leaves margin without fattening it
// much.
export const COAST_ALPHA_MIN = 64;

// Error with a machine-readable `code`:
//   'aborted' | 'timeout' | 'network' | 'busy' (429/5xx) | 'http'
//   | 'bad-response' (not a PNG: a service exception) | 'decode'
// (dictionary key err.coast.<code>; `message` is the English text, `data` what it mentions).
export class CoastWmsError extends Error {
  constructor(code, message, extra = {}) {
    super(message, extra.cause ? { cause: extra.cause } : undefined);
    this.name = 'CoastWmsError';
    this.code = code;
    this.data = {};
    Object.assign(this, extra);
  }
}

// Image size for a grid: `scale` sub-pixels per cell, as many as fit.
export function planCoastImage(nx, ny) {
  const scale = Math.max(1, Math.min(COAST_MAX_SCALE, Math.floor(COAST_MAX_SIDE / Math.max(nx, ny))));
  return { scale, width: nx * scale, height: ny * scale };
}

// GetMap URL. WMS 1.3.0 with EPSG:4326 wants the box as lat,lon:
// BBOX=south,west,north,east.
export function coastWmsUrl(bbox, width, height, style = COAST_WMS_STYLE) {
  const { west, south, east, north } = bbox;
  const p = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap',
    LAYERS: COAST_WMS_LAYER, STYLES: style, CRS: 'EPSG:4326',
    BBOX: `${south},${west},${north},${east}`,
    WIDTH: String(width), HEIGHT: String(height),
    FORMAT: 'image/png', TRANSPARENT: 'true',
  });
  return `${COAST_WMS_URL}?${p}`;
}

const isPng = b => b.byteLength > 8 && new DataView(b).getUint32(0) === 0x89504e47;

// PNG bytes → RGBA, in the browser. (Tests inject their own decoder.)
async function decodePngInBrowser(buffer) {
  const bmp = await createImageBitmap(new Blob([buffer], { type: 'image/png' }));
  try {
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(bmp.width, bmp.height)
      : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return { width: img.width, height: img.height, data: img.data };
  } finally { bmp.close?.(); }
}

// Download the coastline image for a grid. Resolves to
//   { data: Uint8ClampedArray (RGBA), width, height, scale }
// and rejects with CoastWmsError.
//   options: { signal, timeoutMs = 20000, attempts = 2, fetchImpl, sleepImpl, decodeImpl }
export async function fetchCoastLineImage(bbox, nx, ny, options = {}) {
  if (!isValidBbox(bbox)) throw new CoastWmsError('http', 'Invalid box for the coastline request.', { data: { detail: 'bbox' } });
  const { signal, timeoutMs = 20000, attempts = 2 } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl = options.sleepImpl ?? (ms => new Promise(r => setTimeout(r, ms)));
  const decodeImpl = options.decodeImpl ?? decodePngInBrowser;
  const { scale, width, height } = planCoastImage(nx, ny);
  const url = coastWmsUrl(bbox, width, height);

  let last = null;
  for (let i = 0; i < attempts; i++) {
    if (signal?.aborted) throw new CoastWmsError('aborted', 'Coastline download cancelled.');
    const ctl = new AbortController();
    let timedOut = false;
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    try {
      const res = await fetchImpl(url, { signal: ctl.signal });
      const buffer = await res.arrayBuffer();
      if (res.status === 429 || res.status >= 500)
        throw new CoastWmsError('busy', `The EMODnet coastline service is busy (HTTP ${res.status}).`, { status: res.status, retry: true, data: { status: res.status } });
      if (!res.ok)
        throw new CoastWmsError('http', `The EMODnet coastline service rejected the request (HTTP ${res.status}).`, { status: res.status, retry: false, data: { detail: `HTTP ${res.status}` } });
      if (!isPng(buffer)) {
        // A WMS error comes as XML with HTTP 200 (e.g. "Could not find layer").
        const why = new TextDecoder().decode(buffer.slice(0, 600)).match(/<ServiceException[^>]*>\s*([^<]+)/)?.[1]?.trim();
        throw new CoastWmsError('bad-response', `The EMODnet coastline service did not return an image${why ? ` (“${why.slice(0, 160)}”)` : ''}.`, { retry: false, data: { detail: why ? why.slice(0, 160) : 'XML' } });
      }
      let img;
      try { img = await decodeImpl(buffer); }
      catch (e) { throw new CoastWmsError('decode', `The coastline image could not be decoded (${e?.message ?? e}).`, { cause: e, retry: false, data: { detail: String(e?.message ?? e) } }); }
      if (img.width !== width || img.height !== height)
        throw new CoastWmsError('bad-response', `The coastline image is ${img.width}×${img.height}, not the ${width}×${height} requested.`, { retry: false, data: { detail: `${img.width}×${img.height} ≠ ${width}×${height}` } });
      return { data: img.data, width, height, scale };
    } catch (e) {
      if (signal?.aborted) throw new CoastWmsError('aborted', 'Coastline download cancelled.', { cause: e });
      if (e instanceof CoastWmsError) last = e;
      else if (timedOut) last = new CoastWmsError('timeout', `The EMODnet coastline service did not answer within ${Math.round(timeoutMs / 1000)} s.`, { cause: e, retry: true, data: { secs: Math.round(timeoutMs / 1000) } });
      else last = new CoastWmsError('network', `The EMODnet coastline service could not be reached (${e?.message ?? 'network error'}).`, { cause: e, retry: true });
      if (!last.retry) break;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (i < attempts - 1) await sleepImpl(1500);
  }
  throw last ?? new CoastWmsError('network', 'The EMODnet coastline service could not be reached.');
}

// ---------------------------------------------------------------------------
// Line image → land/sea mask. Pure.
// ---------------------------------------------------------------------------

// rgba: RGBA bytes of a width×height image whose row 0 is NORTH and column 0
// WEST, covering exactly the grid's box. bathy: nx·ny raster (negative = water)
// used ONLY to decide which side of the line is water.
// Returns { mask, stats }: mask is a Uint8Array(nx·ny), 1 = land, 0 = sea (same
// convention as the bathymetry grid), or null when the image has no line.
//   stats: { width, height, linePixels, regions, landCells, seaCells,
//            conflictWeight, voteAgreement }
//     conflictWeight  line pixels whose two sides could not be given opposite
//                     kinds (0 for a clean coastline);
//     voteAgreement   share of the raster's votes that agree with the result.
export function coastMaskFromLineImage(rgba, width, height, { bathy, nx, ny, alphaMin = COAST_ALPHA_MIN } = {}) {
  const P = width * height;
  if (!(rgba?.length >= 4 * P)) throw new Error(`Coastline image too short for ${width}×${height}.`);
  if (!(bathy?.length === nx * ny)) throw new Error(`Bathymetry does not match the ${nx}×${ny} grid.`);

  // pixel → cell
  const cellX = new Int32Array(width), cellY = new Int32Array(height);
  for (let x = 0; x < width; x++) cellX[x] = Math.min(nx - 1, Math.floor(x * nx / width));
  for (let y = 0; y < height; y++) cellY[y] = Math.min(ny - 1, Math.floor(y * ny / height));

  // 1. barrier
  const label = new Int32Array(P);            // -1 = line, 0 = not visited, ≥ 1 = region
  let linePixels = 0;
  for (let k = 0; k < P; k++) if (rgba[4 * k + 3] >= alphaMin) { label[k] = -1; linePixels++; }
  const base = { width, height, linePixels, regions: 0, landCells: 0, seaCells: 0, conflictWeight: 0, voteAgreement: 1 };
  if (!linePixels) return { mask: null, stats: base };

  // 2. 4-connected regions, with the raster's votes
  const stack = new Int32Array(P);
  const sea = [0], land = [0];                // votes per region (index = label)
  let R = 0;
  for (let k0 = 0; k0 < P; k0++) {
    if (label[k0] !== 0) continue;
    const id = ++R;
    let top = 0, vs = 0, vl = 0;
    stack[top++] = k0; label[k0] = id;
    while (top) {
      const k = stack[--top], x = k % width, y = (k - x) / width;
      const z = bathy[cellY[y] * nx + cellX[x]];
      if (z < 0) vs++; else if (z > 0) vl++;
      if (x > 0          && label[k - 1] === 0)     { label[k - 1] = id;     stack[top++] = k - 1; }
      if (x < width - 1  && label[k + 1] === 0)     { label[k + 1] = id;     stack[top++] = k + 1; }
      if (y > 0          && label[k - width] === 0) { label[k - width] = id; stack[top++] = k - width; }
      if (y < height - 1 && label[k + width] === 0) { label[k + width] = id; stack[top++] = k + width; }
    }
    sea.push(vs); land.push(vl);
  }

  // 3. which regions face each other across the line: for every line pixel,
  //    the distinct regions within two pixels (the line can be two pixels thick).
  const edges = new Map();                    // a·(R+1)+b (a < b) → shared line pixels
  const near = [];
  for (let k = 0; k < P; k++) {
    if (label[k] !== -1) continue;
    const x = k % width, y = (k - x) / width;
    near.length = 0;
    for (let dy = -2; dy <= 2; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= height) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx; if (xx < 0 || xx >= width) continue;
        const l = label[yy * width + xx];
        if (l > 0 && !near.includes(l)) near.push(l);
      }
    }
    for (let a = 0; a < near.length; a++) for (let b = a + 1; b < near.length; b++) {
      const lo = Math.min(near[a], near[b]), hi = Math.max(near[a], near[b]), key = lo * (R + 1) + hi;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }

  // Two-colouring with a parity union-find, strongest contacts first: a long
  // stretch of shared coastline is trusted over a contact of a few pixels (two
  // water bodies "touching" through a channel narrower than the line).
  const parent = new Int32Array(R + 1), parity = new Uint8Array(R + 1);
  for (let i = 0; i <= R; i++) parent[i] = i;
  const find = i => {                          // returns root; parity[i] becomes parity to root
    let root = i, p = 0;
    while (parent[root] !== root) { p ^= parity[root]; root = parent[root]; }
    while (parent[i] !== root) { const nxt = parent[i], pi = parity[i]; parent[i] = root; parity[i] = p; p ^= pi; i = nxt; }
    return root;
  };
  const sorted = [...edges].sort((a, b) => b[1] - a[1]);
  let conflictWeight = 0;
  for (const [key, w] of sorted) {
    const a = Math.floor(key / (R + 1)), b = key % (R + 1);
    const ra = find(a), rb = find(b);
    if (ra === rb) { if (parity[a] === parity[b]) conflictWeight += w; continue; }
    parent[ra] = rb; parity[ra] = parity[a] ^ parity[b] ^ 1;       // a and b must differ
  }

  // 4. polarity of each connected group, by the raster's votes
  const asRoot = new Float64Array(R + 1), flipped = new Float64Array(R + 1);
  for (let i = 1; i <= R; i++) {
    const r = find(i), p = parity[i];
    asRoot[r]  += p ? land[i] : sea[i];        // votes that agree if the root is water
    flipped[r] += p ? sea[i]  : land[i];       // …if the root is land
  }
  const isLand = new Uint8Array(R + 1);
  let agree = 0, votes = 0;
  for (let i = 1; i <= R; i++) {
    const r = find(i);
    const rootIsLand = flipped[r] > asRoot[r];
    isLand[i] = (rootIsLand ? 1 : 0) ^ parity[i];
    agree += isLand[i] ? land[i] : sea[i]; votes += land[i] + sea[i];
  }

  // 5. down to the grid: majority of the sub-pixels of each cell (line pixels
  //    do not count; a tie follows the raster).
  const nLand = new Uint16Array(nx * ny), nSea = new Uint16Array(nx * ny);
  for (let y = 0, k = 0; y < height; y++) {
    const row = cellY[y] * nx;
    for (let x = 0; x < width; x++, k++) {
      const l = label[k];
      if (l <= 0) continue;
      if (isLand[l]) nLand[row + cellX[x]]++; else nSea[row + cellX[x]]++;
    }
  }
  const mask = new Uint8Array(nx * ny);
  let landCells = 0;
  for (let c = 0; c < mask.length; c++) {
    const l = nLand[c] > nSea[c] || (nLand[c] === nSea[c] && bathy[c] > 0);
    if (l) { mask[c] = 1; landCells++; }
  }
  return {
    mask,
    stats: { ...base, regions: R, landCells, seaCells: mask.length - landCells, conflictWeight, voteAgreement: votes ? agree / votes : 1 },
  };
}
