// Descarga de batimetría (bathyApi.js). Informe 02: M1, M2, M3, M5, B5. Sin red:
// fetch simulado y GeoTIFF sintéticos; un TIFF real de EMODnet como fijo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mod, mockWcs, noSleep, makeTiff, useFetch, DEFAULT_BOX, HERE } from './helpers.mjs';

const G = { nx: 40, ny: 28 };
const tiffFor = async (box, w = 20, h = 14, f = (i, j) => -10 - i - j) => {
  const v = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) v.push(f(i, j));
  return makeTiff(v, w, h, [box.west, box.south, box.east, box.north]);
};
const api = () => mod('src/utils/bathyApi.js');
const opts = m => ({ fetchImpl: m.fetchImpl, sleepImpl: noSleep, timeoutMs: 2000 });
const code = c => e => { assert.equal(e.code, c, `código ${e.code}: ${e.message}`); return true; };

test('M1 · oeste > este NO llega al servidor (antes: 88 MB descargados)', async () => {
  const { fetchBathymetry } = await api();
  const m = mockWcs(async () => new Response(await tiffFor(DEFAULT_BOX)));
  await assert.rejects(fetchBathymetry('emodnet', { ...DEFAULT_BOX, west: 3.30, east: 3.2478, ...G }, opts(m)), /West must be smaller than East/);
  assert.equal(m.calls.length, 0, 'se hizo una petición GetCoverage con el recuadro invertido');
});

test('M1/M3 · recuadro de área cero, fuera de cobertura o demasiado grande: rechazado sin petición', async () => {
  const { fetchBathymetryDetailed } = await api();
  const m = mockWcs(async () => new Response(await tiffFor(DEFAULT_BOX)));
  const go = (svc, b) => fetchBathymetryDetailed(svc, { ...b, ...G }, opts(m));
  await assert.rejects(go('emodnet', { west: 3.25, east: 3.25, south: 39.4, north: 39.4 }), code('bbox'));
  await assert.rejects(go('emodnet', { west: -17.5, east: -17.45, south: 5, north: 5.03 }), code('out-of-coverage'));
  await assert.rejects(go('emodnet', { west: 0, east: 8, south: 36, north: 42 }), e => e.code === 'bbox' && e.bboxCode === 'too-large');
  await assert.rejects(go('gebco', { west: 179.95, east: -179.95, south: 0, north: 0.1 }), code('bbox'));
  await assert.rejects(go('nope', DEFAULT_BOX), code('unknown-service'));
  await assert.rejects(fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, nx: 0, ny: 28 }, opts(m)), code('bbox'));
  assert.equal(m.calls.length, 0);
});

test('EMODnet sigue usando WCS 2.0.1 y NOAA pide INTERPOLATION=bilinear; sin GetCapabilities previo', async () => {
  const { fetchBathymetryDetailed } = await api();
  const seen = [];
  const fetchImpl = useFetch(async u => { seen.push(String(u)); return new Response(await tiffFor(DEFAULT_BOX, 40, 28)); });
  await fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, { fetchImpl, sleepImpl: noSleep });
  await fetchBathymetryDetailed('gebco', { ...DEFAULT_BOX, ...G }, { fetchImpl, sleepImpl: noSleep });
  assert.equal(seen.length, 2, 'una sola petición por descarga');
  const e = new URL(seen[0]), n = new URL(seen[1]);
  assert.equal(e.origin + e.pathname, 'https://ows.emodnet-bathymetry.eu/wcs');
  assert.equal(e.searchParams.get('VERSION'), '2.0.1'); assert.equal(e.searchParams.get('COVERAGEID'), 'emodnet__mean');
  assert.equal(e.searchParams.get('FORMAT'), 'image/tiff');
  const sub = e.searchParams.getAll('SUBSET'); assert.match(sub[0], /^Long\(3\.24675\d*,3\.30104\d*\)$/); assert.match(sub[1], /^Lat\(39\.40255\d*,39\.43824\d*\)$/);
  assert.equal(e.searchParams.get('SCALESIZE'), 'i(40),j(28)');             // 52×34 nativas > 40×28
  assert.equal(n.hostname, 'gis.ngdc.noaa.gov'); assert.equal(n.searchParams.get('VERSION'), '1.0.0');
  assert.equal(n.searchParams.get('INTERPOLATION'), 'bilinear');
  assert.equal(n.searchParams.get('BBOX'), '3.2478,39.4036,3.3,39.4372'); assert.equal(n.searchParams.get('WIDTH'), '40');
});

