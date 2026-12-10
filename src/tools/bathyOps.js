// Operaciones PURAS sobre la batimetría (sin DOM ni React: se prueban con node:test en
// test-utils/bathytools.test.mjs). Las herramientas de tools/bathyTools.js solo traducen
// gestos a llamadas a estas funciones.
//
// CONVENIOS
//   bathy   Float32Array(nx·ny), k = j·nx + i, fila 0 = norte; z < 0 = agua, z ≥ 0 = tierra.
//   grid    { nx, ny, dx, dy } con dx ≠ dy en general: TODA distancia se mide en metros,
//           nunca en celdas. El centro de la celda (i, j) está en ((i+0,5)·dx, (j+0,5)·dy).
//   puntos  { x, y } en coordenadas de celda fraccionarias (x ∈ [0, nx], y ∈ [0, ny]).
//   «profundidad» en la interfaz es positiva hacia abajo; aquí solo depthToZ() la convierte.
//   selección  { mask: Uint8Array(nx·ny), count, i0, j0, i1, j1 } (recuadro inclusivo).
//   Con el dominio girado (utils/geo.js) «fila 0 = norte» pasa a ser «fila 0 = arriba»: nada
//   de este módulo depende de la orientación, salvo las coordenadas del perfil, que salen
//   de geo.gridToLonLat.
import { gridToLonLat } from '../utils/geo.js';

export const depthToZ = depth => -depth;
export const zToDepth = z => -z;

const clampInt = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const passes = (z, only) => only === 'water' ? z < 0 : only === 'land' ? !(z < 0) : true;

// ── Pinceles ────────────────────────────────────────────────────────────────────────
// Recorre las celdas cuyo centro está a ≤ rM metros del centro de la celda (ci, cj).
// Un círculo en metros es una elipse en celdas si dx ≠ dy. fn(k, d) con d en metros.
export function forDisc(grid, ci, cj, rM, fn) {
  const { nx, ny, dx, dy } = grid;
  const ri = Math.floor(rM / dx), rj = Math.floor(rM / dy);
  const r2 = rM * rM;
  for (let j = Math.max(0, cj - rj); j <= Math.min(ny - 1, cj + rj); j++) {
    const yy = (j - cj) * dy;
    for (let i = Math.max(0, ci - ri); i <= Math.min(nx - 1, ci + ri); i++) {
      const xx = (i - ci) * dx;
      const d2 = xx * xx + yy * yy;
      if (d2 <= r2) fn(j * nx + i, Math.sqrt(d2));
    }
  }
}

// nº de celdas que cubre un pincel de radio rM (para rotular «≈ n celdas»)
export function discCellCount(grid, rM) {
  let n = 0;
  forDisc({ ...grid, nx: 1e6, ny: 1e6 }, 5e5, 5e5, rM, () => { n++; });
  return n;
}

// Dragar/rellenar: suma value·(1 − d/r); la celda central recibe el valor entero.
export function stampAdd(bathy, grid, ci, cj, rM, value) {
  forDisc(grid, ci, cj, rM, (k, d) => { bathy[k] += value * (rM > 0 ? 1 - d / rM : 1); });
}

// Nivelar: acerca a z con caída radial (cada pasada recorre `rate` del camino en el centro).
export function stampFlatten(bathy, grid, ci, cj, rM, z, rate = 0.4) {
  forDisc(grid, ci, cj, rM, (k, d) => { bathy[k] += (z - bathy[k]) * rate * (rM > 0 ? 1 - d / rM : 1); });
}

// Pintar HACIA un valor exacto sin que las pasadas se acumulen: `wmap` guarda el mayor
// peso que ha recibido cada celda en este gesto y `before` los valores de antes del
// gesto, de modo que z = before + (objetivo − before)·peso. Borde duro: peso 1 en todo el
// disco. Borde difuminado: coseno alzado (1 en el centro, 0 en el borde).
// targetOf(k) → z objetivo (constante para «fijar», original[k] para «restaurar»).
export function stampToward(bathy, before, wmap, grid, ci, cj, rM, hard, targetOf, only = 'all') {
  forDisc(grid, ci, cj, rM, (k, d) => {
    if (!passes(before[k], only)) return;
    const w = hard || !(rM > 0) ? 1 : 0.5 * (1 + Math.cos(Math.PI * Math.min(1, d / rM)));
    if (w <= wmap[k]) return;
    wmap[k] = w;
    bathy[k] = w >= 1 ? targetOf(k) : before[k] + (targetOf(k) - before[k]) * w;
  });
}

