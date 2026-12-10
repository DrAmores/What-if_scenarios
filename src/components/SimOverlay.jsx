import { useEffect, useRef } from 'react';
import { paintField } from '../utils/simColors.js';

// Capa del campo simulado sobre la batimetría. El rango [lo, hi] llega ya calculado (una
// sola vez por fotograma, en App) y es el mismo que usa la barra de color.
export default function SimOverlay({ variable, fields, nx, ny, lo, hi, stamp, overlayCanvasRef }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !fields?.eta) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(nx, ny);
    paintField(img.data, variable, fields, nx, ny, lo, hi);
    ctx.putImageData(img, 0, 0);
  }, [variable, fields, nx, ny, lo, hi, stamp]);
  const setRefs = el => { ref.current = el; if (overlayCanvasRef) overlayCanvasRef.current = el; };
  return <canvas ref={setRefs} className="map__field" width={nx} height={ny} />;
}