test('M3 · «Failed to fetch» (error sin CORS) → mensaje útil, no «could not connect»', async () => {
  const { fetchBathymetryDetailed } = await api();
  const m = mockWcs(async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, opts(m)), e => {
    assert.equal(e.code, 'network'); assert.match(e.message, /outside the area this source covers or is too large/); assert.match(e.message, /switch the source/); return true; });
  assert.equal(m.calls.length, 2, 'un solo reintento ante un error opaco');
});

test('M3 · el texto de la excepción del servidor llega al usuario y distingue «sin cobertura» de un fallo pasajero', async () => {
  const { fetchBathymetryDetailed, extractServiceException } = await api();
  const xml404 = '<?xml version="1.0"?><ows:ExceptionReport><ows:Exception exceptionCode="InvalidSubsetting"><ows:ExceptionText>Empty intersection after subsetting</ows:ExceptionText></ows:Exception></ows:ExceptionReport>';
  assert.equal(extractServiceException(xml404), 'Empty intersection after subsetting');
  assert.equal(extractServiceException('<ServiceExceptionReport><ServiceException code="x">parameter BBOX is invalid</ServiceException></ServiceExceptionReport>'), 'parameter BBOX is invalid');
  assert.equal(extractServiceException('<html>502</html>'), '');
  let m = mockWcs(async () => new Response(xml404, { status: 404 }));
  await assert.rejects(fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, opts(m)), e => e.code === 'out-of-coverage' && !e.transient && /Empty intersection/.test(e.message));
  assert.equal(m.calls.length, 1, 'un 404 no se reintenta');
  m = mockWcs(async () => new Response('<ServiceExceptionReport><ServiceException>parameter BBOX is invalid</ServiceException></ServiceExceptionReport>', { status: 404 }));
  await assert.rejects(fetchBathymetryDetailed('gebco', { ...DEFAULT_BOX, ...G }, opts(m)), e => e.code === 'bad-response' && /parameter BBOX is invalid/.test(e.message));
  m = mockWcs(async () => new Response('<html>Bad gateway</html>', { status: 502 }));
  await assert.rejects(fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, opts(m)), e => e.code === 'unavailable' && e.transient === true);
  assert.equal(m.calls.length, 3, 'un 5xx se reintenta tres veces');
  m = mockWcs(async () => new Response('<ows:ExceptionReport><ows:ExceptionText>algo raro</ows:ExceptionText></ows:ExceptionReport>', { status: 200 }));
  await assert.rejects(fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, opts(m)), e => e.code === 'bad-response' && /algo raro/.test(e.message));
  m = mockWcs(async () => new Response(new Uint8Array(300).fill(7), { status: 200 }));
  await assert.rejects(fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, opts(m)), code('bad-response'));
});

test('un 502 pasajero se recupera al reintentar', async () => {
  const { fetchBathymetryDetailed } = await api();
  const m = mockWcs(async (u, n) => n < 3 ? new Response('x', { status: 502 }) : new Response(await tiffFor(DEFAULT_BOX, 40, 28)));
  const r = await fetchBathymetryDetailed('gebco', { ...DEFAULT_BOX, ...G }, opts(m));
  assert.equal(r.data.length, 40 * 28); assert.equal(m.calls.length, 3);
});

