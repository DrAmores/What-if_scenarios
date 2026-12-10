import { useEffect, useState } from 'react';

// Tamaño (contenido) de un elemento, seguido con ResizeObserver. Se usa con un ref de
// callback: const [el, setEl] = useState(null); <div ref={setEl}>
export function useElementSize(el) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      const r = entries[0].contentRect;
      setSize(prev => (Math.abs(prev.w - r.width) < 0.5 && Math.abs(prev.h - r.height) < 0.5) ? prev : { w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return size;
}
