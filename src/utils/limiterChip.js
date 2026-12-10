// Aviso «limitadores» de la línea de estado, con histéresis (lógica pura).
//
// El solver informa en cada lote de cuántas celdas tocó el tope de velocidad mojado/seco.
// Ese número va y viene (0, 3, 0, 5…) y, pintado tal cual, el aviso parpadeaba. Aquí:
//   · el aviso se mantiene HOLD_MS después de la última vez que actuaron;
//   · el valor mostrado es una media móvil exponencial, redondeada a 2 cifras, y solo se
//     refresca cada REFRESH_MS;
//   · «muchos» (destacado) tiene su propia histéresis: entra al superar el umbral y no
//     sale hasta bajar de la mitad.
export const HOLD_MS = 6000, REFRESH_MS = 1000, ALPHA = 0.25;

export const initialLimiter = () => ({ ema: 0, lastActive: -Infinity, lastShown: -Infinity, shown: false, value: 0, heavy: false });

const round2 = v => { if (!(v > 0)) return 0; const e = Math.pow(10, Math.max(0, Math.floor(Math.log10(v)) - 1)); return Math.max(1, Math.round(v / e) * e); };

// perStep = celdas limitadas por paso en la última muestra (null si no hay muestra nueva);
// heavyAt = umbral de «muchas». Devuelve el estado nuevo (o el mismo objeto si nada cambia a la vista).
export function stepLimiter(s, perStep, heavyAt, now) {
  let { ema, lastActive, lastShown } = s;
  if (perStep != null) {
    ema = s.ema > 0 ? s.ema + ALPHA * (perStep - s.ema) : perStep;
    if (perStep > 0) lastActive = now;
  }
  const shown = now - lastActive < HOLD_MS;
  if (!shown) return s.shown || s.ema !== 0 ? { ...initialLimiter(), lastActive } : s;
  const due = !s.shown || now - lastShown >= REFRESH_MS;
  const value = due ? round2(ema) : s.value;
  const heavy = due ? (s.heavy ? ema > heavyAt / 2 : ema > heavyAt) : s.heavy;
  if (due) lastShown = now;
  return { ema, lastActive, lastShown, shown, value, heavy };
}
