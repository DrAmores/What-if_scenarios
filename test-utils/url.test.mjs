// Escenario por URL (?scenario=…). Informe 02 B4, informe 05 B1/M5, informe 03 F8/F16.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod, readExample, EXAMPLES } from './helpers.mjs';

const BASE = 'https://angelamores.org/docencia/recursos/bahia/?scenario=x';
// El filtro que había en App.jsx:145 (se conserva aquí como referencia del fallo).
const OLD_FILTER_BLOCKS = q => !q || /^[a-z]+:|^\/\//i.test(q);

test('B4 · el filtro antiguo dejaba pasar barras invertidas hacia otro servidor (referencia del fallo)', () => {
  for (const q of ['/\\evil.example/x.json', '\\\\evil.example/a.json', '\\/evil.example/a.json']) {
    assert.equal(OLD_FILTER_BLOCKS(q), false, `el filtro antiguo NO bloqueaba ${q}`);
    assert.equal(new URL(q, BASE).origin, 'https://evil.example');
  }
});

test('B4 · resolveScenarioUrl solo acepta ficheros .json del mismo origen', async () => {
  const { resolveScenarioUrl } = await mod('src/utils/scenarioUrl.js');
  const good = {
    'scenario_Portocolom_Original.bayscenario.json': 'https://angelamores.org/docencia/recursos/bahia/scenario_Portocolom_Original.bayscenario.json',
    'Examples/a.bayscenario.json': 'https://angelamores.org/docencia/recursos/bahia/Examples/a.bayscenario.json',
    './a.json': 'https://angelamores.org/docencia/recursos/bahia/a.json',
    '../casos/a.JSON': 'https://angelamores.org/docencia/recursos/casos/a.JSON',
    '/docencia/a.json': 'https://angelamores.org/docencia/a.json',
    'a.json?v=3': 'https://angelamores.org/docencia/recursos/bahia/a.json?v=3',
  };
  for (const [q, href] of Object.entries(good)) assert.equal(resolveScenarioUrl(q, BASE), href);
  const bad = ['/\\evil.example/x.json', '\\\\evil.example/a.json', '\\/evil.example/a.json', '//evil.example/a.json',
    'https://evil.example/a.json', 'HTTP://evil.example/a.json', 'javascript:alert(1)//.json', 'data:application/json,{}#.json',
    '/\t/evil.example/a.json', ' //evil.example/a.json', 'https:evil.example/a.json', 'a.txt', 'a.json/../index.html', '', '   ', null, undefined, 42,
    'x'.repeat(400) + '.json'];
  for (const q of bad)
    assert.throws(() => resolveScenarioUrl(q, BASE), e => e.name === 'ScenarioUrlError' && ['bad-name', 'cross-origin'].includes(e.code), `debería rechazar ${JSON.stringify(q)}`);
});

test('M5 · fichero inexistente o corrupto → error con mensaje que la interfaz puede mostrar', async () => {
  const { loadScenarioFromUrl } = await mod('src/utils/scenarioUrl.js');
  const run = (res, q = 'no_existe.bayscenario.json') => loadScenarioFromUrl(q, { baseHref: BASE, fetchImpl: async () => res() });
  const code = c => e => { assert.equal(e.name, 'ScenarioUrlError'); assert.equal(e.code, c); assert.match(e.message, /no_existe|x\.json/); return true; };
  await assert.rejects(run(() => new Response('nope', { status: 404 })), code('not-found'));
  // Cloudflare Pages y vite responden 200 con la portada a una ruta inexistente
  await assert.rejects(run(() => new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })), code('not-found'));
  await assert.rejects(run(() => new Response('\n<!DOCTYPE html><html></html>', { status: 200 })), code('not-found'));
  await assert.rejects(run(() => new Response('x', { status: 503 })), code('http'));
  await assert.rejects(run(() => { throw new TypeError('Failed to fetch'); }), code('network'));
  await assert.rejects(run(() => new Response('{"kind":"bay-sandbox-scenario","version":1', { status: 200 })), code('invalid'));
  await assert.rejects(run(() => new Response('{"kind":"otro"}', { status: 200 })), code('invalid'));
  // y con un nombre malicioso ni siquiera se llama a fetch
  let called = 0;
  await assert.rejects(loadScenarioFromUrl('/\\evil.example/x.json', { baseHref: BASE, fetchImpl: async () => { called++; return new Response('{}'); } }), e => e.code === 'cross-origin' || e.code === 'bad-name');
  assert.equal(called, 0);
});

test('un escenario válido por URL devuelve lo mismo que importScenario', async () => {
  const { loadScenarioFromUrl, readScenarioParams } = await mod('src/utils/scenarioUrl.js');
  const text = readExample(EXAMPLES[0]);
  let asked = null;
  const sc = await loadScenarioFromUrl(EXAMPLES[0], { baseHref: BASE, fetchImpl: async (u) => { asked = u; return new Response(text, { status: 200, headers: { 'content-type': 'application/json' } }); } });
  assert.equal(asked, 'https://angelamores.org/docencia/recursos/bahia/' + EXAMPLES[0]);
  assert.equal(sc.bathy.length, 112000); assert.equal(sc.url, asked);
  assert.deepEqual(readScenarioParams('?scenario=a.json&run=1'), { scenario: 'a.json', run: true });
  assert.deepEqual(readScenarioParams('?run=1'), { scenario: null, run: true });
  assert.deepEqual(readScenarioParams(''), { scenario: null, run: false });
});
