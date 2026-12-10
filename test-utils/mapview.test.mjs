// Vista del mapa (zoom/desplazamiento) y aviso de limitadores: lógica pura.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mod } from './helpers.mjs';

const V = await mod('src/utils/mapView.js');
const L = await mod('src/utils/limiterChip.js');
const W = 940, H = 724, NX = 400, NY = 280;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

test('vista identidad: el dominio ocupa el mapa y las conversiones son inversas', () => {
  const g = V.viewGeom(V.IDENT, W, H, NX, NY);
  assert.deepEqual([g.ox, g.oy], [0, 0]);
  near(g.cellW, W / NX); near(g.cellH, H / NY);
  const c = V.screenToCell(g, 470, 362);
  assert.deepEqual([c.i, c.j], [200, 140]);
  const s = V.cellToScreen(g, 200.5, 140.5);
  const back = V.screenToCell(g, s.x, s.y);
  near(back.fx, 200.5, 1e-9); near(back.fy, 140.5, 1e-9);
});

test('clampView: z entre 1 y el máximo, y el dominio siempre cubre el mapa', () => {
  assert.deepEqual(V.clampView({ z: 0.2, cx: 0.9, cy: 0.1 }, 10), { z: 1, cx: 0.5, cy: 0.5 });
  const v = V.clampView({ z: 4, cx: 0.01, cy: 0.99 }, 10);
  assert.deepEqual(v, { z: 4, cx: 0.125, cy: 0.875 });
  const g = V.viewGeom(v, W, H, NX, NY);
  near(g.ox, 0); near(g.oy + NY * g.cellH, H);
  assert.equal(V.clampView({ z: 50, cx: 0.5, cy: 0.5 }, 12).z, 12);
  assert.deepEqual(V.clampView({ z: NaN }, 5), { z: 1, cx: 0.5, cy: 0.5 });
  near(V.maxZoom(W, H, NX, NY), 28 / Math.min(W / NX, H / NY));
  assert.equal(V.maxZoom(4000, 4000, 100, 100), 1);
});

test('zoom alrededor del cursor: la celda bajo el cursor no se mueve', () => {
  const zMax = V.maxZoom(W, H, NX, NY);
  let v = V.IDENT;
  const px = 300, py = 480;
  const before = V.screenToCell(V.viewGeom(v, W, H, NX, NY), px, py);
  for (const f of [1.7, 1.7, 0.8, 2.2]) {
    v = V.zoomAbout(v, f, px, py, W, H, zMax);
    const c = V.screenToCell(V.viewGeom(v, W, H, NX, NY), px, py);
    near(c.fx, before.fx, 1e-6); near(c.fy, before.fy, 1e-6);
  }
  near(v.z, 1.7 * 1.7 * 0.8 * 2.2, 1e-9);
  // junto a una esquina el anclaje cede para no enseñar nada de fuera del dominio
  const corner = V.zoomAbout(V.zoomAbout(V.IDENT, 4, 0, 0, W, H, zMax), 0.5, W, H, W, H, zMax);
  const g = V.viewGeom(corner, W, H, NX, NY);
  assert.ok(g.ox <= 1e-9 && g.oy <= 1e-9 && g.ox + NX * g.cellW >= W - 1e-9 && g.oy + NY * g.cellH >= H - 1e-9);
  assert.deepEqual(V.zoomAbout(V.IDENT, 0.5, 10, 10, W, H, zMax), V.IDENT);
});

test('clic con zoom ×4 y desplazamiento → la celda (i, j) correcta, con dx ≠ dy en pantalla', () => {
  const zMax = V.maxZoom(W, H, NX, NY);
  let v = V.zoomAbout(V.IDENT, 4, 330, 478, W, H, zMax);
  v = V.panBy(v, -137, 61, W, H, zMax);
  const g = V.viewGeom(v, W, H, NX, NY);
  for (const [i, j] of [[143, 190], [160, 171], [120, 200]]) {
    const s = V.cellToScreen(g, i + 0.5, j + 0.5);
    assert.ok(s.x > 0 && s.x < W && s.y > 0 && s.y < H, `la celda ${i},${j} está a la vista`);
    for (const [ex, ey] of [[0, 0], [0.49 * g.cellW, -0.49 * g.cellH], [-0.49 * g.cellW, 0.49 * g.cellH]]) {
      const c = V.screenToCell(g, s.x + ex, s.y + ey);
      assert.deepEqual([c.i, c.j], [i, j]);
    }
  }
  near(g.cellW, 4 * W / NX); near(g.cellH, 4 * H / NY);
});

