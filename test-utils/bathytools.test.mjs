// Herramientas de batimetría: lógica pura (src/tools/bathyOps.js, bathyHistory.js), sin DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mod, readExample } from './helpers.mjs';

const ops = await mod('src/tools/bathyOps.js');
const { BathyHistory } = await mod('src/tools/bathyHistory.js');

// rejilla de Portocolom: celdas NO cuadradas (10,64 × 11,75 m)
const G = { nx: 120, ny: 90, dx: 10.642807, dy: 11.74695 };
const flat = (g, z) => new Float32Array(g.nx * g.ny).fill(z);
const sum = a => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k]; return s; };
const bits = a => new Uint32Array(a.buffer, a.byteOffset, a.length);
const sameBits = (a, b) => { const x = bits(a), y = bits(b); if (x.length !== y.length) return false; for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return false; return true; };
// generador determinista
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function rough(g, seed = 7) {
  const r = rng(seed), b = new Float32Array(g.nx * g.ny);
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++)
    b[j * g.nx + i] = i < 15 ? 3 + r() * 4 : -(1 + 0.25 * i + 6 * r());       // franja de tierra al oeste
  return b;
}
// inundación 4-conexa del agua desde (i, j): devuelve Uint8Array de alcanzadas
function reach(b, g, i, j) {
  const seen = new Uint8Array(b.length), st = [j * g.nx + i];
  if (!(b[st[0]] < 0)) return seen;
  seen[st[0]] = 1;
  while (st.length) {
    const k = st.pop(), ci = k % g.nx, cj = (k - ci) / g.nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = ci + di, nj = cj + dj;
      if (ni < 0 || nj < 0 || ni >= g.nx || nj >= g.ny) continue;
      const q = nj * g.nx + ni;
      if (!seen[q] && b[q] < 0) { seen[q] = 1; st.push(q); }
    }
  }
  return seen;
}

// ── pinceles ────────────────────────────────────────────────────────────────────────
test('pincel: el radio es en METROS (elipse en celdas si dx ≠ dy)', () => {
  const g = { nx: 101, ny: 101, dx: 5, dy: 20 };
  const b = flat(g, -10);
  ops.stampAdd(b, g, 50, 50, 40, -1);
  let iMin = 1e9, iMax = -1, jMin = 1e9, jMax = -1;
  for (let k = 0; k < b.length; k++) if (b[k] !== -10) { const i = k % g.nx, j = (k - i) / g.nx; iMin = Math.min(iMin, i); iMax = Math.max(iMax, i); jMin = Math.min(jMin, j); jMax = Math.max(jMax, j); }
  assert.deepEqual([iMin, iMax], [43, 57]);       // 40 m / 5 m = 8 celdas, menos el borde (peso 0)
  assert.deepEqual([jMin, jMax], [49, 51]);       // 40 m / 20 m = 2 celdas, menos el borde
  assert.equal(b[50 * g.nx + 50], -11);           // el centro recibe el valor entero
});

test('pincel más pequeño que una celda: toca al menos la celda central', () => {
  const b = flat(G, -5);
  ops.stampAdd(b, G, 10, 10, 1, -2);
  assert.equal(b[10 * G.nx + 10], -7);
  assert.equal(ops.discCellCount(G, 1), 1);
  assert.equal(ops.discCellCount({ dx: 10, dy: 10 }, 10), 5);
});

test('fijar profundidad: valor exacto, borde duro y difuminado sin acumular pasadas', () => {
  const before = flat(G, -3);
  const hard = before.slice(), w1 = new Float32Array(hard.length);
  ops.stampToward(hard, before, w1, G, 40, 40, 30, true, () => -8);
  let n = 0;
  for (let k = 0; k < hard.length; k++) { if (hard[k] !== -3) { assert.equal(hard[k], -8); n++; } }
  assert.equal(n, ops.discCellCount(G, 30));

  const soft = before.slice(), w2 = new Float32Array(soft.length);
  for (let pass = 0; pass < 5; pass++) ops.stampToward(soft, before, w2, G, 40, 40, 30, false, () => -8);
  const once = before.slice(), w3 = new Float32Array(once.length);
  ops.stampToward(once, before, w3, G, 40, 40, 30, false, () => -8);
  assert.ok(sameBits(soft, once), 'cinco pasadas en el mismo sitio = una');
  assert.equal(soft[40 * G.nx + 40], -8);
  const edge = soft[40 * G.nx + 42];
  assert.ok(edge < -3 && edge > -8, `borde intermedio (${edge})`);
});

