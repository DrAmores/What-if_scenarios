// Ficheros de escenario (.bayscenario.json) y de batimetría (.bay). Informe 02: A1, M6, M7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod, readExample, EXAMPLES } from './helpers.mjs';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `esperado ${b} ± ${tol}, obtenido ${a}`);
const ok = () => ({ kind: 'bay-sandbox-scenario', version: 1, grid: { nx: 4, ny: 4, dx: 10, dy: 10 }, bbox: null, forcing: {}, bathymetry: Array.from({ length: 16 }, (_, i) => -1 - i) });
const imp = async o => (await mod('src/utils/scenarioFile.js')).importScenario(typeof o === 'string' ? o : JSON.stringify(o));
// Rechazo «limpio»: un Error con mensaje para el usuario, no un TypeError interno.
async function rejects(o, re) {
  await assert.rejects(() => imp(o), e => { assert.ok(!(e instanceof TypeError), `TypeError interno: ${e.message}`); assert.match(e.message, re); return true; });
}

test('los dos escenarios de Examples/ se cargan con la celda real (10,64 × 11,75 m)', async () => {
  for (const f of EXAMPLES) {
    const sc = await imp(readExample(f));
    assert.equal(sc.bathy.length, sc.grid.nx * sc.grid.ny);
    assert.ok(sc.bathy.every(Number.isFinite));
    assert.ok(sc.bathy.some(v => v < 0) && sc.bathy.some(v => v > 0));
    assert.deepEqual([sc.grid.nx, sc.grid.ny], [400, 280]);
    near(sc.grid.dx, 10.64, 0.005); near(sc.grid.dy, 11.75, 0.005);
    assert.equal(sc.forcing.wave_period, 20);
    assert.equal(sc.forcing.bnd_south, 'forced');
  }
});

test('los ejemplos publicados llevan el esquema 2 con los campos nuevos en neutro', async () => {
  for (const f of EXAMPLES) {
    const raw = JSON.parse(readExample(f));
    assert.equal(raw.version, 2);
    near(raw.grid.dx, 10.64, 0.005); near(raw.grid.dy, 11.75, 0.005);
    assert.equal(raw.forcing.ic_type, 'none'); assert.equal(raw.forcing.eta_perturbation, 0);
    assert.deepEqual(raw.sim, {}); assert.deepEqual(raw.probes, []);
    assert.equal(typeof raw.source, 'object');
    assert.equal(raw.bathymetry.length, 112000);
  }
});

test('un fichero antiguo (versión 1, dx/dy redondeados, sin campos nuevos) se importa sin error y se corrige', async () => {
  const cur = JSON.parse(readExample(EXAMPLES[0]));
  const v1 = { kind: cur.kind, version: 1, savedAt: cur.savedAt, grid: { nx: 400, ny: 280, dx: 11, dy: 12 }, bbox: cur.bbox,
    forcing: Object.fromEntries(Object.entries(cur.forcing).filter(([k]) => k !== 'ic_type' && k !== 'eta_perturbation')), bathymetry: cur.bathymetry };
  const sc = await imp(v1);
  near(sc.grid.dx, 10.64, 0.005); near(sc.grid.dy, 11.75, 0.005);
  assert.deepEqual(sc.storedCell, { dx: 11, dy: 12 });
  assert.equal(sc.cellSizeSource, 'bbox');
  assert.match(sc.warnings.map(w => w.message).join(' '), /recomputed/);
  assert.deepEqual(sc.warnings.map(w => w.code), ['scenario.cell-recomputed']);
  assert.deepEqual(sc.sim, {}); assert.deepEqual(sc.probes, []);
  assert.equal(sc.forcing.ic_type, undefined);                 // el panel pone su valor por defecto
  assert.deepEqual(Array.from(sc.bathy), Array.from(Float32Array.from(cur.bathymetry)));
});

