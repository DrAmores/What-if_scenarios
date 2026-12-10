#!/usr/bin/env node
// Comprobación de los servicios externos de Bay Sandbox con las MISMAS peticiones que hace la app.
// Sin dependencias (Node >= 18). Sale con código 1 si algo falla.
// Copia de informes/05-anexos/check-services.mjs con tres ajustes para seguir a la app:
// NOAA con INTERPOLATION=bilinear y la costa por el WMS de EMODnet (única fuente de costa de la app).
const UA = 'bay-sandbox-healthcheck/1.0 (+https://angelamores.org/docencia/recursos/bahia/)';
const ORIGIN = 'https://angelamores.org';
const box = { w: 3.2478, s: 39.4036, e: 3.30, n: 39.4372 };
const EMOD = 'https://ows.emodnet-bathymetry.eu/wcs';
const NOAA = 'https://gis.ngdc.noaa.gov/arcgis/services/DEM_mosaics/DEM_global_mosaic/ImageServer/WCSServer';
const isTiff = b => (b[0] === 0x49 && b[1] === 0x49 && b[2] === 42) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 42);
const get = async (url, init = {}) => {
  const r = await fetch(url, { ...init, headers: { 'User-Agent': UA, Origin: ORIGIN, ...(init.headers || {}) }, signal: AbortSignal.timeout(init.timeoutMs ?? 45000) });
  return { r, buf: new Uint8Array(await r.arrayBuffer()), cors: r.headers.get('access-control-allow-origin') };
};
const text = b => new TextDecoder().decode(b);
const checks = {
  'EMODnet GetCapabilities 2.0.1': async () => { const { r, buf, cors } = await get(`${EMOD}?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCapabilities`);
    if (!r.ok) throw new Error('HTTP ' + r.status); if (cors !== '*') throw new Error('sin CORS'); if (!text(buf).includes('>emodnet__mean<')) throw new Error('no anuncia emodnet__mean'); },
  'EMODnet GetCoverage 2.0.1': async () => { const { r, buf, cors } = await get(`${EMOD}?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=emodnet__mean&FORMAT=image%2Ftiff&SUBSET=Long(${box.w},${box.e})&SUBSET=Lat(${box.s},${box.n})`);
    if (!r.ok) throw new Error('HTTP ' + r.status); if (cors !== '*') throw new Error('sin CORS'); if (!isTiff(buf)) throw new Error('no es TIFF: ' + text(buf.slice(0, 200))); },
  'NOAA GetCapabilities 1.0.0': async () => { const { r, buf, cors } = await get(`${NOAA}?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCapabilities`);
    if (!r.ok) throw new Error('HTTP ' + r.status); if (cors !== '*') throw new Error('sin CORS'); if (!/<name>DEM_global_mosaic<\/name>/.test(text(buf))) throw new Error('no anuncia DEM_global_mosaic'); },
  'NOAA GetCoverage 1.0.0': async () => { const { r, buf, cors } = await get(`${NOAA}?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCoverage&COVERAGE=DEM_global_mosaic&BBOX=${box.w},${box.s},${box.e},${box.n}&CRS=EPSG:4326&FORMAT=GeoTIFF&WIDTH=80&HEIGHT=60&RESPONSE_CRS=EPSG:4326&INTERPOLATION=bilinear`);
    if (!r.ok) throw new Error('HTTP ' + r.status); if (cors !== '*') throw new Error('sin CORS'); if (!isTiff(buf)) throw new Error('no es TIFF: ' + text(buf.slice(0, 200))); },
  // Fuente de la costa: la línea de OSM dibujada por el WMS de EMODnet (misma petición que coastWms.js).
  'EMODnet WMS línea de costa (OSM)': async () => { const { r, buf, cors } = await get(`https://ows.emodnet-bathymetry.eu/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=coastlines&STYLES=coastline_osm&CRS=EPSG%3A4326&BBOX=${box.s},${box.w},${box.n},${box.e}&WIDTH=320&HEIGHT=240&FORMAT=image%2Fpng&TRANSPARENT=true`);
    if (!r.ok) throw new Error('HTTP ' + r.status); if (cors !== '*') throw new Error('sin CORS');
    if (buf[0] !== 0x89 || buf[1] !== 0x50) throw new Error('no es PNG: ' + text(buf.slice(0, 200)));
    const w = new DataView(buf.buffer).getUint32(16), h = new DataView(buf.buffer).getUint32(20); if (w !== 320 || h !== 240) throw new Error(`tamaño ${w}×${h}`);
    if (buf.length < 1500) throw new Error(`PNG de ${buf.length} B: parece vacío (sin línea de costa en Portocolom)`); },
  'Tesela OSM': async () => { const { r, buf } = await get('https://tile.openstreetmap.org/11/1042/779.png', { headers: { Referer: ORIGIN + '/' } });
    if (!r.ok) throw new Error('HTTP ' + r.status); if (buf[0] !== 0x89 || buf[1] !== 0x50) throw new Error('no es PNG'); },
  'Web publicada + escenario': async () => { const b = 'https://angelamores.org/docencia/recursos/bahia/'; const html = text((await get(b)).buf);
    const js = html.match(/assets\/index-[\w-]+\.js/); if (!js) throw new Error('index.html sin bundle');
    const a = await get(b + js[0]); if (!/javascript/.test(a.r.headers.get('content-type'))) throw new Error('el bundle no es JS (¿hash desaparecido?)');
    const s = await get(b + 'scenario_Portocolom_Original.bayscenario.json'); if (JSON.parse(text(s.buf)).kind !== 'bay-sandbox-scenario') throw new Error('escenario de ejemplo roto'); },
};
let bad = 0;
for (const [name, fn] of Object.entries(checks)) {
  const t = Date.now();
  try { await fn(); console.log(`OK    ${name} (${Date.now() - t} ms)`); }
  catch (e) { bad++; console.log(`FALLO ${name}: ${e.message}`); }
}
process.exit(bad ? 1 : 0);