test('fijar profundidad admite cota de tierra y el filtro «solo agua»', () => {
  const before = rough(G), b = before.slice(), w = new Float32Array(b.length);
  ops.stampToward(b, before, w, G, 15, 40, 60, true, () => ops.depthToZ(-2), 'water');
  for (let k = 0; k < b.length; k++) {
    if (!(before[k] < 0)) assert.equal(b[k], before[k]);       // la tierra no se toca
    else if (b[k] !== before[k]) assert.equal(b[k], 2);        // profundidad −2 = cota +2
  }
  assert.ok(b.some((z, k) => z !== before[k]));
});

// ── suavizado ───────────────────────────────────────────────────────────────────────
test('suavizado global: conserva la media y no mueve la costa', () => {
  const b = rough(G), b0 = b.slice();
  const n = ops.smoothGlobal(b, G, 25, { keepCoast: true });
  assert.ok(n >= 1);
  assert.ok(Math.abs(sum(b) - sum(b0)) < 1e-3 * Math.abs(sum(b0)) * 1e-2, `suma ${sum(b0)} → ${sum(b)}`);
  let rough0 = 0, rough1 = 0;
  for (let k = 0; k < b.length; k++) {
    assert.equal(b[k] < 0, b0[k] < 0, 'ninguna celda cambia de agua a tierra');
    if (!(b0[k] < 0)) assert.equal(b[k], b0[k], 'la tierra no se toca');
    if (k % G.nx > 16 && k % G.nx < G.nx - 1) { rough0 += Math.abs(b0[k + 1] - b0[k]); rough1 += Math.abs(b[k + 1] - b[k]); }
  }
  assert.ok(rough1 < 0.5 * rough0, `rugosidad ${rough0.toFixed(0)} → ${rough1.toFixed(0)}`);
});

test('suavizado: isótropo en metros con celdas no cuadradas', () => {
  // un pico en el centro se reparte con la misma anchura (en metros) en x y en y
  const g = { nx: 161, ny: 161, dx: 5, dy: 12 };
  const b = flat(g, -10);
  b[80 * g.nx + 80] = -1010;
  ops.smoothGlobal(b, g, 40, { keepCoast: true });
  let m = 0, vx = 0, vy = 0;
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const w = -(b[j * g.nx + i] + 10);
    m += w; vx += w * ((i - 80) * g.dx) ** 2; vy += w * ((j - 80) * g.dy) ** 2;
  }
  const sx = Math.sqrt(vx / m), sy = Math.sqrt(vy / m);
  assert.ok(Math.abs(sx - 40) < 2 && Math.abs(sy - 40) < 2, `σx = ${sx.toFixed(1)} m, σy = ${sy.toFixed(1)} m (pedido 40)`);
  assert.ok(Math.abs(m - 1000) < 0.5, 'masa conservada');
});

test('pincel de suavizar: conserva la suma y solo toca el disco', () => {
  const b = rough(G), b0 = b.slice();
  for (let q = 0; q < 6; q++) ops.stampSmooth(b, G, 60, 45, 80, 1, true);
  assert.ok(Math.abs(sum(b) - sum(b0)) < 0.02);
  let changed = 0;
  for (let k = 0; k < b.length; k++) if (b[k] !== b0[k]) {
    changed++;
    const d = Math.hypot((k % G.nx - 60) * G.dx, (Math.floor(k / G.nx) - 45) * G.dy);
    assert.ok(d < 80);
  }
  assert.ok(changed > 50);
});

