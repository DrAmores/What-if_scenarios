import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bathyExtremes, paintBathy } from '../utils/colormap.js';
import { DIVERGING_STOPS, makeLut } from '../utils/simColors.js';
import { HOLD_MS, findTool } from '../tools/bathyTools.js';
import { contourSegments, isobathLevels, paintDiff, rectPoints } from '../tools/bathyOps.js';
import { drawOverlay } from './bathy/drawOverlay.js';
import { IconButton, Button } from './ui/controls.jsx';
import { useI18n } from '../i18n/context.js';
import { fmtKm, fmtNum } from '../utils/format.js';
import { IDENT, centreOn, clampView, maxZoom, panBy, pinchBy, screenToCell, viewGeom, zoomAbout } from '../utils/mapView.js';

// Lienzo del mapa: pinta la batimetría (nx×ny píxeles, estirados por CSS con la proporción
// real de las celdas) y recoge los gestos. NO sabe qué hace cada herramienta: en modo
// 'edit' traduce punteros y teclado a la herramienta activa de `edit` (useBathyEdit; el
// registro está en tools/bathyTools.js).
//   mode 'edit'  → herramienta activa (ratón, lápiz o dedo; touch-action: none), con ZOOM
//   mode 'pick'  → un clic elige una celda (sondas)
//   mode 'view'  → solo lectura bajo el cursor
//
// ZOOM Y DESPLAZAMIENTO (en todos los pasos): rueda o pellizco para acercar; para mover,
// botón central o dos dedos, Espacio + arrastrar al editar y, fuera de la edición, arrastrar
// sin más cuando hay zoom (un clic sin arrastre sigue colocando la sonda). El «mundo»
// (lienzos de nx×ny: batimetría, campo simulado, capas) va dentro de .map__world con una
// transformación CSS; lo vectorial (MapDecor: sondas, contornos, escala) se dibuja FUERA,
// en píxeles de pantalla, con la geometría de la vista que recibe por `decor(geom)`.
// Las cuentas están en utils/mapView.js: una sola pareja screenToCell / cellToScreen para
// el puntero, el pincel, el cursor de teclado, las sondas y la exportación. La vista se
// conserva al cambiar de paso y vuelve a la identidad al cargar otro dominio.
//
// Teclado (lienzo enfocado): flechas = cursor de celda (Mayús ×10); Intro = aplicar el
// pincel / añadir vértice (dos veces en el mismo sitio = confirmar la forma).
const DIFF_LUT = makeLut(DIVERGING_STOPS);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export default function BathyCanvas({
  bathy, nx, ny, dx, dy, tick, w, h, filled, mode, label, edit,
  onPick, onHover, baseCanvasRef, children, decor, onView,
}) {
  const { t, lang } = useI18n();
  const editing = mode === 'edit' && !!edit;
  const tool = editing ? edit.toolDef : null;
  const options = edit?.options;
  const draft = editing ? edit.draft : null;

  const mapRef     = useRef(null);
  const canvasRef  = useRef(null);
  const diffRef    = useRef(null);
  const prevRef    = useRef(null);
  const overRef    = useRef(null);
  const ringRef    = useRef(null);
  const gesture    = useRef(null);       // gesto en curso: trazo, vértice, rectángulo, pan, pellizco
  const touches    = useRef(new Map());  // dedos sobre el mapa (pellizco)
  const cursor     = useRef(null);       // último puntero { x, y } en píxeles del mapa
  const lastTap    = useRef({ t: 0, x: 0, y: 0, len: -1 });
  const spaceRef   = useRef(false);
  const overMap    = useRef(false);
  const rafRef     = useRef(0);
  const [kb, setKb] = useState(null);    // cursor de teclado { i, j } | null
  const [paintTick, setPaintTick] = useState(0);
  const [panning, setPanning] = useState(false);
  const [viewState, setViewState] = useState({ owner: null, v: IDENT });
  const suppressClick = useRef(0);       // hasta cuándo se ignora el clic que sigue a un arrastre

  // ── vista ───────────────────────────────────────────────────────────────────
  // la vista pertenece al array de batimetría: otro dominio (otro array) → identidad
  const zMax = maxZoom(w, h, nx, ny);
  const view = useMemo(() => clampView(viewState.owner === bathy ? viewState.v : IDENT, zMax), [viewState, bathy, zMax]);
  const g0 = useMemo(() => viewGeom(view, w, h, nx, ny), [view, w, h, nx, ny]);
  const { ox, oy, cellW, cellH } = g0;                         // origen del dominio y tamaño de celda EN PANTALLA
  const ppm = w / (nx * dx) * view.z;                          // píxeles por metro
  const zoomed = view.z > 1.001;
  const geo = useRef(null);
  useEffect(() => { geo.current = { ...g0, view, zMax, bathy }; });
  useEffect(() => { onView?.(g0); }, [g0, onView]);

  const setView = useCallback(fn => setViewState(s => {
    const g = geo.current;
    return { owner: g.bathy, v: clampView(fn(s.owner === g.bathy ? clampView(s.v, g.zMax) : IDENT, g), g.zMax) };
  }), []);
  // zoom por un factor, manteniendo fijo el punto de pantalla (sx, sy) (por defecto el centro)
  const zoomAt = useCallback((factor, sx, sy) => setView((v, g) => zoomAbout(v, factor, sx ?? g.w / 2, sy ?? g.h / 2, g.w, g.h, g.zMax)), [setView]);
  const resetView = useCallback(() => setViewState({ owner: null, v: IDENT }), []);
  const centreCell = useCallback((i, j) => setView((v, g) => centreOn(v, i, j, g.nx, g.ny, g.zMax)), [setView]);
  const registerCanvas = edit?.registerCanvas;
  useEffect(() => {
    if (!registerCanvas) return undefined;
    registerCanvas({ zoomBy: f => zoomAt(f), resetView, centreOn: centreCell });
    return () => registerCanvas(null);
  }, [registerCanvas, zoomAt, resetView, centreCell]);

  // ── pintado ─────────────────────────────────────────────────────────────────
  const extremes = useMemo(() => bathyExtremes(bathy),
    // `tick`/`paintTick` cambian cuando una herramienta modifica el array (mismo objeto)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bathy, tick, paintTick]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(nx, ny);
    paintBathy(img.data, bathy, nx, ny, extremes.minDepth, extremes.maxElev, filled);
    ctx.putImageData(img, 0, 0);
  }, [bathy, tick, paintTick, nx, ny, extremes, filled]);

  // capa de diferencias con la original
  const showDiff = editing && edit.layers.diff;
  const original = edit?.original, diffLimit = edit?.diffLimit;
  useEffect(() => {
    const canvas = diffRef.current;
    if (!canvas || !showDiff || !original || original.length !== nx * ny) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(nx, ny);
    paintDiff(img.data, bathy, original, diffLimit, DIFF_LUT);
    ctx.putImageData(img, 0, 0);
  }, [showDiff, bathy, original, diffLimit, tick, paintTick, nx, ny]);

  // vista previa de la forma: las celdas que cambiarían, con el color que tendrían
  const preview = editing ? edit.preview : null;
  useEffect(() => {
    const canvas = prevRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!preview || preview.after.length !== nx * ny) { ctx.clearRect(0, 0, nx, ny); return; }
    const img = ctx.createImageData(nx, ny);
    paintBathy(img.data, preview.after, nx, ny, extremes.minDepth, extremes.maxElev, null);
    for (let k = 0; k < nx * ny; k++) if (preview.after[k] === bathy[k]) img.data[k * 4 + 3] = 0;
    ctx.putImageData(img, 0, 0);
  }, [preview, bathy, nx, ny, extremes]);

  // isóbatas (se recalculan al cerrar cada gesto, no en cada fotograma del trazo)
  const showIso = editing && edit.layers.iso;
  const isoStep = edit?.layers.isoStep;
  const contours = useMemo(() => (showIso ? contourSegments(bathy, nx, ny, isobathLevels(-extremes.minDepth, isoStep)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showIso, isoStep, bathy, nx, ny, tick]);

  // capa vectorial en resolución de pantalla: isóbatas, forma en curso, perfil, escala
  const profileLine = editing ? edit.profileLine : null;
  const scene = useRef(null);
  const paintOver = useCallback(() => {
    const cv = overRef.current, s = scene.current;
    if (cv && s) drawOverlay(cv, { ...s, cursor: cursor.current, hot: gesture.current?.handle ?? null });
  }, []);
  useEffect(() => {
    scene.current = {
      w, h, ox, oy, cellW, cellH, ppm, nx, editing, zoomed,
      contours, isoStep, draft, toolId: tool?.id, shape: tool?.shape ?? tool?.kind, modifies: !!tool?.modifies,
      widthM: tool?.id === 'line' ? options?.width : 0, sel: preview?.sel ?? null,
      profileLine: tool?.id === 'profile' ? null : profileLine,
    };
    paintOver();
  });

  const setRefs = el => { canvasRef.current = el; if (baseCanvasRef) baseCanvasRef.current = el; };

  // ── geometría del puntero ───────────────────────────────────────────────────
  const locate = e => {
    const r = mapRef.current.getBoundingClientRect(), g = geo.current;
    const x = e.clientX - r.left, y = e.clientY - r.top;
    return { x, y, ...screenToCell(g, x, y) };
  };
  const toScreen = p => ({ x: p.x * geo.current.cellW + geo.current.ox, y: p.y * geo.current.cellH + geo.current.oy });
  // vértices de una polilínea al centro de celda; esquinas de polígono y rectángulo a las aristas
  const snap = (c, kind, free) => {
    const cl = p => ({ x: clamp(p.x, 0, nx), y: clamp(p.y, 0, ny) });
    if (free) return cl({ x: c.fx, y: c.fy });
    return kind === 'polyline' ? cl({ x: Math.floor(c.fx) + 0.5, y: Math.floor(c.fy) + 0.5 }) : cl({ x: Math.round(c.fx), y: Math.round(c.fy) });
  };
  const handlesOf = d => (!d ? [] : d.kind === 'rect' ? (d.pts.length === 2 ? rectPoints(d.pts[0], d.pts[1]) : []) : d.kind === 'wand' ? [] : d.pts);
  const hitHandle = (c, type) => {
    const R = type === 'touch' ? 22 : 10;
    let best = -1, bd = R * R;
    handlesOf(draft).forEach((p, n) => { const s = toScreen(p); const d = (s.x - c.x) ** 2 + (s.y - c.y) ** 2; if (d <= bd) { bd = d; best = n; } });
    return best;
  };

  const moveRing = (x, y) => {
    const el = ringRef.current;
    if (!el) return;
    el.style.transform = `translate(${x}px, ${y}px)`;
    el.style.opacity = '1';
  };
  const redraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; setPaintTick(n => n + 1); });
  }, []);
  useEffect(() => () => { cancelAnimationFrame(rafRef.current); if (gesture.current?.timer) clearInterval(gesture.current.timer); }, []);

  // ── gestos ──────────────────────────────────────────────────────────────────
  // Contexto que reciben los pinceles (el mismo objeto durante todo el gesto).
  const makeCtx = (i, j, e) => ({
    i, j, i0: i, j0: j, pi: i, pj: j,
    grid: { nx, ny, dx, dy }, bathy, before: edit.history.before, original: edit.original, options,
    state: {}, setOption: edit.setOption, redraw, shiftKey: !!e?.shiftKey, altKey: !!e?.altKey,
  });

  const endStroke = cancel => {
    const g = gesture.current;
    if (!g || g.type !== 'stroke') return;
    clearInterval(g.timer);
    gesture.current = null;
    edit.setBusy(false);
    g.tool.onUp?.(g.ctx);
    if (cancel) edit.cancelStroke(); else if (g.tool.modifies) edit.commit(g.tool.id);
  };

  const startPinch = () => {
    const [a, b] = [...touches.current.values()];
    if (gesture.current?.type === 'stroke') endStroke(true);        // el primer dedo no era un trazo
    gesture.current = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };

  const onPointerDown = e => {
    if (e.target.closest?.('[data-mapui]')) return;
    const c = locate(e);
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: c.x, y: c.y });
      if (touches.current.size === 2) { e.preventDefault(); startPinch(); return; }
      if (touches.current.size > 2) return;
    }
    if (gesture.current) return;
    if (!editing) {
      // simular / analizar: botón central siempre; con zoom, arrastrar mueve la vista y un clic
      // sin arrastre sigue siendo un clic (colocar sonda)
      const hard = e.pointerType === 'mouse' && e.button === 1;
      if (!hard && !(geo.current.view.z > 1.001 && (e.pointerType !== 'mouse' || e.button === 0))) return;
      if (hard) e.preventDefault();
      try { mapRef.current.setPointerCapture(e.pointerId); } catch { /* puntero sintético */ }
      gesture.current = { type: 'pan', id: e.pointerId, x: c.x, y: c.y, x0: c.x, y0: c.y, soft: !hard, moved: hard, touch: e.pointerType === 'touch' };
      if (hard) setPanning(true);
      return;
    }
    // el foco va SIEMPRE al mapa (no depende de si el navegador lo mueve tras preventDefault):
    // así Intro/Esc/atajos no acaban «pulsando» el botón de la paleta que tenía el foco
    if (document.activeElement !== mapRef.current) mapRef.current.focus({ preventScroll: true });
    if (kb) setKb(null);
    const pan = e.pointerType === 'mouse' ? (e.button === 1 || (e.button === 0 && spaceRef.current)) : spaceRef.current;
    if (e.pointerType === 'mouse' && e.button !== 0 && !pan) return;
    e.preventDefault();
    try { mapRef.current.setPointerCapture(e.pointerId); } catch { /* puntero sintético */ }
    if (pan) { gesture.current = { type: 'pan', id: e.pointerId, x: c.x, y: c.y, moved: true }; setPanning(true); return; }

    const active = e.altKey ? findTool('picker') : tool;              // Alt = cuentagotas desde cualquier herramienta
    if (active.kind === 'brush') {
      const ctx = makeCtx(c.i, c.j, e);
      edit.setBusy(active.modifies);
      // quieto y pulsado: la herramienta puede seguir actuando a ritmo fijo (onHold)
      gesture.current = { type: 'stroke', id: e.pointerId, ctx, tool: active,
        timer: active.onHold ? setInterval(() => { const g = gesture.current; if (g?.type === 'stroke') g.tool.onHold(g.ctx); }, HOLD_MS) : null };
      active.onDown?.(ctx);
      moveRing(c.x, c.y);
      return;
    }
    // formas: ¿se ha pulsado sobre un vértice?
    const handle = active.kind === 'shape' ? hitHandle(c, e.pointerType) : -1;
    const g = { type: 'tap', id: e.pointerId, x: c.x, y: c.y, handle, moved: false, c };
    if (handle >= 0 && draft?.kind === 'rect') { const p = rectPoints(draft.pts[0], draft.pts[1]); g.anchor = p[(handle + 2) % 4]; }
    else if (handle < 0 && active.shape === 'rect') g.anchor = snap(c, 'rect', e.shiftKey);
    gesture.current = g;
    paintOver();
  };

  const onPointerMove = e => {
    const c = locate(e);
    cursor.current = { x: c.x, y: c.y };
    if (editing) moveRing(c.x, c.y);
    onHover?.(c.i, c.j);
    const g = gesture.current;
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: c.x, y: c.y });
    if (!g) { if (draft && !draft.done && (draft.kind === 'polyline' || draft.kind === 'polygon')) paintOver(); return; }
    if (g.type === 'pinch') {
      if (touches.current.size < 2) return;
      const [a, b] = [...touches.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const f = d / g.d, ddx = mx - g.mx, ddy = my - g.my;
      g.d = d; g.mx = mx; g.my = my;
      setView((v, G) => pinchBy(v, f, mx, my, ddx, ddy, G.w, G.h, G.zMax));
      return;
    }
    if (e.pointerId !== g.id) return;
    e.preventDefault();
    if (g.type === 'pan') {
      if (!g.moved) {                                       // arrastre «blando»: no empieza hasta moverse de verdad
        if (Math.hypot(c.x - g.x0, c.y - g.y0) < (g.touch ? 8 : 4)) return;
        g.moved = true; g.x = c.x; g.y = c.y; setPanning(true);
        return;
      }
      const ddx = c.x - g.x, ddy = c.y - g.y;
      g.x = c.x; g.y = c.y;
      setView((v, G) => panBy(v, ddx, ddy, G.w, G.h, G.zMax));
    } else if (g.type === 'stroke') {
      const ctx = g.ctx;
      ctx.pi = ctx.i; ctx.pj = ctx.j; ctx.i = c.i; ctx.j = c.j; ctx.shiftKey = e.shiftKey; ctx.altKey = e.altKey;
      g.tool.onMove?.(ctx);
    } else if (g.type === 'tap') {
      if (!g.moved && Math.hypot(c.x - g.x, c.y - g.y) < (e.pointerType === 'touch' ? 8 : 4)) return;
      g.moved = true;
      if (g.anchor) edit.setDraft({ kind: 'rect', pts: [g.anchor, snap(c, 'rect', e.shiftKey)] });
      else if (g.handle >= 0 && draft) edit.setDraft({ ...draft, pts: draft.pts.map((p, n) => (n === g.handle ? snap(c, draft.kind, e.shiftKey) : p)) });
    }
  };

  const onTap = (g, e) => {
    const active = tool, c = g.c, now = performance.now();
    // doble clic: el segundo toque llega enseguida, en el mismo sitio y sobre la forma tal como la dejó el primero
    const dbl = now - lastTap.current.t < 380 && Math.hypot(c.x - lastTap.current.x, c.y - lastTap.current.y) < 12 && lastTap.current.len === (draft?.pts?.length ?? 0);
    lastTap.current = { t: now, x: c.x, y: c.y, len: -1 };
    if (active.kind === 'wand') { edit.setDraft({ kind: 'wand', seed: { i: c.i, j: c.j } }); return; }
    if (active.shape === 'rect') return;                              // el rectángulo se arrastra
    const kind = active.shape;
    const open = draft && draft.kind === kind && !draft.done;
    if (open && dbl) { lastTap.current.t = 0; edit.applyDraft(); return; }       // doble clic = confirmar
    if (open && kind === 'polygon' && g.handle === 0 && draft.pts.length >= 3) { edit.applyDraft(); return; }   // cerrar en el primer vértice
    if (open && g.handle >= 0) return;
    if (draft?.done && g.handle >= 0) return;
    const p = snap(c, kind, e.shiftKey);
    lastTap.current.len = open ? draft.pts.length + 1 : 1;
    edit.setDraft(open ? { ...draft, pts: [...draft.pts, p] } : { kind, pts: [p] });
  };

  const onPointerUp = e => {
    touches.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if (g.type === 'pinch') { if (touches.current.size < 2) { gesture.current = null; suppressClick.current = performance.now() + 350; } return; }
    if (e.pointerId !== g.id) return;
    if (g.type === 'stroke') { endStroke(e.type === 'pointercancel' && e.pointerType === 'touch' && touches.current.size > 0); return; }
    gesture.current = null;
    if (g.type === 'pan') { setPanning(false); if (g.soft && g.moved) suppressClick.current = performance.now() + 350; return; }
    if (g.type === 'tap' && !g.moved && e.type === 'pointerup') onTap(g, e);
    paintOver();
  };
  const onPointerEnter = () => { overMap.current = true; };
  const onPointerLeave = () => { overMap.current = false; cursor.current = null; if (ringRef.current) ringRef.current.style.opacity = '0'; onHover?.(null, null); paintOver(); };
  const onClick = e => {
    if (mode !== 'pick' || e.target.closest?.('[data-mapui]')) return;
    if (performance.now() < suppressClick.current) { suppressClick.current = 0; return; }   // era el final de un arrastre
    const c = locate(e);
    onPick?.(c.i, c.j);
  };

  // rueda: zoom alrededor del cursor (listener nativo no pasivo para poder evitar el scroll)
  useEffect(() => {
    const el = mapRef.current;
    if (!el) return undefined;
    const onWheel = e => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 33 : 1;
      zoomAt(Math.exp(-clamp(e.deltaY * unit, -240, 240) * (e.ctrlKey ? 0.01 : 0.0022)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // Espacio = mano para desplazar (mientras el puntero está sobre el mapa)
  useEffect(() => {
    if (!editing) return undefined;
    const typing = el => /^(INPUT|SELECT|TEXTAREA)$/.test(el?.tagName ?? '') || el?.isContentEditable;
    const down = e => {
      if (e.key !== ' ' || typing(e.target) || !overMap.current) return;
      e.preventDefault();
      if (e.target?.tagName === 'BUTTON') e.target.blur();              // que el Espacio no «pulse» el botón enfocado
      if (!spaceRef.current) { spaceRef.current = true; setPanning(true); }
    };
    const up = e => { if (e.key === ' ' && spaceRef.current) { spaceRef.current = false; if (gesture.current?.type !== 'pan') setPanning(false); } };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); spaceRef.current = false; };
  }, [editing]);

  const onKeyDown = e => {
    const step = e.shiftKey ? 10 : 1;
    const cur = kb ?? { i: clamp(Math.floor(view.cx * nx), 0, nx - 1), j: clamp(Math.floor(view.cy * ny), 0, ny - 1) };
    let next = null;
    if (e.key === 'ArrowLeft')  next = { i: Math.max(0, cur.i - step), j: cur.j };
    if (e.key === 'ArrowRight') next = { i: Math.min(nx - 1, cur.i + step), j: cur.j };
    if (e.key === 'ArrowUp')    next = { i: cur.i, j: Math.max(0, cur.j - step) };
    if (e.key === 'ArrowDown')  next = { i: cur.i, j: Math.min(ny - 1, cur.j + step) };
    if (next) {
      e.preventDefault(); setKb(next); onHover?.(next.i, next.j);
      if (zoomed) {                                                    // el cursor arrastra la vista si se sale
        const fx = (next.i + 0.5) / nx, fy = (next.j + 0.5) / ny, half = 0.5 / view.z;
        if (Math.abs(fx - view.cx) > half * 0.9 || Math.abs(fy - view.cy) > half * 0.9) setView(v => ({ z: v.z, cx: fx, cy: fy }));
      }
      return;
    }
    if (e.key !== 'Enter' || e.target !== e.currentTarget) return;
    if (mode === 'pick') { e.preventDefault(); onPick?.(cur.i, cur.j); setKb(cur); return; }
    // sin cursor de teclado a la vista (se viene de usar el puntero) Intro no actúa «en el centro»:
    // se deja pasar y el atajo global confirma la forma en curso
    if (!editing || !kb) return;
    if (tool.kind === 'brush') {
      e.preventDefault();
      const ctx = makeCtx(cur.i, cur.j, e);
      tool.onDown?.(ctx); tool.onUp?.(ctx);
      if (tool.modifies) edit.commit(tool.id);
      return;
    }
    const c = { fx: cur.i + 0.5, fy: cur.j + 0.5 };
    if (tool.kind === 'wand') {
      if (draft?.seed?.i === cur.i && draft.seed.j === cur.j) return;  // segunda vez: confirma (lo hace el atajo global)
      e.preventDefault(); edit.setDraft({ kind: 'wand', seed: { ...cur } }); return;
    }
    const kind = tool.shape, p = snap(c, kind, false);
    const same = q => q && q.x === p.x && q.y === p.y;
    if (kind === 'rect') {
      if (!draft) { e.preventDefault(); edit.setDraft({ kind, pts: [p] }); }
      else if (draft.pts.length === 1 && !same(draft.pts[0])) { e.preventDefault(); edit.setDraft({ kind, pts: [draft.pts[0], p] }); }
      return;
    }
    const open = draft && draft.kind === kind && !draft.done;
    if (open && same(draft.pts.at(-1))) return;                         // mismo sitio dos veces: confirma
    e.preventDefault();
    edit.setDraft(open ? { ...draft, pts: [...draft.pts, p] } : { kind, pts: [p] });
  };

  const ringD = Math.max(8, 2 * (options?.radius ?? 0) * ppm);
  const showRing = editing && tool.cursor === 'ring';
  const info = editing ? edit.draftInfo : null;
  const canApply = !!draft && tool?.modifies && (draft.kind !== 'rect' || draft.pts.length === 2) && (draft.kind !== 'polygon' || draft.pts.length >= 3);
  const draftText = !info ? '' : info.kind === 'polyline'
    ? t('edit.draft.line', { n: info.vertices, m: fmtKm(info.length, lang) })
    : t('edit.draft.area', { n: info.cells, a: fmtArea(info.area, lang) });

  return (
    <div ref={mapRef} className={`map map--${mode}${zoomed ? ' is-zoomed' : ''}${panning ? ' is-pan is-panning' : ''}${editing ? ` map--cur-${tool.cursor}` : ''}`}
      style={{ width: w, height: h }} role="application" tabIndex={0} aria-label={label}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp} onLostPointerCapture={onPointerUp} onPointerLeave={onPointerLeave}
      onPointerEnter={onPointerEnter}
      onAuxClick={e => e.preventDefault()}
      onClick={onClick} onKeyDown={onKeyDown} onBlur={e => { if (e.target === e.currentTarget) setKb(null); }}>
      <div className="map__world" style={{ width: w, height: h, transform: `translate(${ox}px, ${oy}px) scale(${view.z})` }}>
        <canvas ref={setRefs} className="map__base" width={nx} height={ny} />
        {showDiff && <canvas ref={diffRef} className="map__diff" width={nx} height={ny} style={{ opacity: edit.layers.diffOpacity }} />}
        {editing && <canvas ref={prevRef} className="map__preview" width={nx} height={ny} />}
        {children}
      </div>
      {decor?.(g0)}
      {editing && <canvas ref={overRef} className="map__over" />}
      {showRing && <div ref={ringRef} className="map__ring" style={{ width: ringD, height: ringD, marginLeft: -ringD / 2, marginTop: -ringD / 2 }} />}
      {kb && (
        <div className="map__kb" style={{ left: (kb.i + 0.5) * cellW + ox, top: (kb.j + 0.5) * cellH + oy,
          width: showRing ? ringD : 18, height: showRing ? ringD : 18 }} />
      )}
      {(
        <div className={`map__zoom${zoomed ? '' : ' is-idle'}`} data-mapui role="group" aria-label={t('edit.zoom')}>
          <IconButton icon="zoomIn" variant="default" className="map__zoombtn" label={t('edit.zoomIn')} onClick={() => zoomAt(1.6)} disabled={view.z >= zMax - 1e-6} />
          <IconButton icon="zoomOut" variant="default" className="map__zoombtn" label={t('edit.zoomOut')} onClick={() => zoomAt(1 / 1.6)} disabled={!zoomed} />
          {zoomed && <IconButton icon="fit" variant="default" label={t('edit.zoomFit')} onClick={resetView} />}
          {zoomed && <span className="map__zoomval" aria-live="polite">×{fmtNum(view.z, view.z < 10 ? 1 : 0, lang)}</span>}
        </div>
      )}
      {editing && draft && tool.modifies && (
        <div className="map__draft" data-mapui role="group" aria-label={t(`edit.${tool.id}`)}>
          <Button variant="primary" size="sm" icon="check" onClick={edit.applyDraft} disabled={!canApply} data-act="apply">{t('edit.apply')}</Button>
          <IconButton icon="close" variant="default" size="sm" label={t('edit.cancel')} onClick={edit.cancelDraft} data-act="cancel" />
          {draftText && <span className="map__draftinfo">{draftText}</span>}
        </div>
      )}
    </div>
  );
}

function fmtArea(a, lang) {
  return a >= 1e6 ? `${fmtNum(a / 1e6, 2, lang)} km²` : a >= 1e4 ? `${fmtNum(a / 1e4, 2, lang)} ha` : `${fmtNum(a, 0, lang)} m²`;
}
