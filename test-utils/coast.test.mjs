// Costa desde el WMS de EMODnet (coastWms.js): la LÍNEA de costa de OSM dibujada en un PNG
// → máscara tierra/mar. Sin red ni DOM: PNG real guardado como fijo y decodificado aquí.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mod, noSleep, useFetch, useStorage, DEFAULT_BOX, HERE } from './helpers.mjs';
import { decodePng } from './png.mjs';

const cw = () => mod('src/utils/coastWms.js');
const fx = f => fs.readFileSync(path.join(HERE, 'fixtures', f));
const ab = f => { const b = fx(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const PNG = 'coast-emodnet-portocolom-1600x1120.png';     // GetMap real del 2026-12-09, recuadro por defecto, 4 px por celda

// Imagen sintética: lista de [x, y, alfa] → RGBA.
function image(W, H, pixels) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (const [x, y, a = 255] of pixels) if (x >= 0 && x < W && y >= 0 && y < H) { d.set([128, 128, 128, a], 4 * (y * W + x)); }
  return d;
}
const pct = (m, v = 1) => 100 * m.reduce((a, b) => a + (b === v ? 1 : 0), 0) / m.length;

test('PNG real de Portocolom: máscara de referencia (coincidía con los vectores de OSM en > 99,8 % de las celdas)', async () => {
  // Referencia congelada el 2026-12-10 con este mismo fijo. Cuando existía la ruta vectorial,
  // la máscara de los vectores de OSM daba 44.983 celdas de tierra y coincidía con estas en
  // > 99,8 %, con todas las discrepancias a ≤ 2 celdas de la costa.
  const { coastMaskFromLineImage } = await cw();
  const api = await mod('src/utils/bathyApi.js');
  const nx = 400, ny = 280, im = decodePng(fx(PNG));
  assert.deepEqual([im.width, im.height], [1600, 1120]);
  const rasters = {
    EMODnet: (await api.fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, nx, ny }, { fetchImpl: useFetch(async () => new Response(ab('emodnet-portocolom.tif'))) })).data,
    // NOAA a 15″ no ve el puerto interior (lo da como tierra): la máscara debe salir igual
    NOAA: (await api.fetchBathymetryDetailed('gebco', { ...DEFAULT_BOX, nx, ny }, { fetchImpl: useFetch(async () => new Response(ab('noaa-portocolom-80x60.tif'))) })).data,
  };
  const LAND = { EMODnet: 45036, NOAA: 45033 }, masks = {};
  for (const [name, bathy] of Object.entries(rasters)) {
    const { mask, stats } = coastMaskFromLineImage(im.data, im.width, im.height, { bathy, nx, ny });
    masks[name] = mask;
    assert.equal(stats.landCells, LAND[name], `${name}: celdas de tierra`);
    assert.ok(Math.abs(stats.landCells - 44983) < 0.002 * nx * ny, `${name}: lejos de la máscara vectorial de referencia`);
    assert.equal(stats.linePixels, 6618); assert.equal(stats.regions, 9);
  }
  // las dos fuentes solo votan la polaridad: las máscaras difieren en un puñado de celdas de empate
  let diff = 0; for (let k = 0; k < nx * ny; k++) if (masks.EMODnet[k] !== masks.NOAA[k]) diff++;
  assert.ok(diff <= 10, `celdas distintas entre fuentes: ${diff}`);
  // el puerto interior (celda 140, 140) es agua con las dos fuentes, aunque NOAA lo dé como tierra
  assert.ok(rasters.NOAA[140 * nx + 140] > 0, 'el fijo de NOAA debería dar tierra en el puerto');
  assert.equal(masks.NOAA[140 * nx + 140], 0); assert.equal(masks.EMODnet[140 * nx + 140], 0);
});

