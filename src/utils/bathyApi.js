// Remote bathymetry sources (WCS). Loaded on demand: it pulls in the GeoTIFF
// reader. The list of services lives in bathyServices.js.
//
// Both services send `Access-Control-Allow-Origin: *` on success, so the
// browser can call them directly and the published build needs no backend. In
// dev we go through Vite's proxy. IMPORTANT: EMODnet's *error* responses (404
// "Empty intersection", 500 for large boxes) carry NO CORS header, so in the
// browser they surface as "TypeError: Failed to fetch" with no status. That is
// why the box is validated here before any request (checkDownloadBbox).
import { BATHY_SERVICES, findService, nativeCellsInBbox } from './bathyServices.js';
import { checkDownloadBbox, isFiniteNumber } from './geo.js';
import { note } from './messages.js';

export { BATHY_SERVICES };

// `import.meta.env` does not exist under plain Node (tests): optional chaining.
const DEV = !!import.meta.env?.DEV;
const serviceUrl = s => (DEV && s.devUrl ? s.devUrl : s.url);

// Error with a machine-readable `code` so the interface can react:
//   'bbox'            invalid box (detail in .bboxCode, see checkDownloadBbox)
//   'out-of-coverage' the box is (partly) outside what the source covers
//   'no-data'         inside the coverage but the source has no data there
//   'unavailable'     server answered 5xx after retries (transient)
//   'network'         fetch threw: no connection OR an error response without CORS
//   'timeout'         no answer within the time limit
//   'aborted'         cancelled by the caller's AbortSignal
//   'bad-response'    answered, but not with a usable GeoTIFF
//   'unknown-service'
// `message` is the English text; the interface translates by code (key
// err.bathy.<code>, or err.bbox.<bboxCode>) and interpolates `data`.
export class BathyError extends Error {
  constructor(code, message, extra = {}) {
    super(message, extra.cause ? { cause: extra.cause } : undefined);
    this.name = 'BathyError';
    this.code = code;
    this.transient = code === 'unavailable' || code === 'timeout';
    this.data = {};
    Object.assign(this, extra);
  }
}

const defaultSleep = ms => new Promise(r => setTimeout(r, ms));

