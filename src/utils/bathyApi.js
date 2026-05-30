// Remote bathymetry sources.
// Both proxied through Vite (dev) / FastAPI (prod) to handle CORS.

export const BATHY_SERVICES = [
  {
    id:    'emodnet',
    label: 'EMODnet Bathymetry (Mediterranean / Europe)',
    proxy: '/emodnet-wcs',
    nativeResDeg: 1 / 960,         // 1/16 arc-minute ≈ 115 m at 40°N
  },
  {
    id:    'gebco',
    label: 'GEBCO / DEM Global (NOAA NCEI)',
    proxy: '/gebco-wcs',
    nativeResDeg: 15 / 3600,       // GEBCO 2022 base layer: 15 arc-second ≈ 450 m
  },
];

// Cache discovered coverage names per service
const _coverageCache = {};

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Fetch that retries transient upstream failures. The public bathymetry servers
// (EMODnet, NOAA) intermittently return 502/503/504 from their gateway; a retry
// a moment later usually succeeds. Client errors (4xx) and 200s are returned
// immediately. Network errors are retried too.
async function wcsFetch(url, attempts = 3) {
  let res = null, lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      res = await fetch(url);
      if (res.status < 500) return res;   // success or non-retryable client error
    } catch (e) {
      lastErr = e; res = null;            // network/CORS error
    }
    if (i < attempts - 1) await sleep(800 * (i + 1));
  }
  if (res) return res;                     // last attempt was still a 5xx
  throw lastErr ?? new Error('Network error');
}

// Friendlier message for a server that is up but misbehaving (5xx / gateway).
function unavailableMsg(status) {
  return (
    `The bathymetry server is temporarily unavailable (HTTP ${status}). ` +
    `This is a hiccup on their side, not your install — wait a few seconds and ` +
    `press Download again, or switch the source (e.g. GEBCO / DEM Global) in the ` +
    `dropdown above.`
  );
}

async function discoverCoverage(proxy) {
  if (_coverageCache[proxy]) return _coverageCache[proxy];

  let res;
  try {
    res = await wcsFetch(`${proxy}?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCapabilities`);
  } catch (e) {
    throw new Error(`Could not reach the bathymetry server: ${e.message}`);
  }
  if (!res.ok) {
    throw new Error(res.status >= 500
      ? unavailableMsg(res.status)
      : `GetCapabilities failed: HTTP ${res.status} ${res.statusText}`);
  }

  const text = await res.text();
  const doc  = new DOMParser().parseFromString(text, 'text/xml');

  // WCS 1.0.0 <CoverageOfferingBrief><name>…</name></CoverageOfferingBrief>
  const names = Array.from(doc.querySelectorAll('CoverageOfferingBrief name'))
    .map(n => n.textContent.trim())
    .filter(Boolean);

  if (names.length === 0) {
    // 200 OK but not a real capabilities document — almost always a transient
    // gateway/error page slipping through with a 200, or a maintenance notice.
    throw new Error(
      `The bathymetry server returned an unexpected response (no coverages found). ` +
      `It is probably down for a moment — retry, or switch the source in the ` +
      `dropdown.\n\nServer said:\n${text.slice(0, 300)}`
    );
  }

  // Prefer a name that contains "mean", "gebco", or "elevation"
  const preferred = names.find(n => /mean|gebco|elevation|bath/i.test(n)) ?? names[0];
  _coverageCache[proxy] = preferred;
  return preferred;
}

export async function fetchBathymetry(serviceId, { west, south, east, north, nx, ny }) {
  const { fromArrayBuffer } = await import('geotiff');

  const service = BATHY_SERVICES.find(s => s.id === serviceId);
  if (!service) throw new Error(`Unknown service: ${serviceId}`);

  const coverage = await discoverCoverage(service.proxy);

  const params = new URLSearchParams({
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
  });

  let res;
  try {
    res = await wcsFetch(`${service.proxy}?${params}`);
  } catch (e) {
    throw new Error(`Could not connect to ${service.label}: ${e.message}`);
  }

  if (!res.ok)
    throw new Error(res.status >= 500
      ? unavailableMsg(res.status)
      : `${service.label} responded ${res.status} ${res.statusText}`);

  const buffer = await res.arrayBuffer();

  // Detect XML error response (starts with '<')
  if (new Uint8Array(buffer)[0] === 0x3c) {
    const text = new TextDecoder().decode(buffer.slice(0, 800));
    throw new Error(`The server returned an XML error:\n${text}`);
  }

  // WCS servers already upsample to WIDTH×HEIGHT using nearest-neighbour, so
  // parseTiff sees w=nx and computes σ≈0.5. We pass the service's known native
  // resolution so the Gaussian is sized to the true source→output ratio instead.
  const nativeRes = service.nativeResDeg ?? null;
  return parseTiff(buffer, nx, ny, fromArrayBuffer, { west, east, north, south, nativeRes });
}

