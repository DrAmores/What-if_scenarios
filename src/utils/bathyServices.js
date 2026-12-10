// Static description of the remote bathymetry sources. Kept apart from
// bathyApi.js (which pulls in the GeoTIFF reader and is loaded on demand) so
// the dialog can list the services without dragging that code into the first
// bundle. No import.meta here: importable from Node.
//
// extent      – where the service has a coverage at all (measured 2026-12-09
//               with DescribeCoverage for EMODnet). Boxes outside are rejected
//               before any request, because EMODnet's error responses carry no
//               CORS header and the browser can only report "Failed to fetch".
// maxSpanDeg  – largest box accepted. EMODnet: 4°×3° answered, 8°×6° gave a
//               permanent HTTP 500 (measured). NOAA: not a server limit, just a
//               sensible ceiling for a bay simulator.
// nativeResDeg – nominal cell of the source, for information to the user only
//               (it no longer drives any smoothing for NOAA, whose mosaic is
//               much finer than 15″ in places).
export const BATHY_SERVICES = [
  {
    id:    'emodnet',
    label: 'EMODnet Bathymetry (Mediterranean / Europe)',
    shortLabel: 'EMODnet',
    url:    'https://ows.emodnet-bathymetry.eu/wcs',
    devUrl: '/emodnet-wcs',
    // EMODnet no longer accepts WCS 1.0.0 (seen 2026-12-09: "Could not understand version:1.0.0")
    // and now only speaks 1.1.x / 2.0.1, so this source uses the 2.0.1 dialect.
    wcs:   '2.0.1',
    coverage: 'emodnet__mean',     // latest DTM; the dated ones are emodnet__mean_2016 …
    nativeResDeg: 1 / 960,         // 1/16 arc-minute: ≈ 116 m in latitude, ≈ 89 m in longitude at 40°N
    nativeResExact: true,
    extent: { west: -70.5, east: 43, south: 11, north: 90 },
    maxSpanDeg: { lon: 4, lat: 3 },
  },
  {
    id:    'gebco',
    label: 'GEBCO / DEM Global (NOAA NCEI)',
    shortLabel: 'NOAA global DEM',
    url:    'https://gis.ngdc.noaa.gov/arcgis/services/DEM_mosaics/DEM_global_mosaic/ImageServer/WCSServer',
    devUrl: '/gebco-wcs',
    wcs:   '1.0.0',
    coverage: 'DEM_global_mosaic',
    nativeResDeg: 15 / 3600,       // GEBCO 2022 base layer: 15 arc-second ≈ 450 m (finer where NOAA has local DEMs)
    nativeResExact: false,
    extent: { west: -180, east: 180, south: -90, north: 90 },
    maxSpanDeg: { lon: 30, lat: 30 },
  },
];

export function findService(id) {
  return BATHY_SERVICES.find(s => s.id === id) ?? null;
}

// How many native cells of the source fall inside a box (information for the
// user: with a dozen cells the bathymetry is almost all interpolation).
export function nativeCellsInBbox(service, b) {
  const r = service?.nativeResDeg;
  if (!r) return null;
  return { cols: (b.east - b.west) / r, rows: (b.north - b.south) / r, exact: !!service.nativeResExact };
}
