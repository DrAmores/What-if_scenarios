import { useEffect, useRef, useState } from 'react';
import { isValidBbox, rotatedFootprint } from '../utils/geo.js';
import { useI18n } from '../i18n/context.js';

// Interactive map for picking a bounding box by drawing a rectangle.
// Uses Leaflet + OpenStreetMap tiles (free, no API key). Leaflet is loaded
// lazily, when this component mounts, so it stays out of the initial bundle.
// Two-way synced with the numeric bbox fields: dragging a rectangle updates
// the bbox; editing the fields moves the rectangle.
//
// Props: bbox { west, south, east, north } in degrees — the UNROTATED frame,
//        rotation (degrees clockwise, default 0; see utils/geo.js),
//        onChange(nextBbox) when the user finishes a rectangle,
//        height (px).
// What is painted is the real domain: the frame turned `rotation` degrees about
// its centre (a polygon, geo.rotatedFootprint). Dragging still defines the
// UNROTATED frame by two opposite corners; the polygon shown while dragging is
// that frame already turned, so what you see is what will be downloaded. There
// is no handle to rotate by dragging: the angle is set in the dialog.
// The rectangle is drawn with POINTER events (mouse, pen and touch). A press
// without a real drag (zero-area box) is rejected and the previous box stays.
const MIN_DRAG_PX = 6;

// Frame + rotation → Leaflet ring [[lat, lon] × 4].
const ringOf = (b, rotation) => rotatedFootprint(b, rotation).corners.map(c => [c.lat, c.lon]);

