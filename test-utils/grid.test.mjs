// Rejilla y tamaño de celda (useGrid.js + utils/geo.js). Informe 02: A1, M1, M4, B7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod, DEFAULT_BOX, EXAMPLE_BOX } from './helpers.mjs';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} esperado ${b} ± ${tol}, obtenido ${a}`);

test('A1 · useGrid no redondea dx/dy (recuadro por defecto 400×280 → 11,21 × 13,34 m)', async () => {
  const { gridForBathy } = await mod('src/hooks/useGrid.js');
  const { grid } = gridForBathy(new Float32Array(400 * 280), 400, 280, DEFAULT_BOX);
  near(grid.dx, 11.21, 0.005, 'dx'); near(grid.dy, 13.34, 0.005, 'dy');
  assert.notEqual(grid.dx, Math.round(grid.dx));
  const g7 = gridForBathy(new Float32Array(700 * 500), 700, 500, DEFAULT_BOX).grid;
  near(g7.dx, 6.41, 0.005); near(g7.dy, 7.47, 0.005);
});

test('A1 · con bbox válido, dx/dy salen del bbox aunque el fichero traiga otros (11×12 → 10,64×11,75)', async () => {
  const { gridForBathy } = await mod('src/hooks/useGrid.js');
  const { grid } = gridForBathy(new Float32Array(400 * 280), 400, 280, EXAMPLE_BOX, 11, 12);
  near(grid.dx, 10.64, 0.005); near(grid.dy, 11.75, 0.005);
});

test('A1 · sin bbox se respetan dx/dy del fichero, sin redondear; bbox {} cuenta como ausente', async () => {
  const { gridForBathy } = await mod('src/hooks/useGrid.js');
  const a = gridForBathy(new Float32Array(48), 8, 6, null, 3.76, 4.55);
  assert.deepEqual(a.grid, { nx: 8, ny: 6, dx: 3.76, dy: 4.55 }); assert.equal(a.bbox, null);
  const b = gridForBathy(new Float32Array(48), 8, 6, {}, 3.76, 4.55);
  assert.equal(b.grid.dx, 3.76); assert.equal(b.bbox, null);
});

test('A1 · useGrid rechaza rejillas imposibles en vez de pasarlas al solver', async () => {
  const { gridForBathy } = await mod('src/hooks/useGrid.js');
  const d = new Float32Array(48);
  assert.throws(() => gridForBathy(d, 8, 6, null, 0, 5), /Cell size/);          // dx = 0 colgaba el worker
  assert.throws(() => gridForBathy(d, 8, 6, null, -3, 5), /Cell size/);
  assert.throws(() => gridForBathy(d, 8, 6, null, NaN, 5), /Cell size/);
  assert.throws(() => gridForBathy(d, 8, 6, null, 'abc', 5), /Cell size/);
  assert.throws(() => gridForBathy(d, '8', 6, null, 5, 5), /whole numbers/);
  assert.throws(() => gridForBathy(d, 8.5, 6, null, 5, 5), /whole numbers/);
  assert.throws(() => gridForBathy(d, -8, -6, null, 5, 5), /too small/);
  assert.throws(() => gridForBathy(d, 8, 7, null, 5, 5), /values but the grid/);  // longitud distinta
  assert.throws(() => gridForBathy(d, 8, 6, null, 0.01, 0.01), /too small to simulate/);
  assert.throws(() => gridForBathy(d, 8, 6, null, 1, 500), /elongated/);
  assert.throws(() => gridForBathy(new Float32Array(9e6), 3000, 3000, null, 5, 5), /too large/);
});

test('A1 · los dominios sintéticos tampoco redondean', async () => {
  const { gridForPreset } = await mod('src/hooks/useGrid.js');
  const g = gridForPreset(160, 110, 0.3, 0.2, 39.5);
  near(g.dx, 6371000 * 0.3 * Math.PI / 180 * Math.cos(39.5 * Math.PI / 180) / 160, 1e-9);
  near(g.dy, 6371000 * 0.2 * Math.PI / 180 / 110, 1e-9);
  assert.throws(() => gridForPreset(160, 110, 0, 0.2, 39.5), /Cell size/);
});