test('M6 · entradas malformadas: todas rechazadas con un mensaje claro', async () => {
  await rejects('null', /Not a Bay Sandbox scenario/);
  await rejects('[]', /Not a Bay Sandbox scenario/);
  await rejects('5', /Not a Bay Sandbox scenario/);
  await rejects('<html><body>404</body></html>', /web page/);
  await rejects('{ roto', /not valid JSON/);
  await rejects({ ...ok(), kind: 'otra-cosa' }, /Not a Bay Sandbox scenario/);
  await rejects({ ...ok(), version: 99 }, /newer version/);
  await rejects({ ...ok(), version: undefined }, /format version/);
  await rejects({ ...ok(), version: '1' }, /format version/);
  await rejects({ ...ok(), grid: null }, /grid metadata/);
  await rejects({ ...ok(), grid: { nx: -4, ny: -4, dx: 10, dy: 10 } }, /Invalid grid size/);
  await rejects({ ...ok(), grid: { nx: 4.5, ny: 4, dx: 10, dy: 10 }, bathymetry: Array(18).fill(-1) }, /Invalid grid size/);
  await rejects({ ...ok(), grid: { nx: '4', ny: '4', dx: 10, dy: 10 } }, /Invalid grid size/);
  await rejects({ ...ok(), grid: { nx: 4, ny: 4, dx: 0, dy: 10 } }, /Cell size/);
  await rejects({ ...ok(), grid: { nx: 4, ny: 4, dx: 'abc', dy: null } }, /Cell size/);
  await rejects({ ...ok(), grid: { nx: 4, ny: 4 } }, /Cell size/);
  await rejects({ ...ok(), grid: { nx: 4, ny: 4, dx: -5, dy: 5 } }, /Cell size/);
  await rejects({ ...ok(), grid: { nx: 5000, ny: 5000, dx: 5, dy: 5 } }, /too large/);
  await rejects({ ...ok(), bathymetry: 'x' }, /bathymetry array/);
  await rejects({ ...ok(), bathymetry: [-1, -2, -3] }, /length mismatch/);
  await rejects({ ...ok(), bathymetry: ok().bathymetry.map((v, i) => (i === 5 ? null : v)) }, /invalid value at cell 5 \(row 1, column 1\)/);
  await rejects({ ...ok(), bathymetry: ok().bathymetry.map((v, i) => (i === 2 ? 'a' : v)) }, /invalid value at cell 2/);
  await rejects({ ...ok(), bathymetry: ok().bathymetry.map((v, i) => (i === 2 ? {} : v)) }, /invalid value at cell 2/);
  await rejects({ ...ok(), bathymetry: ok().bathymetry.map((v, i) => (i === 2 ? 1e9 : v)) }, /invalid value at cell 2/);
  // NaN no existe en JSON: llega como null o rompe el análisis
  await rejects(JSON.stringify(ok()).replace('-3', 'NaN'), /not valid JSON/);
});

test('M6 · bbox y forzamiento con basura se descartan con aviso, sin romper la carga', async () => {
  const sc = await imp({ ...ok(), bbox: { west: '3', south: 'x', east: 4, north: 5 },
    forcing: { wave_period: 'abc', sponge_width: -1, bnd_south: 'zzz', wave_amplitude: 0.3, wind_speed: null, futuro: { a: [1, 2] } } });
  assert.equal(sc.bbox, null);
  assert.deepEqual(sc.forcing, { wave_amplitude: 0.3, futuro: { a: [1, 2] } });
  assert.equal(sc.warnings.length, 5);
  assert.deepEqual(sc.grid, { nx: 4, ny: 4, dx: 10, dy: 10 });
});

test('el campo antiguo de resolución de malla se ignora en silencio', async () => {
  const sc = await imp({ ...ok(), sizing: Array(16).fill(500), mesh: { h: 3 }, resolution: [1, 2] });
  assert.deepEqual(sc.warnings, []);
  assert.equal('sizing' in sc, false); assert.equal('mesh' in sc, false);
});

test('M7 · ida y vuelta completa: condición inicial, parámetros del solver, sondas y procedencia', async () => {
  const { exportScenario, importScenario, SCENARIO_VERSION } = await mod('src/utils/scenarioFile.js');
  const bathy = Float32Array.from({ length: 30 }, (_, i) => i - 14.25);
  const input = {
    grid: { nx: 6, ny: 5, dx: 6.41, dy: 7.47 }, bbox: null, bathy, name: 'Seca libre',
    forcing: { wave_period: 12, bnd_south: 'open', ic_type: 'gaussian', eta_perturbation: 0.5 },
    sim: { moving_pressure: { speed: 28, heading: 60, amplitude_hpa: 3 }, broadband: { tmin: 2, tmax: 40, seed: 7 }, cfl: 0.3 },
    probes: [{ i: 2, j: 3, name: 'Fondo del puerto' }, { i: 0, j: 0 }],
    source: { service: 'emodnet', osm: 'applied', fill_depth_m: 2, sea_cells_filled: 12 },
  };
  const sc = importScenario(await exportScenario(input).text());
  assert.equal(sc.version, 2); assert.equal(SCENARIO_VERSION, 3);   // sin giro se sigue escribiendo el esquema 2 (lo leen las versiones publicadas)
  assert.equal(sc.rotation, 0);
  assert.deepEqual(sc.grid, input.grid);                         // dx/dy sin redondear
  assert.deepEqual(sc.forcing, input.forcing);
  assert.deepEqual(sc.sim, input.sim);
  assert.deepEqual(sc.probes, input.probes);
  assert.deepEqual(sc.source, input.source);
  assert.equal(sc.name, 'Seca libre');
  assert.deepEqual(Array.from(sc.bathy), Array.from(bathy));    // centímetros: exacto para estos valores
  assert.deepEqual(sc.warnings, []);
});

