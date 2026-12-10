// Costa de OSM sobre el ráster (osmCoastline.js): relleno de las celdas de mar sin dato y
// estado que ve la interfaz. Informe 02: A2, A3. La costa llega SOLO del WMS de EMODnet
// (coastWms.js, probado en coast.test.mjs); la ruta vectorial por Overpass se eliminó.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod, noSleep, useFetch } from './helpers.mjs';

const osm = () => mod('src/utils/osmCoastline.js');

// ------------------------------------------------------------------ relleno
// Ría de 90×10 celdas que el ráster no ve (lo da como tierra, +5 m); mar abierto al sur:
// plataforma de −2 m junto a la boca y −60 m más allá (media del mar conocido ≈ −31 m).
function ria() {
  const nx = 200, ny = 200, b = new Float32Array(nx * ny).fill(5), m = new Uint8Array(nx * ny).fill(1);
  for (let j = 150; j < 200; j++) for (let i = 0; i < nx; i++) { b[j * nx + i] = j < 175 ? -2 : -60; m[j * nx + i] = 0; }
  for (let j = 60; j < 150; j++) for (let i = 95; i < 105; i++) m[j * nx + i] = 0;
  return { nx, ny, b, m };
}

test('A2 · la ría que el ráster no ve queda a la profundidad de relleno elegida, no a la media del dominio (−31 m)', async () => {
  const o = await osm(); const { nx, ny, b, m } = ria();
  const r = o.reconcileBathyWithMask(b, m, nx, ny, { fillDepth: 3, hDefault: 20 }); const d = r.data ?? r;
  const fondo = d[61 * nx + 100], mitad = d[105 * nx + 100];
  assert.ok(Math.abs(fondo + 3) < 0.01, `fondo de la ría: ${fondo.toFixed(1)} m (se pidió −3)`);
  assert.ok(Math.abs(mitad + 3) < 0.01, `mitad de la ría: ${mitad.toFixed(1)} m (se pidió −3)`);
  assert.equal(r.stats.seaFilled, 900); assert.equal(r.stats.fillDepth, 3);
  assert.equal(r.stats.seaCells, 50 * 200 + 900);
  assert.ok(Math.abs(r.stats.seaFilledFraction - 900 / 10900) < 1e-9);
  // solo el 8 % del mar, pero la ría se adentra 90 celdas sin un solo dato: aviso fuerte
  assert.equal(r.stats.seaFilledMaxGap, 90); assert.equal(r.stats.seaFilledIsolated, 0); assert.equal(r.stats.seaFillSignificant, true);
  assert.match(o.describeFill(r.stats), /900 water cells \(8 % of the water\).*reaches 90 cells.*guess, not data/);
  let n1 = 0; for (let k = 0; k < r.filled.length; k++) if (r.filled[k] === 1) n1++;
  assert.equal(n1, 900); assert.equal(r.filled[61 * nx + 100], 1); assert.equal(r.filled[160 * nx + 100], 0);
});

test('A2 · sin elegir profundidad, el valor por defecto es somero (2 m)', async () => {
  const o = await osm(); const { nx, ny, b, m } = ria();
  const r = o.reconcileBathyWithMask(b, m, nx, ny); const d = r.data ?? r;
  assert.ok(Math.abs(d[61 * nx + 100] + 2) < 0.01, `fondo de la ría: ${d[61 * nx + 100].toFixed(1)} m`);
  assert.equal(o.DEFAULT_FILL_DEPTH, 2);
  assert.equal(o.normalizeFillDepth('abc'), 2); assert.equal(o.normalizeFillDepth(-4), 4); assert.equal(o.normalizeFillDepth(0.1), 0.5);
});

test('A2 · donde la fuente sí tiene profundidad (EMODnet resuelve el puerto) se respeta su dato', async () => {
  const o = await osm(); const { nx, ny, b, m } = ria();
  for (let j = 60; j < 150; j++) for (let i = 95; i < 105; i++) b[j * nx + i] = -1.8;      // la fuente ve el puerto a −1,8 m
  for (let j = 60; j < 150; j++) { b[j * nx + 95] = 3; b[j * nx + 104] = 3; }              // salvo la banda de orilla
  const r = o.reconcileBathyWithMask(b, m, nx, ny, { fillDepth: 10 }); const d = r.data ?? r;
  for (let j = 60; j < 150; j++) for (let i = 96; i < 104; i++) assert.equal(d[j * nx + i], Math.fround(-1.8));
  assert.equal(r.stats.seaFilled, 180); assert.equal(r.stats.seaFilledMaxGap, 1); assert.equal(r.stats.seaFillSignificant, false);
  assert.doesNotMatch(o.describeFill(r.stats), /guess/);
  // la banda sin dato parte de −10 y se funde con el vecino real: queda entre ambos
  assert.ok(d[100 * nx + 95] < -1.8 && d[100 * nx + 95] > -10);
});

