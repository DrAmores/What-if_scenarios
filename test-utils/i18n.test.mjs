// Idioma de los mensajes de la capa de datos: todo error o aviso que puede llegar al
// usuario lleva un `code` y tiene texto en los DOS diccionarios.
//   (a) es.js y en.js tienen exactamente las mismas claves y las mismas {variables};
//   (b) cada código que EMITEN los módulos de datos tiene clave en ambos. Los códigos se
//       sacan leyendo las fuentes (no de una lista mantenida a mano): un código nuevo sin
//       traducir, o un código que no sea un literal, hace fallar esta prueba.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mod, ROOT } from './helpers.mjs';

// Módulos que redactan mensajes para el usuario.
const MODULES = ['src/utils/geo.js', 'src/utils/scenarioFile.js', 'src/utils/bathyFile.js', 'src/utils/scenarioUrl.js',
  'src/utils/bathyApi.js', 'src/utils/coastWms.js', 'src/utils/osmCoastline.js', 'src/utils/domainPipeline.js', 'src/hooks/useGrid.js'];
const dicts = async () => ({ es: (await mod('src/i18n/es.js')).default, en: (await mod('src/i18n/en.js')).default });
const vars = s => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]))].sort();

// Llamadas que emiten un código: new XxxError('code', …), note('code', …) y, en geo.js,
// bad('code', …) de checkDownloadBbox. Devuelve [{ file, kind, code, line }].
function emitted() {
  const out = [];
  for (const file of MODULES) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const re = /\b(new (?:BathyError|CoastWmsError|ScenarioUrlError|DataError)|note|bad)\(\s*([^,)\s]+)/g;
    for (const m of src.matchAll(re)) {
      const line = src.slice(0, m.index).split('\n').length;
      const before = src.slice(src.lastIndexOf('\n', m.index) + 1, m.index);
      if (/\bfunction\s*$/.test(before)) continue;                       // la definición, no una llamada
      const lit = m[2].match(/^'([^'\\]+)'$/);
      assert.ok(lit, `${file}:${line}: el código de ${m[1]}(…) debe ser un literal entre comillas simples (hay «${m[2]}»)`);
      out.push({ file, kind: m[1].replace('new ', ''), code: lit[1], line });
    }
    for (const m of src.matchAll(/bboxCode:\s*'([^']+)'/g)) out.push({ file, kind: 'bboxCode', code: m[1], line: 0 });
  }
  return out;
}

test('(a) es.js y en.js: mismas claves y mismas variables en cada texto', async () => {
  const { es, en } = await dicts();
  assert.deepEqual(Object.keys(es).filter(k => !(k in en)), [], 'claves que faltan en en.js');
  assert.deepEqual(Object.keys(en).filter(k => !(k in es)), [], 'claves que faltan en es.js');
  for (const k of Object.keys(es)) {
    assert.equal(typeof es[k], 'string'); assert.equal(typeof en[k], 'string');
    assert.ok(es[k].trim() && en[k].trim(), `texto vacío en ${k}`);
    assert.deepEqual(vars(es[k]), vars(en[k]), `variables distintas en ${k}`);
  }
});