test('M7 · al guardar sin condición inicial se escribe la neutra; sondas fuera de la rejilla se descartan', async () => {
  const { buildScenarioObject, parseScenarioObject } = await mod('src/utils/scenarioFile.js');
  const o = buildScenarioObject({ grid: { nx: 4, ny: 4, dx: 10, dy: 10 }, bathy: new Float32Array(16).fill(-5), forcing: { a: 1 }, probes: [{ i: 9, j: 0 }, { i: 1, j: 1 }] });
  assert.deepEqual(o.forcing, { ic_type: 'none', eta_perturbation: 0, a: 1 });
  assert.deepEqual(o.probes, [{ i: 1, j: 1 }]);
  assert.deepEqual(o.sim, {}); assert.deepEqual(o.source, {});
  const sc = parseScenarioObject({ ...o, probes: [{ i: 9, j: 0 }, 'x', { i: 1, j: 1 }] });
  assert.deepEqual(sc.probes, [{ i: 1, j: 1 }]); assert.equal(sc.warnings.length, 2);
});

test('M6 · exportar se niega a guardar NaN/Infinity (antes volvían como 0)', async () => {
  const { exportScenario } = await mod('src/utils/scenarioFile.js');
  const g = { nx: 4, ny: 4, dx: 10, dy: 10 };
  const b = new Float32Array(16).fill(-3); b[6] = NaN;
  assert.throws(() => exportScenario({ grid: g, bathy: b }), /non-numeric value at cell 6/);
  b[6] = Infinity;
  assert.throws(() => exportScenario({ grid: g, bathy: b }), /non-numeric value at cell 6/);
  assert.throws(() => exportScenario({ grid: { ...g, dx: 0 }, bathy: new Float32Array(16) }), /Cannot save/);
  assert.throws(() => exportScenario({ grid: g, bathy: new Float32Array(15) }), /Cannot save/);
});

// ---------------------------------------------------------------- .bay
const mkBay = (hdr, nBytes) => { const hb = new TextEncoder().encode(typeof hdr === 'string' ? hdr : JSON.stringify(hdr)); const out = new Uint8Array(4 + hb.length + nBytes); new DataView(out.buffer).setUint32(0, hb.length, true); out.set(hb, 4); return out.buffer; };

test('.bay · ida y vuelta sin redondear dx/dy; con bbox se recalculan', async () => {
  const { importBathy, exportBathy } = await mod('src/utils/bathyFile.js');
  const bathy = Float32Array.from({ length: 20 }, (_, i) => i - 5.5);
  const a = importBathy(await exportBathy(bathy, { nx: 5, ny: 4, dx: 6.41, dy: 7.47, bbox: {} }).arrayBuffer());
  assert.deepEqual([...a.data], [...bathy]); assert.equal(a.dx, 6.41); assert.equal(a.dy, 7.47); assert.equal(a.bbox, null);
  const bbox = { west: 3.2523, south: 39.40606, east: 3.30186, north: 39.43564 };
  const big = new Float32Array(400 * 280).fill(-4);
  const b = importBathy(await exportBathy(big, { nx: 400, ny: 280, dx: 11, dy: 12, bbox }).arrayBuffer());
  near(b.dx, 10.64, 0.005); near(b.dy, 11.75, 0.005); assert.deepEqual(b.bbox, bbox);
});

test('.bay · entradas malformadas rechazadas con mensaje (no TypeError)', async () => {
  const { importBathy } = await mod('src/utils/bathyFile.js');
  const bad = (buf, re) => assert.throws(() => importBathy(buf), e => { assert.ok(!(e instanceof TypeError), `TypeError interno: ${e.message}`); assert.match(e.message, re); return true; });
  bad(new ArrayBuffer(0), /too short/);
  bad(new ArrayBuffer(3), /too short/);
  bad((() => { const b = new ArrayBuffer(8); new DataView(b).setUint32(0, 4e9, true); return b; })(), /not a \.bay file|truncated/i);
  bad(mkBay('null', 64), /Corrupt \.bay header/);
  bad(mkBay('{ roto', 64), /Corrupt \.bay header/);
  bad(mkBay({ version: 7, nx: 4, ny: 4, dx: 1, dy: 1 }, 64), /Unsupported \.bay version/);
  bad(mkBay({ version: 1, nx: -4, ny: -4, dx: 1, dy: 1 }, 64), /Invalid grid size/);
  bad(mkBay({ version: 1, nx: 4.5, ny: 4, dx: 1, dy: 1 }, 72), /Invalid grid size/);
  bad(mkBay({ version: 1, nx: '4', ny: '4', dx: 1, dy: 1 }, 64), /Invalid grid size/);
  bad(mkBay({ version: 1, nx: 4, ny: 4, dx: 0, dy: 0 }, 64), /Cell size/);
  bad(mkBay({ version: 1, nx: 4, ny: 4 }, 64), /Cell size/);
  bad(mkBay({ version: 1, nx: 4, ny: 4, dx: 1, dy: 1 }, 60), /Incomplete \.bay data/);
  bad(new TextEncoder().encode(JSON.stringify(ok())).buffer, /not a \.bay file|truncated|Corrupt/i);   // un escenario renombrado a .bay
  const nan = new Uint8Array(mkBay({ version: 1, nx: 4, ny: 4, dx: 1, dy: 1 }, 64)); nan.fill(0xff, nan.length - 4);
  bad(nan.buffer, /invalid depth at cell 15/);
});