// One GET with a time limit that also covers reading the body, retried on
// transient failures (5xx from their gateway, timeouts) and once on a network
// error. Returns { status, statusText, buffer } for any HTTP answer.
async function wcsFetch(url, service, { fetchImpl = fetch, signal, timeoutMs = 30000, attempts = 3, sleepImpl = defaultSleep } = {}) {
  let last = null, lastErr = null, networkErrors = 0;
  for (let i = 0; i < attempts; i++) {
    if (signal?.aborted) throw new BathyError('aborted', 'Download cancelled.');
    const ctl = new AbortController();
    let timedOut = false;
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    try {
      const res = await fetchImpl(url, { signal: ctl.signal });
      const buffer = await res.arrayBuffer();
      last = { status: res.status, statusText: res.statusText, buffer };
      lastErr = null;
      if (res.status < 500) return last;       // success or non-retryable client error
    } catch (e) {
      if (signal?.aborted) throw new BathyError('aborted', 'Download cancelled.', { cause: e });
      last = null;
      if (timedOut) {
        lastErr = new BathyError('timeout',
          `${service.shortLabel} did not answer within ${Math.round(timeoutMs / 1000)} s. Its server may be busy: try again in a moment or switch the source.`, { cause: e, data: { s: service.shortLabel, secs: Math.round(timeoutMs / 1000) } });
      } else {
        // The browser gives no detail: it may be no connection, or an error
        // response without CORS headers (EMODnet does that for 404 and 500).
        lastErr = new BathyError('network',
          `${service.shortLabel} could not be reached, and the browser gives no detail (${e?.message ?? 'network error'}). ` +
          `Usual causes: the box lies outside the area this source covers or is too large for it, ` +
          `the server is down, or you are offline. Check the box, try a smaller one, or switch the source.`, { cause: e, data: { s: service.shortLabel } });
        if (++networkErrors >= 2) break;       // a CORS-less error will not change by insisting
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (i < attempts - 1) await sleepImpl(800 * (i + 1));
  }
  if (last) return last;                       // still a 5xx after all attempts
  throw lastErr ?? new BathyError('network', `${service.shortLabel} could not be reached.`, { data: { s: service.shortLabel } });
}

function unavailableMsg(service, status) {
  return (
    `${service.shortLabel} is temporarily unavailable (HTTP ${status}). ` +
    `This is a hiccup on their side, not your install — wait a few seconds and ` +
    `try again, or switch the source in the dropdown above.`
  );
}

// Text of an OGC exception document (WCS 1.0.0 ServiceException or
// 2.0.1 ows:ExceptionText), or '' if the body is something else.
export function extractServiceException(text) {
  const m = String(text ?? '').match(/<(?:\w+:)?ExceptionText(?:\s[^>]*)?>([\s\S]*?)<\/|<(?:\w+:)?ServiceException(?:\s[^>]*)?>([\s\S]*?)<\//);
  return (m?.[1] ?? m?.[2] ?? '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
}

const looksLikeMarkup = buffer => buffer.byteLength > 0 && new Uint8Array(buffer, 0, 1)[0] === 0x3c;
const decodeHead = (buffer, n = 2000) => new TextDecoder().decode(buffer.slice(0, n));

// Turn a non-GeoTIFF answer into a BathyError with the most useful message.
function errorFromResponse(service, { status, statusText, buffer }) {
  const body = decodeHead(buffer);
  const why = extractServiceException(body);
  if (/empty intersection|outside|does not intersect|no overlap/i.test(why))
    return new BathyError('out-of-coverage',
      `${service.shortLabel} has no coverage for this box (“${why}”). Move the box or use the global source.`, { status, data: { s: service.shortLabel } });
  if (status >= 500)
    return new BathyError('unavailable', unavailableMsg(service, status), { status, data: { s: service.shortLabel, status } });
  return new BathyError('bad-response',
    `${service.shortLabel} rejected the request: ${why || `HTTP ${status} ${statusText}`.trim()}`,
    { status, serverMessage: why, data: { s: service.shortLabel, detail: why || `HTTP ${status} ${statusText}`.trim() } });
}

// Coverage names offered by a service (only used as a fallback when the fixed
// name in bathyServices.js stops existing). Parsed with a regex so it needs no
// DOMParser.
export function parseCoverageNames(xml, v2) {
  const re = v2
    ? /<(?:\w+:)?CoverageId>\s*([^<]+?)\s*</g
    : /<(?:\w+:)?CoverageOfferingBrief>[\s\S]*?<(?:\w+:)?name>\s*([^<]+?)\s*</g;
  return [...String(xml).matchAll(re)].map(m => m[1]).filter(Boolean);
}

const _coverageCache = {};
async function discoverCoverage(service, net) {
  const v2 = service.wcs === '2.0.1';
  if (_coverageCache[service.id]) return _coverageCache[service.id];
  const r = await wcsFetch(`${serviceUrl(service)}?SERVICE=WCS&VERSION=${v2 ? '2.0.1' : '1.0.0'}&REQUEST=GetCapabilities`, service, net);
  if (r.status >= 400) throw errorFromResponse(service, r);
  const names = parseCoverageNames(new TextDecoder().decode(r.buffer), v2);
  if (!names.length)
    throw new BathyError('bad-response', `${service.shortLabel} returned an unexpected capabilities document (no coverages listed). It is probably down for a moment.`,
      { data: { s: service.shortLabel, detail: 'GetCapabilities' } });
  const name = names.find(n => n === service.coverage)
    ?? names.find(n => /mean|gebco|elevation|bath/i.test(n)) ?? names[0];
  _coverageCache[service.id] = name;
  return name;
}

// Build the GetCoverage URL for a service. Exported for tests.
export function buildCoverageUrl(service, coverage, { west, south, east, north, nx, ny }) {
  let params;
  if (service.wcs === '2.0.1') {
    // WCS 2.0.1: the box goes in two SUBSET parameters (hence append(), a plain
    // object cannot repeat a key). The server snaps the box to its own cells, so
    // we ask for one native cell of margin and later resample using the extent
    // written in the GeoTIFF rather than assuming it matches the request.
    const pad = service.nativeResDeg ?? 0;
    const w = west - pad, e = east + pad, s = south - pad, n = north + pad;
    params = new URLSearchParams({
      SERVICE: 'WCS', VERSION: '2.0.1', REQUEST: 'GetCoverage',
      COVERAGEID: coverage, FORMAT: 'image/tiff',
    });
    params.append('SUBSET', `Long(${w},${e})`);
    params.append('SUBSET', `Lat(${s},${n})`);
    // Only let the server resize when the box holds more native cells than we
    // need (large domains). For small ones we take the native cells as they are
    // and interpolate here.
    const nativeW = pad ? (e - w) / pad : Infinity;
    const nativeH = pad ? (n - s) / pad : Infinity;
    if (nativeW > nx || nativeH > ny)
      params.append('SCALESIZE', `i(${Math.min(nx, Math.ceil(nativeW))}),j(${Math.min(ny, Math.ceil(nativeH))})`);
  } else {
    params = new URLSearchParams({
      SERVICE:  'WCS',
      VERSION:  '1.0.0',
      REQUEST:  'GetCoverage',
      COVERAGE: coverage,
      BBOX:     `${west},${south},${east},${north}`,
      CRS:      'EPSG:4326',
      FORMAT:   'GeoTIFF',
      WIDTH:    nx,
      HEIGHT:   ny,
      RESPONSE_CRS: 'EPSG:4326',
      // Without this the ArcGIS server upsamples by nearest neighbour (blocks of
      // one 15″ cell). With it the field arrives interpolated (checked 2026-12-09:
      // 81 → 4750 distinct values on an 80×60 request of Portocolom).
      INTERPOLATION: 'bilinear',
    });
  }
  return `${serviceUrl(service)}?${params}`;
}

// Download and resample bathymetry onto an nx×ny grid (row 0 = north, negative
// = water). Resolves to { data: Float32Array, info } and throws BathyError.
//   options: { signal, timeoutMs, attempts, fetchImpl, sleepImpl, geotiff }
//   info: { serviceId, serviceLabel, coverage,
//           source: { cols, rows, bbox:[W,S,E,N]|null },   raster as received
//           nativeCells: { cols, rows, exact }|null,        nominal source cells inside the box
//           noDataCells, zeroCells, emptyFraction,          over the raster as received
//           smoothingSigma,                                 Gaussian applied, in output cells (0 = none)
//           warnings: [{ code, message, data }] }           'coarse-source' | 'holes'
export async function fetchBathymetryDetailed(serviceId, box, options = {}) {
  const service = findService(serviceId);
  if (!service) throw new BathyError('unknown-service', `Unknown service: ${serviceId}`, { data: { id: String(serviceId) } });
  const { west, south, east, north, nx, ny } = box;

  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 2 || ny < 2)
    throw new BathyError('bbox', `Invalid output grid ${nx}×${ny}.`, { bboxCode: 'grid', data: { nx: String(nx), ny: String(ny) } });
  const chk = checkDownloadBbox({ west, south, east, north }, { nx, ny, service });
  if (!chk.ok) {
    if (chk.code === 'out-of-coverage') throw new BathyError('out-of-coverage', chk.message, { bboxCode: chk.code, data: chk.data });
    throw new BathyError('bbox', chk.message, { bboxCode: chk.code, data: chk.data });
  }

  const { signal, timeoutMs, attempts, fetchImpl, sleepImpl } = options;
  const net = { signal, timeoutMs, attempts, fetchImpl, sleepImpl };
  const fromArrayBuffer = options.geotiff?.fromArrayBuffer ?? (await import('geotiff')).fromArrayBuffer;

  // The coverage name is fixed (one request less per session). Only if the
  // server says it does not exist do we ask GetCapabilities and retry once.
  let coverage = _coverageCache[service.id] ?? service.coverage;
  let r = await wcsFetch(buildCoverageUrl(service, coverage, box), service, net);
  if (r.status >= 400 || looksLikeMarkup(r.buffer)) {
    const why = extractServiceException(decodeHead(r.buffer));
    if (/coverage/i.test(why) && /(no such|not found|unknown|does not exist|invalid|could not find)/i.test(why)) {
      const found = await discoverCoverage(service, net);
      if (found !== coverage) {
        coverage = found;
        r = await wcsFetch(buildCoverageUrl(service, coverage, box), service, net);
      }
    }
  }
  if (r.status >= 400 || looksLikeMarkup(r.buffer)) throw errorFromResponse(service, r);

  let parsed;
  try {
    parsed = await parseTiff(r.buffer, nx, ny, fromArrayBuffer, {
      west, east, north, south, service,
      nativeRes: service.nativeResExact ? service.nativeResDeg : null,
    });
  } catch (e) {
    if (e instanceof BathyError) throw e;
    throw new BathyError('bad-response',
      `${service.shortLabel} answered with a file that could not be read as a GeoTIFF (${e?.message ?? e}).`, { cause: e, data: { s: service.shortLabel, detail: String(e?.message ?? e) } });
  }

  const nativeCells = nativeCellsInBbox(service, box);
  const warnings = parsed.warnings;
  if (nativeCells && Math.min(nativeCells.cols, nativeCells.rows) < 20)
    warnings.push(note('coarse-source',
      `${service.shortLabel} has only about ${Math.round(nativeCells.cols)} × ${Math.round(nativeCells.rows)} cells of its own ` +
      `in this box${nativeCells.exact ? '' : ' (nominal 15″ resolution; it may be finer locally)'}: most of the detail is interpolated.`,
      { s: service.shortLabel, cols: Math.round(nativeCells.cols), rows: Math.round(nativeCells.rows) }));

  return {
    data: parsed.data,
    info: {
      serviceId: service.id, serviceLabel: service.label, coverage,
      source: parsed.source, nativeCells,
      noDataCells: parsed.noDataCells, zeroCells: parsed.zeroCells, emptyFraction: parsed.emptyFraction,
      smoothingSigma: parsed.sigma,
      warnings,
    },
  };
}

// Backwards-compatible form: resolves to the Float32Array only.
export async function fetchBathymetry(serviceId, box, options) {
  return (await fetchBathymetryDetailed(serviceId, box, options)).data;
}

// Bilinear interpolation on a flat row-major array (w columns, h rows).
export function bilinear(src, w, h, sx, sy) {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(sx)));
  const x1 = Math.min(w - 1, x0 + 1);
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(sy)));
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = sx - x0, fy = sy - y0;
  return (1 - fx) * (1 - fy) * src[y0 * w + x0]
       +       fx  * (1 - fy) * src[y0 * w + x1]
       + (1 - fx)  *       fy  * src[y1 * w + x0]
       +       fx  *       fy  * src[y1 * w + x1];
}