test('B5 · límite de tiempo y cancelación', async () => {
  const { fetchBathymetryDetailed } = await api();
  const hang = (u, n, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  let m = mockWcs(hang);
  await assert.rejects(fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, { fetchImpl: m.fetchImpl, sleepImpl: noSleep, timeoutMs: 20, attempts: 2 }), e => e.code === 'timeout' && e.transient);
  assert.equal(m.calls.length, 2);
  m = mockWcs(hang);
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 10);
  await assert.rejects(fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, { fetchImpl: m.fetchImpl, sleepImpl: noSleep, timeoutMs: 5000, signal: ctl.signal }), code('aborted'));
  assert.equal(m.calls.length, 1);
});

test('si el nombre fijo de la cobertura deja de existir, se descubre con GetCapabilities y se reintenta', async () => {
  const { fetchBathymetryDetailed } = await api();
  const seen = [];
  const fetchImpl = async u => { u = String(u); seen.push(u);
    if (/GetCapabilities/.test(u)) return new Response('<wcs:Capabilities><wcs:CoverageId>emodnet__otra</wcs:CoverageId><wcs:CoverageId>emodnet__mean_2030</wcs:CoverageId></wcs:Capabilities>');
    if (/COVERAGEID=emodnet__mean&/.test(u)) return new Response('<ows:ExceptionReport><ows:ExceptionText>Could not find the requested coverage(s): emodnet__mean</ows:ExceptionText></ows:ExceptionReport>', { status: 404 });
    return new Response(await tiffFor(DEFAULT_BOX, 40, 28)); };
  useFetch(fetchImpl);
  const r = await fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, ...G }, { fetchImpl, sleepImpl: noSleep });
  assert.equal(r.info.coverage, 'emodnet__mean_2030'); assert.equal(seen.length, 3);
});

// ------------------------------------------------------------------ parseTiff
const hint = b => ({ west: b.west, east: b.east, north: b.north, south: b.south, georef: true });
const geotiff = () => import('geotiff');

test('orientación y colocación: fila 0 = norte, columna 0 = oeste, usando el bbox del TIFF', async () => {
  const { parseTiff } = await api(); const { fromArrayBuffer } = await geotiff();
  // campo lineal f(lon, lat): el bilineal lo reproduce exacto si la colocación es correcta
  const f = (lon, lat) => -(1000 + 10 * lon + 100 * (lat - 9));
  const tb = [-1, 9, 5, 13], w = 6, h = 4, v = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) v.push(f(tb[0] + (i + 0.5), tb[3] - (j + 0.5)));
  const box = { west: 0, east: 4, south: 10, north: 12 };          // TIFF mayor que el recuadro: una celda de margen
  const r = await parseTiff(await makeTiff(v, w, h, tb), 4, 2, fromArrayBuffer, hint(box)); const d = r.data ?? r;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 4; i++) {
    const want = f(box.west + (i + 0.5), box.north - (j + 0.5));
    assert.ok(Math.abs(d[j * 4 + i] - want) < 1e-3, `celda (${i},${j}): ${d[j * 4 + i]} en vez de ${want}`);
  }
  assert.ok(d[4] > d[0] && d[1] < d[0]);                            // al sur menos profundo (lat menor), al este más
});

test('M2 · TIFF que no cubre el recuadro → error «fuera de cobertura» (antes: repetía la última fila en silencio)', async () => {
  const { parseTiff } = await api(); const { fromArrayBuffer } = await geotiff();
  const box = { west: -17.5, east: -17.45, south: 10.98, north: 11.02 };
  const half = await makeTiff(Array.from({ length: 50 * 20 }, (_, k) => -100 - Math.floor(k / 50)), 50, 20, [-17.5, 11.0, -17.45, 11.02]);  // solo la mitad norte
  await assert.rejects(async () => {
    const r = await parseTiff(half, 40, 40, fromArrayBuffer, hint(box)); const d = r.data ?? r;
    assert.fail(`aceptado: la mitad sur de la salida vale ${d[39 * 40]} … ${d[30 * 40]} (fila repetida)`);
  }, code('out-of-coverage'));
});

