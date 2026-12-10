import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BathyHistory } from '../../tools/bathyHistory.js';
import { BATHY_TOOLS, defaultOptions, draftSelection, findTool, optionRange } from '../../tools/bathyTools.js';
import {
  changeStats, diffSummary, limitSlope, maxAbsDiff, minWaterDepth, polygonArea, polylineLength, rectPoints,
  sampleProfile, scaleDepths, shiftSeaLevel, smoothGlobal,
} from '../../tools/bathyOps.js';
import { copyInto } from '../../utils/forcingDefaults.js';
import { niceCeil } from '../../utils/simColors.js';

// Estado y acciones del paso «Batimetría»: herramienta activa y sus opciones, forma en
// curso (vértices), vista previa, historial (deshacer/rehacer por rectángulos), capas de
// lectura (isóbatas, diferencias), perfil transversal y resumen de cambios. App solo lo
// instancia y reparte el objeto a EditBar, BathyCanvas, BathyPanel y ProfileDock.
//
//   bathy      Float32Array mutable de useGrid (cambia de identidad al cargar un dominio)
//   onChange   se llama cada vez que el fondo queda distinto (para reinicializar el solver)
//   active     true en el paso «Batimetría» sin diálogos abiertos (atajos de teclado)

const METRIC_KEYS = ['radius', 'width', 'sigma', 'gSigma'];       // dependen del tamaño de celda
const ISO_STEPS = [0.5, 1, 2, 5, 10, 20, 50, 100];
// «escribiendo» = campos de texto y desplegables; un deslizador o una casilla con el foco no deben tragarse los atajos
const isTyping = el => {
  const tag = el?.tagName;
  if (tag === 'INPUT') return !/^(range|checkbox|radio|button)$/.test(el.type);
  return tag === 'SELECT' || tag === 'TEXTAREA' || !!el?.isContentEditable;
};

// Copia original e historial de cada array de batimetría. Se crean la primera vez que se ve
// el array (recién instalado por useGrid, aún sin editar) y viven lo que viva el array: un
// WeakMap y no useMemo, porque React puede descartar un memo y recalcularlo, y entonces la
// «original» sería la batimetría ya editada.
const STORES = new WeakMap();
function storeFor(bathy, nx) {
  let s = STORES.get(bathy);
  if (!s) {
    const history = new BathyHistory();
    history.attach(bathy, nx);
    s = { original: bathy.slice(), history };
    STORES.set(bathy, s);
  }
  return s;
}

function applyGlobal(kind, bathy, grid, o) {
  if (kind === 'minDepth')  return { n: minWaterDepth(bathy, o.gMin) };
  if (kind === 'scale')     return { n: scaleDepths(bathy, o.gScale) };
  if (kind === 'rise')      { const r = shiftSeaLevel(bathy, o.gRise); return { n: bathy.length, ...r }; }
  if (kind === 'smoothAll') { smoothGlobal(bathy, grid, o.gSigma, { keepCoast: o.keepCoast }); return {}; }
  if (kind === 'slope')     { const r = limitSlope(bathy, grid, o.gSlope); return { n: r.changed, sweeps: r.sweeps }; }
  return {};
}

