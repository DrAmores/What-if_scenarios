// In development, requests go through Vite's proxy (/gebco-wcs → gebco.net WCS).
// In production, the FastAPI backend will expose the same path as a real proxy endpoint.
const GEBCO_PROXY = '/gebco-wcs';

export async function fetchGebco({ west, south, east, north, nx, ny }) {
  const { fromArrayBuffer } = await import('geotiff');

  const coverage = await discoverCoverage();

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
  });

  let res;
  try {
    res = await fetch(`${GEBCO_PROXY}?${params}`);
  } catch {
    throw new Error(
      'No se pudo conectar con GEBCO. ' +
      'En producción asegúrate de que el backend FastAPI tiene el endpoint /gebco-wcs activo.'
    );
  }

  if (!res.ok) {
    throw new Error(`GEBCO WCS respondió ${res.status} ${res.statusText}. Comprueba la bounding box.`);
  }

  const buffer = await res.arrayBuffer();

  // GEBCO sometimes returns an XML error body instead of a GeoTIFF
  const firstBytes = new Uint8Array(buffer, 0, 4);
  if (firstBytes[0] === 0x3c) { // '<' = XML
    const text = new TextDecoder().decode(buffer.slice(0, 500));
    throw new Error(`GEBCO devolvió un error XML: ${text}`);
  }

  return parseTiff(buffer, nx, ny, fromArrayBuffer);
}

// Query GetCapabilities to find the actual coverage name (avoids hardcoding version strings).
let _coverageCache = null;
async function discoverCoverage() {
  if (_coverageCache) return _coverageCache;

  const res = await fetch(
    `${GEBCO_PROXY}?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCapabilities`
  );
  const text = await res.text();
  const doc  = new DOMParser().parseFromString(text, 'text/xml');

  // WCS 1.0.0: <CoverageOfferingBrief><name>…</name></CoverageOfferingBrief>
  const nodes = doc.querySelectorAll('CoverageOfferingBrief name');
  const names = Array.from(nodes).map(n => n.textContent.trim()).filter(Boolean);

  if (names.length === 0)
    throw new Error(
      `GEBCO GetCapabilities no devolvió coverages. Respuesta:\n${text.slice(0, 400)}`
    );

  // Prefer a name that contains "gebco" (case-insensitive); fall back to the first one.
  _coverageCache = names.find(n => /gebco/i.test(n)) ?? names[0];
  return _coverageCache;
}

async function parseTiff(buffer, nx, ny, fromArrayBuffer) {
  const tiff  = await fromArrayBuffer(buffer);
  const image = await tiff.getImage();
  const [raster] = await image.readRasters({ interleave: true });

  const w = image.getWidth();
  const h = image.getHeight();
  const out = new Float32Array(nx * ny);

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const si = Math.min(Math.round((i / nx) * w), w - 1);
      const sj = Math.min(Math.round((j / ny) * h), h - 1);
      out[j * nx + i] = raster[sj * w + si];
    }
  }
  return out;
}

export async function parseGebcoNetCDF(buffer, { west, south, east, north, nx, ny }) {
  const { NetCDFReader } = await import('netcdfjs');
  const nc = new NetCDFReader(buffer);

  const lonVar  = nc.variables.find(v => v.name === 'lon'  || v.name === 'longitude');
  const latVar  = nc.variables.find(v => v.name === 'lat'  || v.name === 'latitude');
  const elevVar = nc.variables.find(v =>
    v.name === 'elevation' || v.name === 'z' || v.name === 'depth'
  );

  if (!lonVar || !latVar || !elevVar)
    throw new Error('No se encontraron variables lon/lat/elevation en el NetCDF.');

  const lons = nc.getDataVariable(lonVar.name);
  const lats = nc.getDataVariable(latVar.name);
  const elev = nc.getDataVariable(elevVar.name);
  const nLon = lons.length;

  const i0 = findNearest(lons, west);
  const i1 = findNearest(lons, east);
  const j0 = findNearest(lats, south);
  const j1 = findNearest(lats, north);

  const srcW = Math.abs(i1 - i0) + 1;
  const srcH = Math.abs(j1 - j0) + 1;
  const iMin = Math.min(i0, i1);
  const jMin = Math.min(j0, j1);
  const latAscending = lats[1] > lats[0];

  const out = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const si     = iMin + Math.min(Math.round((i / nx) * srcW), srcW - 1);
      const sjRaw  = jMin + Math.min(Math.round((j / ny) * srcH), srcH - 1);
      const sj     = latAscending ? sjRaw : (jMin + srcH - 1 - (sjRaw - jMin));
      out[j * nx + i] = elev[sj * nLon + si];
    }
  }
  return out;
}

function findNearest(arr, value) {
  let best = 0, bestDist = Math.abs(arr[0] - value);
  for (let k = 1; k < arr.length; k++) {
    const d = Math.abs(arr[k] - value);
    if (d < bestDist) { bestDist = d; best = k; }
  }
  return best;
}
