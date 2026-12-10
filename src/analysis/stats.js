// Cuantiles de la χ² (para los intervalos de confianza del espectro) y nivel de
// significación de la coherencia.

function gammaln(z) {                           // Lanczos, g = 7
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  z -= 1; let a = c[0]; const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

function gammaP(a, x) {                         // gamma incompleta regularizada inferior
  if (x <= 0) return 0;
  if (x < a + 1) {                              // serie
    let sum = 1 / a, term = sum;
    for (let n = 1; n < 500; n++) { term *= x / (a + n); sum += term; if (term < sum * 1e-14) break; }
    return sum * Math.exp(-x + a * Math.log(x) - gammaln(a));
  }
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d; // fracción continua (Lentz)
  for (let n = 1; n < 500; n++) {
    const an = -n * (n - a); b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return 1 - h * Math.exp(-x + a * Math.log(x) - gammaln(a));
}

// Cuantil p de una χ² con nu grados de libertad (nu real > 0), por bisección.
export function chi2inv(p, nu) {
  let lo = 0, hi = Math.max(10, nu * 10);
  while (gammaP(nu / 2, hi / 2) < p) hi *= 2;
  for (let it = 0; it < 80; it++) {
    const mid = 0.5 * (lo + hi);
    if (gammaP(nu / 2, mid / 2) < p) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// Factores multiplicativos [inferior, superior] del intervalo de confianza de una PSD
// estimada con nu grados de libertad: PSD·inf ≤ PSD verdadera ≤ PSD·sup.
export function psdConfidence(nu, level = 0.95) {
  const a = (1 - level) / 2;
  return [nu / chi2inv(1 - a, nu), nu / chi2inv(a, nu)];
}

// Coherencia cuadrática por encima de la cual se rechaza «series incoherentes» con el
// nivel dado, para nu grados de libertad equivalentes (nu = 2·K_ef): 1 − α^(2/(nu − 2)).
export function coherenceSignificance(nu, level = 0.95) {
  if (!(nu > 2)) return 1;
  return 1 - Math.pow(1 - level, 2 / (nu - 2));
}