test('M2 · ráster todo a 0 (EMODnet donde no tiene datos) → error «sin datos» (antes: dominio plano a cota 0)', async () => {
  const { parseTiff } = await api(); const { fromArrayBuffer } = await geotiff();
  const box = { west: -17.5, east: -17.45, south: 11.0, north: 11.02 };
  const zeros = await makeTiff(new Array(50 * 20).fill(0), 50, 20, [-17.5, 11.0, -17.45, 11.02]);
  await assert.rejects(async () => {
    const r = await parseTiff(zeros, 20, 10, fromArrayBuffer, hint(box)); const d = r.data ?? r;
    assert.fail(`aceptado un dominio con todas las celdas a ${d[0]}`);
  }, code('no-data'));
  const nans = await makeTiff(new Array(50 * 20).fill(NaN), 50, 20, [-17.5, 11.0, -17.45, 11.02]);
  await assert.rejects(async () => { await parseTiff(nans, 20, 10, fromArrayBuffer, hint(box)); assert.fail('aceptado un ráster de NaN'); }, code('no-data'));
});

test('M2 · unos pocos ceros se aceptan y se cuentan; por encima del 1 % hay aviso', async () => {
  const { parseTiff } = await api(); const { fromArrayBuffer } = await geotiff();
  const box = { west: 0, east: 1, south: 0, north: 1 };
  const v = new Array(400).fill(-5); v[3] = 0; v[77] = 0; v[200] = -9999;
  let r = await parseTiff(await makeTiff(v, 20, 20, [0, 0, 1, 1]), 20, 20, fromArrayBuffer, hint(box));
  assert.equal(r.zeroCells, 2); assert.equal(r.noDataCells, 1); assert.deepEqual(r.warnings, []);
  for (let k = 0; k < 40; k++) v[k] = 0;
  r = await parseTiff(await makeTiff(v, 20, 20, [0, 0, 1, 1]), 20, 20, fromArrayBuffer, hint(box));
  assert.equal(r.warnings[0].code, 'holes');
});

test('M5 · NOAA: donde el dato es fino no se emborrona (antes: gaussiano de 45 celdas suponiendo 15″)', async () => {
  const { fetchBathymetry } = await api();
  const box = { west: -121.91, east: -121.89, south: 36.60, north: 36.612 };      // Monterey: píxeles de 0,7″
  const v = Array.from({ length: 100 * 60 }, (_, k) => -20 + 15 * Math.sin(k * 0.7) * Math.cos(Math.floor(k / 100) * 0.9));   // detalle de celda a celda
  const t = await makeTiff(v, 100, 60, [box.west, box.south, box.east, box.north]);
  const m = mockWcs(async () => new Response(t));
  const d = await fetchBathymetry('gebco', { ...box, nx: 100, ny: 60 }, opts(m));
  let md = 0; for (let k = 0; k < d.length; k++) md = Math.max(md, Math.abs(d[k] - Math.fround(v[k])));
  assert.ok(md < 1e-4, `diferencia máxima entre lo recibido y lo entregado: ${md.toFixed(2)} m`);
});

test('TIFF real de EMODnet (Portocolom, 2026-12-09): cifras del informe 02', async () => {
  const { fetchBathymetryDetailed } = await api();
  const buf = fs.readFileSync(path.join(HERE, 'fixtures', 'emodnet-portocolom.tif'));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const { data, info } = await fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, nx: 400, ny: 280 }, { fetchImpl: useFetch(async () => new Response(ab)) });
  assert.deepEqual([info.source.cols, info.source.rows], [52, 34]);
  assert.equal(info.zeroCells, 7); assert.equal(info.noDataCells, 0);
  let mn = Infinity, mx = -Infinity, sea = 0; for (const v of data) { mn = Math.min(mn, v); mx = Math.max(mx, v); if (v < 0) sea++; }
  assert.equal(mn.toFixed(1), '-47.9'); assert.equal(mx.toFixed(1), '51.5'); assert.equal((100 * sea / data.length).toFixed(1), '55.7');
  assert.ok(Math.abs(info.smoothingSigma - 4.17) < 0.01);
  assert.deepEqual(info.warnings, []);
});
