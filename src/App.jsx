import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGrid } from './hooks/useGrid';
import { useSWE } from './hooks/useSWE';
import { useRecorder } from './hooks/useRecorder';
import { useElementSize } from './hooks/useElementSize.js';
import { useI18n } from './i18n/context.js';
import { fitStage, COLORBAR_W, COLORBAR_W_NARROW } from './utils/stageSize.js';
import { SEA_STOPS, bathyExtremes } from './utils/colormap.js';
import { AutoScale, PROBE_COLORS, VARIABLES, fieldMax, fieldValue, paletteOf, resolveRange } from './utils/simColors.js';
import { DEFAULT_FORCING, DEFAULT_SIM, MAX_PROBES, RESET_KEYS, bathyStats, forcingForGrid } from './utils/forcingDefaults.js';
import { varLabel } from './utils/orientation.js';
import { fmtClock, fmtKm, fmtNum, fmtSig, pickUnit } from './utils/format.js';
import { fmtMetres } from './utils/geo.js';
import { exportScenario } from './utils/scenarioFile.js';
import { exportBathy } from './utils/bathyFile.js';
import { loadScenarioFromUrl, readScenarioParams } from './utils/scenarioUrl.js';
import { errorText } from './utils/notices.js';
import { buildSeries, cellLonLat, seriesToCsv } from './utils/series.js';
import { composeFrame, frameSize } from './utils/composeFrame.js';
import { saveBlob, stamp } from './utils/download.js';
import { IDENT, cellToScreen, viewGeom, visibleCells } from './utils/mapView.js';
import { initialLimiter, stepLimiter } from './utils/limiterChip.js';
import { profileCsv } from './tools/bathyOps.js';
import { useBathyEdit } from './components/bathy/useBathyEdit.js';
import ProfileDock from './components/bathy/ProfileDock.jsx';
import TopBar from './components/TopBar.jsx';
import BathyCanvas from './components/BathyCanvas.jsx';
import SimOverlay from './components/SimOverlay.jsx';
import Colorbar from './components/Colorbar.jsx';
import MapDecor from './components/MapDecor.jsx';
import Transport from './components/Transport.jsx';
import EditBar from './components/EditBar.jsx';
import DomainSetup from './components/DomainSetup.jsx';
import WelcomeModal from './components/WelcomeModal.jsx';
import DomainPanel from './components/panels/DomainPanel.jsx';
import BathyPanel from './components/panels/BathyPanel.jsx';
import SimPanel from './components/panels/SimPanel.jsx';
import AnalysisPanel from './components/panels/AnalysisPanel.jsx';
import AnalysisDock from './components/analysis/AnalysisDock.jsx';
import Toasts from './components/ui/Toasts.jsx';
import Icon from './components/ui/Icon.jsx';
import { Button } from './components/ui/controls.jsx';

const HIDE_WELCOME_KEY = 'bay-sandbox:hideWelcome';
const STEPS = ['domain', 'bathy', 'sim', 'analysis'];
const isSimStep = s => s === 'sim' || s === 'analysis';
const pickReset = f => Object.fromEntries(RESET_KEYS.map(k => [k, f[k]]));
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
let probeSeq = 0;
const newProbeId = () => `p${Date.now().toString(36)}${(probeSeq++).toString(36)}`;

function readTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'light' || attr === 'dark') return attr;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function scenarioCfg(sc, fallbackName) {
  return {
    type: 'scenario', data: sc.bathy, nx: sc.grid.nx, ny: sc.grid.ny, dx: sc.grid.dx, dy: sc.grid.dy, bbox: sc.bbox, rotation: sc.rotation,
    forcing: sc.forcing, sim: sc.sim, probes: sc.probes, source: sc.source, name: sc.name || fallbackName,
    notices: (sc.warnings ?? []).map(w => ({ level: 'info', ...w })),
  };
}