export default function BboxMap({ bbox, rotation = 0, onChange, onDrawingChange, height = 280 }) {
  const { t } = useI18n();
  const containerRef = useRef(null);
  const mapRef       = useRef(null);
  const rectRef      = useRef(null);     // the polygon of the domain
  const LRef         = useRef(null);
  const onChangeRef  = useRef(onChange);
  const dragRef      = useRef(null);     // { id, start, startPx } while a rectangle is being dragged
  const shownRef     = useRef(null);     // frame currently painted (restored when a drag is cancelled)
  const rotationRef  = useRef(rotation);
  useEffect(() => { rotationRef.current = rotation; }, [rotation]);
  // Paint a frame (turned by the current rotation). `remember` = it is the accepted box.
  function paint(b, remember = true) {
    if (!rectRef.current) return;
    rectRef.current.setLatLngs(ringOf(b, rotationRef.current));
    if (remember) shownRef.current = { west: b.west, south: b.south, east: b.east, north: b.north };
  }

  const [ready,    setReady]    = useState(false);
  const [drawing,  setDrawing]  = useState(false);
  const [drawHint, setDrawHint] = useState('');
  const [loadError, setLoadError] = useState('');

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  const drawCbRef = useRef(onDrawingChange);
  useEffect(() => { drawCbRef.current = onDrawingChange; }, [onDrawingChange]);
  useEffect(() => { drawCbRef.current?.(drawing); return () => drawCbRef.current?.(false); }, [drawing]);

  // --- init Leaflet once ---
  useEffect(() => {
    let cancelled = false;
    let sizeTimer = null;
    (async () => {
      try {
        const L = (await import('leaflet')).default;
        await import('leaflet/dist/leaflet.css');
        if (cancelled || !containerRef.current) return;
        LRef.current = L;

        const start = isValidBbox(bbox) ? bbox : { west: -1, south: -1, east: 1, north: 1 };
        const map = L.map(containerRef.current, {
          center: [(start.south + start.north) / 2, (start.west + start.east) / 2],
          zoom: 11,
          zoomControl: true,
        });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '© OpenStreetMap',
        }).addTo(map);

        const rect = L.polygon(ringOf(start, rotationRef.current), { color: '#E8A24A', weight: 2, fillOpacity: 0.14 }).addTo(map);

        mapRef.current  = map;
        rectRef.current = rect;
        shownRef.current = { ...start };
        map.fitBounds(rect.getBounds(), { padding: [30, 30], maxZoom: 13 });

        // Leaflet needs a size recalculation when revealed inside a modal. The
        // timer is cleared on unmount: firing on a removed map threw
        // "Cannot read properties of undefined (reading '_leaflet_pos')".
        sizeTimer = setTimeout(() => { sizeTimer = null; if (!cancelled && mapRef.current === map) map.invalidateSize(); }, 0);
        setReady(true);
      } catch (e) {
        if (!cancelled) setLoadError(e.message || 'map');
      }
    })();

    return () => {
      cancelled = true;
      if (sizeTimer !== null) clearTimeout(sizeTimer);
      const map = mapRef.current;
      mapRef.current = null;
      rectRef.current = null;
      if (map) { try { map.stop(); map.remove(); } catch { /* already gone */ } }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- reflect external edits (numeric fields, angle) onto the polygon ---
  useEffect(() => {
    if (!ready || !rectRef.current || dragRef.current) return;
    const b = { west: bbox.west, south: bbox.south, east: bbox.east, north: bbox.north };
    if (!isValidBbox(b)) return;                 // half-typed or inverted: keep the last good polygon
    rotationRef.current = rotation;
    paint(b);                                    // (an echo of our own draw repaints the same ring: harmless)
  }, [bbox.west, bbox.south, bbox.east, bbox.north, rotation, ready]);

  // --- draw mode: the map's own gestures are switched off meanwhile ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const handlers = [map.dragging, map.touchZoom, map.doubleClickZoom, map.boxZoom, map.tapHold].filter(Boolean);
    if (!drawing) return;
    const wasOn = handlers.filter(h => h.enabled());
    wasOn.forEach(h => h.disable());
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelDrag(); setDrawing(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (mapRef.current === map) wasOn.forEach(h => h.enable());
    };
  }, [drawing, ready]);

  const pxOf = e => {
    const r = containerRef.current.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const latLngOf = e => mapRef.current.containerPointToLatLng(pxOf(e));

  function cancelDrag() {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    // (refs only, no call to paint(): this function is used inside an effect)
    if (rectRef.current && shownRef.current) rectRef.current.setLatLngs(ringOf(shownRef.current, rotationRef.current));
  }

  // Frame spanned by the drag so far (two opposite corners), or null while it has no area.
  const dragBox = (d, e) => {
    const b = LRef.current.latLngBounds(d.start, latLngOf(e));
    const sw = b.getSouthWest(), ne = b.getNorthEast();
    return ne.lng > sw.lng && ne.lat > sw.lat ? { west: sw.lng, south: sw.lat, east: ne.lng, north: ne.lat } : null;
  };

  const handlePointerDown = e => {
    if (!drawing || !mapRef.current || dragRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest?.('.leaflet-control')) return;          // zoom buttons keep working
    e.preventDefault(); e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    dragRef.current = { id: e.pointerId, start: latLngOf(e), startPx: pxOf(e) };
    setDrawHint('');
  };
  const handlePointerMove = e => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.id) return;
    e.preventDefault(); e.stopPropagation();
    const b = dragBox(d, e);
    if (b) paint(b, false);
  };
  const handlePointerUp = e => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.id) return;
    e.preventDefault(); e.stopPropagation();
    const [x, y] = pxOf(e);
    if (Math.abs(x - d.startPx[0]) < MIN_DRAG_PX || Math.abs(y - d.startPx[1]) < MIN_DRAG_PX) {
      // A click or a sliver: not a box. Keep the previous one and stay in draw mode.
      cancelDrag();
      setDrawHint('drag');
      return;
    }
    dragRef.current = null;
    const b = LRef.current.latLngBounds(d.start, latLngOf(e));
    const sw = b.getSouthWest(), ne = b.getNorthEast();
    const next = {
      west:  +Math.max(-180, sw.lng).toFixed(5), south: +Math.max(-90, sw.lat).toFixed(5),
      east:  +Math.min(180, ne.lng).toFixed(5),  north: +Math.min(90, ne.lat).toFixed(5),
    };
    if (!isValidBbox(next)) {                    // e.g. drawn entirely beyond ±180°
      if (shownRef.current) paint(shownRef.current);
      setDrawHint('range');
      return;
    }
    paint(next);
    setDrawing(false);
    onChangeRef.current?.(next);
  };
  const handlePointerCancel = e => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.id) return;
    cancelDrag();                                // the browser took the gesture: restore the box
  };

  const toggleDrawing = () => {
    if (drawing) cancelDrag();
    setDrawHint('');
    setDrawing(d => !d);
  };
  const fitToRect = () => {
    if (rectRef.current && mapRef.current)
      mapRef.current.fitBounds(rectRef.current.getBounds(), { padding: [30, 30], maxZoom: 14 });
  };

  return (
    <div className="bboxmap">
      <div className="bboxmap__bar">
        <button type="button" onClick={toggleDrawing} disabled={!ready} aria-pressed={drawing}
          className={`btn btn--md ${drawing ? 'btn--attn' : 'btn--default'} bboxmap__draw`}>
          {drawing ? t('map.drawing') : t('map.draw')}
        </button>
        <button type="button" onClick={fitToRect} disabled={!ready} className="btn btn--md btn--default">{t('map.fit')}</button>
      </div>
      <div
        ref={containerRef}
        className={`bboxmap__map${drawing ? ' is-drawing' : ''}`}
        role="application" aria-label={t('map.aria')}
        onPointerDownCapture={handlePointerDown}
        onPointerMoveCapture={handlePointerMove}
        onPointerUpCapture={handlePointerUp}
        onPointerCancelCapture={handlePointerCancel}
        style={{ height }}
      />
      {drawHint && <p role="status" className="field__hint is-warn">{t(`map.hint.${drawHint}`)}</p>}
      {loadError && <p role="alert" className="field__hint is-bad">{t('map.loadError')}</p>}
    </div>
  );
}