test('M4 · gridForBbox da celdas casi cuadradas (corrección por cos(lat))', async () => {
  const { gridForBbox, cellSizeFromBbox } = await mod('src/utils/geo.js');
  for (const box of [DEFAULT_BOX, EXAMPLE_BOX, { west: 3.26, east: 3.27, south: 39.40, north: 39.46 }, { west: -5, east: -2, south: 60, north: 60.5 }]) {
    for (const n of [80, 160, 400, 700]) {
      const { nx, ny } = gridForBbox(box, n);
      assert.equal(Math.max(nx, ny), n);
      const { dx, dy } = cellSizeFromBbox(box, nx, ny);
      assert.ok(Math.abs(dx / dy - 1) < 0.5 / Math.min(nx, ny) + 1e-9, `dx/dy = ${dx / dy} con ${nx}×${ny}`);
    }
  }
  // el recuadro por defecto con la rejilla fija antigua daba dx/dy = 0,84
  const { nx, ny } = gridForBbox(DEFAULT_BOX, 400);
  assert.deepEqual({ nx, ny }, { nx: 400, ny: 333 });
});

test('M1 · validación del recuadro antes de descargar', async () => {
  const { checkDownloadBbox } = await mod('src/utils/geo.js');
  const { BATHY_SERVICES } = await mod('src/utils/bathyServices.js');
  const emod = BATHY_SERVICES.find(s => s.id === 'emodnet'), noaa = BATHY_SERVICES.find(s => s.id === 'gebco');
  const code = (b, o) => { const r = checkDownloadBbox(b, o); return r.ok ? 'ok' : r.code; };
  const g = { nx: 400, ny: 280 };
  assert.equal(code(DEFAULT_BOX, { ...g, service: emod }), 'ok');
  assert.equal(code({ ...DEFAULT_BOX, west: 3.30, east: 3.2478 }, { ...g, service: emod }), 'inverted');   // descargaba 88 MB
  assert.equal(code({ ...DEFAULT_BOX, south: 39.5 }, g), 'inverted');
  assert.equal(code({ west: 3.25, east: 3.25, south: 39.4, north: 39.4 }, g), 'zero-area');                 // clic sin arrastre
  assert.equal(code({ ...DEFAULT_BOX, west: NaN }, g), 'incomplete');
  assert.equal(code({ ...DEFAULT_BOX, west: '3.2' }, g), 'incomplete');
  assert.equal(code(null, g), 'incomplete');
  assert.equal(code({ west: 3, east: 4, south: 89, north: 91 }, g), 'out-of-range');
  assert.equal(code({ west: 179.95, east: 180.05, south: 0, north: 0.1 }, g), 'out-of-range');             // antimeridiano
  assert.equal(code({ west: 3.2640, east: 3.2641, south: 39.4170, north: 39.4171 }, g), 'cell-too-small');
  assert.equal(code({ west: -17.5, east: -17.45, south: 5.0, north: 5.03 }, { ...g, service: emod }), 'out-of-coverage');
  assert.equal(code({ west: -17.5, east: -17.45, south: 10.98, north: 11.02 }, { ...g, service: emod }), 'out-of-coverage');
  assert.equal(code({ west: -17.5, east: -17.45, south: 5.0, north: 5.03 }, { ...g, service: noaa }), 'ok');
  assert.equal(code({ west: 0, east: 4, south: 38, north: 41 }, { ...g, service: emod }), 'ok');           // 4°×3° respondió
  assert.equal(code({ west: 0, east: 8, south: 36, north: 42 }, { ...g, service: emod }), 'too-large');    // 8°×6° dio 500
  assert.equal(code({ west: 0, east: 4.5, south: 38, north: 40 }, { ...g, service: emod }), 'too-large');
  const r = checkDownloadBbox({ west: 0, east: 8, south: 36, north: 42 }, { ...g, service: emod });
  assert.match(r.message, /too large/i);
});

test('B7 · una sola constante para el radio terrestre (antes 111.320 m/° frente a 111.195)', async () => {
  const { cellSizeFromSpan, cellSizeFromBbox, EARTH_RADIUS } = await mod('src/utils/geo.js');
  assert.equal(EARTH_RADIUS, 6371000);
  const a = cellSizeFromSpan(0.3, 0.2, 39.5, 160, 110);
  const b = cellSizeFromBbox({ west: 3, east: 3.3, south: 39.4, north: 39.6 }, 160, 110);
  near(a.dx, b.dx, 1e-9); near(a.dy, b.dy, 1e-9);
});

test('M1 · un campo de coordenada vacío o a medio escribir es NaN, nunca 0', async () => {
  const { parseCoordinate } = await mod('src/utils/geo.js');
  for (const t of ['', ' ', '-', '+', '.', '3.', '-3.', 'abc', '3,2,1', '1e', null, undefined, '3 2']) assert.ok(Number.isNaN(parseCoordinate(t)), `«${t}» → ${parseCoordinate(t)}`);
  assert.equal(parseCoordinate('3.2478'), 3.2478); assert.equal(parseCoordinate(' -17,5 '), -17.5);
  assert.equal(parseCoordinate('0'), 0); assert.equal(parseCoordinate('.5'), 0.5); assert.equal(parseCoordinate(39), 39);
});