test('(b) cada código emitido por la capa de datos tiene clave en los dos diccionarios', async () => {
  const { es, en } = await dicts();
  const { errorKey, noticeKeys } = await mod('src/utils/messages.js');
  const list = emitted();
  assert.ok(list.length > 80, `solo se han encontrado ${list.length} emisiones: ¿ha cambiado la forma de emitir?`);
  for (const kind of ['BathyError', 'CoastWmsError', 'ScenarioUrlError', 'DataError', 'note', 'bad']) assert.ok(list.some(e => e.kind === kind), `ninguna emisión de tipo ${kind}`);
  const missing = [];
  for (const e of list) {
    let keys;
    if (e.kind === 'note') keys = noticeKeys(e.code);
    else if (e.kind === 'bad' || e.kind === 'bboxCode') keys = [errorKey({ name: 'BathyError', code: 'bbox', bboxCode: e.code })];
    else if (e.kind === 'BathyError' && e.code === 'bbox') continue;      // su clave es la de su bboxCode (arriba)
    else keys = [errorKey({ name: e.kind, code: e.code })];
    for (const k of keys) for (const [lang, d] of [['es', es], ['en', en]]) if (typeof d[k] !== 'string') missing.push(`${lang}: ${k}  (${e.file}:${e.line})`);
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('los errores reales salen en el idioma de la interfaz, con sus datos interpolados', async () => {
  const { es, en } = await dicts();
  const { errorText, messageText, bboxCheckText, noticeText } = await mod('src/utils/notices.js');
  const T = d => (k, v) => { const s = d[k] ?? k; return v ? s.replace(/\{(\w+)\}/g, (m, n) => (v[n] ?? m)) : s; };
  const { importScenario, exportScenario } = await mod('src/utils/scenarioFile.js');
  const { importBathy, exportBathy } = await mod('src/utils/bathyFile.js');
  const { gridForBathy } = await mod('src/hooks/useGrid.js');
  const { checkDownloadBbox } = await mod('src/utils/geo.js');
  const { BATHY_SERVICES } = await mod('src/utils/bathyServices.js');
  const { loadScenarioFromUrl } = await mod('src/utils/scenarioUrl.js');
  const { fetchBathymetryDetailed } = await mod('src/utils/bathyApi.js');
  const ok = { kind: 'bay-sandbox-scenario', version: 1, grid: { nx: 4, ny: 4, dx: 10, dy: 10 }, bbox: null, forcing: {}, bathymetry: Array(16).fill(-1) };
  const caught = async f => { try { await f(); } catch (e) { return e; } assert.fail('debía fallar'); };
  const errors = [
    await caught(() => importScenario('{ roto')),
    await caught(() => importScenario('<html>')),
    await caught(() => importScenario(JSON.stringify({ ...ok, version: 99 }))),
    await caught(() => importScenario(JSON.stringify({ ...ok, grid: { nx: 4, ny: 4, dx: 0, dy: 1 } }))),          // anidado: {why}
    await caught(() => importScenario(JSON.stringify({ ...ok, bathymetry: ok.bathymetry.map((v, i) => (i === 5 ? null : v)) }))),
    await caught(() => exportScenario({ grid: { nx: 4, ny: 4, dx: 10, dy: 10 }, bathy: new Float32Array(15) })),
    await caught(() => importBathy(new ArrayBuffer(2))),
    await caught(() => exportBathy(new Float32Array(16), { nx: 4, ny: 4, dx: 1, dy: 500 })),
    await caught(() => gridForBathy(new Float32Array(48), 8, 7, null, 5, 5)),
    await caught(() => gridForBathy(new Float32Array(48), 8, 6, null, 0.01, 0.01)),
    await caught(() => loadScenarioFromUrl('x.json', { baseHref: 'https://a.example/b/', fetchImpl: async () => new Response('{"kind":"otro"}') })),
    await caught(() => loadScenarioFromUrl('x.json', { baseHref: 'https://a.example/b/', fetchImpl: async () => new Response('x', { status: 503 }) })),
    await caught(() => fetchBathymetryDetailed('emodnet', { west: 0, east: 8, south: 36, north: 42, nx: 80, ny: 60 }, {})),
    await caught(() => fetchBathymetryDetailed('nope', { west: 0, east: 1, south: 36, north: 37, nx: 80, ny: 60 }, {})),
    await caught(() => fetchBathymetryDetailed('gebco', { west: 0, east: 1, south: 36, north: 37, nx: 80, ny: 60 }, { attempts: 1, fetchImpl: async () => new Response('x', { status: 503 }) })),
  ];
  for (const e of errors) {
    const a = errorText(e, T(es), 'es'), b = errorText(e, T(en), 'en');
    assert.doesNotMatch(a, /\{\w+\}|^msg\.|^err\./, `${e.code}: ${a}`); assert.doesNotMatch(b, /\{\w+\}/, `${e.code}: ${b}`);
    assert.notEqual(a, e.message, `«${e.code}» sale en inglés: ${a}`);
    assert.notEqual(a, b, `«${e.code}»: mismo texto en los dos idiomas`);
  }
  // el motivo anidado también se traduce
  assert.match(errorText(errors[3], T(es), 'es'), /Escenario no válido\. El tamaño de celda/);
  assert.match(errorText(errors[10], T(es), 'es'), /no se puede leer: No es un fichero de escenario/);
  assert.match(errorText(errors[9], T(es), 'es'), /0,01 m/);                 // separador decimal del idioma
  // avisos de carga de un escenario y de la descarga
  const sc = importScenario(JSON.stringify({ ...ok, forcing: { wave_period: 'abc' }, probes: [{ i: 99, j: 0 }] }));
  assert.equal(sc.warnings.length, 2);
  for (const w of sc.warnings) { const a = messageText(w, T(es), 'es'); assert.notEqual(a, w.message); assert.doesNotMatch(a, /\{\w+\}/); }
  assert.match(noticeText({ level: 'info', ...sc.warnings[0] }, T(es), 'es'), /«wave_period»/);
  const chk = checkDownloadBbox({ west: 0, east: 8, south: 36, north: 42 }, { nx: 400, ny: 280, service: BATHY_SERVICES[0] });
  assert.match(bboxCheckText(chk, T(es), 'es'), /demasiado grande para EMODnet: 8° × 6° \(máximo 4° × 3°\)/);
  assert.match(noticeText({ code: 'holes', data: { pct: 12 }, message: 'x' }, T(es), 'es'), /El 12 %/);
  // un error sin código (fallo interno) se enseña tal cual, no se pierde
  assert.equal(errorText(new Error('boom'), T(es), 'es'), 'boom');
});

test('ni el código ni las pruebas ni los scripts nombran un servidor Overpass', () => {
  const bad = [];
  const walk = dir => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (!/node_modules|dist|evidencia|fixtures/.test(f.name)) walk(p); continue; }
    if (!/\.(m?js|jsx|json|sh|html|css)$/.test(f.name) || /\.bayscenario\.json$/.test(f.name)) continue;
    if (/overpass-api|overpass\.[a-z-]+\.[a-z]+|\/api\/interpreter/i.test(fs.readFileSync(p, 'utf8'))) bad.push(path.relative(ROOT, p));
  } };
  // e2e-ui (arnés de capturas) no se distribuye en todas las copias
  for (const d of ['src', 'test', 'test-utils', 'e2e-ui']) { const dir = path.join(ROOT, d); if (fs.existsSync(dir)) walk(dir); }
  assert.deepEqual(bad.filter(f => f !== path.join('test-utils', 'i18n.test.mjs')), []);
});