test('una línea diagonal de 1 px (escalones unidos solo por la esquina) no deja pasar el relleno', async () => {
  const { coastMaskFromLineImage } = await cw();
  const W = 80, H = 80, nx = 20, ny = 20, px = [];
  for (let x = 0; x < W; x++) px.push([x, W - 1 - x]);                       // diagonal SO–NE, solo contacto por esquinas
  const bathy = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) bathy[j * nx + i] = i + j < nx - 1 ? 5 : -5;   // tierra al NO
  const { mask, stats } = coastMaskFromLineImage(image(W, H, px), W, H, { bathy, nx, ny });
  assert.equal(stats.regions, 2); assert.equal(stats.conflictWeight, 0);
  assert.equal(mask[0], 1); assert.equal(mask[nx * ny - 1], 0);
  assert.ok(Math.abs(pct(mask) - 50) < 3, `tierra ${pct(mask)} %`);
});

test('línea con antialiasing (alfa repartido entre dos píxeles) sigue siendo barrera', async () => {
  const { coastMaskFromLineImage } = await cw();
  const W = 80, H = 40, nx = 20, ny = 10, px = [];
  for (let x = 0; x < W; x++) { const y = 20 + Math.round(6 * Math.sin(x / 9)); const a = 60 + ((x * 37) % 136); px.push([x, y, a], [x, y + 1, 255 - a]); }
  const bathy = new Float32Array(nx * ny).fill(-3); for (let k = 0; k < 4 * nx; k++) bathy[k] = 2;       // tierra al norte
  const { mask, stats } = coastMaskFromLineImage(image(W, H, px), W, H, { bathy, nx, ny });
  assert.equal(stats.regions, 2);
  assert.equal(mask[0], 1); assert.equal(mask[(ny - 1) * nx], 0);
});

test('un islote que el ráster no ve sigue siendo tierra, y una dársena que el ráster da como tierra sigue siendo agua', async () => {
  const { coastMaskFromLineImage } = await cw();
  const W = 160, H = 120, nx = 40, ny = 30, px = [];
  // costa horizontal en y = 40 (tierra al norte) con una dársena rectangular que entra hacia el norte por una bocana de 8 px
  for (let x = 0; x < W; x++) if (x < 60 || x > 68) px.push([x, 40]);
  for (let y = 30; y <= 40; y++) px.push([60, y], [68, y]);                  // canal de entrada
  for (let x = 40; x <= 90; x++) px.push([x, 12]);                          // dársena: paredes
  for (let y = 12; y <= 30; y++) px.push([40, y], [90, y]);
  for (let x = 40; x <= 60; x++) px.push([x, 30]); for (let x = 68; x <= 90; x++) px.push([x, 30]);
  // islote cerrado de 12×12 px en el mar
  for (let t = 0; t <= 12; t++) px.push([120 + t, 80], [120 + t, 92], [120, 80 + t], [132, 80 + t]);
  // ráster grosero: todo tierra al norte de la fila 10 (no ve la dársena), todo mar al sur (no ve el islote)
  const bathy = new Float32Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) bathy[j * nx + i] = j < 10 ? 8 : -20;
  const { mask, stats } = coastMaskFromLineImage(image(W, H, px), W, H, { bathy, nx, ny });
  assert.equal(stats.conflictWeight, 0);
  assert.equal(mask[5 * nx + 16], 0, 'dársena: agua');                      // píxel (64, 20)
  assert.equal(mask[9 * nx + 16], 0, 'canal de entrada: agua');
  assert.equal(mask[5 * nx + 2], 1, 'tierra firme');
  assert.equal(mask[21 * nx + 31], 1, 'islote: tierra');                    // píxel (126, 86)
  assert.equal(mask[25 * nx + 5], 0, 'mar abierto');
  assert.ok(stats.voteAgreement < 1 && stats.voteAgreement > 0.8);
});