export default function App() {
  const { t, lang } = useI18n();
  const { grid, bathy, bbox, rotation, tick, geometry, loadBathy, loadPreset } = useGrid();
  const {
    eta, uField, vField, simTime, isRunning, isReady, unstable, info, diag, seriesVersion,
    initSolver, start, pause, reset, setForcing: pushForcing, stepOnce, setSpeed, setProbes: pushProbes,
    getProbeSeries, requestSeries, setAnalysis, requestMaps, dispose,
  } = useSWE();

  const urlParams = useMemo(() => readScenarioParams(window.location.search), []);

  // ── estado de la interfaz ──────────────────────────────────────────────────
  const [step, setStep]         = useState('domain');
  const [domain, setDomain]     = useState({ kind: 'preset', name: null, presetId: 'bay', source: null, notices: [], filled: null });
  const [setup, setSetup]       = useState(null);           // null | { tab } → diálogo de dominio abierto
  const [urlError, setUrlError] = useState('');
  const [busyExample, setBusyExample] = useState(false);
  const [showWelcome, setShowWelcome] = useState(() => {
    if (urlParams.scenario) return false;                   // un enlace a un caso no se tapa con la guía
    try { return localStorage.getItem(HIDE_WELCOME_KEY) !== '1'; } catch { return true; }
  });
  const [toasts, setToasts]     = useState([]);
  const [theme, setTheme]       = useState(readTheme);
  const [sheetOpen, setSheetOpen] = useState(false);        // inspector como hoja inferior (móvil/tableta)

  // edición de batimetría
  const [showFilled, setShowFilled] = useState(true);
  const [bathyVersion, setBathyVersion] = useState(0);
  const installedRef = useRef(null);
  const afterLoadRef = useRef(null);

  // simulación
  const [forcing, setForcingState] = useState(DEFAULT_FORCING);
  const [sim, setSimState]      = useState(DEFAULT_SIM);
  const [initMark, setInitMark] = useState(null);           // { version, viscosity, reset } del último init/reset
  const [maps, setMaps]         = useState(null);
  const [rate, setRate]         = useState(0);
  const [hover, setHover]       = useState(null);
  const [lim, setLim]           = useState(initialLimiter);  // aviso «limitadores» con histéresis
  const limIn = useRef({ sample: null, heavyAt: 20, live: false });
  const clearLim = useCallback(() => { limIn.current.sample = null; setLim(initialLimiter()); }, []);
  const setF   = useCallback(patch => setForcingState(f => ({ ...f, ...patch })), []);
  const setSim = useCallback(patch => setSimState(s => ({ ...s, ...patch })), []);

  // análisis
  const [probes, setProbes]     = useState([]);
  const [activeProbe, setActiveProbe] = useState(null);
  const [armed, setArmed]       = useState(false);          // «colocar sonda» en el paso Simular
  const [dockOpen, setDockOpen] = useState(false);
  const [dockTab, setDockTab]   = useState('series');
  const [seriesVar, setSeriesVar] = useState('eta');
  const [analysis, setAnalysisData] = useState({ series: [], signal: null, dt: 0, t0: 0 });
  const [seriesKick, setSeriesKick] = useState(0);

  const simStep = isSimStep(step);
  const fieldOn = simStep && isReady && !!eta && eta.length === grid.nx * grid.ny;
  const variable = sim.variable;

  // ── avisos breves ──────────────────────────────────────────────────────────
  const dismissToast = useCallback(id => setToasts(list => list.filter(x => x.id !== id)), []);
  const toast = useCallback((text, level = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts(list => [...list.slice(-3), { id, text, level }]);
    setTimeout(() => dismissToast(id), level === 'danger' ? 12000 : 6500);
  }, [dismissToast]);

  // ── tema (misma clave que el sitio) ────────────────────────────────────────
  const toggleTheme = useCallback(() => {
    const next = theme === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch { /* bloqueado */ }
    setTheme(next);
  }, [theme]);

  // ── tamaño del mapa: lo que de verdad deja libre el layout ─────────────────
  const [mapBox, setMapBox] = useState(null);
  const box = useElementSize(mapBox);
  const narrow = box.w > 0 && box.w < 520;
  const stage = useMemo(
    () => fitStage(box.w || 600, box.h || 400, grid.nx, grid.ny, grid.dx, grid.dy, narrow ? COLORBAR_W_NARROW : COLORBAR_W),
    [box.w, box.h, grid.nx, grid.ny, grid.dx, grid.dy, narrow]);

  // ── datos derivados de la batimetría ───────────────────────────────────────
  const stats = useMemo(() => bathyStats(bathy),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bathy, bathyVersion]);
  const extremes = useMemo(() => bathyExtremes(bathy),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bathy, bathyVersion, tick]);

  // ── solver: inicializar, reiniciar, parar ──────────────────────────────────
  const applySpeed = useCallback(s => {
    if (s === 'batch' || s === 'max') setSpeed(s); else setSpeed('factor', Number(s) || 1);
  }, [setSpeed]);

  // El forzamiento de la interfaz lleva rumbos GEOGRÁFICOS; el solver cree que «arriba» de
  // la rejilla es el norte. `gridForcing` es lo ÚNICO que se envía al worker (init, reset y
  // setForcing) y nunca se guarda: escenarios, CSV y paneles usan `forcing`.
  const gridForcing = useMemo(() => forcingForGrid(forcing, rotation), [forcing, rotation]);

  const doInit = useCallback(() => {
    initSolver(bathy, grid.nx, grid.ny, grid.dx, grid.dy, gridForcing, { viscosity: sim.viscosity });
    // un worker recién inicializado no conserva ritmo ni análisis: se reenvía todo
    pushProbes(probes.map(p => ({ id: p.id, i: p.i, j: p.j })));
    applySpeed(sim.speed);
    setAnalysis({ maps: true, arrival_threshold: sim.arrival_threshold });
    setInitMark({ version: bathyVersion, viscosity: sim.viscosity, reset: pickReset(forcing) });
    clearLim();
    setMaps(null);
    setSeriesKick(k => k + 1);
  }, [initSolver, bathy, grid, forcing, gridForcing, sim.viscosity, sim.speed, sim.arrival_threshold, probes, pushProbes, applySpeed, setAnalysis, bathyVersion, clearLim]);

  const needsReset = isReady && !!initMark && (
    RESET_KEYS.some(k => forcing[k] !== initMark.reset[k]) || sim.viscosity !== initMark.viscosity);

  const handleReset = useCallback(() => {
    if (!isReady) return;
    if (!initMark || sim.viscosity !== initMark.viscosity || bathyVersion !== initMark.version) { doInit(); return; }
    clearLim();
    reset(gridForcing);                              // para el bucle y aplica la condición inicial actual
    setInitMark(m => ({ ...m, reset: pickReset(forcing) }));
    setMaps(null);
    setSeriesKick(k => k + 1);
  }, [isReady, initMark, sim.viscosity, bathyVersion, doInit, reset, forcing, gridForcing, clearLim]);

  // parámetros que el worker acepta en marcha
  useEffect(() => { if (isReady) pushForcing(gridForcing); }, [gridForcing, isReady, pushForcing]);
  useEffect(() => { if (isReady) applySpeed(sim.speed); }, [sim.speed, isReady, applySpeed]);
  useEffect(() => { if (isReady) setAnalysis({ maps: true, arrival_threshold: sim.arrival_threshold }); }, [sim.arrival_threshold, isReady, setAnalysis]);
  const probesKey = probes.map(p => `${p.id}:${p.i}:${p.j}`).join('|');
  useEffect(() => {
    if (isReady) pushProbes(probes.map(p => ({ id: p.id, i: p.i, j: p.j })));
    // la lista solo se reenvía cuando cambian las posiciones, no al renombrar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probesKey, isReady, pushProbes]);

  // ritmo real (s simulados por s de reloj), medido cada segundo
  const simTimeRef = useRef(0);
  useEffect(() => { simTimeRef.current = simTime; }, [simTime]);
  useEffect(() => {
    if (!isRunning) return undefined;
    let last = { t: performance.now(), s: simTimeRef.current };
    const id = setInterval(() => {
      const now = performance.now(), s = simTimeRef.current;
      setRate((s - last.s) / Math.max(0.001, (now - last.t) / 1000));
      last = { t: now, s };
    }, 1000);
    return () => clearInterval(id);
  }, [isRunning]);

  // mapas acumulados: solo se piden mientras se muestran, una vez por segundo
  const wantsMaps = fieldOn && VARIABLES[variable].source === 'maps';
  useEffect(() => {
    if (!wantsMaps) return undefined;
    let alive = true;
    const ask = () => requestMaps().then(m => { if (alive && m?.etaMax) setMaps(m); });
    ask();
    const id = setInterval(ask, 1000);
    return () => { alive = false; clearInterval(id); };
  }, [wantsMaps, requestMaps, initMark]);

  // ── series de las sondas (copia, como mucho 2 veces por segundo) ───────────
  const seriesTimer = useRef(null);
  const probesRef = useRef(probes);
  useEffect(() => { probesRef.current = probes; }, [probes]);
  useEffect(() => {
    if (seriesTimer.current) return;
    seriesTimer.current = setTimeout(() => {
      seriesTimer.current = null;
      setAnalysisData(buildSeries(getProbeSeries(), probesRef.current));
    }, 450);
  }, [seriesVersion, probes, seriesKick, getProbeSeries]);
  useEffect(() => () => { clearTimeout(seriesTimer.current); seriesTimer.current = null; }, []);

  // ── edición de batimetría: herramientas, historial, capas y perfil (components/bathy/useBathyEdit.js) ──
  const bumpBathy = useCallback(() => setBathyVersion(v => v + 1), []);
  const edit = useBathyEdit({ bathy, grid, bbox, rotation, active: step === 'bathy' && !setup && !showWelcome, onChange: bumpBathy, toast, t });
  const saveProfile = useCallback(async () => {
    if (!edit.profile) return;
    const csv = profileCsv(edit.profile, { name: domain.name ?? domain.kind, grid });
    await saveBlob(new Blob([csv], { type: 'text/csv' }), `bay-sandbox-profile-${stamp()}.csv`, t('bathy.profile.file'), '.csv', 'text/csv');
  }, [edit.profile, domain, grid, t]);

  // ── grabación e imagen ─────────────────────────────────────────────────────
  const baseCanvasRef = useRef(null);
  const overlayCanvasRef = useRef(null);

  const autoScale = useState(() => new AutoScale())[0];
  const fields = useMemo(() => (fieldOn ? { eta, u: uField, v: vField, bathy, maps: maps && maps.etaMax.length === eta.length ? maps : null } : null),
    [fieldOn, eta, uField, vField, bathy, maps]);
  const autoLimit = useMemo(() => {
    if (!fields) return 0;
    const src = VARIABLES[variable].source === 'maps' ? fields.maps : fields.eta;
    return autoScale.update(`${variable}|${initMark?.version}|${grid.nx}x${grid.ny}`, fieldMax(variable, fields, grid.nx * grid.ny), simTime, src);
  }, [fields, variable, autoScale, simTime, grid.nx, grid.ny, initMark]);
  const limit = sim.scale_mode === 'fixed' && sim.scale_fixed?.[variable] > 0 ? sim.scale_fixed[variable] : autoLimit;
  const range = resolveRange(variable, limit);

  const cbar = useMemo(() => {
    if (fieldOn) return { title: t(`var.${variable}.sym`), stops: paletteOf(variable).stops, lo: range.lo, hi: range.hi, base: VARIABLES[variable].unit };
    return { title: t('cbar.depth'), stops: [...SEA_STOPS].reverse(), lo: Math.min(extremes.minDepth, -1), hi: 0, base: 'm', sqrtDepth: true };
  }, [fieldOn, variable, range.lo, range.hi, extremes.minDepth, t]);

  // geometría de la vista del mapa (zoom/desplazamiento): la publica BathyCanvas; aquí solo
  // hace falta al componer la imagen o el vídeo, por eso va en una ref y no en estado
  const viewRef = useRef(null);
  const handleView = useCallback(g => { viewRef.current = g; }, []);

  // PNG y vídeo exportan LA VISTA (lo que se ve en el mapa, con su zoom), no el dominio entero
  const compose = useCallback((ctx, scale = 1) => {
    const g = viewRef.current && viewRef.current.w === stage.w && viewRef.current.nx === grid.nx ? viewRef.current : viewGeom(IDENT, stage.w, stage.h, grid.nx, grid.ny);
    const inView = p => p.x > -6 && p.y > -6 && p.x < stage.w + 6 && p.y < stage.h + 6;
    composeFrame(ctx, {
      mapW: stage.w, mapH: stage.h, scale, lang, src: visibleCells(g), zoom: g.z, rotation,
      base: baseCanvasRef.current, overlay: fieldOn ? overlayCanvasRef.current : null,
      cbar: cbar.sqrtDepth ? null : cbar,
      clock: fieldOn ? `t = ${fmtClock(simTime)}` : '',
      title: `${domain.name || t(`domain.kind.${domain.kind}`)} · ${fieldOn ? varLabel(variable, rotation, t) : t('step.bathy')}`,
      probes: fieldOn ? probes.map((p, n) => ({ ...cellToScreen(g, p.i + 0.5, p.j + 0.5), color: p.color, label: `${n + 1} · ${p.name}` })).filter(inView) : [],
    });
  }, [stage, grid.nx, grid.ny, lang, fieldOn, cbar, simTime, domain, variable, probes, t, rotation]);
  const recorder = useRecorder({ compose });

  // un fotograma de vídeo por tick (los lienzos hijos ya están pintados cuando corre este efecto)
  const recFrame = recorder.frame;
  useEffect(() => { recFrame(); }, [eta, maps, recFrame]);

  const toggleRecord = useCallback(() => {
    if (recorder.recording) { recorder.stop(); toast(t('export.saved')); return; }
    const { W, H } = frameSize(stage.w, stage.h, 1);
    const err = recorder.start(W, H);
    if (err) toast(t(`export.err.${err}`), 'danger');
  }, [recorder, stage.w, stage.h, toast, t]);

  const savePng = useCallback(() => {
    const scale = Math.max(2, Math.min(3, window.devicePixelRatio || 1));
    const { W, H } = frameSize(stage.w, stage.h, scale);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    compose(cv.getContext('2d'), scale);
    cv.toBlob(blob => { if (blob) saveBlob(blob, `bay-sandbox-${stamp()}.png`, 'PNG', '.png', 'image/png'); }, 'image/png');
  }, [compose, stage.w, stage.h]);

  // ── cambio de paso ─────────────────────────────────────────────────────────
  const goStep = useCallback(next => {
    if (next === step || !STEPS.includes(next)) return;
    const toSim = isSimStep(next), fromSim = isSimStep(step);
    if (fromSim && !toSim) { recorder.stop(); pause(); }
    if (next === 'bathy') dispose();                       // editar: el solver se suelta; la batimetría se conserva
    if (toSim && (!isReady || initMark?.version !== bathyVersion)) doInit();
    if (next === 'analysis') setDockOpen(true);
    setArmed(false);
    setStep(next);
  }, [step, recorder, pause, dispose, isReady, initMark, bathyVersion, doInit]);

  // ── carga de dominio ───────────────────────────────────────────────────────
  // Puede lanzar (useGrid rechaza rejillas inservibles): DomainSetup lo captura y lo enseña.
  const handleDomainLoad = useCallback((cfg, after) => {
    if (cfg.type === 'preset') loadPreset(cfg.presetId, cfg.nx, cfg.ny, cfg.lonSpan, cfg.latSpan, cfg.latCenter, cfg.presetOptions ?? {});
    else loadBathy(cfg.data, cfg.nx, cfg.ny, cfg.bbox, cfg.dx, cfg.dy, cfg.rotation ?? 0);
    recorder.stop();
    dispose();                                             // el solver del dominio anterior no sobrevive
    const scenario = cfg.type === 'scenario';
    if (scenario) {
      setForcingState({ ...DEFAULT_FORCING, ...(isObj(cfg.forcing) ? cfg.forcing : {}) });
      setSimState({ ...DEFAULT_SIM, ...(isObj(cfg.sim) ? cfg.sim : {}) });
    }
    setProbes(scenario && Array.isArray(cfg.probes)
      ? cfg.probes.slice(0, MAX_PROBES).map((p, n) => ({ id: newProbeId(), i: p.i, j: p.j, name: typeof p.name === 'string' && p.name ? p.name : `S${n + 1}`, color: p.color || PROBE_COLORS[n % PROBE_COLORS.length] }))
      : []);
    if (scenario && Array.isArray(cfg.probes) && cfg.probes.length) setDockOpen(true);   // un caso con sondas abre su serie
    setDomain({ kind: cfg.type, name: cfg.name ?? null, presetId: cfg.presetId ?? null, source: isObj(cfg.source) ? cfg.source : null,
                notices: cfg.notices ?? [], filled: cfg.info?.filled ?? null });
    setBathyVersion(v => v + 1);
    setInitMark(null); setMaps(null); setActiveProbe(null); setArmed(false);
    setSetup(null); setUrlError('');
    afterLoadRef.current = { init: scenario, run: !!after?.run };
    setStep(scenario ? 'sim' : 'bathy');
  }, [loadPreset, loadBathy, recorder, dispose]);

  // Cuando useGrid instala el array nuevo: copia de «original» y, si era un escenario,
  // inicialización (y arranque si el enlace traía &run=1).
  useEffect(() => {
    if (installedRef.current === bathy) return;
    installedRef.current = bathy;
    const a = afterLoadRef.current;
    afterLoadRef.current = null;
    if (a?.init) { doInit(); if (a.run) start(); }
  }, [bathy, doInit, start]);

  // ── escenario por URL y ejemplos ───────────────────────────────────────────
  const loadRef = useRef(null);
  useEffect(() => { loadRef.current = { handleDomainLoad, toast, t, lang }; }, [handleDomainLoad, toast, t, lang]);

  const openScenarioUrl = useCallback((file, { run = false, fromLink = false } = {}) => {
    const ctl = new AbortController();
    loadScenarioFromUrl(file, { signal: ctl.signal }).then(sc => {
      const L = loadRef.current;
      L.handleDomainLoad(scenarioCfg(sc, file.replace(/^.*\//, '').replace(/\.bayscenario\.json$|\.json$/i, '').replace(/_/g, ' ')), { run });
      L.toast(L.t(run ? 'url.loadedRunning' : 'url.loaded'));
    }).catch(e => {
      if (e?.code === 'aborted') return;
      const L = loadRef.current;
      const msg = L.t('url.failed', { file, msg: errorText(e, L.t, L.lang) });
      if (fromLink) { setUrlError(msg); setSetup({ tab: 'saved' }); } else L.toast(msg, 'danger');
    }).finally(() => setBusyExample(false));
    return ctl;
  }, []);

  useEffect(() => {
    if (!urlParams.scenario) return undefined;
    const ctl = openScenarioUrl(urlParams.scenario, { run: urlParams.run, fromLink: true });
    return () => ctl.abort();
  }, [urlParams, openScenarioUrl]);

  // ── guardar ────────────────────────────────────────────────────────────────
  const saveBathy = useCallback(async () => {
    try {
      const blob = exportBathy(bathy, { ...grid, bbox: bbox ?? {}, rotation });
      await saveBlob(blob, `bathy_${grid.nx}x${grid.ny}.bay`, t('file.bathy'), '.bay', 'application/octet-stream');
    } catch (e) { toast(t('file.saveError', { msg: errorText(e, t, lang) }), 'danger'); }
  }, [bathy, grid, bbox, rotation, toast, t, lang]);

  const saveScenario = useCallback(async () => {
    try {
      const blob = exportScenario({
        grid, bbox, rotation, bathy, forcing, sim,
        probes: probes.map(p => ({ i: p.i, j: p.j, name: p.name, color: p.color })),
        source: domain.source ?? { service: null, osm_coastline: null, fill_depth_m: null, sea_cells_filled: null },
        name: domain.name ?? t(`domain.kind.${domain.kind}`),
      });
      await saveBlob(blob, `scenario_${grid.nx}x${grid.ny}.bayscenario.json`, t('file.scenario'), '.json', 'application/json');
    } catch (e) { toast(t('file.saveError', { msg: errorText(e, t, lang) }), 'danger'); }
  }, [grid, bbox, rotation, bathy, forcing, sim, probes, domain, toast, t, lang]);

  const saveCsv = useCallback(async () => {
    if (!probes.length || !isReady) { toast(t('export.noSeries'), 'warn'); return; }
    const msg = await requestSeries();
    if (!msg || !msg.n) { toast(t('export.noSeries'), 'warn'); return; }
    const csv = seriesToCsv(msg, probes, { grid, bbox, rotation, forcing, name: domain.name ?? domain.kind });
    await saveBlob(new Blob([csv], { type: 'text/csv' }), `bay-sandbox-series-${stamp()}.csv`, 'CSV', '.csv', 'text/csv');
  }, [probes, isReady, requestSeries, grid, bbox, rotation, forcing, domain, toast, t]);

  // ── sondas ─────────────────────────────────────────────────────────────────
  const addProbe = useCallback((i, j) => {
    setProbes(list => {
      if (list.length >= MAX_PROBES) return list;
      const used = new Set(list.map(p => p.color));
      const color = PROBE_COLORS.find(c => !used.has(c)) ?? PROBE_COLORS[list.length % PROBE_COLORS.length];
      let n = list.length + 1;
      while (list.some(p => p.name === `S${n}`)) n++;
      return [...list, { id: newProbeId(), i, j, name: `S${n}`, color }];
    });
    setArmed(false);
    setDockOpen(true);
  }, []);
  const handlePick = useCallback((i, j) => {
    if (probes.length >= MAX_PROBES) { toast(t('probe.max', { n: MAX_PROBES }), 'warn'); return; }
    if (!(bathy[j * grid.nx + i] < 0)) { toast(t('probe.onLand'), 'warn'); return; }
    addProbe(i, j);
  }, [probes.length, bathy, grid.nx, addProbe, toast, t]);
  const addProbeCentre = useCallback(() => {
    // la celda mojada más cercana al centro
    const { nx, ny } = grid;
    let best = -1, bd = Infinity;
    for (let k = 0; k < nx * ny; k++) {
      if (!(bathy[k] < 0)) continue;
      const d = (k % nx - nx / 2) ** 2 + (Math.floor(k / nx) - ny / 2) ** 2;
      if (d < bd && !probes.some(p => p.i === k % nx && p.j === Math.floor(k / nx))) { bd = d; best = k; }
    }
    if (best >= 0) addProbe(best % nx, Math.floor(best / nx));
  }, [grid, bathy, probes, addProbe]);
  // Las sondas solo viven en celdas de agua. moveProbe (arrastre o campos i, j) rechaza la
  // tierra; nudgeProbe (flechas) salta a la siguiente celda de agua en esa dirección.
  const isWater = useCallback((i, j) => i >= 0 && j >= 0 && i < grid.nx && j < grid.ny && bathy[j * grid.nx + i] < 0, [grid.nx, grid.ny, bathy]);
  const moveProbe = useCallback((id, i, j, warn = false) => {
    const ci = Math.max(0, Math.min(grid.nx - 1, Math.round(i))), cj = Math.max(0, Math.min(grid.ny - 1, Math.round(j)));
    if (!isWater(ci, cj)) { if (warn) toast(t('probe.onLand'), 'warn'); return false; }
    setProbes(list => list.map(p => (p.id === id ? { ...p, i: ci, j: cj } : p)));
    return true;
  }, [grid.nx, grid.ny, isWater, toast, t]);
  const nudgeProbe = useCallback((id, di, dj) => {
    const p = probes.find(q => q.id === id);
    if (!p) return;
    const si = Math.sign(di), sj = Math.sign(dj);
    let i = p.i + di, j = p.j + dj;
    while (i >= 0 && j >= 0 && i < grid.nx && j < grid.ny && !isWater(i, j)) { i += si; j += sj; }
    if (isWater(i, j)) { moveProbe(id, i, j); edit.viewApi.centreOn(i, j); }
  }, [probes, grid.nx, grid.ny, isWater, moveProbe, edit.viewApi]);
  // elegir una sonda (en la lista o en el mapa) la resalta y, si hay zoom y no se ve, la trae al centro
  const selectProbe = useCallback(id => {
    setActiveProbe(id);
    const p = probes.find(q => q.id === id);
    if (p) edit.viewApi.centreOn(p.i, p.j);
  }, [probes, edit.viewApi]);
  const removeProbe = useCallback(id => setProbes(list => list.filter(p => p.id !== id)), []);
  const renameProbe = useCallback((id, name) => setProbes(list => list.map(p => (p.id === id ? { ...p, name: name.slice(0, 24) } : p))), []);

  // ── atajos de teclado ──────────────────────────────────────────────────────
  const keysRef = useRef(null);
  useEffect(() => {
    keysRef.current = { step, simStep, isReady, isRunning, start, pause, stepOnce, handleReset, undo: edit.undo, redo: edit.redo, view: edit.viewApi, goStep, blocked: !!setup || showWelcome };
  });
  useEffect(() => {
    const onKey = e => {
      const k = keysRef.current;
      if (!k || k.blocked || e.defaultPrevented) return;
      const tag = e.target?.tagName;
      const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.target?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && k.step === 'bathy' && !typing) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) { e.preventDefault(); k.undo(); return; }
        if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); k.redo(); return; }
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key >= '1' && e.key <= '4') { e.preventDefault(); k.goStep(STEPS[Number(e.key) - 1]); return; }
      if (k.simStep) {                                     // zoom del mapa (en Batimetría lo lleva useBathyEdit)
        if (e.key === '+' || e.key === '=') { e.preventDefault(); k.view.zoomBy(1.5); return; }
        if (e.key === '-') { e.preventDefault(); k.view.zoomBy(1 / 1.5); return; }
        if (e.key === '0') { e.preventDefault(); k.view.resetView(); return; }
      }
      if (!k.simStep || !k.isReady) return;
      const onControl = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY';
      if (e.key === ' ' && !onControl) { e.preventDefault(); if (k.isRunning) k.pause(); else k.start(); }
      else if (e.key === '.' && !k.isRunning) { e.preventDefault(); k.stepOnce(); }
      else if (e.key.toLowerCase() === 'r') { e.preventDefault(); k.handleReset(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ── lectura bajo el cursor ─────────────────────────────────────────────────
  const handleHover = useCallback((i, j) => setHover(i == null ? null : { i, j }), []);
  let readout = null;
  if (hover) {
    const k = hover.j * grid.nx + hover.i;
    const ll = cellLonLat(hover.i, hover.j, grid, bbox, rotation);
    const z = bathy[k];
    const parts = step === 'bathy' ? [t('bathy.readCell', { i: hover.i, j: hover.j })] : [];
    parts.push(ll ? `${fmtNum(ll.lon, 4, lang)}°, ${fmtNum(ll.lat, 4, lang)}°` : `x ${fmtKm((hover.i + 0.5) * grid.dx, lang)}, y ${fmtKm((hover.j + 0.5) * grid.dy, lang)}`);
    parts.push(z < 0 ? t('status.depth', { z: fmtNum(-z, 1, lang) }) : t('status.land', { z: fmtNum(z, 1, lang) }));
    if (fields) {
      const x = fieldValue(variable, k, fields);
      if (x === x) { const u = pickUnit(Math.abs(x), VARIABLES[variable].unit); parts.push(`${t(`var.${variable}.sym`)} = ${fmtSig(x * u.k, 3, lang)} ${u.unit}`); }
    }
    readout = parts.join(' · ');
  }

  // limitadores mojado/seco: aviso discreto, destacado si actúan en muchas celdas. Con
  // histéresis (utils/limiterChip.js): el recuento va y viene en cada lote y, pintado tal
  // cual, el aviso parpadeaba y hacía saltar la línea de estado.
  useEffect(() => { if (diag) limIn.current.sample = diag.capCount / Math.max(1, info?.stepsPerBatch || 1); }, [diag, info]);
  useEffect(() => { limIn.current.heavyAt = Math.max(20, 0.005 * stats.wetCells); limIn.current.live = isRunning && fieldOn; });
  useEffect(() => {
    const id = setInterval(() => {
      const q = limIn.current, sample = q.sample;
      q.sample = null;
      if (!q.live) return;                                   // en pausa el aviso se queda como está (y una muestra tardía tras reiniciar se descarta)
      setLim(s => stepLimiter(s, sample, q.heavyAt, performance.now()));
    }, 250);
    return () => clearInterval(id);
  }, []);
  const warnings = domain.notices.filter(nt => nt.level === 'warning').length;
  const coast = domain.source?.osm_coastline;

  const mapMode = step === 'bathy' ? 'edit' : (step === 'analysis' || (step === 'sim' && armed)) && fieldOn ? 'pick' : 'view';
  const cbarH = Math.max(120, Math.min(stage.h, 420));

  return (
    <div className={`app app--${step}${dockOpen && simStep ? ' has-dock' : ''}`}>
      <TopBar step={step} onStep={goStep} theme={theme} onToggleTheme={toggleTheme} onHelp={() => setShowWelcome(true)} />

      <div className="workspace">
        <main className="maincol">
          <div className="stage">
            <div className="stage__bar">
              {simStep && (
                <Transport isReady={isReady} isRunning={isRunning} simTime={simTime} rate={rate} unstable={unstable}
                  onPlay={start} onPause={pause} onStep={() => stepOnce()} onReset={handleReset} needsReset={needsReset}
                  speed={String(sim.speed)} onSpeed={s => setSim({ speed: s })}
                  variable={variable} onVariable={v => setSim({ variable: v })} rotation={rotation}
                  recording={recorder.recording} onRecord={toggleRecord} onPng={savePng} />
              )}
              {step === 'bathy' && (
                <EditBar edit={edit} />
              )}
              {step === 'domain' && (
                <div className="domainbar">
                  <div className="domainbar__text">
                    <b>{domain.name || t(`domain.kind.${domain.kind}`)}</b>
                    <span>{t('domain.barHint')}</span>
                  </div>
                  <Button variant="primary" icon="globe" onClick={() => setSetup({ tab: undefined })}>{t('domain.changeBtn')}</Button>
                </div>
              )}
            </div>

            <div className="stage__map" ref={setMapBox}>
              {box.w > 0 && (
                <div className="stage__inner">
                  <BathyCanvas bathy={bathy} nx={grid.nx} ny={grid.ny} dx={grid.dx} dy={grid.dy} tick={tick + bathyVersion} w={stage.w} h={stage.h}
                    filled={showFilled && step !== 'sim' && step !== 'analysis' ? domain.filled : null}
                    mode={mapMode} label={t(`map.label.${mapMode}`)}
                    edit={edit}
                    onPick={handlePick} onHover={handleHover} baseCanvasRef={baseCanvasRef} onView={handleView}
                    decor={g => (
                      <MapDecor g={g} dx={grid.dx} dy={grid.dy} rotation={rotation}
                        forcing={forcing} simTime={simTime} pmoveStart={info?.pmove?.start} showForcing={simStep}
                        probes={simStep ? probes : []} activeProbe={activeProbe} onProbeFocus={setActiveProbe}
                        onProbeMove={moveProbe} onProbeNudge={nudgeProbe} onProbeRemove={removeProbe} canPlace={isWater} />
                    )}>
                    {fieldOn && (
                      <SimOverlay variable={variable} fields={fields} nx={grid.nx} ny={grid.ny} lo={range.lo} hi={range.hi}
                        stamp={VARIABLES[variable].source === 'maps' ? maps : eta} overlayCanvasRef={overlayCanvasRef} />
                    )}
                  </BathyCanvas>
                  <Colorbar {...cbar} height={cbarH}
                    note={fieldOn && sim.scale_mode === 'fixed' ? t('cbar.fixed') : fieldOn ? t('cbar.auto') : undefined} />
                </div>
              )}
              {step === 'sim' && fieldOn && (
                <button type="button" className={`maptool${armed ? ' is-on' : ''}`} aria-pressed={armed} onClick={() => setArmed(a => !a)}>
                  <Icon name="probe" size={17} /><span>{armed ? t('probe.armed') : t('probe.add')}</span>
                </button>
              )}
            </div>

            <div className="stage__status">
              <span className="status__item status__domain">
                {grid.nx} × {grid.ny} · {fmtMetres(grid.dx)} × {fmtMetres(grid.dy)} m
              </span>
              {coast && coast !== 'off' && (
                <span className={`chip status__coast chip--${coast === 'applied' ? 'ok' : coast === 'unavailable' ? 'warn' : 'muted'}`}>{t(`coast.short.${coast}`)}</span>
              )}
              {domain.notices.length > 0 && (
                <button type="button" className={`chip chip--btn status__notices chip--${warnings ? 'warn' : 'muted'}`} title={t('status.notices', { n: domain.notices.length })}
                  onClick={() => { goStep('domain'); setSheetOpen(true); }}>
                  <Icon name={warnings ? 'warn' : 'info'} size={14} /><span className="status__long">{t('status.noticesLabel')}</span><b>{domain.notices.length}</b>
                </button>
              )}
              {simStep && (
                <span className="status__legend" aria-label={t('bnd.legend')}>
                  {['wall', 'open', 'sponge', 'forced'].filter(b => ['bnd_north', 'bnd_south', 'bnd_west', 'bnd_east'].some(k => forcing[k] === b)).map(b => (
                    <span key={b}><i className={`legend__swatch legend__swatch--${b}`} />{t(`bnd.${b}`)}</span>
                  ))}
                </span>
              )}
              {/* limitadores: después de la leyenda y antes de la lectura (que va alineada a la derecha y
                  se encoge): cuando aparece o se va no mueve nada de lo que hay a su izquierda */}
              {fieldOn && lim.shown && (
                <span className={`chip status__lim chip--${lim.heavy ? 'warn' : 'muted'}`} data-chip="limiters" title={t('status.limitersTitle')}>
                  <Icon name={lim.heavy ? 'warn' : 'info'} size={14} /><span className="status__long">{t('status.limLabel')}</span><b className="status__num">{lim.value}</b><span>{t('status.limUnit')}</span>
                </span>
              )}
              <span className={`status__readout${readout ? '' : ` status__readout--hint status__readout--${mapMode}`}`} aria-live="off"><bdi>{readout ?? t(`status.hint.${mapMode}`)}</bdi></span>
            </div>
          </div>

          {step === 'bathy' && edit.profile && (
            <ProfileDock profile={edit.profile} theme={theme} changed={edit.dirty} onCsv={saveProfile} onClose={edit.clearProfile} />
          )}
          {simStep && (
            <AnalysisDock open={dockOpen} onToggle={setDockOpen} tab={dockTab} onTab={setDockTab}
              variable={seriesVar} onVariable={setSeriesVar} onCsv={saveCsv}
              onAddProbe={() => { if (step === 'sim') setArmed(true); else addProbeCentre(); }}
              series={analysis.series} signal={analysis.signal} dt={analysis.dt} forcing={forcing} info={info} theme={theme}
              grid={grid} bathy={bathy} meanDepth={stats.meanDepth}
              onBroadband={() => { setF({ wave_shape: 'broadband', tide_duration_mode: 'continuous', ...(forcing.wave_amplitude > 0 ? {} : { wave_amplitude: 0.1 }) }); handleReset(); }}
              onModal={T => { setAnalysis({ modal: { periods: [T] } }); setMaps(null); setSim({ variable: 'modalAmp' }); toast(t('spec.modeToast', { T: fmtSig(T / 60, 3, lang) })); }} />
          )}
        </main>

        <aside className={`inspector${sheetOpen ? ' is-open' : ''}`} aria-label={t(`step.${step}`)}>
          <button type="button" className="inspector__handle" aria-expanded={sheetOpen} onClick={() => setSheetOpen(o => !o)}>
            <span className="inspector__grip" aria-hidden="true" />
            <span className="inspector__name"><b>{STEPS.indexOf(step) + 1}</b> {t(`step.${step}`)} — {t(sheetOpen ? 'ui.hideControls' : 'ui.showControls')}</span>
          </button>
          <div className="inspector__scroll">
            <header className="inspector__head">
              <span className="inspector__num" aria-hidden="true">{STEPS.indexOf(step) + 1}</span>
              <div><h2>{t(`step.${step}`)}</h2><p>{t(`step.${step}.desc`)}</p></div>
            </header>
            {step === 'domain' && (
              <DomainPanel domain={domain} grid={grid} bbox={bbox} rotation={rotation} stats={stats} busyExample={busyExample}
                onOpenSetup={tab => setSetup({ tab })} onSaveScenario={saveScenario} onNext={() => goStep('bathy')}
                onExample={file => { setBusyExample(true); openScenarioUrl(file); }} />
            )}
            {step === 'bathy' && (
              <BathyPanel edit={edit} hasFilled={!!domain.filled} showFilled={showFilled} setShowFilled={setShowFilled}
                onSaveBathy={saveBathy} onNext={() => goStep('sim')} />
            )}
            {step === 'sim' && (
              <>
                <SimPanel forcing={forcing} setF={setF} sim={sim} setSim={setSim} info={isReady ? info : null} grid={grid} geometry={geometry} rotation={rotation}
                  stats={stats} isReady={isReady} limit={limit}
                  onFixScale={() => setSim({ scale_mode: 'fixed', scale_fixed: { ...(sim.scale_fixed || {}), [variable]: autoLimit || limit || 0.1 } })} />
                <div className="panel__foot">
                  <Button icon="save" onClick={saveScenario}>{t('domain.saveScenario')}</Button>
                  <Button variant="primary" onClick={() => goStep('analysis')}>{t('step.next.analysis')}</Button>
                </div>
              </>
            )}
            {step === 'analysis' && (
              <AnalysisPanel probes={probes} activeProbe={activeProbe} onProbeFocus={selectProbe} onRename={renameProbe} onRemove={removeProbe}
                onMove={(id, i, j) => moveProbe(id, i, j, true)} grid={grid}
                onAddCentre={addProbeCentre} onClearProbes={() => setProbes([])} variable={variable} onVariable={v => setSim({ variable: v })}
                onCsv={saveCsv} onPng={savePng} onRecord={toggleRecord} recording={recorder.recording} isReady={isReady} />
            )}
          </div>
        </aside>
      </div>

      {setup && (
        <DomainSetup onLoad={handleDomainLoad} onCancel={() => { setSetup(null); setUrlError(''); }}
          initialError={urlError} initialTab={setup.tab} deferMap={false} />
      )}
      {showWelcome && !setup && (
        <WelcomeModal firstVisit onClose={() => setShowWelcome(false)}
          onDontShowAgain={() => { try { localStorage.setItem(HIDE_WELCOME_KEY, '1'); } catch { /* bloqueado */ } setShowWelcome(false); }} />
      )}
      <Toasts items={toasts} onDismiss={dismissToast} />
    </div>
  );
}