test('pincel de suavizar sin «conservar la costa» sí la mueve', () => {
  const b = rough(G), b0 = b.slice();
  for (let q = 0; q < 10; q++) ops.stampSmooth(b, G, 15, 45, 60, 1, false);
  let landChanged = 0;
  for (let k = 0; k < b.length; k++) if (!(b0[k] < 0) && b[k] !== b0[k]) landChanged++;
  assert.ok(landChanged > 0);
});

// ── línea con anchura ───────────────────────────────────────────────────────────────
test('línea: la anchura es en metros con dx ≠ dy (N–S frente a E–O)', () => {
  const g = { nx: 200, ny: 200, dx: 5, dy: 20 };
  const ew = flat(g, -10), ns = flat(g, -10);
  ops.applyPolyline(ew, g, [{ x: 20, y: 100.5 }, { x: 180, y: 100.5 }], { mode: 'dike', widthM: 60, crest: 2 });
  ops.applyPolyline(ns, g, [{ x: 100.5, y: 20 }, { x: 100.5, y: 180 }], { mode: 'dike', widthM: 60, crest: 2 });
  let across = 0; for (let j = 0; j < g.ny; j++) if (ew[j * g.nx + 100] === 2) across++;
  assert.equal(across, 3);                          // 60 m / 20 m
  across = 0; for (let i = 0; i < g.nx; i++) if (ns[100 * g.nx + i] === 2) across++;
  assert.equal(across, 13);                         // 60 m / 5 m (centros a ≤ 30 m: 13)
});

test('línea oblicua de anchura menor que una celda: el dique no deja pasar el agua', () => {
  const b = flat(G, -6);
  // de borde a borde, en diagonal, con 2 m de anchura (celdas de ~11 m)
  const n = ops.applyPolyline(b, G, [{ x: 0, y: 12.3 }, { x: 47.7, y: 51.2 }, { x: G.nx, y: 77.9 }], { mode: 'dike', widthM: 2, crest: 1.5 });
  assert.ok(n > 0);
  const r = reach(b, G, 100, 5);                    // lado norte
  assert.equal(r[5 * G.nx + 100], 1);
  assert.equal(r[85 * G.nx + 10], 0, 'el lado sur queda aislado');
  let wetSouth = 0;
  for (let k = 0; k < b.length; k++) if (b[k] < 0 && !r[k]) wetSouth++;
  assert.ok(wetSouth > 1000);
});

test('canal estrecho y oblicuo a través de tierra: comunica sus dos extremos por caras', () => {
  const b = flat(G, 4);                             // todo tierra
  ops.applyPolyline(b, G, [{ x: 5.5, y: 80.5 }, { x: 60.2, y: 33.1 }, { x: 110.5, y: 8.5 }], { mode: 'channel', widthM: 3, depth: 7 });
  const r = reach(b, G, 5, 80);
  assert.equal(r[8 * G.nx + 110], 1);
  assert.equal(b[80 * G.nx + 5], -7);
});

test('canal: solo profundiza, y los taludes suben con la pendiente H:V pedida', () => {
  const g = { nx: 200, ny: 60, dx: 5, dy: 8 };
  const b = flat(g, -2);
  for (let j = 0; j < g.ny; j++) b[j * g.nx + 150] = -30;          // una fosa más honda que el canal
  ops.applyPolyline(b, g, [{ x: 100.5, y: 0 }, { x: 100.5, y: g.ny }], { mode: 'channel', widthM: 40, depth: 10, slope: 3 });
  const row = 30 * g.nx;
  assert.equal(b[row + 100], -10);                  // eje
  assert.equal(b[row + 104], -10);                  // a 20 m: aún fondo del canal
  // a 35 m del eje (15 m fuera de la solera): −10 + 15/3 = −5
  assert.ok(Math.abs(b[row + 107] - (-5)) < 1e-5, String(b[row + 107]));
  assert.equal(b[row + 110], -2);                   // a 50 m el talud ya está por encima del fondo: intacto
  assert.equal(b[row + 150], -30);                  // lo más hondo no se rellena
  // paredes verticales con slope = 0
  const v = flat(g, -2);
  ops.applyPolyline(v, g, [{ x: 100.5, y: 0 }, { x: 100.5, y: g.ny }], { mode: 'channel', widthM: 40, depth: 10 });
  assert.equal(v[row + 104], -10); assert.equal(v[row + 105], -2);
});