test('regiones que tocan el borde y bahías cerradas por el borde del dominio', async () => {
  const { coastMaskFromLineImage } = await cw();
  const W = 80, H = 80, nx = 20, ny = 20, px = [];
  for (let y = 0; y < H; y++) px.push([30, y]);                               // costa N–S de borde a borde
  for (let x = 60; x < W; x++) px.push([x, 60]); for (let y = 60; y < H; y++) px.push([60, y]);   // cabo en la esquina SE
  const bathy = new Float32Array(nx * ny); for (let k = 0; k < bathy.length; k++) bathy[k] = (k % nx) < 8 ? 3 : -9;   // ráster: el cabo SE no existe
  const { mask, stats } = coastMaskFromLineImage(image(W, H, px), W, H, { bathy, nx, ny });
  assert.equal(stats.regions, 3);
  assert.equal(mask[10 * nx + 2], 1); assert.equal(mask[10 * nx + 12], 0);
  assert.equal(mask[18 * nx + 18], 1, 'el cabo de la esquina es tierra (está al otro lado de la línea respecto al mar)');
});

test('sin línea en la imagen → mask null (no hay costa en el recuadro); entradas incoherentes → error', async () => {
  const { coastMaskFromLineImage } = await cw();
  const r = coastMaskFromLineImage(new Uint8ClampedArray(40 * 40 * 4), 40, 40, { bathy: new Float32Array(100).fill(-5), nx: 10, ny: 10 });
  assert.equal(r.mask, null); assert.equal(r.stats.linePixels, 0);
  // píxeles casi transparentes (alfa 1-3, los hay en el PNG real) no cuentan como línea
  const faint = image(40, 40, Array.from({ length: 40 }, (_, x) => [x, 20, 3]));
  assert.equal(coastMaskFromLineImage(faint, 40, 40, { bathy: new Float32Array(100).fill(-5), nx: 10, ny: 10 }).mask, null);
  assert.throws(() => coastMaskFromLineImage(new Uint8ClampedArray(10), 40, 40, { bathy: new Float32Array(100), nx: 10, ny: 10 }), /too short/);
  assert.throws(() => coastMaskFromLineImage(new Uint8ClampedArray(6400), 40, 40, { bathy: new Float32Array(99), nx: 10, ny: 10 }), /does not match/);
});

test('petición WMS: BBOX en orden lat,lon (1.3.0 + EPSG:4326), capa y estilo, y tamaño acotado', async () => {
  const { coastWmsUrl, planCoastImage } = await cw();
  const u = new URL(coastWmsUrl(DEFAULT_BOX, 1600, 1120));
  assert.equal(u.origin + u.pathname, 'https://ows.emodnet-bathymetry.eu/wms');
  assert.equal(u.searchParams.get('BBOX'), '39.4036,3.2478,39.4372,3.3');
  assert.equal(u.searchParams.get('LAYERS'), 'coastlines'); assert.equal(u.searchParams.get('STYLES'), 'coastline_osm');
  assert.equal(u.searchParams.get('VERSION'), '1.3.0'); assert.equal(u.searchParams.get('CRS'), 'EPSG:4326');
  assert.equal(u.searchParams.get('FORMAT'), 'image/png'); assert.equal(u.searchParams.get('TRANSPARENT'), 'true');
  assert.deepEqual(planCoastImage(400, 280), { scale: 4, width: 1600, height: 1120 });
  assert.deepEqual(planCoastImage(80, 60), { scale: 4, width: 320, height: 240 });
  assert.deepEqual(planCoastImage(700, 700), { scale: 3, width: 2100, height: 2100 });
  assert.deepEqual(planCoastImage(2000, 1000), { scale: 1, width: 2000, height: 1000 });
});

const pngResponse = () => new Response(ab(PNG), { status: 200, headers: { 'content-type': 'image/png' } });
const decodeImpl = async buf => decodePng(Buffer.from(buf));