// ── Suavizado ───────────────────────────────────────────────────────────────────────
// Difusión en FORMA DE FLUJO: cada par de vecinas intercambia q = κ·(z_b − z_a) con el
// mismo κ en los dos sentidos, así que la suma (y la media) se conserva exactamente, cosa
// que un gaussiano normalizado no hace junto a una máscara. κ_x ∝ 1/dx² y κ_y ∝ 1/dy²:
// el suavizado es isótropo EN METROS aunque las celdas no sean cuadradas.
// `weight(k)` ∈ [0, 1] limita la zona (0 = no participa); el par usa el menor de los dos.
function diffuseBox(bathy, grid, i0, j0, i1, j1, ax, ay, weight) {
  const { nx } = grid;
  const w = i1 - i0 + 1, h = j1 - j0 + 1;
  const src = new Float32Array(w * h), wt = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = (j + j0) * nx + i + i0;
    src[j * w + i] = bathy[k]; wt[j * w + i] = weight(k, bathy[k]);
  }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const q = j * w + i, wq = wt[q];
    if (!(wq > 0)) continue;
    const z = src[q];
    let acc = 0;
    if (i > 0)     { const m = Math.min(wq, wt[q - 1]); if (m > 0) acc += ax * m * (src[q - 1] - z); }
    if (i < w - 1) { const m = Math.min(wq, wt[q + 1]); if (m > 0) acc += ax * m * (src[q + 1] - z); }
    if (j > 0)     { const m = Math.min(wq, wt[q - w]); if (m > 0) acc += ay * m * (src[q - w] - z); }
    if (j < h - 1) { const m = Math.min(wq, wt[q + w]); if (m > 0) acc += ay * m * (src[q + w] - z); }
    if (acc !== 0) bathy[(j + j0) * nx + i + i0] = z + acc;
  }
}

// Coeficientes por pasada para una fracción `amount` ∈ (0, 1] del máximo estable.
function diffusionCoeffs(grid, amount) {
  const ix = 1 / (grid.dx * grid.dx), iy = 1 / (grid.dy * grid.dy);
  const base = 0.4 * Math.min(1, Math.max(0, amount)) / (ix + iy);     // 2(ax+ay) ≤ 0,8
  return { ax: base * ix, ay: base * iy };
}

// Pincel de suavizar: una pasada de difusión dentro del disco, con caída radial.
// keepCoast → solo intercambian agua con agua: la línea de costa no se mueve.
export function stampSmooth(bathy, grid, ci, cj, rM, amount = 1, keepCoast = true) {
  const { nx, ny, dx, dy } = grid;
  const ri = Math.floor(rM / dx) + 1, rj = Math.floor(rM / dy) + 1;
  const i0 = Math.max(0, ci - ri), i1 = Math.min(nx - 1, ci + ri), j0 = Math.max(0, cj - rj), j1 = Math.min(ny - 1, cj + rj);
  const { ax, ay } = diffusionCoeffs(grid, amount);
  diffuseBox(bathy, grid, i0, j0, i1, j1, ax, ay, (k, z) => {
    if (keepCoast && !(z < 0)) return 0;
    const xx = (k % nx - ci) * dx, yy = (Math.floor(k / nx) - cj) * dy;
    const d = Math.hypot(xx, yy);
    return d >= rM ? 0 : 1 - d / rM;
  });
}

// Suavizado global equivalente a un gaussiano de desviación sigmaM (metros):
// n pasadas con σ² = 2·n·κ·Δ². `sel` (opcional) lo limita a una selección.
export function smoothGlobal(bathy, grid, sigmaM, { keepCoast = true, sel = null } = {}) {
  if (!(sigmaM > 0)) return 0;
  const { nx, ny, dx, dy } = grid;
  const need = sigmaM * sigmaM * (1 / (dx * dx) + 1 / (dy * dy)) / 0.8;
  const n = Math.max(1, Math.min(400, Math.ceil(need)));
  const ax = sigmaM * sigmaM / (2 * n * dx * dx), ay = sigmaM * sigmaM / (2 * n * dy * dy);
  const i0 = sel ? sel.i0 : 0, j0 = sel ? sel.j0 : 0, i1 = sel ? sel.i1 : nx - 1, j1 = sel ? sel.j1 : ny - 1;
  const mask = sel?.mask;
  for (let q = 0; q < n; q++)
    diffuseBox(bathy, grid, i0, j0, i1, j1, ax, ay, (k, z) => ((keepCoast && !(z < 0)) || (mask && !mask[k]) ? 0 : 1));
  return n;
}

