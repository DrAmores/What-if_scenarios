// Colores de la batimetría (mar) y de la tierra. Anclas generadas en OKLCH con
// luminosidad monótona (e2e-ui/palette.mjs): mar L* 82 → 16, tierra L* 58 → 31, de modo
// que la línea de costa siempre contrasta (ΔE ≈ 39; 37 con deuteranopía) y la tierra, en
// gris cálido, no compite con los colores del campo simulado.
import { makeLut } from './simColors.js';

export const SEA_STOPS  = ['#94D7E5', '#6ABAD1', '#449CBC', '#247EA4', '#116189', '#0A446A', '#072A4A'];
export const LAND_STOPS = ['#928C77', '#807A65', '#6F6954', '#5D5844', '#4D4834'];

const SEA  = makeLut(SEA_STOPS);
const LAND = makeLut(LAND_STOPS);

// Pinta la batimetría en un ImageData de nx×ny. minDepth < 0 (más profundo), maxElev ≥ 0.
// `filled` (opcional, Uint8Array): 1 = agua sin dato real en la fuente → se marca con trama.
export function paintBathy(px, bathy, nx, ny, minDepth, maxElev, filled) {
  const dmin = Math.min(minDepth, -1), emax = Math.max(maxElev, 1);
  for (let k = 0; k < nx * ny; k++) {
    const z = bathy[k];
    let r = 20, g = 20, b = 20;
    if (z === z) {
      const lut = z < 0 ? SEA : LAND;
      const t = z < 0 ? Math.sqrt(Math.min(1, z / dmin)) : Math.min(1, z / emax);
      const q = (t * 255) | 0;
      r = lut[q * 3]; g = lut[q * 3 + 1]; b = lut[q * 3 + 2];
    }
    if (filled && filled[k] === 1) {
      const i = k % nx, j = (k / nx) | 0;
      if (((i + j) & 3) === 0) { r = 232; g = 162; b = 74; }   // trama ámbar
    }
    const o = k * 4;
    px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
  }
}

export function bathyExtremes(bathy) {
  let minD = 0, maxE = 0;
  for (let k = 0; k < bathy.length; k++) {
    const z = bathy[k];
    if (z < minD) minD = z; else if (z > maxE) maxE = z;
  }
  return { minDepth: minD, maxElev: maxE };
}