test('fetchCoastLineImage: PNG correcto, excepción XML con HTTP 200, 5xx con un reintento, límite de tiempo y cancelación', async () => {
  const { fetchCoastLineImage } = await cw();
  let calls = 0, asked = '';
  const run = (answer, extra = {}) => { calls = 0; return fetchCoastLineImage(DEFAULT_BOX, 400, 280, { decodeImpl, sleepImpl: noSleep, timeoutMs: 2000, fetchImpl: useFetch(async (u, init) => { calls++; asked = String(u); return answer(init); }), ...extra }); };
  const img = await run(pngResponse);
  assert.deepEqual([img.width, img.height, img.scale, calls], [1600, 1120, 4, 1]);
  assert.match(asked, /WIDTH=1600&HEIGHT=1120/); assert.equal(img.data.length, 1600 * 1120 * 4);
  const xml = '<?xml version="1.0"?><ServiceExceptionReport><ServiceException code="LayerNotDefined">Could not find layer coastline_osm</ServiceException></ServiceExceptionReport>';
  await assert.rejects(run(() => new Response(xml, { status: 200 })), e => e.code === 'bad-response' && /Could not find layer/.test(e.message)); assert.equal(calls, 1);
  await assert.rejects(run(() => new Response('x', { status: 502 })), e => e.code === 'busy'); assert.equal(calls, 2);
  await assert.rejects(run(() => new Response('x', { status: 400 })), e => e.code === 'http'); assert.equal(calls, 1);
  await assert.rejects(run(() => { throw new TypeError('Failed to fetch'); }), e => e.code === 'network'); assert.equal(calls, 2);
  await assert.rejects(run(pngResponse, { decodeImpl: async () => { throw new Error('boom'); } }), e => e.code === 'decode');
  await assert.rejects(fetchCoastLineImage(DEFAULT_BOX, 200, 140, { decodeImpl, sleepImpl: noSleep, fetchImpl: useFetch(async () => pngResponse()) }), e => e.code === 'bad-response' && /1600×1120/.test(e.message));
  const hang = init => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  await assert.rejects(run(hang, { timeoutMs: 20 }), e => e.code === 'timeout'); assert.equal(calls, 2);
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 10);
  await assert.rejects(run(hang, { signal: ctl.signal }), e => e.code === 'aborted'); assert.equal(calls, 1);
});

// ------------------------------------------------------------- una sola fuente
// fetch simulado: cuenta las peticiones al WMS y RECHAZA cualquier otro servidor
function service(wms) {
  const n = { wms: 0, other: [] };
  const fetchImpl = useFetch(async (u, init) => {
    if (String(u).startsWith('https://ows.emodnet-bathymetry.eu/wms?')) { n.wms++; return wms(init); }
    n.other.push(String(u));
    throw new Error('petición inesperada: ' + u);
  });
  useStorage(null);
  return { n, opts: { wms: { fetchImpl, decodeImpl, sleepImpl: noSleep } } };
}
async function emodBathy() {
  const api = await mod('src/utils/bathyApi.js');
  return (await api.fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, nx: 400, ny: 280 }, { fetchImpl: useFetch(async () => new Response(ab('emodnet-portocolom.tif'))) })).data;
}
const args = { bbox: DEFAULT_BOX, nx: 400, ny: 280 };

test('la costa se pide al WMS de EMODnet y a nadie más', async () => {
  const osm = await mod('src/utils/osmCoastline.js'); const bathy = await emodBathy();
  const s = service(pngResponse);
  const r = await osm.applyOsmCoastlineMask(bathy, { ...args, ...s.opts });
  assert.equal(r.osm.status, 'applied'); assert.equal(r.osm.source, 'emodnet-wms');
  assert.deepEqual(s.n, { wms: 1, other: [] });
  assert.deepEqual(r.osm.tried, [{ source: 'emodnet-wms', ok: true, code: null, message: '' }]);
  assert.match(r.osm.message, /Coastline source: EMODnet WMS \(OSM\)\./);
  assert.equal(r.osm.stats.seaFilled, 4698);                    // referencia congelada (con vectores eran 4.749)
  assert.equal(r.osm.stats.seaFilledMaxGap, 33); assert.equal(r.osm.stats.landFilled, 130);
  assert.deepEqual(osm.COAST_SOURCES, ['emodnet-wms']);
});