// ── Línea con anchura (dique / canal) ───────────────────────────────────────────────
// Celdas que atraviesa la polilínea (recorrido de Amanatides–Woo): conjunto 4-conexo. Es
// lo que garantiza que un dique más estrecho que una celda no tenga huecos y que un canal
// estrecho comunique sus extremos (el solver es de malla C: el agua solo cruza CARAS, dos
// celdas que se tocan en diagonal no se comunican).
export function supercover(grid, pts) {
  const { nx, ny } = grid;
  const out = [];
  const seen = new Set();
  const push = (i, j) => {
    if (i < 0 || j < 0 || i >= nx || j >= ny) return;
    const k = j * nx + i;
    if (!seen.has(k)) { seen.add(k); out.push(k); }
  };
  if (pts.length === 1) push(Math.floor(pts[0].x), Math.floor(pts[0].y));
  for (let s = 0; s + 1 < pts.length; s++) {
    const a = pts[s], b = pts[s + 1];
    let i = Math.floor(a.x), j = Math.floor(a.y);
    const iEnd = Math.floor(b.x), jEnd = Math.floor(b.y);
    const ddx = b.x - a.x, ddy = b.y - a.y;
    const si = ddx > 0 ? 1 : -1, sj = ddy > 0 ? 1 : -1;
    const tdx = ddx !== 0 ? Math.abs(1 / ddx) : Infinity, tdy = ddy !== 0 ? Math.abs(1 / ddy) : Infinity;
    let tx = ddx !== 0 ? ((ddx > 0 ? i + 1 - a.x : a.x - i) * tdx) : Infinity;
    let ty = ddy !== 0 ? ((ddy > 0 ? j + 1 - a.y : a.y - j) * tdy) : Infinity;
    push(i, j);
    let guard = Math.abs(iEnd - i) + Math.abs(jEnd - j) + 4;
    while ((i !== iEnd || j !== jEnd) && guard-- > 0) {
      if (tx < ty) { i += si; tx += tdx; } else { j += sj; ty += tdy; }
      push(i, j);
    }
  }
  return out;
}

// Distancia (m) del centro de cada celda a la polilínea, hasta maxM. Devuelve el
// recuadro de celdas { i0, j0, w, h } y dist: Float32Array(w·h) (Infinity = más lejos).
export function polylineDistance(grid, pts, maxM) {
  const { nx, ny, dx, dy } = grid;
  if (!pts.length) return { i0: 0, j0: 0, w: 0, h: 0, dist: new Float32Array(0) };
  let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity;
  for (const p of pts) { xa = Math.min(xa, p.x); xb = Math.max(xb, p.x); ya = Math.min(ya, p.y); yb = Math.max(yb, p.y); }
  const mi = maxM / dx + 1, mj = maxM / dy + 1;
  const i0 = clampInt(Math.floor(xa - mi), 0, nx - 1), i1 = clampInt(Math.ceil(xb + mi), 0, nx - 1);
  const j0 = clampInt(Math.floor(ya - mj), 0, ny - 1), j1 = clampInt(Math.ceil(yb + mj), 0, ny - 1);
  const w = i1 - i0 + 1, h = j1 - j0 + 1;
  const dist = new Float32Array(w * h).fill(Infinity);
  const segs = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((b, q) => [pts[q], b]);
  for (const [a, b] of segs) {
    const ax = a.x * dx, ay = a.y * dy, bx = b.x * dx, by = b.y * dy;
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
    const si0 = clampInt(Math.floor(Math.min(a.x, b.x) - mi), i0, i1), si1 = clampInt(Math.ceil(Math.max(a.x, b.x) + mi), i0, i1);
    const sj0 = clampInt(Math.floor(Math.min(a.y, b.y) - mj), j0, j1), sj1 = clampInt(Math.ceil(Math.max(a.y, b.y) + mj), j0, j1);
    for (let j = sj0; j <= sj1; j++) {
      const py = (j + 0.5) * dy;
      for (let i = si0; i <= si1; i++) {
        const px = (i + 0.5) * dx;
        let t = L2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(px - ax - t * vx, py - ay - t * vy);
        const q = (j - j0) * w + (i - i0);
        if (d <= maxM && d < dist[q]) dist[q] = d;
      }
    }
  }
  return { i0, j0, w, h, dist };
}