test('dique: no rebaja la tierra más alta y respeta «solo agua»', () => {
  const b = rough(G), b0 = b.slice();
  ops.applyPolyline(b, G, [{ x: 2, y: 45 }, { x: 80, y: 45 }], { mode: 'dike', widthM: 30, crest: 2, only: 'water' });
  for (let k = 0; k < b.length; k++) {
    if (!(b0[k] < 0)) assert.equal(b[k], b0[k]);
    else assert.ok(b[k] === b0[k] || b[k] === 2);
  }
  assert.equal(ops.polylineLength(G, [{ x: 2, y: 45 }, { x: 80, y: 45 }]), 78 * G.dx);
});

test('supercover: 4-conexo y contiene las celdas de los extremos', () => {
  const cells = ops.supercover(G, [{ x: 3.2, y: 4.7 }, { x: 57.9, y: 21.1 }, { x: 60.5, y: 70.5 }]);
  assert.equal(cells[0], 4 * G.nx + 3);
  assert.equal(cells.at(-1), 70 * G.nx + 60);
  for (let q = 1; q < cells.length; q++) {
    const a = cells[q - 1], c = cells[q];
    const d = Math.abs(a % G.nx - c % G.nx) + Math.abs(Math.floor(a / G.nx) - Math.floor(c / G.nx));
    assert.equal(d, 1, `salto entre ${a} y ${c}`);
  }
});

// ── polígono, rectángulo, inundación ────────────────────────────────────────────────
test('polígono: selecciona las celdas cuyo centro está dentro (cóncavo incluido)', () => {
  const rect = ops.polygonSelect(G, ops.rectPoints({ x: 10, y: 20 }, { x: 14, y: 23 }));
  assert.equal(rect.count, 12);
  assert.deepEqual([rect.i0, rect.i1, rect.j0, rect.j1], [10, 13, 20, 22]);
  // una «L»: 6×6 menos el cuadrante 3×3
  const L = ops.polygonSelect(G, [{ x: 30, y: 30 }, { x: 36, y: 30 }, { x: 36, y: 33 }, { x: 33, y: 33 }, { x: 33, y: 36 }, { x: 30, y: 36 }]);
  assert.equal(L.count, 27);
  assert.equal(L.mask[34 * G.nx + 34], 0);
  assert.equal(L.mask[34 * G.nx + 31], 1);
  // un triángulo: área ≈ nº de celdas
  const tri = [{ x: 50.3, y: 10.2 }, { x: 95.8, y: 20.4 }, { x: 60.1, y: 70.9 }];
  const s = ops.polygonSelect(G, tri);
  const cellsArea = ops.polygonArea(G, tri) / (G.dx * G.dy);
  assert.ok(Math.abs(s.count - cellsArea) < 0.03 * cellsArea, `${s.count} frente a ${cellsArea.toFixed(1)}`);
  assert.equal(ops.polygonSelect(G, tri.slice(0, 2)).count, 0);
});

test('área: tierra, dragar, sumar y restaurar, con filtro agua/tierra', () => {
  const b0 = rough(G);
  const sel = ops.polygonSelect(G, ops.rectPoints({ x: 5, y: 10 }, { x: 40, y: 30 }));
  let b = b0.slice();
  ops.applyArea(b, G, sel, { action: 'land', crest: 1.5, only: 'water' });
  for (let k = 0; k < b.length; k++) assert.equal(b[k], sel.mask[k] && b0[k] < 0 ? 1.5 : b0[k]);
  b = b0.slice();
  ops.applyArea(b, G, sel, { action: 'land', crest: 4 });        // sin filtro: la tierra más alta no se rebaja
  for (let k = 0; k < b.length; k++) assert.equal(b[k], sel.mask[k] ? Math.max(b0[k], 4) : b0[k]);
  b = b0.slice();
  ops.applyArea(b, G, sel, { action: 'dredge', target: 9 });
  for (let k = 0; k < b.length; k++) assert.equal(b[k], sel.mask[k] ? Math.min(b0[k], -9) : b0[k]);
  b = b0.slice();
  const n = ops.applyArea(b, G, sel, { action: 'add', delta: -0.5, only: 'land' });
  assert.equal(n, 10 * 20);                         // columnas 5–14 de tierra × 20 filas
  for (let k = 0; k < b.length; k++) assert.equal(b[k], sel.mask[k] && !(b0[k] < 0) ? Math.fround(b0[k] - 0.5) : b0[k]);
  ops.applyArea(b, G, sel, { action: 'restore', original: b0 });
  assert.ok(sameBits(b, b0));
});