test('si el WMS falla no hay segunda fuente: estado «unavailable», ráster intacto y ninguna petición a otro servidor', async () => {
  const osm = await mod('src/utils/osmCoastline.js'); const bathy = new Float32Array(400 * 280).fill(-5);
  for (const [bad, code, calls] of [
    [() => new Response('x', { status: 503 }), 'busy', 2],
    [() => { throw new TypeError('Failed to fetch'); }, 'network', 2],
    [() => new Response('x', { status: 400 }), 'http', 1],
  ]) {
    const s = service(bad);
    const r = await osm.applyOsmCoastlineMask(bathy, { ...args, ...s.opts });
    assert.equal(r.osm.status, 'unavailable'); assert.equal(r.osm.source, null); assert.equal(r.data, bathy); assert.equal(r.filled, null);
    assert.deepEqual(s.n, { wms: calls, other: [] });
    assert.deepEqual(r.osm.tried.map(t => [t.source, t.ok, t.code]), [['emodnet-wms', false, code]]);
    assert.equal(r.osm.code, code);
    assert.match(r.osm.message, /EMODnet WMS \(OSM\): /);
  }
});

test('imagen sin línea → «no-coastline»; cancelar rechaza sin pedir nada', async () => {
  const osm = await mod('src/utils/osmCoastline.js'); const bathy = new Float32Array(400 * 280).fill(-5);
  let s = service(pngResponse);
  s.opts.wms.decodeImpl = async () => ({ width: 1600, height: 1120, data: new Uint8ClampedArray(1600 * 1120 * 4) });   // mar abierto: PNG transparente
  const r = await osm.applyOsmCoastlineMask(bathy, { ...args, ...s.opts });
  assert.equal(r.osm.status, 'no-coastline'); assert.equal(r.osm.source, 'emodnet-wms'); assert.equal(r.data, bathy);
  const ctl = new AbortController(); ctl.abort();
  s = service(pngResponse);
  await assert.rejects(osm.applyOsmCoastlineMask(bathy, { ...args, ...s.opts, signal: ctl.signal }), e => e.code === 'aborted');
  assert.deepEqual(s.n, { wms: 0, other: [] });
});

test('los avisos dicen qué fuente se usó, en los dos idiomas', async () => {
  const { noticeText } = await mod('src/utils/notices.js');
  for (const lang of ['es', 'en']) {
    const dict = (await mod(`src/i18n/${lang}.js`)).default;
    const t = (k, v = {}) => (dict[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => v[n] ?? `{${n}}`);
    const stats = { seaFilled: 4749, seaFilledFraction: 0.07, fillDepth: 2, seaFilledMaxGap: 33, seaFillSignificant: false };
    const a = noticeText({ code: 'sea-filled', data: { stats, source: 'emodnet-wms' } }, t, lang);
    assert.match(a, /EMODnet/); assert.match(a, /OpenStreetMap/); assert.doesNotMatch(a, /\{|coast\.source|notice\./);
    const b = noticeText({ code: 'osm-unavailable', data: { source: null, tried: [{ source: 'emodnet-wms', ok: false }] } }, t, lang);
    assert.match(b, /EMODnet/); assert.doesNotMatch(b, /\{|notice\./);
    assert.match(noticeText({ code: 'osm-no-coastline', data: { source: 'emodnet-wms' } }, t, lang), /EMODnet/);
    // un escenario antiguo puede traer la etiqueta de la fuente retirada: sigue teniendo nombre
    assert.match(noticeText({ code: 'sea-filled', data: { stats, source: 'overpass' } }, t, lang), /Overpass/);
  }
});
