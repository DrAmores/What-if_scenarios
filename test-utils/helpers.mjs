// Ayudas comunes de las pruebas de la capa de datos.
// BAY_ROOT permite ejecutar la MISMA batería contra otra copia del proyecto
// (así se obtuvo la columna «antes» del informe). Por defecto, este proyecto.
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = process.env.BAY_ROOT ? path.resolve(process.env.BAY_ROOT) : path.resolve(HERE, '..');
export const mod = rel => import(pathToFileURL(path.join(ROOT, rel)).href);
export const readExample = name => fs.readFileSync(path.join(ROOT, 'Examples', name), 'utf8');
export const EXAMPLES = ['scenario_Portocolom_Original.bayscenario.json', 'scenario_Portocolom_Modified.bayscenario.json'];

// NINGUNA prueba toca la red. El código nuevo recibe `fetchImpl` por parámetro;
// el antiguo llamaba al `fetch` global, así que el global se sustituye por un
// conmutador hacia el simulacro vigente (useFetch) y, si no hay ninguno, falla.
let currentFetch = null;
globalThis.fetch = (...a) => currentFetch ? currentFetch(...a) : Promise.reject(new TypeError('red deshabilitada en las pruebas'));
export function useFetch(f) { currentFetch = f; return f; }
// Igual con sessionStorage (el código antiguo lo usaba como global).
export function useStorage(st) { if (st) globalThis.sessionStorage = st; else delete globalThis.sessionStorage; return st; }

// DOMParser mínimo: solo lo usaba el código antiguo (GetCapabilities).
globalThis.DOMParser ??= class { parseFromString(text) { return {
  getElementsByTagNameNS: (_, name) => [...text.matchAll(new RegExp(`<(?:\\w+:)?${name}>([^<]*)</`, 'g'))].map(m => ({ textContent: m[1] })),
  querySelectorAll: () => [...text.matchAll(/<CoverageOfferingBrief>[\s\S]*?<name>([^<]*)<\/name>/g)].map(m => ({ textContent: m[1] })),
}; } };

export const CAPS_V2 = '<wcs:Capabilities><wcs:Contents><wcs:CoverageSummary><wcs:CoverageId>emodnet__mean</wcs:CoverageId></wcs:CoverageSummary></wcs:Contents></wcs:Capabilities>';
export const CAPS_V1 = '<WCS_Capabilities><ContentMetadata><CoverageOfferingBrief><name>DEM_global_mosaic</name></CoverageOfferingBrief></ContentMetadata></WCS_Capabilities>';

// fetch simulado para los WCS. `coverage(url, n)` decide qué responde cada
// GetCoverage (n = número de orden). Las GetCapabilities se contestan solas.
export function mockWcs(coverage) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (/REQUEST=GetCapabilities/i.test(u)) return new Response(/2\.0\.1/.test(u) ? CAPS_V2 : CAPS_V1, { status: 200 });
    calls.push(u);
    return coverage(u, calls.length, init);
  };
  useFetch(fetchImpl);
  return { calls, fetchImpl };
}
export const noSleep = async () => {};

// GeoTIFF sintético en EPSG:4326 (píxel = área). values: fila 0 = norte.
export async function makeTiff(values, w, h, [W, S, E, N]) {
  const { writeArrayBuffer } = await import('geotiff');
  return writeArrayBuffer(Float32Array.from(values), {
    width: w, height: h,
    ModelPixelScale: [(E - W) / w, (N - S) / h, 0],
    ModelTiepoint: [0, 0, 0, W, N, 0],
    GeographicTypeGeoKey: 4326, GTModelTypeGeoKey: 2, GTRasterTypeGeoKey: 1,
  });
}

export const DEFAULT_BOX = { west: 3.2478, south: 39.4036, east: 3.30, north: 39.4372 };
export const EXAMPLE_BOX = { west: 3.2523, south: 39.40606, east: 3.30186, north: 39.43564 };