test('inundación: selecciona la dársena somera sin salir al mar hondo', () => {
  const b = flat(G, 3);
  for (let j = 20; j < 40; j++) for (let i = 20; i < 50; i++) b[j * G.nx + i] = -3;      // dársena de 3 m
  for (let j = 28; j < 31; j++) for (let i = 50; i < 60; i++) b[j * G.nx + i] = -4;      // bocana
  for (let j = 0; j < G.ny; j++) for (let i = 60; i < G.nx; i++) b[j * G.nx + i] = -20;  // mar
  b[60 * G.nx + 30] = -2;                                                               // charco aislado
  const sel = ops.floodSelect(b, G, 25, 25, 5);
  assert.equal(sel.count, 20 * 30 + 3 * 10);
  assert.deepEqual([sel.i0, sel.i1, sel.j0, sel.j1], [20, 59, 20, 39]);
  assert.equal(sel.mask[60 * G.nx + 30], 0);
  assert.equal(ops.floodSelect(b, G, 25, 25, 3).count, 0, 'umbral estricto: 3 m no es < 3 m');
  assert.equal(ops.floodSelect(b, G, 5, 5, 5).count, 0, 'en tierra no selecciona nada');
  assert.equal(ops.floodSelect(b, G, 25, 25, 50).count, 20 * 30 + 30 + 60 * G.ny);
  ops.applyArea(b, G, sel, { action: 'dredge', target: 5 });
  assert.equal(b[25 * G.nx + 25], -5); assert.equal(b[29 * G.nx + 55], -5); assert.equal(b[10 * G.nx + 80], -20);
});

// ── globales ────────────────────────────────────────────────────────────────────────
test('profundidad mínima, escala y nivel del mar', () => {
  const b = new Float32Array([-0.02, -0.5, -3, 0, 0.3, 2, -0.999]);
  assert.equal(ops.minWaterDepth(b, 1), 3);
  assert.deepEqual([...b], [-1, -1, -3, 0, Math.fround(0.3), 2, -1]);
  assert.equal(ops.scaleDepths(b, 2), 4);
  assert.deepEqual([...b], [-2, -2, -6, 0, Math.fround(0.3), 2, -2]);
  assert.equal(ops.scaleDepths(b, 1), 0);
  const r = ops.shiftSeaLevel(b, 0.5);              // el mar sube 0,5 m
  assert.deepEqual(r, { flooded: 2, dried: 0 });    // el 0 y el +0,3 se inundan
  assert.deepEqual([...b], [-2.5, -2.5, -6.5, -0.5, Math.fround(Math.fround(0.3) - 0.5), 1.5, -2.5]);
  const r2 = ops.shiftSeaLevel(b, -2.5);            // baja 2,5 m
  assert.equal(r2.dried, 5);
});

test('limitar la pendiente: la respeta, conserva la media y no toca la costa', () => {
  const b = rough(G, 11), b0 = b.slice();
  for (let j = 30; j < 50; j++) for (let i = 60; i < 70; i++) { b[j * G.nx + i] = -60; b0[j * G.nx + i] = -60; }   // un pozo
  const s0 = ops.maxWaterSlope(b, G);
  const r = ops.limitSlope(b, G, 0.2);
  const s1 = ops.maxWaterSlope(b, G);
  assert.ok(s0 > 1, `pendiente inicial ${s0.toFixed(2)}`);
  assert.ok(s1 <= 0.2 * 1.011, `pendiente final ${s1.toFixed(4)} tras ${r.sweeps} pasadas`);
  assert.ok(Math.abs(sum(b) - sum(b0)) < 1e-5 * Math.abs(sum(b0)), `suma ${sum(b0)} → ${sum(b)}`);
  for (let k = 0; k < b.length; k++) { assert.equal(b[k] < 0, b0[k] < 0); if (!(b0[k] < 0)) assert.equal(b[k], b0[k]); }
  assert.equal(ops.limitSlope(b.slice(), G, 5).changed, 0, 'con un límite holgado no cambia nada');
});

