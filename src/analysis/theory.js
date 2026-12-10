// Periodos propios teóricos de una cuenca de fondo plano y «regla» sobre la batimetría.
export const G = 9.81;

// Cuenca CERRADA por los dos extremos (fórmula de Merian): T_n = 2L / (n·√(g·h)), n = 1, 2…
export function merianPeriods(L, h, count = 3) {
  const c = Math.sqrt(G * h), out = [];
  if (!(L > 0 && h > 0)) return out;
  for (let n = 1; n <= count; n++) out.push({ n, period: 2 * L / (n * c) });
  return out;
}

// Cuenca ABIERTA por un extremo (resonador de cuarto de onda, modo de Helmholtz de un
// puerto alargado): T_n = 4L / ((2n − 1)·√(g·h)), n = 1, 2…
export function quarterWavePeriods(L, h, count = 3) {
  const c = Math.sqrt(G * h), out = [];
  if (!(L > 0 && h > 0)) return out;
  for (let n = 1; n <= count; n++) out.push({ n, period: 4 * L / ((2 * n - 1) * c) });
  return out;
}

// Longitud y tiempo de viaje de una onda larga a lo largo del segmento entre dos celdas,
// integrando 1/√(g·h) sobre la batimetría real (bathy: fila 0 = norte, negativo = agua).
// Devuelve { L (m), travel (s), hEff (m), land } donde hEff es la profundidad uniforme
// que daría el mismo tiempo de viaje, hEff = (L/travel)²/g, y `land` la fracción del
// segmento que cae en tierra (esas muestras no cuentan en el tiempo).
export function rulerBetween(i0, j0, i1, j1, grid, bathy, hMin = 0.05) {
  const { nx, ny, dx, dy } = grid;
  const L = Math.hypot((i1 - i0) * dx, (j1 - j0) * dy);
  const steps = Math.max(1, Math.ceil(2 * Math.max(Math.abs(i1 - i0), Math.abs(j1 - j0))));
  const ds = L / steps;
  let travel = 0, wet = 0;
  for (let s = 0; s < steps; s++) {
    const a = (s + 0.5) / steps;
    const i = Math.min(nx - 1, Math.max(0, Math.round(i0 + (i1 - i0) * a)));
    const j = Math.min(ny - 1, Math.max(0, Math.round(j0 + (j1 - j0) * a)));
    const h = -bathy[j * nx + i];
    if (h > hMin) { travel += ds / Math.sqrt(G * h); wet++; }
  }
  const Lwet = ds * wet;
  return { L, travel, hEff: travel > 0 ? (Lwet / travel) ** 2 / G : NaN, land: 1 - wet / steps };
}