test('arrastre y pellizco', () => {
  const zMax = 20;
  const v0 = V.zoomAbout(V.IDENT, 5, W / 2, H / 2, W, H, zMax);
  const a = V.screenToCell(V.viewGeom(v0, W, H, NX, NY), 400, 300);
  const v1 = V.panBy(v0, 55, -30, W, H, zMax);
  const b = V.screenToCell(V.viewGeom(v1, W, H, NX, NY), 455, 270);        // el contenido sigue al puntero
  near(a.fx, b.fx, 1e-6); near(a.fy, b.fy, 1e-6);
  assert.deepEqual(V.panBy(V.IDENT, 500, 500, W, H, zMax), V.IDENT, 'sin zoom no hay hacia dónde mover');
  const v2 = V.pinchBy(v0, 1.5, 500, 350, 20, 10, W, H, zMax);
  near(v2.z, 7.5);
  const c = V.screenToCell(V.viewGeom(v2, W, H, NX, NY), 520, 360);
  const d = V.screenToCell(V.viewGeom(v0, W, H, NX, NY), 500, 350);
  near(c.fx, d.fx, 1e-6); near(c.fy, d.fy, 1e-6);
});

test('centrar en una sonda: solo si está fuera de la zona central', () => {
  const v = V.clampView({ z: 4, cx: 0.4, cy: 0.6 }, 20);
  assert.equal(V.centreOn(v, 162, 170, NX, NY, 20), v, 'ya está a la vista: no se mueve');
  const c = V.centreOn(v, 300, 60, NX, NY, 20);
  near(c.cx, 300.5 / NX); near(c.cy, 60.5 / NY); assert.equal(c.z, 4);
  const edge = V.centreOn(v, 0, 0, NX, NY, 20);
  assert.deepEqual([edge.cx, edge.cy], [0.125, 0.125]);                    // recortado al borde
  assert.equal(V.centreOn(V.IDENT, 0, 0, NX, NY, 20), V.IDENT);
});

test('parte visible del dominio, escala gráfica y tramo visible de un borde', () => {
  const v = V.clampView({ z: 4, cx: 0.5, cy: 0.5 }, 20), g = V.viewGeom(v, W, H, NX, NY);
  const r = V.visibleCells(g);
  near(r.x, 150); near(r.y, 105); near(r.w, 100); near(r.h, 70);
  assert.deepEqual(V.visibleCells(V.viewGeom(V.IDENT, W, H, NX, NY)), { x: 0, y: 0, w: NX, h: NY });
  assert.equal(V.niceScaleLength(4257), 1000);
  assert.equal(V.niceScaleLength(4257 / 4), 200);
  assert.equal(V.niceScaleLength(4257 / 12), 50);
  assert.deepEqual(V.visibleSpan(-300, 1200, 940), [0, 940]);
  assert.deepEqual(V.visibleSpan(100, 500, 940), [100, 500]);
  assert.equal(V.visibleSpan(-500, -10, 940), null);
});

test('aviso de limitadores: no parpadea, se apaga solo y el valor va suavizado', () => {
  let s = L.initialLimiter(), t = 0;
  assert.equal(L.stepLimiter(s, 0, 20, t), s, 'sin actividad no cambia nada');
  s = L.stepLimiter(s, 12, 20, t);
  assert.deepEqual([s.shown, s.value, s.heavy], [true, 12, false]);
  // muestras alternas 0 / 12 cada 50 ms durante 3 s: siempre visible y el texto cambia como mucho 1 vez/s
  let changes = 0, prev = s.value;
  for (let q = 1; q <= 60; q++) {
    t += 50; s = L.stepLimiter(s, q % 2 ? 0 : 12, 20, t);
    assert.equal(s.shown, true);
    if (s.value !== prev) { changes++; prev = s.value; }
  }
  assert.ok(changes <= 3, `${changes} cambios de texto en 3 s`);
  assert.ok(s.value >= 4 && s.value <= 9, `media ≈ 6: ${s.value}`);
  // dejan de actuar: aguanta HOLD_MS y se apaga
  const tOff = t;
  for (let q = 0; q < 200 && s.shown; q++) { t += 100; s = L.stepLimiter(s, 0, 20, t); }
  assert.equal(s.shown, false);
  assert.ok(t - tOff >= L.HOLD_MS - 100 && t - tOff <= L.HOLD_MS + 200, `apagado a los ${t - tOff} ms`);
  // sin muestras nuevas (pausa) el reloj externo decide: stepLimiter(null) solo envejece
  s = L.stepLimiter(L.initialLimiter(), 500, 20, 0);
  assert.equal(s.heavy, true); assert.equal(s.value, 500);
  for (let q = 1; q <= 40; q++) s = L.stepLimiter(s, 15, 20, q * 300);     // baja a 15: > umbral/2 → sigue destacado
  assert.equal(s.heavy, true);
  for (let q = 41; q <= 80; q++) s = L.stepLimiter(s, 4, 20, q * 300);
  assert.equal(s.heavy, false);
  assert.equal(s.value, 4);
});