export function polylineLength(grid, pts) {
  let L = 0;
  for (let q = 1; q < pts.length; q++) L += Math.hypot((pts[q].x - pts[q - 1].x) * grid.dx, (pts[q].y - pts[q - 1].y) * grid.dy);
  return L;
}

// Dique (mode 'dike'): las celdas a ≤ widthM/2 del eje suben a la cota `crest` (m sobre el
// nivel medio; las que ya están más altas no se tocan). Canal (mode 'channel'): bajan a
// `depth` m de profundidad (las que ya son más hondas no se tocan). `slope` = talud H:V
// (metros en horizontal por metro en vertical; 0 = paredes verticales): fuera de la
// anchura el perfil sube (canal) o baja (dique) con esa pendiente hasta encontrar el fondo.
// `only`: 'all' | 'water' | 'land' según el estado de la celda ANTES de la operación.
// Devuelve el nº de celdas cambiadas.
export function applyPolyline(bathy, grid, pts, { mode = 'dike', widthM = 0, crest = 2, depth = 5, slope = 0, only = 'all' } = {}) {
  if (!pts.length) return 0;
  const { nx } = grid;
  const half = Math.max(0, widthM / 2);
  const dike = mode === 'dike';
  const zCore = dike ? crest : depthToZ(depth);
  let reach = 0;
  if (slope > 0) {
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < bathy.length; k++) { const z = bathy[k]; if (z < lo) lo = z; if (z > hi) hi = z; }
    reach = Math.max(0, slope * (dike ? zCore - lo : hi - zCore));
  }
  const f = polylineDistance(grid, pts, half + reach);
  for (const k of supercover(grid, pts)) {
    const i = k % nx - f.i0, j = Math.floor(k / nx) - f.j0;
    if (i >= 0 && j >= 0 && i < f.w && j < f.h) f.dist[j * f.w + i] = 0;
  }
  let changed = 0;
  for (let j = 0; j < f.h; j++) for (let i = 0; i < f.w; i++) {
    const d = f.dist[j * f.w + i];
    if (d === Infinity) continue;
    const k = (j + f.j0) * nx + i + f.i0, z = bathy[k];
    if (!passes(z, only)) continue;
    const zt = d <= half ? zCore : dike ? zCore - (d - half) / slope : zCore + (d - half) / slope;
    if (dike ? z < zt : z > zt) { bathy[k] = zt; changed++; }
  }
  return changed;
}

// ── Polígono, rectángulo e inundación ───────────────────────────────────────────────
const emptySel = grid => ({ mask: new Uint8Array(grid.nx * grid.ny), count: 0, i0: 0, j0: 0, i1: -1, j1: -1 });

