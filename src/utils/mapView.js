// Vista del mapa (zoom y desplazamiento): cuentas PURAS, sin DOM (test-utils/mapview.test.mjs).
//
// La vista es { z, cx, cy }: z ≥ 1 es el aumento y (cx, cy) el punto del dominio —en
// fracciones 0…1 de su anchura y altura— que queda en el centro del mapa. Guardarla
// normalizada hace que sobreviva a los cambios de tamaño del mapa (abrir el panel de
// análisis, girar el móvil). Con z = 1 el dominio ocupa el mapa entero.
//
// `geom` (viewGeom) es lo que usa todo lo que dibuja o lee posiciones: el origen del
// dominio en píxeles del mapa (ox, oy) y el tamaño de una celda en pantalla (cellW, cellH).
// Una sola pareja de conversiones —screenToCell / cellToScreen— sirve al puntero, al
// pincel, a las sondas, a los indicadores de MapDecor y a la exportación.

export const IDENT = { z: 1, cx: 0.5, cy: 0.5 };
export const MAX_CELL_PX = 28;                    // aumento máximo: una celda = 28 px
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const maxZoom = (w, h, nx, ny) => Math.max(1, MAX_CELL_PX / Math.min(w / nx, h / ny));

// z dentro de [1, zMax] y el centro de modo que el dominio cubra siempre el mapa.
export function clampView(v, zMax = Infinity) {
  const z = clamp(Number.isFinite(v?.z) ? v.z : 1, 1, Math.max(1, zMax));
  const half = 0.5 / z;
  return { z, cx: clamp(v?.cx ?? 0.5, half, 1 - half), cy: clamp(v?.cy ?? 0.5, half, 1 - half) };
}

export function viewGeom(v, w, h, nx, ny) {
  return { z: v.z, ox: w / 2 - v.cx * w * v.z, oy: h / 2 - v.cy * h * v.z, cellW: w / nx * v.z, cellH: h / ny * v.z, w, h, nx, ny };
}

// Píxel del mapa → celda. fx, fy fraccionarios (sin recortar); i, j enteros dentro de la rejilla.
export function screenToCell(g, x, y) {
  const fx = (x - g.ox) / g.cellW, fy = (y - g.oy) / g.cellH;
  return { fx, fy, i: clamp(Math.floor(fx), 0, g.nx - 1), j: clamp(Math.floor(fy), 0, g.ny - 1) };
}
// Coordenada de celda (fraccionaria: el centro de (i, j) es (i+0,5, j+0,5)) → píxel del mapa.
export const cellToScreen = (g, fx, fy) => ({ x: fx * g.cellW + g.ox, y: fy * g.cellH + g.oy });

// Zoom por un factor manteniendo fijo el punto de pantalla (px, py).
export function zoomAbout(v, factor, px, py, w, h, zMax) {
  const z = clamp(v.z * factor, 1, Math.max(1, zMax));
  const fx = v.cx + (px - w / 2) / (w * v.z), fy = v.cy + (py - h / 2) / (h * v.z);   // punto del dominio bajo (px, py)
  return clampView({ z, cx: fx - (px - w / 2) / (w * z), cy: fy - (py - h / 2) / (h * z) }, zMax);
}

// Arrastre: el contenido se mueve (dx, dy) píxeles con el puntero.
export function panBy(v, dx, dy, w, h, zMax) {
  return clampView({ z: v.z, cx: v.cx - dx / (w * v.z), cy: v.cy - dy / (h * v.z) }, zMax);
}

// Pellizco: zoom por `factor` alrededor del punto medio (mx, my), que además se ha movido (dx, dy).
export function pinchBy(v, factor, mx, my, dx, dy, w, h, zMax) {
  const zv = zoomAbout(v, factor, mx, my, w, h, zMax);
  return panBy(zv, dx, dy, w, h, zMax);
}

// Lleva la celda (i, j) al centro si está fuera de la zona central (`inner` = fracción
// del mapa, 0…1) o no se ve; si ya está a la vista y centrada, devuelve la misma vista.
export function centreOn(v, i, j, nx, ny, zMax, inner = 0.7) {
  const fx = (i + 0.5) / nx, fy = (j + 0.5) / ny, half = 0.5 / v.z * inner;
  if (!(v.z > 1) || (Math.abs(fx - v.cx) <= half && Math.abs(fy - v.cy) <= half)) return v;
  return clampView({ z: v.z, cx: fx, cy: fy }, zMax);
}

// Parte del dominio que se ve, en coordenadas de celda (para exportar la vista).
export function visibleCells(g) {
  return { x: (0 - g.ox) / g.cellW, y: (0 - g.oy) / g.cellH, w: g.w / g.cellW, h: g.h / g.cellH };
}

// Longitud «redonda» (1-2-5 ×10ⁿ, en metros) para una escala gráfica de ≈ 1/5 del ancho visible.
export function niceScaleLength(visibleMetres) {
  const target = visibleMetres / 5;
  if (!(target > 0)) return 0;
  const e = Math.pow(10, Math.floor(Math.log10(target))), m = target / e;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e;
}

// Tramo [a, b] de un borde del dominio que cae dentro del mapa (en píxeles), o null.
export function visibleSpan(a, b, size) {
  const lo = Math.max(0, Math.min(a, b)), hi = Math.min(size, Math.max(a, b));
  return hi > lo ? [lo, hi] : null;
}