test('A2/M2 · un 0 exacto o un NaN bajo la máscara de mar cuenta como «sin dato» (antes pasaba por dato y quedaba a −0,5 m)', async () => {
  const o = await osm();
  const nx = 30, ny = 30, b = new Float32Array(nx * ny).fill(-8), m = new Uint8Array(nx * ny);
  for (let j = 10; j < 20; j++) for (let i = 10; i < 20; i++) b[j * nx + i] = 0;
  b[0] = NaN;
  const r = o.reconcileBathyWithMask(b, m, nx, ny, { fillDepth: 4 }); const d = r.data ?? r;
  assert.ok(Math.abs(d[15 * nx + 15] + 4) < 0.2, `centro del hueco: ${d[15 * nx + 15]} m`);
  assert.ok(Number.isFinite(d[0]) && d[0] < 0);
  assert.equal(r.stats.seaFilled, 101); assert.equal(r.stats.seaFilledMaxGap, 5);
  assert.ok(d.every(v => Number.isFinite(v) && v <= -0.5));
});

test('relaxFill: semilla explícita, semilla «mean» y mezcla limitada al borde', async () => {
  const { relaxFill } = await osm();
  const nx = 41, ny = 1, v = new Float32Array(nx).fill(-10), dom = new Uint8Array(nx).fill(1), unk = new Uint8Array(nx);
  for (let i = 1; i < 40; i++) unk[i] = 1;
  let a = Float32Array.from(v);
  assert.equal(relaxFill(a, dom, unk, nx, ny, { seed: -2, iters: 0 }), 39);
  assert.ok(a.subarray(1, 40).every(x => x === -2)); assert.equal(a[0], -10);
  a = Float32Array.from(v); relaxFill(a, dom, unk, nx, ny, { seed: -2, iters: 6 });
  assert.ok(a[1] < -4 && a[1] > -10, `junto al dato real se funde: ${a[1]}`);
  assert.ok(Math.abs(a[20] + 2) < 1e-3, `lejos del dato se queda en la semilla: ${a[20]}`);
  a = Float32Array.from(v); relaxFill(a, dom, unk, nx, ny, { seed: 'mean', iters: 0 });
  assert.equal(a[20], -10);
  a = Float32Array.from(v); assert.equal(relaxFill(a, dom, new Uint8Array(nx), nx, ny, { seed: -2 }), 0);
  const alone = new Float32Array(4).fill(7); relaxFill(alone, new Uint8Array(4).fill(1), new Uint8Array(4).fill(1), 2, 2, { seed: 'mean', fallback: 0.5, iters: 3 });
  assert.ok(alone.every(x => x === 0.5));
});

test('la máscara manda: tierra según OSM queda emergida y mar sumergido', async () => {
  const o = await osm();
  const nx = 20, ny = 20, b = new Float32Array(nx * ny), m = new Uint8Array(nx * ny);
  for (let k = 0; k < b.length; k++) { b[k] = (k % 3) - 1; m[k] = (k % nx) < 10 ? 1 : 0; }
  const r = o.reconcileBathyWithMask(b, m, nx, ny, {}); const d = r.data ?? r;
  for (let k = 0; k < d.length; k++) assert.ok(m[k] ? d[k] >= 0.5 : d[k] <= -0.5);
  assert.equal(r.stats.landCells, 200); assert.equal(r.stats.seaCells, 200);
  assert.ok(r.stats.landFilled > 0 && r.stats.seaFilled > 0);
});