// Celdas cuyo CENTRO cae dentro del polígono (regla par-impar, por líneas de barrido).
export function polygonSelect(grid, pts) {
  const { nx, ny } = grid;
  const sel = emptySel(grid);
  if (pts.length < 3) return sel;
  let ya = Infinity, yb = -Infinity;
  for (const p of pts) { ya = Math.min(ya, p.y); yb = Math.max(yb, p.y); }
  let i0 = nx, i1 = -1, j0 = ny, j1 = -1;
  for (let j = Math.max(0, Math.floor(ya - 0.5)); j <= Math.min(ny - 1, Math.ceil(yb)); j++) {
    const y = j + 0.5, xs = [];
    for (let q = 0; q < pts.length; q++) {
      const a = pts[q], b = pts[(q + 1) % pts.length];
      if ((a.y <= y) !== (b.y <= y)) xs.push(a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let q = 0; q + 1 < xs.length; q += 2) {
      const ia = Math.max(0, Math.ceil(xs[q] - 0.5)), ib = Math.min(nx - 1, Math.ceil(xs[q + 1] - 0.5) - 1);
      for (let i = ia; i <= ib; i++) { sel.mask[j * nx + i] = 1; sel.count++; }
      if (ib >= ia) { if (ia < i0) i0 = ia; if (ib > i1) i1 = ib; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    }
  }
  if (sel.count) Object.assign(sel, { i0, j0, i1, j1 });
  return sel;
}

export const rectPoints = (a, b) => [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }];

export function polygonArea(grid, pts) {
  let s = 0;
  for (let q = 0; q < pts.length; q++) { const a = pts[q], b = pts[(q + 1) % pts.length]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2 * grid.dx * grid.dy;
}

// «Varita»: cuenca de agua conectada por CARAS con la celda (i, j) y con profundidad
// menor que maxDepth (m). Una dársena somera se selecciona entera sin salir al mar hondo.
export function floodSelect(bathy, grid, i, j, maxDepth) {
  const { nx, ny } = grid;
  const sel = emptySel(grid);
  const ok = k => { const z = bathy[k]; return z < 0 && -z < maxDepth; };
  if (i < 0 || j < 0 || i >= nx || j >= ny || !ok(j * nx + i)) return sel;
  const stack = new Int32Array(nx * ny);
  let sp = 0;
  stack[sp++] = j * nx + i; sel.mask[j * nx + i] = 1;
  let i0 = i, i1 = i, j0 = j, j1 = j;
  while (sp > 0) {
    const k = stack[--sp], ci = k % nx, cj = (k - ci) / nx;
    sel.count++;
    if (ci < i0) i0 = ci; if (ci > i1) i1 = ci; if (cj < j0) j0 = cj; if (cj > j1) j1 = cj;
    if (ci > 0      && !sel.mask[k - 1]  && ok(k - 1))  { sel.mask[k - 1] = 1;  stack[sp++] = k - 1; }
    if (ci < nx - 1 && !sel.mask[k + 1]  && ok(k + 1))  { sel.mask[k + 1] = 1;  stack[sp++] = k + 1; }
    if (cj > 0      && !sel.mask[k - nx] && ok(k - nx)) { sel.mask[k - nx] = 1; stack[sp++] = k - nx; }
    if (cj < ny - 1 && !sel.mask[k + nx] && ok(k + nx)) { sel.mask[k + nx] = 1; stack[sp++] = k + nx; }
  }
  return Object.assign(sel, { i0, j0, i1, j1 });
}

// Aplica una acción a una selección. Devuelve el nº de celdas cambiadas.
//   'land'     tierra a la cota `crest` (la que ya está más alta no se rebaja)
//   'dredge'   dragar hasta `target` m (las más hondas no se tocan)
//   'set'      profundidad exacta `target` m (sube o baja)
//   'add'      suma `delta` m a la cota del fondo (+ sube el fondo, − lo baja)
//   'restore'  vuelve a la original
//   'smooth'   suaviza dentro de la selección (sigma en m)
export function applyArea(bathy, grid, sel, { action = 'dredge', crest = 2, target = 5, delta = -1, only = 'all', original = null, sigma = 0, keepCoast = true } = {}) {
  if (!sel || !sel.count) return 0;
  const { nx } = grid;
  if (action === 'smooth') {
    const before = bathy.slice();
    let s = sel;
    if (only !== 'all') { s = { ...sel, mask: sel.mask.slice() }; for (let k = 0; k < bathy.length; k++) if (s.mask[k] && !passes(bathy[k], only)) s.mask[k] = 0; }
    smoothGlobal(bathy, grid, sigma, { keepCoast, sel: s });
    let n = 0;
    for (let k = 0; k < bathy.length; k++) if (bathy[k] !== before[k]) n++;
    return n;
  }
  const zt = depthToZ(target);
  let changed = 0;
  for (let j = sel.j0; j <= sel.j1; j++) for (let i = sel.i0; i <= sel.i1; i++) {
    const k = j * nx + i;
    if (!sel.mask[k]) continue;
    const z = bathy[k];
    if (!passes(z, only)) continue;
    let nz = z;
    if (action === 'land') nz = Math.max(z, crest);
    else if (action === 'dredge') nz = Math.min(z, zt);
    else if (action === 'set') nz = zt;
    else if (action === 'add') nz = z + delta;
    else if (action === 'restore' && original) nz = original[k];
    if (nz !== z) { bathy[k] = nz; changed++; }
  }
  return changed;
}

// ── Operaciones globales ────────────────────────────────────────────────────────────
// Profundidad mínima: el agua con menos de hmin metros pasa a tener hmin (las celdas de
// centímetros frenan el paso de tiempo y disparan los limitadores mojado/seco).
export function minWaterDepth(bathy, hmin) {
  let n = 0;
  const zt = depthToZ(hmin);
  for (let k = 0; k < bathy.length; k++) { const z = bathy[k]; if (z < 0 && z > zt) { bathy[k] = zt; n++; } }
  return n;
}

// Escala las profundidades del agua por un factor (la tierra no cambia).
export function scaleDepths(bathy, factor) {
  let n = 0;
  if (!(factor > 0) || factor === 1) return 0;
  for (let k = 0; k < bathy.length; k++) if (bathy[k] < 0) { bathy[k] *= factor; n++; }
  return n;
}

// Subida (rise > 0) o bajada del nivel medio del mar: TODO el relieve baja `rise` metros
// respecto al nuevo cero, así que la tierra baja se inunda (y con rise < 0 el agua somera emerge).
export function shiftSeaLevel(bathy, rise) {
  let flooded = 0, dried = 0;
  if (!rise) return { flooded, dried };
  for (let k = 0; k < bathy.length; k++) {
    const z = bathy[k], nz = z - rise;
    if (!(z < 0) && nz < 0) flooded++; else if (z < 0 && !(nz < 0)) dried++;
    bathy[k] = nz;
  }
  return { flooded, dried };
}

// Pendiente máxima entre celdas de agua vecinas (maxSlope = Δz/distancia, adimensional).
// Proyección alternada: cada par que se pasa reparte el exceso a partes iguales, así que
// la media se conserva; la costa (pares agua–tierra) no se toca.
export function maxWaterSlope(bathy, grid) {
  const { nx, ny, dx, dy } = grid;
  let m = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, z = bathy[k];
    if (!(z < 0)) continue;
    if (i + 1 < nx && bathy[k + 1] < 0)  m = Math.max(m, Math.abs(bathy[k + 1] - z) / dx);
    if (j + 1 < ny && bathy[k + nx] < 0) m = Math.max(m, Math.abs(bathy[k + nx] - z) / dy);
  }
  return m;
}

export function limitSlope(bathy, grid, maxSlope, { maxSweeps = 400, tol = 0.01 } = {}) {
  const { nx, ny, dx, dy } = grid;
  if (!(maxSlope > 0)) return { sweeps: 0, changed: 0 };
  const before = bathy.slice();
  const lx = maxSlope * dx, ly = maxSlope * dy;
  let sweeps = 0;
  for (; sweeps < maxSweeps; sweeps++) {
    let worst = 0;
    const fwd = sweeps % 2 === 0;
    for (let jj = 0; jj < ny; jj++) for (let ii = 0; ii < nx; ii++) {
      const i = fwd ? ii : nx - 1 - ii, j = fwd ? jj : ny - 1 - jj, k = j * nx + i;
      if (!(bathy[k] < 0)) continue;
      if (i + 1 < nx && bathy[k + 1] < 0) {
        const d = bathy[k + 1] - bathy[k], ex = Math.abs(d) - lx;
        if (ex > 0) { const h = Math.sign(d) * ex / 2; bathy[k] += h; bathy[k + 1] -= h; if (ex / lx > worst) worst = ex / lx; }
      }
      if (j + 1 < ny && bathy[k + nx] < 0) {
        const d = bathy[k + nx] - bathy[k], ex = Math.abs(d) - ly;
        if (ex > 0) { const h = Math.sign(d) * ex / 2; bathy[k] += h; bathy[k + nx] -= h; if (ex / ly > worst) worst = ex / ly; }
      }
    }
    if (worst <= tol) { sweeps++; break; }
  }
  let changed = 0;
  for (let k = 0; k < bathy.length; k++) {
    if (!(bathy[k] < 0) && before[k] < 0) bathy[k] = before[k];      // el redondeo nunca crea tierra
    if (bathy[k] !== before[k]) changed++;
  }
  return { sweeps, changed };
}

// ── Lectura: perfil, diferencias, isóbatas ──────────────────────────────────────────
// Corte a lo largo de una polilínea. Muestreo por celda más próxima (lo que ve el solver:
// fondo constante en cada celda), cada `step` metros (por defecto media celda).
export function sampleProfile(bathy, original, grid, pts, { step, bbox, rotation = 0 } = {}) {
  const { nx, ny, dx, dy } = grid;
  const L = polylineLength(grid, pts);
  const ds = step > 0 ? step : Math.min(dx, dy) / 2;
  const n = pts.length < 2 || !(L > 0) ? 0 : Math.min(20000, Math.max(2, Math.round(L / ds) + 1));
  const out = { n, length: L, s: new Float64Array(n), z: new Float32Array(n), z0: original ? new Float32Array(n) : null,
                x: new Float32Array(n), y: new Float32Array(n), lon: null, lat: null, vertices: [] };
  if (!n) return out;
  const hasBox = bbox && [bbox.west, bbox.east, bbox.south, bbox.north].every(Number.isFinite);
  if (hasBox) { out.lon = new Float64Array(n); out.lat = new Float64Array(n); }
  const cum = [0];
  for (let q = 1; q < pts.length; q++) cum.push(cum[q - 1] + Math.hypot((pts[q].x - pts[q - 1].x) * dx, (pts[q].y - pts[q - 1].y) * dy));
  out.vertices = cum;
  let seg = 0;
  for (let q = 0; q < n; q++) {
    const s = L * q / (n - 1);
    while (seg < pts.length - 2 && s > cum[seg + 1]) seg++;
    const len = cum[seg + 1] - cum[seg], f = len > 0 ? (s - cum[seg]) / len : 0;
    const x = pts[seg].x + (pts[seg + 1].x - pts[seg].x) * f, y = pts[seg].y + (pts[seg + 1].y - pts[seg].y) * f;
    const k = clampInt(Math.floor(y), 0, ny - 1) * nx + clampInt(Math.floor(x), 0, nx - 1);
    out.s[q] = s; out.x[q] = x; out.y[q] = y; out.z[q] = bathy[k];
    if (out.z0) out.z0[q] = original[k];
    if (hasBox) { const ll = gridToLonLat(x, y, grid, bbox, rotation); out.lon[q] = ll.lon; out.lat[q] = ll.lat; }
  }
  return out;
}

// CSV del perfil. z en metros con el convenio del fichero (negativo = bajo el agua).
export function profileCsv(p, { name = '', grid = null } = {}) {
  const lines = ['# Bay Sandbox — perfil transversal / cross-section'];
  if (name) lines.push(`# dominio/domain: ${name}`);
  if (grid) lines.push(`# rejilla/grid: ${grid.nx} x ${grid.ny}, dx = ${grid.dx.toFixed(3)} m, dy = ${grid.dy.toFixed(3)} m`);
  lines.push('# z en metros, negativo = bajo el nivel medio del mar / z in metres, negative = below mean sea level');
  const cols = ['distance_m'];
  if (p.lon) cols.push('lon', 'lat');
  cols.push('z_current_m');
  if (p.z0) cols.push('z_original_m', 'change_m');
  lines.push(cols.join(','));
  for (let q = 0; q < p.n; q++) {
    const row = [p.s[q].toFixed(2)];
    if (p.lon) row.push(p.lon[q].toFixed(6), p.lat[q].toFixed(6));
    row.push(p.z[q].toFixed(3));
    if (p.z0) row.push(p.z0[q].toFixed(3), (p.z[q] - p.z0[q]).toFixed(3));
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}

const bitsOf = a => new Uint32Array(a.buffer, a.byteOffset, a.length);

// Resumen de cambios respecto a la original: celdas distintas (comparación BIT A BIT),
// volumen dragado y rellenado (m³) y celdas que cambian de tierra a agua o al revés.
export function diffSummary(bathy, original, grid) {
  const out = { cells: 0, dredged: 0, filled: 0, toWater: 0, toLand: 0, maxCut: 0, maxFill: 0 };
  if (!original || original.length !== bathy.length) return out;
  const a = bitsOf(bathy), b = bitsOf(original);
  const area = grid.dx * grid.dy;
  let cut = 0, fill = 0;
  for (let k = 0; k < a.length; k++) {
    if (a[k] === b[k]) continue;
    out.cells++;
    const d = bathy[k] - original[k];
    if (d < 0) { cut -= d; if (-d > out.maxCut) out.maxCut = -d; } else if (d > 0) { fill += d; if (d > out.maxFill) out.maxFill = d; }
    if (original[k] < 0 && !(bathy[k] < 0)) out.toLand++; else if (!(original[k] < 0) && bathy[k] < 0) out.toWater++;
  }
  out.dredged = cut * area; out.filled = fill * area;
  return out;
}

// Mayor |diferencia| con la original (para la escala de la capa de diferencias).
export function maxAbsDiff(bathy, original) {
  let m = 0;
  if (!original || original.length !== bathy.length) return 0;
  for (let k = 0; k < bathy.length; k++) { const d = Math.abs(bathy[k] - original[k]); if (d > m) m = d; }
  return m;
}

// Pinta la capa de diferencias (z − z₀) en un ImageData: divergente y centrada en cero
// (lut de 256 colores; índice 0 = −limit = más hondo que la original, 255 = +limit),
// transparente donde no hay cambio.
export function paintDiff(px, bathy, original, limit, lut) {
  const inv = limit > 0 ? 1 / limit : 0;
  for (let k = 0; k < bathy.length; k++) {
    const d = bathy[k] - original[k], o = k * 4;
    if (!(d !== 0)) { px[o + 3] = 0; continue; }
    const q = clampInt(Math.round((d * inv * 0.5 + 0.5) * 255), 0, 255);
    px[o] = lut[q * 3]; px[o + 1] = lut[q * 3 + 1]; px[o + 2] = lut[q * 3 + 2]; px[o + 3] = 255;
  }
}

// Isóbatas por «marching squares» sobre los centros de celda. Devuelve, por nivel z, los
// segmentos [x1, y1, x2, y2, …] en coordenadas de celda (centro de (i, j) = (i+0,5, j+0,5)).
export function contourSegments(bathy, nx, ny, levels) {
  return levels.map(level => {
    const segs = [];
    const lerp = (za, zb) => (level - za) / (zb - za);
    for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
      const k = j * nx + i;
      const a = bathy[k], b = bathy[k + 1], c = bathy[k + nx + 1], d = bathy[k + nx];
      const code = (a >= level ? 1 : 0) | (b >= level ? 2 : 0) | (c >= level ? 4 : 0) | (d >= level ? 8 : 0);
      if (code === 0 || code === 15 || a !== a || b !== b || c !== c || d !== d) continue;
      const x = i + 0.5, y = j + 0.5;
      const T = () => [x + lerp(a, b), y], R = () => [x + 1, y + lerp(b, c)], B = () => [x + lerp(d, c), y + 1], Lf = () => [x, y + lerp(a, d)];
      const add = (p, q) => segs.push(p[0], p[1], q[0], q[1]);
      switch (code) {
        case 1: case 14: add(Lf(), T()); break;
        case 2: case 13: add(T(), R()); break;
        case 3: case 12: add(Lf(), R()); break;
        case 4: case 11: add(R(), B()); break;
        case 6: case 9:  add(T(), B()); break;
        case 7: case 8:  add(Lf(), B()); break;
        case 5:  add(Lf(), T()); add(R(), B()); break;
        case 10: add(T(), R()); add(Lf(), B()); break;
        default: break;
      }
    }
    return { level, segs: new Float32Array(segs) };
  });
}

// Niveles de isóbata (z negativos) cada `interval` metros hasta la profundidad máxima.
export function isobathLevels(maxDepth, interval, maxLevels = 60) {
  const out = [];
  if (!(interval > 0)) return out;
  let step = interval;
  while (maxDepth / step > maxLevels) step *= 2;
  for (let d = step; d < maxDepth; d += step) out.push(-d);
  return out;
}

// Diferencia entre dos estados en un recuadro (para la vista previa de una forma):
// devuelve las celdas que cambiarían y el volumen (m³) dragado y rellenado.
export function changeStats(after, before, grid) {
  let cells = 0, cut = 0, fill = 0;
  for (let k = 0; k < after.length; k++) {
    const d = after[k] - before[k];
    if (d !== 0) { cells++; if (d < 0) cut -= d; else fill += d; }
  }
  const area = grid.dx * grid.dy;
  return { cells, dredged: cut * area, filled: fill * area };
}
