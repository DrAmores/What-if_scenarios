import { useEffect, useRef, useState } from 'react';

// Deja pasar `value` como mucho una vez cada `ms` (siempre acaba entregando el último).
// Las series de las sondas se rehacen dos veces por segundo mientras la simulación
// corre: con esto un cálculo caro (ondícula) no se repite a ese ritmo ni bloquea la
// interfaz, y al pausar se queda con el registro completo.
export function useThrottled(value, ms) {
  const [out, setOut] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, last.current + ms - performance.now());
    const id = setTimeout(() => { last.current = performance.now(); setOut(value); }, wait);
    return () => clearTimeout(id);
  }, [value, ms]);
  return out;
}