// ------------------------------------------------------------------ estado
const BOX = { west: 3.2478, south: 39.4036, east: 3.30, north: 39.4372 };
// WMS simulado: una imagen de 4 px por celda con la costa en una fila de píxeles.
function wms(nx, ny, lineRow, answer) {
  const W = nx * 4, H = ny * 4, calls = [];
  const data = new Uint8ClampedArray(W * H * 4);
  if (lineRow != null) for (let x = 0; x < W; x++) data.set([128, 128, 128, 255], 4 * (lineRow * W + x));
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const fetchImpl = useFetch(async (u, init) => {
    calls.push(String(u));
    if (!String(u).startsWith('https://ows.emodnet-bathymetry.eu/wms?')) throw new Error('petición inesperada: ' + u);
    return answer ? answer(init) : new Response(png, { status: 200 });
  });
  return { calls, wms: { fetchImpl, sleepImpl: noSleep, timeoutMs: 2000, decodeImpl: async () => ({ width: W, height: H, data }) } };
}

test('A3 · applyOsmCoastlineMask da un estado explícito que la interfaz puede mostrar', async () => {
  const o = await osm();
  const nx = 40, ny = 28, bathy = new Float32Array(nx * ny).fill(-12);
  for (let j = 0; j < 20; j++) for (let i = 0; i < nx; i++) bathy[j * nx + i] = 30;       // el ráster pone la costa 6 filas más al sur que OSM
  // 1) servicio caído: se devuelve el MISMO ráster y status 'unavailable' (un reintento, no más)
  let s = wms(nx, ny, 56, () => new Response('at capacity', { status: 502 }));
  let r = await o.applyOsmCoastlineMask(bathy, { bbox: BOX, nx, ny, wms: s.wms });
  assert.equal(r.osm.status, 'unavailable'); assert.equal(r.osm.code, 'busy'); assert.equal(r.data, bathy); assert.equal(r.osm.source, null);
  assert.match(r.osm.message, /not available/); assert.match(r.osm.message, /raster is used as it is/);
  assert.deepEqual(r.osm.tried.map(t => [t.source, t.ok, t.code]), [['emodnet-wms', false, 'busy']]);
  assert.equal(s.calls.length, 2);
  // 2) sin costa en el recuadro (imagen transparente)
  s = wms(nx, ny, null);
  r = await o.applyOsmCoastlineMask(bathy, { bbox: BOX, nx, ny, wms: s.wms });
  assert.equal(r.osm.status, 'no-coastline'); assert.equal(r.data, bathy); assert.equal(r.osm.source, 'emodnet-wms');
  // 3) costa O→E en la fila de píxeles 56 (tierra al norte): filas de celdas 0-13 tierra, 14-27 mar
  s = wms(nx, ny, 56);
  r = await o.applyOsmCoastlineMask(bathy, { bbox: BOX, nx, ny, fillDepth: 1.5, wms: s.wms });
  assert.equal(r.osm.status, 'applied'); assert.equal(r.osm.source, 'emodnet-wms'); assert.equal(s.calls.length, 1);
  assert.equal(r.osm.stats.landCells, 14 * nx); assert.equal(r.osm.stats.seaFilled, 6 * nx); assert.equal(r.osm.stats.fillDepth, 1.5);
  assert.match(r.osm.message, /240 water cells \(43 % of the water\) have no depth in the source and were set to 1\.5 m/);
  assert.match(r.osm.message, /guess, not data/); assert.equal(r.osm.stats.seaFillSignificant, true);   // > 30 %: aviso fuerte
  assert.match(r.osm.message, /Coastline source: EMODnet WMS \(OSM\)\./);
  assert.ok(Math.abs(r.data[14 * nx + 5] + 1.5) < 0.01); assert.equal(r.data[25 * nx + 5], -12); assert.ok(r.data[3 * nx + 5] >= 0.5);
  assert.equal(r.filled[14 * nx + 5], 1); assert.ok(r.data[19 * nx + 5] < -1.5 && r.data[19 * nx + 5] > -12);
  // 4) cancelar sí rechaza, sin llegar a pedir nada
  const ctl = new AbortController(); ctl.abort();
  s = wms(nx, ny, 56);
  await assert.rejects(o.applyOsmCoastlineMask(bathy, { bbox: BOX, nx, ny, signal: ctl.signal, wms: s.wms }), e => e.code === 'aborted');
  assert.equal(s.calls.length, 0);
  assert.deepEqual(o.COAST_SOURCES, ['emodnet-wms']);
});
