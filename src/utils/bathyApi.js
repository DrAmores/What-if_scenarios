// Remote bathymetry sources.
// Both proxied through Vite (dev) / FastAPI (prod) to handle CORS.

export const BATHY_SERVICES = [
  {
    id:    'emodnet',
    label: 'EMODnet Bathymetry (Mediterráneo / Europa)',
    proxy: '/emodnet-wcs',
  },
  {
    id:    'gebco',
    label: 'GEBCO Global (NOAA NCEI)',
    proxy: '/gebco-wcs',
  },
];

// Cache discovered coverage names per service
const _coverageCache = {};

async function discoverCoverage(proxy) {
  if (_coverageCache[proxy]) return _coverageCache[proxy];

  const res  = await fetch(`${proxy}?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCapabilities`);
  const text = await res.text();
  const doc  = new DOMParser().parseFromString(text, 'text/xml');

  // WCS 1.0.0 <CoverageOfferingBrief><name>…</name></CoverageOfferingBrief>
  const names = Array.from(doc.querySelectorAll('CoverageOfferingBrief name'))
    .map(n => n.textContent.trim())
    .filter(Boolean);

  if (names.length === 0) {
    throw new Error(
      `GetCapabilities no devolvió coverages.\n` +
      `Respuesta del servidor:\n${text.slice(0, 600)}`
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
  if (!service) throw new Error(`Servicio desconocido: ${serviceId}`);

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
    res = await fetch(`${service.proxy}?${params}`);
  } catch (e) {
    throw new Error(`No se pudo conectar con ${service.label}: ${e.message}`);
  }

  if (!res.ok)
    throw new Error(`${service.label} respondió ${res.status} ${res.statusText}`);

  const buffer = await res.arrayBuffer();

  // Detect XML error response (starts with '<')
  if (new Uint8Array(buffer)[0] === 0x3c) {
    const text = new TextDecoder().decode(buffer.slice(0, 800));
    throw new Error(`El servidor devolvió un error XML:\n${text}`);
  }

  return parseTiff(buffer, nx, ny, fromArrayBuffer);
}

async function parseTiff(buffer, nx, ny, fromArrayBuffer) {
  const tiff    = await fromArrayBuffer(buffer);
  const image   = await tiff.getImage();
  // readRasters() returns TypedArray[] (one per band); use band 0 (elevation)
  const rasters = await image.readRasters();
  const raster  = rasters[0];
  const w = image.getWidth();
  const h = image.getHeight();

  // Detect likely NoData sentinel values used by WCS services
  const NODATA_SENTINELS = [-9999, -32767, -32768, 99999, 9999];
  const isNoData = v => !isFinite(v) || NODATA_SENTINELS.includes(v);

  const out = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const si = Math.min(Math.round((i / nx) * w), w - 1);
      const sj = Math.min(Math.round((j / ny) * h), h - 1);
      const v  = raster[sj * w + si];
      out[j * nx + i] = isNoData(v) ? 0 : v;
    }
  }
  return out;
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
      `Variables no encontradas. Variables disponibles: ${nc.variables.map(v => v.name).join(', ')}`
    );

  const lons = nc.getDataVariable(lonVar.name);
  const lats = nc.getDataVariable(latVar.name);
  const elev = nc.getDataVariable(elevVar.name);
  const nLon = lons.length;

  const i0   = findNearest(lons, west),  i1 = findNearest(lons, east);
  const j0   = findNearest(lats, south), j1 = findNearest(lats, north);
  const srcW = Math.abs(i1 - i0) + 1,   srcH = Math.abs(j1 - j0) + 1;
  const iMin = Math.min(i0, i1),         jMin = Math.min(j0, j1);
  const latAsc = lats[1] > lats[0];

  const out = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const si    = iMin + Math.min(Math.round((i / nx) * srcW), srcW - 1);
      const sjRaw = jMin + Math.min(Math.round((j / ny) * srcH), srcH - 1);
      const sj    = latAsc ? sjRaw : (jMin + srcH - 1 - (sjRaw - jMin));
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