// Bilinear interpolation on a flat row-major array (w columns, h rows).
function bilinear(src, w, h, sx, sy) {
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
// only smooths cell edges, the interior of each source cell stays uniform.
// sigma is in output-grid cells; radius = ceil(3σ).
function gaussianSmooth(data, nx, ny, sigma) {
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

// nativeHint: optional { west, east, north, south, nativeRes } — used when the
// WCS server already upsampled to nx×ny so the GeoTIFF dimensions equal the
// output grid and we can't infer the source resolution from w/h alone.
async function parseTiff(buffer, nx, ny, fromArrayBuffer, nativeHint = null) {
  const tiff    = await fromArrayBuffer(buffer);
  const image   = await tiff.getImage();
  // readRasters() returns TypedArray[] (one per band); use band 0 (elevation)
  const rasters = await image.readRasters();
  const raster  = rasters[0];
  const w = image.getWidth();
  const h = image.getHeight();

  // Replace NoData sentinel values with 0 before interpolating so they don't
  // bleed into adjacent valid cells via bilinear weights.
  const NODATA_SENTINELS = [-9999, -32767, -32768, 99999, 9999];
  const isNoData = v => !isFinite(v) || NODATA_SENTINELS.includes(v);
  const src = new Float32Array(w * h);
  for (let k = 0; k < src.length; k++) src[k] = isNoData(raster[k]) ? 0 : raster[k];

  const out = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      out[j * nx + i] = bilinear(src, w, h, (i / nx) * w, (j / ny) * h);

  // Compute sigma from the true source resolution.
  // If the WCS already upsampled to nx×ny (w≈nx), fall back to the known native
  // resolution of the service (passed via nativeHint) so the kernel is wide
  // enough to cover one real source cell in output-cell units.
  let sigma;
  if (nativeHint?.nativeRes) {
    const { west, east, north, south, nativeRes } = nativeHint;
    const srcW = Math.max(1, (east  - west)  / nativeRes);
    const srcH = Math.max(1, (north - south) / nativeRes);
    sigma = (nx / (2 * srcW) + ny / (2 * srcH)) / 2;
  } else {
    sigma = (nx / (2 * w) + ny / (2 * h)) / 2;
  }
  return sigma >= 0.5 ? gaussianSmooth(out, nx, ny, sigma) : out;
}

// Parse an uploaded GEBCO NetCDF file (ArrayBuffer) cropped to bbox and resampled to nx×ny.
export async function parseGebcoNetCDF(buffer, { west, south, east, north, nx, ny }) {
  const { NetCDFReader } = await import('netcdfjs');
  const nc = new NetCDFReader(buffer);

  const lonVar  = nc.variables.find(v => ['lon','longitude','x'].includes(v.name));
  const latVar  = nc.variables.find(v => ['lat','latitude','y'].includes(v.name));
  const elevVar = nc.variables.find(v => ['elevation','z','depth','Band1'].includes(v.name));

  if (!lonVar || !latVar || !elevVar)
    throw new Error(
      `Variables not found. Available variables: ${nc.variables.map(v => v.name).join(', ')}`
    );

  const lons = nc.getDataVariable(lonVar.name);
  const lats = nc.getDataVariable(latVar.name);
  const elev = nc.getDataVariable(elevVar.name);
  const nLon = lons.length;

  const i0   = findNearest(lons, west),  i1 = findNearest(lons, east);
  const j0   = findNearest(lats, south), j1 = findNearest(lats, north);
  const iMin = Math.min(i0, i1),         iMax = Math.max(i0, i1);
  const jMin = Math.min(j0, j1),         jMax = Math.max(j0, j1);
  const srcW = iMax - iMin + 1,          srcH = jMax - jMin + 1;
  const latAsc = lats[1] > lats[0];

  // Extract the subcrop into a contiguous array with j=0=NORTH (matching parseTiff).
  // For ascending lats (GEBCO standard: south→north), the north row is at jMax → flip j.
  const src = new Float32Array(srcW * srcH);
  for (let sj = 0; sj < srcH; sj++) {
    const srcLatJ = latAsc ? (jMax - sj) : (jMin + sj);
    for (let si = 0; si < srcW; si++)
      src[sj * srcW + si] = elev[srcLatJ * nLon + (iMin + si)];
  }

  // Bilinear resample to nx×ny.
  const out = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      out[j * nx + i] = bilinear(src, srcW, srcH, (i / nx) * srcW, (j / ny) * srcH);

  const sigma = (nx / (2 * srcW) + ny / (2 * srcH)) / 2;
  return sigma >= 0.5 ? gaussianSmooth(out, nx, ny, sigma) : out;
}

function findNearest(arr, value) {
  let best = 0, bestDist = Math.abs(arr[0] - value);
  for (let k = 1; k < arr.length; k++) {
    const d = Math.abs(arr[k] - value);
    if (d < bestDist) { bestDist = d; best = k; }
  }
  return best;
}
