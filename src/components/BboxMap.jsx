import { useEffect, useRef, useState } from 'react';

// Interactive map for picking a bounding box by drawing a rectangle.
// Uses Leaflet + OpenStreetMap tiles (free, no API key). Leaflet is loaded
// lazily so it stays out of the initial bundle. Two-way synced with the
// numeric bbox fields: dragging a rectangle updates the bbox; editing the
// fields moves the rectangle.
//
// bbox: { west, south, east, north } in degrees.
// onChange(nextBbox): called when the user finishes drawing a rectangle.
export default function BboxMap({ bbox, onChange, height = 280 }) {
  const containerRef = useRef(null);
  const mapRef       = useRef(null);
  const rectRef      = useRef(null);
  const LRef         = useRef(null);
  const onChangeRef  = useRef(onChange);
  const drawingRef   = useRef(false);
  // Remember the bbox we last pushed up, so the prop->rectangle effect can
  // skip echoes of our own draw and avoid fighting the user.
  const lastEmitted  = useRef(null);

  const [ready,    setReady]    = useState(false);
  const [drawing,  setDrawing]  = useState(false);
  const [loadError, setLoadError] = useState('');

  onChangeRef.current = onChange;

  // --- init Leaflet once ---
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const L = (await import('leaflet')).default;
        await import('leaflet/dist/leaflet.css');
        if (cancelled || !containerRef.current) return;
        LRef.current = L;

        const map = L.map(containerRef.current, {
          center: [(bbox.south + bbox.north) / 2, (bbox.west + bbox.east) / 2],
          zoom: 11,
          zoomControl: true,
        });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '© OpenStreetMap',
        }).addTo(map);

        const rect = L.rectangle(
          [[bbox.south, bbox.west], [bbox.north, bbox.east]],
          { color: '#7ecfff', weight: 2, fillOpacity: 0.12 }
        ).addTo(map);

        mapRef.current  = map;
        rectRef.current = rect;
        lastEmitted.current = { ...bbox };
        map.fitBounds(rect.getBounds(), { padding: [30, 30], maxZoom: 13 });

        // --- drag-to-draw rectangle ---
        const onDown = (e) => {
          if (!drawingRef.current) return;
          const start = e.latlng;
          map.dragging.disable();
          const onMove = (ev) => rect.setBounds(L.latLngBounds(start, ev.latlng));
          const onUp = (ev) => {
            map.off('mousemove', onMove);
            map.off('mouseup', onUp);
            map.dragging.enable();
            drawingRef.current = false;
            setDrawing(false);
            const b = L.latLngBounds(start, ev.latlng);
            const sw = b.getSouthWest(), ne = b.getNorthEast();
            const next = {
              west:  +sw.lng.toFixed(5), south: +sw.lat.toFixed(5),
              east:  +ne.lng.toFixed(5), north: +ne.lat.toFixed(5),
            };
            lastEmitted.current = next;
            onChangeRef.current?.(next);
          };
          map.on('mousemove', onMove);
          map.on('mouseup', onUp);
        };
        map.on('mousedown', onDown);

        // Leaflet needs a size recalculation when revealed inside a modal.
        setTimeout(() => map.invalidateSize(), 0);
        setReady(true);
      } catch (e) {
        if (!cancelled) setLoadError(e.message || 'No se pudo cargar el mapa.');
      }
    })();

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- reflect external bbox edits (numeric fields) onto the rectangle ---
  useEffect(() => {
    if (!ready || !rectRef.current || !LRef.current) return;
    const le = lastEmitted.current;
    // Skip if this bbox is the one we just emitted from a draw.
    if (le && le.west === bbox.west && le.east === bbox.east &&
        le.south === bbox.south && le.north === bbox.north) return;
    const L = LRef.current;
    rectRef.current.setBounds(
      L.latLngBounds([bbox.south, bbox.west], [bbox.north, bbox.east])
    );
  }, [bbox.west, bbox.south, bbox.east, bbox.north, ready]);

  const startDrawing = () => {
    drawingRef.current = true;
    setDrawing(true);
  };
  const fitToRect = () => {
    if (rectRef.current && mapRef.current)
      mapRef.current.fitBounds(rectRef.current.getBounds(), { padding: [30, 30], maxZoom: 14 });
  };

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        <button type="button" onClick={startDrawing}
          style={drawing ? drawBtnActive : drawBtn}>
          {drawing ? '✏️ Arrastra sobre el mapa…' : 'Dibujar rectángulo'}
        </button>
        <button type="button" onClick={fitToRect} style={fitBtn}>Ajustar vista</button>
      </div>
      <div
        ref={containerRef}
        style={{
          height, width: '100%', borderRadius: 6, overflow: 'hidden',
          border: '1px solid #3a4060', background: '#0d1018',
          cursor: drawing ? 'crosshair' : 'grab',
        }}
      />
      {loadError && <p style={{ color: '#ff8888', fontSize: 12, marginTop: 6 }}>{loadError}</p>}
    </div>
  );
}

const drawBtn = {
  flex: 1, background: '#2a3044', border: '1px solid #3a4060', color: '#aac',
  borderRadius: 5, padding: '6px 0', cursor: 'pointer', fontSize: 13,
};
const drawBtnActive = { ...drawBtn, background: '#1a4a7a', border: '1px solid #7ecfff', color: '#7ecfff' };
const fitBtn = {
  background: '#2a3044', border: '1px solid #3a4060', color: '#aac',
  borderRadius: 5, padding: '6px 12px', cursor: 'pointer', fontSize: 13,
};
