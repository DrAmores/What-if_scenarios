// Tamaño del lienzo central a partir del hueco REAL que le deja el layout.
//
// Antes se estimaba con anchos de barra fijos y el alto de la ventana: en portátiles el
// lienzo se metía bajo los paneles y en móvil no se veía. Ahora quien mide es un
// ResizeObserver sobre el contenedor del mapa (hooks/useElementSize.js) y aquí solo
// queda la cuenta, pura y probable sin navegador.
//
// Las celdas se pintan con su proporción real (dx ≠ dy): una rejilla de 400×280 celdas
// de 10,6 × 11,7 m no es 400:280 en pantalla.

export const COLORBAR_W = 76;   // ancho reservado a la barra de color (con sus rótulos)
export const COLORBAR_W_NARROW = 58;

export function fitStage(boxW, boxH, nx, ny, dx = 1, dy = 1, reservedW = COLORBAR_W) {
  const availW = Math.max(120, boxW - reservedW);
  const availH = Math.max(120, boxH);
  const worldW = nx * dx, worldH = ny * dy;
  const s = Math.min(availW / worldW, availH / worldH);
  // nunca más de 10 px de pantalla por celda (dominios diminutos)
  const cap = Math.min(1, 10 / Math.max(dx * s, dy * s));
  const w = Math.max(1, Math.round(worldW * s * cap));
  const h = Math.max(1, Math.round(worldH * s * cap));
  return { w, h, cellW: w / nx, cellH: h / ny, pxPerMetre: w / worldW };
}