// ── historial ───────────────────────────────────────────────────────────────────────
test('historial: guarda solo el rectángulo cambiado y restaura bit a bit', () => {
  const b = rough(G), b0 = b.slice();
  b[7] = NaN; b0[7] = NaN; b[8] = -0; b0[8] = -0;   // valores delicados
  const h = new BathyHistory();
  h.attach(b, G.nx);
  assert.equal(h.commit(b, 'nada'), null, 'un gesto sin cambios no crea paso');
  ops.stampAdd(b, G, 50, 40, 35, -1);
  const e = h.commit(b, 'dig');
  assert.equal(e.label, 'dig');
  assert.ok(e.w * e.h < 60 && e.cells <= e.w * e.h, `rectángulo ${e.w}×${e.h}`);
  assert.ok(h.bytes < 0.01 * b.byteLength, 'mucho menos que una copia entera');
  const b1 = b.slice();
  b[8] = 0;                                         // −0 → +0: iguales con ===, distintos en bits
  const e2 = h.commit(b, 'cero');
  assert.equal(e2.cells, 1);
  const b2 = b.slice();
  assert.ok(h.undo(b)); assert.ok(sameBits(b, b1)); assert.ok(Object.is(b[8], -0));
  assert.ok(h.undo(b)); assert.ok(sameBits(b, b0), 'deshacer todo = original, bit a bit (NaN y −0 incluidos)');
  assert.equal(h.undo(b), null);
  assert.ok(h.redo(b)); assert.ok(sameBits(b, b1));
  assert.ok(h.redo(b)); assert.ok(sameBits(b, b2));
  assert.equal(h.redo(b), null);
});

test('historial: 60 pasos de herramientas distintas, deshacer y rehacer en cualquier orden', () => {
  const b = rough(G, 3), b0 = b.slice();
  const h = new BathyHistory();
  h.attach(b, G.nx);
  const r = rng(99), states = [b.slice()];
  for (let q = 0; q < 60; q++) {
    const i = Math.floor(r() * G.nx), j = Math.floor(r() * G.ny);
    const kind = q % 6;
    if (kind === 0) ops.stampAdd(b, G, i, j, 20 + 60 * r(), r() - 0.5);
    else if (kind === 1) ops.applyPolyline(b, G, [{ x: i, y: j }, { x: r() * G.nx, y: r() * G.ny }], { mode: q % 12 ? 'dike' : 'channel', widthM: 30 * r(), crest: 1 + q / 100, depth: 5 + q / 10, slope: 2 * r() });
    else if (kind === 2) ops.applyArea(b, G, ops.polygonSelect(G, ops.rectPoints({ x: i, y: j }, { x: i + 20 * r(), y: j + 20 * r() })), { action: 'add', delta: -(q + 1) / 50 });
    else if (kind === 3) ops.stampSmooth(b, G, i, j, 70, 1, q % 2 === 0);
    else if (kind === 4) ops.shiftSeaLevel(b, (q + 1) / 1000);           // global: rectángulo = todo
    else ops.minWaterDepth(b, 0.3 + q / 100);
    if (h.commit(b, `op${q}`)) states.push(b.slice());
  }
  assert.ok(states.length >= 51, `${states.length - 1} pasos guardados`);
  assert.equal(h.list().pos, states.length - 1);
  for (let n = states.length - 1; n >= 0; n--) { assert.ok(sameBits(b, states[n]), `estado ${n} al deshacer`); h.undo(b); }
  assert.ok(sameBits(b, b0));
  h.goTo(b, 17); assert.ok(sameBits(b, states[17]));
  h.goTo(b, states.length - 1); assert.ok(sameBits(b, states.at(-1)));
  h.goTo(b, 5);
  ops.stampAdd(b, G, 10, 10, 30, 1);                // editar tras deshacer descarta lo rehacible
  h.commit(b, 'rama');
  assert.equal(h.list().steps.length, 6);
  assert.equal(h.canRedo, false);
  h.goTo(b, 0); assert.ok(sameBits(b, b0));
});