// Separable Gaussian smooth (two 1-D passes). Eliminates block artifacts that
// arise when the source raster is much coarser than the output grid: bilinear
// only smooths cell edges, the interior of each source cell stays faceted.
// sigma is in output-grid cells; radius = ceil(3σ).
export function gaussianSmooth(data, nx, ny, sigma) {
  const radius = Math.ceil(3 * sigma);
  const kernel = new Float32Array(2 * radius + 1);
  let ksum = 0;
  for (let k = -radius; k <= radius; k++) {
    kernel[k + radius] = Math.exp(-0.5 * k * k / (sigma * sigma));
    ksum += kernel[k + radius];
  }
  for (let k = 0; k < kernel.length; k++) kernel[k] /= ksum;

  // Horizontal pass
  const tmp = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let v = 0;
      for (let k = -radius; k <= radius; k++) {
        v += kernel[k + radius] * data[j * nx + Math.max(0, Math.min(nx - 1, i + k))];
      }
      tmp[j * nx + i] = v;
    }
  }
  // Vertical pass
  const out = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let v = 0;
      for (let k = -radius; k <= radius; k++) {
        v += kernel[k + radius] * tmp[Math.max(0, Math.min(ny - 1, j + k)) * nx + i];
      }
      out[j * nx + i] = v;
    }
  }
  return out;
}