export function useBathyEdit({ bathy, grid, bbox, rotation = 0, active, onChange, toast, t }) {
  const [tool, setToolId] = useState('dig');
  const toolDef = findTool(tool);

  // ── opciones (los valores en metros se recalculan al cambiar de rejilla) ──
  const gridKey = `${grid.nx}x${grid.ny}:${grid.dx}:${grid.dy}`;
  const [over, setOver] = useState({ key: '', v: {} });
  const options = useMemo(() => {
    const v = { ...over.v };
    if (over.key !== gridKey) for (const k of METRIC_KEYS) delete v[k];
    return { ...defaultOptions(grid), ...v };
  }, [grid, over, gridKey]);
  const setOption = useCallback((key, value) => setOver(o => {
    const v = { ...o.v };
    if (o.key !== gridKey) for (const k of METRIC_KEYS) delete v[k];
    v[key] = value;
    return { key: gridKey, v };
  }), [gridKey]);

  // ── original e historial: ligados a la identidad del array ──
  const { original, history } = storeFor(bathy, grid.nx);
  const [rev, setRev] = useState(0);
  const changeRef = useRef(onChange);
  useEffect(() => { changeRef.current = onChange; }, [onChange]);
  const touch = useCallback(() => { setRev(r => r + 1); changeRef.current?.(); }, []);
  const busyRef = useRef(false);            // hay un trazo de pincel a medias

  // ── forma en curso (por herramienta; la línea del perfil sobrevive al cambiar de herramienta) ──
  const [shape, setShape] = useState({ owner: null, d: null });
  const [line, setLine] = useState({ owner: null, d: null });
  const isProfile = tool === 'profile';
  const profileLine = line.owner === bathy ? line.d : null;
  const draft = isProfile ? profileLine : (shape.owner === bathy ? shape.d : null);
  const setDraft = useCallback(d => (isProfile ? setLine : setShape)({ owner: bathy, d }), [isProfile, bathy]);
  // elegir otra herramienta descarta la forma en curso; volver a pulsar la misma, no
  const setTool = useCallback(id => setToolId(cur => { if (cur !== id) setShape({ owner: null, d: null }); return id; }), []);

  // ── capas de lectura ──
  const [layers, setLayers] = useState({ iso: false, isoStep: 5, diff: false, diffOpacity: 0.85, history: false });
  const setLayer = useCallback((key, value) => setLayers(l => ({ ...l, [key]: typeof value === 'function' ? value(l[key]) : value })), []);

  // ── derivados ──
  const hist = useMemo(() => ({ ...history.list(), canUndo: history.canUndo, canRedo: history.canRedo }),
    // `rev` es lo que cambia cuando el historial (objeto mutable) se mueve
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, rev]);
  const summary = useMemo(() => diffSummary(bathy, original, grid),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bathy, original, grid, rev]);
  const diffLimit = useMemo(() => (layers.diff ? niceCeil(maxAbsDiff(bathy, original)) || 1 : 1),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bathy, original, layers.diff, rev]);

  // vista previa: la herramienta se aplica sobre una copia
  const preview = useMemo(() => {
    if (!draft || !toolDef.modifies || !toolDef.apply) return null;
    if (draft.kind === 'rect' && draft.pts.length < 2) return null;
    const after = bathy.slice();
    toolDef.apply(after, grid, draft, options, original);
    const sel = draftSelection(bathy, grid, draft, options);
    return { after, sel, stats: changeStats(after, bathy, grid) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, toolDef, options, bathy, grid, original, rev]);

  // medidas de la forma en curso (metros reales)
  const draftInfo = useMemo(() => {
    if (!draft) return null;
    if (draft.kind === 'wand') return { kind: 'wand', cells: preview?.sel?.count ?? 0, area: (preview?.sel?.count ?? 0) * grid.dx * grid.dy };
    if (draft.kind === 'polyline') return { kind: 'polyline', vertices: draft.pts.length, length: polylineLength(grid, draft.pts) };
    const pts = draft.kind === 'rect' ? (draft.pts.length === 2 ? rectPoints(draft.pts[0], draft.pts[1]) : []) : draft.pts;
    const info = { kind: draft.kind, vertices: draft.pts.length, area: polygonArea(grid, pts), cells: preview?.sel?.count ?? 0 };
    if (draft.kind === 'rect' && draft.pts.length === 2) {
      info.width = Math.abs(draft.pts[1].x - draft.pts[0].x) * grid.dx; info.height = Math.abs(draft.pts[1].y - draft.pts[0].y) * grid.dy;
    }
    return info;
  }, [draft, preview, grid]);

  const profile = useMemo(() => (profileLine && profileLine.pts.length >= 2 ? sampleProfile(bathy, original, grid, profileLine.pts, { bbox, rotation }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profileLine, bathy, original, grid, bbox, rotation, rev]);

  // ── acciones ──
  const commit = useCallback((label, meta) => { const e = history.commit(bathy, label, meta); if (e) touch(); return e; }, [history, bathy, touch]);
  const cancelStroke = useCallback(() => { history.rollback(bathy); setRev(r => r + 1); }, [history, bathy]);
  const undo = useCallback(() => { if (!busyRef.current && history.undo(bathy)) touch(); }, [history, bathy, touch]);
  const redo = useCallback(() => { if (!busyRef.current && history.redo(bathy)) touch(); }, [history, bathy, touch]);
  const goTo = useCallback(n => { if (!busyRef.current && history.goTo(bathy, n)) touch(); }, [history, bathy, touch]);
  const restoreOriginal = useCallback(() => {
    if (busyRef.current) return;
    copyInto(bathy, original);
    if (history.commit(bathy, 'restoreAll')) { touch(); toast?.(t('edit.restored')); }
  }, [bathy, original, history, touch, toast, t]);

  const cancelDraft = useCallback(() => setDraft(null), [setDraft]);
  const applyDraft = useCallback(() => {
    if (!draft) return;
    if (!toolDef.modifies) { setDraft({ ...draft, done: true }); return; }
    if (draft.kind === 'rect' && draft.pts.length < 2) return;
    if ((draft.kind === 'polygon' && draft.pts.length < 3) || (draft.kind === 'polyline' && draft.pts.length < 1)) return;
    toolDef.apply(bathy, grid, draft, options, original);
    const e = history.commit(bathy, tool, tool === 'line' ? options.lineMode : toolDef.kind === 'brush' ? null : options.areaAction);
    setDraft(null);
    if (e) touch(); else toast?.(t('edit.noChange'), 'warn');
  }, [draft, toolDef, bathy, grid, options, original, history, tool, setDraft, touch, toast, t]);
  const popVertex = useCallback(() => {
    if (!draft) return;
    if (draft.kind === 'polyline' || draft.kind === 'polygon') setDraft(draft.pts.length > 1 ? { ...draft, pts: draft.pts.slice(0, -1), done: false } : null);
    else setDraft(null);
  }, [draft, setDraft]);

  const runGlobal = useCallback(kind => {
    if (busyRef.current) return;
    const r = applyGlobal(kind, bathy, grid, options);
    const e = history.commit(bathy, kind);
    if (!e) { toast?.(t('edit.noChange'), 'warn'); return; }
    touch();
    toast?.(t(`bathy.global.done.${kind}`, { n: e.cells, flooded: r.flooded ?? 0, dried: r.dried ?? 0 }));
  }, [bathy, grid, options, history, touch, toast, t]);

  // ── atajos de teclado del paso ──
  const canvasApi = useRef(null);           // { zoomBy(f), resetView(), centreOn(i, j) } — lo rellena BathyCanvas
  const registerCanvas = useCallback(api => { canvasApi.current = api; }, []);
  // zoom y desplazamiento del mapa, para quien no es el lienzo (atajos de App, lista de sondas)
  const viewApi = useMemo(() => ({
    zoomBy: f => canvasApi.current?.zoomBy(f),
    resetView: () => canvasApi.current?.resetView(),
    centreOn: (i, j) => canvasApi.current?.centreOn(i, j),
  }), []);
  const setBusy = useCallback(v => { busyRef.current = !!v; }, []);
  const keys = useRef(null);
  useEffect(() => { keys.current = { active, draft, options, grid, tool, setOption, setTool, setLayer, applyDraft, cancelDraft, popVertex, undo, redo }; });
  useEffect(() => {
    const onKey = e => {
      const k = keys.current;
      if (!k?.active || e.defaultPrevented || isTyping(e.target)) return;
      // [ y ] ANTES de mirar modificadores: en el teclado español son AltGr (llegan con Ctrl+Alt)
      if (e.key === '[' || e.key === ']') {
        const key = k.tool === 'line' ? 'width' : 'radius';
        const r = optionRange(key, k.grid), dir = e.key === ']' ? 1 : -1;
        const cur = k.options[key], stepM = Math.max(r.step, Math.round(cur * 0.15 / r.step) * r.step);
        k.setOption(key, Math.min(r.max, Math.max(r.min, Math.round((cur + dir * stepM) / r.step) * r.step)));
        e.preventDefault(); return;
      }
      // Ctrl+Z / Ctrl+Y con el foco en un deslizador o una casilla: el atajo general de App los
      // toma por «escribir» y no deshace; aquí sí (en campos de texto manda el deshacer del navegador)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.target?.tagName === 'INPUT') {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) { e.preventDefault(); k.undo(); } else if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); k.redo(); }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target?.tagName, onControl = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY';
      if (e.key === 'Escape' && k.draft) { e.preventDefault(); k.cancelDraft(); return; }
      if (e.key === 'Enter' && k.draft && !onControl) { e.preventDefault(); k.applyDraft(); return; }
      if ((e.key === 'Backspace' || e.key === 'Delete') && k.draft) { e.preventDefault(); k.popVertex(); return; }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); canvasApi.current?.zoomBy(1.5); return; }
      if (e.key === '-') { e.preventDefault(); canvasApi.current?.zoomBy(1 / 1.5); return; }
      if (e.key === '0') { e.preventDefault(); canvasApi.current?.resetView(); return; }
      const key = e.key.length === 1 ? e.key.toLowerCase() : '';
      if (!key) return;
      if (key === 'c') { e.preventDefault(); k.setLayer('diff', v => !v); return; }
      if (key === 'b') { e.preventDefault(); k.setLayer('iso', v => !v); return; }
      if (key === 'h') { e.preventDefault(); k.setLayer('history', v => !v); return; }
      const def = BATHY_TOOLS.find(tl => tl.key === key);
      if (def) { e.preventDefault(); k.setTool(def.id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return {
    tool, toolDef, setTool, options, setOption, grid, bbox, bathy, original, history,
    draft, setDraft, draftInfo, preview, applyDraft, cancelDraft, popVertex,
    profileLine, profile, clearProfile: () => setLine({ owner: null, d: null }),
    layers, setLayer, diffLimit, isoSteps: ISO_STEPS,
    hist, summary, dirty: summary.cells > 0, rev,
    commit, cancelStroke, undo, redo, goTo, restoreOriginal, runGlobal, setBusy, registerCanvas, viewApi,
  };
}