test('historial: rollback cancela el gesto, attach a otro array lo vacía, tope de pasos', () => {
  const b = rough(G), b0 = b.slice();
  const h = new BathyHistory({ maxSteps: 55 });
  h.attach(b, G.nx);
  ops.stampAdd(b, G, 20, 20, 50, 3);
  assert.equal(h.isDirty(b), true);
  h.rollback(b);
  assert.ok(sameBits(b, b0)); assert.equal(h.isDirty(b), false);
  for (let q = 0; q < 70; q++) { b[q] -= 1; h.commit(b, 'x'); }
  assert.equal(h.list().steps.length, 55);
  assert.equal(h.list().dropped, 15);
  assert.equal(h.goTo(b, 0), 55);
  for (let q = 15; q < 70; q++) assert.equal(b[q], b0[q]);
  assert.equal(h.attach(b, G.nx), false);
  const other = b0.slice();
  assert.equal(h.attach(other, G.nx), true);
  assert.equal(h.canUndo, false);
});

// ── lectura ─────────────────────────────────────────────────────────────────────────
test('volumen dragado y rellenado en m³ y celdas modificadas', () => {
  const b0 = flat(G, -4), b = b0.slice();
  const area = G.dx * G.dy;
  assert.deepEqual(ops.diffSummary(b, b0, G), { cells: 0, dredged: 0, filled: 0, toWater: 0, toLand: 0, maxCut: 0, maxFill: 0 });
  const sel = ops.polygonSelect(G, ops.rectPoints({ x: 10, y: 10 }, { x: 20, y: 15 }));     // 50 celdas
  ops.applyArea(b, G, sel, { action: 'dredge', target: 6 });                                // 2 m más
  const land = ops.polygonSelect(G, ops.rectPoints({ x: 40, y: 40 }, { x: 44, y: 45 }));    // 20 celdas
  ops.applyArea(b, G, land, { action: 'land', crest: 1 });                                  // +5 m
  const s = ops.diffSummary(b, b0, G);
  assert.equal(s.cells, 70);
  assert.ok(Math.abs(s.dredged - 50 * 2 * area) < 1e-6 * s.dredged);
  assert.ok(Math.abs(s.filled - 20 * 5 * area) < 1e-6 * s.filled);
  assert.equal(s.toLand, 20); assert.equal(s.toWater, 0);
  assert.equal(s.maxCut, 2); assert.equal(s.maxFill, 5);
  assert.equal(ops.maxAbsDiff(b, b0), 5);
});