const NODATA_SENTINELS = [-9999, -32767, -32768, 99999, 9999];
// Above this fraction of empty source cells the download is rejected.
export const MAX_EMPTY_FRACTION = 0.5;

// Resample a GeoTIFF onto the nx×ny output grid.
//   hint: { west, east, north, south, nativeRes?, service? }
// The raster is placed using the extent stored in the GeoTIFF (pixel = area):
// it rarely coincides with the requested box. If the file has no georeference,
// it is assumed to cover the requested box exactly.
// Returns { data, source, noDataCells, zeroCells, emptyFraction, sigma, warnings }.
// Throws BathyError 'out-of-coverage' if the raster does not reach the edges
// of the requested box and 'no-data' if most of it is empty.
export async function parseTiff(buffer, nx, ny, fromArrayBuffer, hint) {
  const label = hint.service?.shortLabel ?? 'The source';
  const tiff    = await fromArrayBuffer(buffer);
  const image   = await tiff.getImage();
  // readRasters() returns TypedArray[] (one per band); use band 0 (elevation)
  const rasters = await image.readRasters();
  const raster  = rasters[0];
  const w = image.getWidth();
  const h = image.getHeight();

  // NoData → 0 before interpolating, so it does not poison its neighbours with
  // NaN. EMODnet does not even mark it: where it has no data it sends exact
  // 0.0 (measured off Guinea-Bissau), so exact zeros are counted as "empty"
  // too. A few are normal (the default Portocolom box has 7 of 1768).
  let declared;
  try { declared = image.getGDALNoData(); } catch { declared = null; }
  const isNoData = v => !Number.isFinite(v) || v === declared || NODATA_SENTINELS.includes(v);
  const src = new Float32Array(w * h);
  let noDataCells = 0, zeroCells = 0;
  for (let k = 0; k < src.length; k++) {
    const v = raster[k];
    if (isNoData(v)) { noDataCells++; src[k] = 0; }
    else { if (v === 0) zeroCells++; src[k] = v; }
  }
  const emptyFraction = src.length ? (noDataCells + zeroCells) / src.length : 1;
  if (emptyFraction > MAX_EMPTY_FRACTION)
    throw new BathyError('no-data',
      `${label} has no data for ${Math.round(100 * emptyFraction)} % of this box (it returns 0 there). ` +
      `Move the box or use the other source.`, { emptyFraction, data: { s: label, pct: Math.round(100 * emptyFraction) } });

  let box;
  try { box = image.getBoundingBox(); } catch { box = null; }   // [W, S, E, N]
  if (!(box && box.every(isFiniteNumber) && box[2] > box[0] && box[3] > box[1])) box = null;

  const { west, east, north, south } = hint;
  const [tW, tS, tE, tN] = box ?? [west, south, east, north];
  // Does the raster reach the edges of the requested box? (tolerance: one of
  // its own cells). If not, the old code silently repeated the last row/column.
  const tolX = 1.01 * (tE - tW) / w, tolY = 1.01 * (tN - tS) / h;
  if (tW > west + tolX || tE < east - tolX || tS > south + tolY || tN < north - tolY)
    throw new BathyError('out-of-coverage',
      `The box extends beyond the area covered by ${label}: it only has data for ` +
      `lon ${tW.toFixed(4)}…${tE.toFixed(4)}, lat ${tS.toFixed(4)}…${tN.toFixed(4)}. Move or shrink the box, or use the other source.`,
      { sourceBbox: [tW, tS, tE, tN], data: { s: label } });

  const out = new Float32Array(nx * ny);
  const clamp = (v, hi) => Math.max(0, Math.min(hi, v));
  for (let j = 0; j < ny; j++) {
    const lat = north - ((j + 0.5) / ny) * (north - south);      // row 0 = north
    const sy  = clamp(((tN - lat) / (tN - tS)) * h - 0.5, h - 1);
    for (let i = 0; i < nx; i++) {
      const lon = west + ((i + 0.5) / nx) * (east - west);
      const sx  = clamp(((lon - tW) / (tE - tW)) * w - 0.5, w - 1);
      out[j * nx + i] = bilinear(src, w, h, sx, sy);
    }
  }

  // Gaussian sized to half a SOURCE cell, in output cells. For a source of
  // known native resolution (EMODnet) that is taken from the service, because a
  // server-scaled raster hides it. Otherwise it comes from the raster received:
  // NOAA now interpolates on its side and returns nx×ny, which gives σ = 0.5 and
  // no smoothing at all — so fine local DEMs are not blurred as if they were 15″.
  const srcCols = hint.nativeRes ? Math.max(1, (east - west) / hint.nativeRes)   : w * (east - west) / (tE - tW);
  const srcRows = hint.nativeRes ? Math.max(1, (north - south) / hint.nativeRes) : h * (north - south) / (tN - tS);
  const sigma = (nx / (2 * srcCols) + ny / (2 * srcRows)) / 2;
  const smooth = sigma > 0.5 + 1e-6;

  const warnings = [];
  if (emptyFraction > 0.01)
    warnings.push(note('holes',
      `${Math.round(100 * emptyFraction)} % of the source cells in this box have no data (the source returns 0 there). ` +
      `Check the bathymetry before simulating.`, { pct: Math.round(100 * emptyFraction) }));

  return {
    data: smooth ? gaussianSmooth(out, nx, ny, sigma) : out,
    source: { cols: w, rows: h, bbox: box },
    noDataCells, zeroCells, emptyFraction,
    sigma: smooth ? sigma : 0,
    warnings,
  };
}