test('perfil transversal: distancias en metros, actual frente a original, y CSV', () => {
  const b0 = flat(G, -4), b = b0.slice();
  ops.applyPolyline(b, G, [{ x: 60.5, y: 0 }, { x: 60.5, y: G.ny }], { mode: 'channel', widthM: 50, depth: 9 });
  const bbox = { west: 3.25, east: 3.30, south: 39.40, north: 39.43 };
  const p = ops.sampleProfile(b, b0, G, [{ x: 40.5, y: 30.5 }, { x: 80.5, y: 30.5 }], { bbox });
  assert.ok(Math.abs(p.length - 40 * G.dx) < 1e-9);
  assert.equal(p.s[0], 0); assert.ok(Math.abs(p.s[p.n - 1] - p.length) < 1e-9);
  assert.ok(Math.abs((p.s[1] - p.s[0]) - G.dx / 2) < 0.2, 'paso ≈ media celda');
  const mid = Math.floor(p.n / 2);
  assert.equal(p.z[mid], -9); assert.equal(p.z0[mid], -4); assert.equal(p.z[0], -4);
  let wide = 0; for (let q = 1; q < p.n; q++) if (p.z[q] === -9) wide += p.s[q] - p.s[q - 1];
  assert.ok(Math.abs(wide - 50) <= G.dx, `anchura del canal en el corte: ${wide.toFixed(1)} m`);
  assert.ok(p.lon[0] > 3.25 && p.lon[p.n - 1] < 3.30 && Math.abs(p.lat[0] - p.lat[p.n - 1]) < 1e-12);
  // oblicuo: la longitud usa dx y dy
  const q = ops.sampleProfile(b, null, G, [{ x: 0, y: 0 }, { x: 30, y: 40 }]);
  assert.ok(Math.abs(q.length - Math.hypot(30 * G.dx, 40 * G.dy)) < 1e-9); assert.equal(q.z0, null);
  const csv = ops.profileCsv(p, { name: 'prueba', grid: G }).trim().split('\n');
  const head = csv.findIndex(l => l.startsWith('distance_m'));
  assert.equal(csv[head], 'distance_m,lon,lat,z_current_m,z_original_m,change_m');
  assert.equal(csv.length - head - 1, p.n);
  assert.match(csv[head + 1 + mid], /,-9\.000,-4\.000,-5\.000$/);
  assert.equal(ops.sampleProfile(b, b0, G, [{ x: 1, y: 1 }]).n, 0);
});

test('isóbatas: niveles y segmentos sobre un fondo en rampa', () => {
  assert.deepEqual(ops.isobathLevels(11, 5), [-5, -10]);
  assert.equal(ops.isobathLevels(1000, 1).length <= 60, true);
  const g = { nx: 30, ny: 10 };
  const b = new Float32Array(g.nx * g.ny);
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) b[j * g.nx + i] = -i;       // 1 m por celda
  const [c] = ops.contourSegments(b, g.nx, g.ny, [-12.25]);
  assert.equal(c.segs.length / 4, g.ny - 1);
  for (let q = 0; q < c.segs.length; q += 2) if (q % 2 === 0) assert.ok(Math.abs(c.segs[q] - 12.75) < 1e-5, String(c.segs[q]));
});

test('capa de diferencias: transparente sin cambio y centrada en cero', () => {
  const b0 = new Float32Array([-5, -5, -5, -5]), b = new Float32Array([-5, -7, -3, -6]);
  const lut = new Uint8Array(768); for (let q = 0; q < 256; q++) lut[q * 3] = q;
  const px = new Uint8ClampedArray(16);
  ops.paintDiff(px, b, b0, 2, lut);
  assert.equal(px[3], 0);                           // sin cambio
  assert.deepEqual([px[4], px[7]], [0, 255]);       // −2 m: extremo «más hondo»
  assert.deepEqual([px[8], px[11]], [255, 255]);    // +2 m: extremo «relleno»
  assert.equal(px[12], 64);                         // −1 m: a medio camino del brazo negativo
});

// ── caso real ───────────────────────────────────────────────────────────────────────
test('Portocolom: prolongar un dique y dragar un canal, deshacer todo → idéntica a la original', () => {
  const sc = JSON.parse(readExample('scenario_Portocolom_Original.bayscenario.json'));
  const g = sc.grid, b = Float32Array.from(sc.bathymetry), b0 = b.slice();
  const h = new BathyHistory();
  h.attach(b, g.nx);
  const a = ops.applyPolyline(b, g, [{ x: 150, y: 200 }, { x: 190, y: 215 }], { mode: 'dike', widthM: 25, crest: 2 });
  h.commit(b, 'line');
  const c = ops.applyPolyline(b, g, [{ x: 120, y: 120 }, { x: 200, y: 180 }, { x: 260, y: 240 }], { mode: 'channel', widthM: 40, depth: 8, slope: 3 });
  h.commit(b, 'line');
  ops.minWaterDepth(b, 0.5); h.commit(b, 'minDepth');
  const s = ops.diffSummary(b, b0, g);
  assert.ok(a + c > 0 && s.cells > 0 && s.dredged + s.filled > 0);
  while (h.canUndo) h.undo(b);
  assert.ok(sameBits(b, b0));
  assert.equal(ops.diffSummary(b, b0, g).cells, 0);
});
