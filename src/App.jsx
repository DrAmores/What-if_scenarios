import { useState, useCallback, useEffect, useRef } from 'react';
import { useGrid } from './hooks/useGrid';
import { useSWE }  from './hooks/useSWE';
import { useRecorder } from './hooks/useRecorder';
import BathyCanvas     from './components/BathyCanvas';
import Toolbar         from './components/Toolbar';
import DomainSetup     from './components/DomainSetup';
import SimOverlay      from './components/SimOverlay';
import SimColorbar     from './components/SimColorbar';
import SimPanel        from './components/SimPanel';
import WindArrow       from './components/WindArrow';
import BoundaryArrows  from './components/BoundaryArrows';
import WelcomeModal    from './components/WelcomeModal';
import TimeSeriesPanel, { appendHistory } from './components/TimeSeriesPanel';

const HIDE_WELCOME_KEY = 'bay-sandbox:hideWelcome';

function fmtClock(s) {
  const h  = Math.floor(s / 3600);
  const m  = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
}

export default function App() {
  const { grid, bathy, sizing, bbox, tick, geometry, applyBrush, loadBathy, loadPreset } = useGrid();
  const {
    eta, uField, vField,
    simTime, isRunning, isReady, unstable,
    initSolver, start, pause, reset, setForcing,
  } = useSWE();

  const [showSetup, setShowSetup]         = useState(true);
  const [showWelcome, setShowWelcome]     = useState(() => {
    try { return localStorage.getItem(HIDE_WELCOME_KEY) !== '1'; } catch { return true; }
  });
  const [activeLayer, setActiveLayer]     = useState('bathy');
  const [bathyTool, setBathyTool]         = useState('dig');
  const [sizingValue, setSizingValue]     = useState(25);
  const [brushRadius, setBrushRadius]     = useState(5);
  const [flattenTarget, setFlattenTarget] = useState(-5);
  const [showSizing, setShowSizing]       = useState(true);
  const [showSim, setShowSim]             = useState(false);

  // Simulation display state
  const [simVariable,  setSimVariable]  = useState('eta');
  const [colorRange,   setColorRange]   = useState({ auto: true, lo: -0.5, hi: 0.5 });
  const [windForcing,  setWindForcing]  = useState({ wind_speed: 0, wind_direction: 270 });

  // Full forcing currently set in the panel (for "Save scenario")
  const [currentForcing, setCurrentForcing] = useState(null);
  // Forcing loaded from a scenario file; remounts SimPanel via scenarioKey
  const [initialForcing, setInitialForcing] = useState(null);
  const [scenarioKey,    setScenarioKey]    = useState(0);

  // Time series state
  const [selectedCell,  setSelectedCell]  = useState(null);
  const [tsHistory,     setTsHistory]     = useState(null);
  const tsActiveRef = useRef(false);

  // Canvas display dimensions (mirror BathyCanvas calculation)
  const MAX_W = 960, MAX_H = 680;
  const scale = Math.min(MAX_W / grid.nx, MAX_H / grid.ny, 8);
  const dispW = Math.round(grid.nx * scale);
  const dispH = Math.round(grid.ny * scale);

  // Movie recording
  const baseCanvasRef    = useRef(null);
  const overlayCanvasRef = useRef(null);
  const recorder = useRecorder({
    getBaseCanvas:    () => baseCanvasRef.current,
    getOverlayCanvas: () => overlayCanvasRef.current,
    dispW, dispH,
  });

  // Accumulate time series + feed the recorder whenever the fields update
  useEffect(() => {
    if (recorder.recording) recorder.frame(`t = ${fmtClock(simTime)}`);

    if (!tsActiveRef.current || !selectedCell || !eta) return;
    const { i, j } = selectedCell;
    const k = j * grid.nx + i;
    let value = 0;
    switch (simVariable) {
      case 'eta':   value = eta[k]; break;
      case 'u':     value = uField ? uField[k] : 0; break;
      case 'v':     value = vField ? vField[k] : 0; break;
      case 'speed': value = (uField && vField) ? Math.sqrt(uField[k]**2 + vField[k]**2) : 0; break;
      case 'H':     value = Math.max(0, eta[k] - bathy[k]); break;
    }
    setTsHistory(prev => appendHistory(prev, value));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eta]);

  const handleCellClick = useCallback((i, j) => {
    setSelectedCell({ i, j });
    setTsHistory([]);
    tsActiveRef.current = true;
  }, []);

  const handleCloseSeries = useCallback(() => {
    setSelectedCell(null);
    setTsHistory(null);
    tsActiveRef.current = false;
  }, []);

  const handleDomainLoad = useCallback(cfg => {
    if (cfg.type === 'preset') {
      loadPreset(cfg.presetId, cfg.nx, cfg.ny, cfg.lonSpan, cfg.latSpan, cfg.latCenter, cfg.presetOptions ?? {});
      setInitialForcing(null);
      setScenarioKey(k => k + 1);
    } else if (cfg.type === 'scenario') {
      // Full reproducible scenario: bathymetry + grid + forcing.
      loadBathy(cfg.data, cfg.nx, cfg.ny, cfg.bbox, cfg.dx, cfg.dy);
      setInitialForcing(cfg.forcing ?? null);
      setScenarioKey(k => k + 1);
    } else if (cfg.type === 'saved') {
      // Saved .bay files carry dx/dy directly — skip the haversine recalculation.
      loadBathy(cfg.data, cfg.nx, cfg.ny, cfg.bbox, cfg.dx, cfg.dy);
      setInitialForcing(null);
      setScenarioKey(k => k + 1);
    } else {
      loadBathy(cfg.data, cfg.nx, cfg.ny, cfg.bbox);
      setInitialForcing(null);
      setScenarioKey(k => k + 1);
    }
    setShowSetup(false);
    setShowSim(false);
    setSelectedCell(null);
    setTsHistory(null);
  }, [loadBathy, loadPreset]);

  const handleDontShowWelcome = useCallback(() => {
    try { localStorage.setItem(HIDE_WELCOME_KEY, '1'); } catch { /* ignore */ }
    setShowWelcome(false);
  }, []);

  const handleBrush = useCallback((ci, cj) => {
    if (activeLayer === 'sizing') {
      applyBrush('sizing', ci, cj, brushRadius, null, sizingValue);
    } else {
      const DELTA = 0.8;
      const value = bathyTool === 'dig' ? -DELTA : bathyTool === 'build' ? +DELTA : flattenTarget;
      applyBrush('bathy', ci, cj, brushRadius, bathyTool, value);
    }
  }, [activeLayer, bathyTool, sizingValue, brushRadius, flattenTarget, applyBrush]);

  const handleSimInit = useCallback(forcing => {
    const { nx, ny, dx, dy } = grid;
    initSolver(bathy.slice(), nx, ny, dx, dy, forcing);
    setWindForcing({ wind_speed: forcing.wind_speed, wind_direction: forcing.wind_direction });
    setShowSim(true);
    setTsHistory(null);
  }, [grid, bathy, initSolver]);

  const handleSimReset = useCallback(() => {
    reset();
    setTsHistory(null);
  }, [reset]);

  const handleForcingChange = useCallback(f => {
    setForcing(f);
    setCurrentForcing(f);
    setWindForcing({ wind_speed: f.wind_speed, wind_direction: f.wind_direction });
  }, [setForcing]);

  const downloadBlob = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a   = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  };

  const saveWithPicker = async (blob, suggestedName, description, ext, mime) => {
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description, accept: { [mime]: [ext] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return;
      } catch (e) {
        if (e.name === 'AbortError') return; // user cancelled
        // fall through to the download fallback
      }
    }
    downloadBlob(blob, suggestedName);
  };

  const handleSaveBathy = useCallback(async () => {
    const { exportBathy } = await import('./utils/bathyFile');
    const blob = exportBathy(bathy, { ...grid, bbox: bbox ?? {} });
    await saveWithPicker(blob, `bathy_${grid.nx}x${grid.ny}.bay`,
      'Bay Sandbox bathymetry', '.bay', 'application/octet-stream');
  }, [bathy, grid, bbox]);

  const handleSaveScenario = useCallback(async () => {
    const { exportScenario } = await import('./utils/scenarioFile');
    const blob = exportScenario({ grid, bbox, forcing: currentForcing ?? {}, bathy });
    await saveWithPicker(blob, `scenario_${grid.nx}x${grid.ny}.bayscenario.json`,
      'Bay Sandbox scenario', '.json', 'application/json');
  }, [grid, bbox, currentForcing, bathy]);

  const handleSendToSchism = useCallback(() => {
    const payload = {
      grid, bbox: bbox ?? null,
      bathymetry:  Array.from(bathy),
      mesh_sizing: Array.from(sizing),
      forcing: currentForcing ?? { wind_speed: 0, wind_direction: 0, pressure_anomaly: 0, tide_amplitude: 0.4, tide_period: 12.42 },
      initial_conditions: { eta_perturbation: 0.0 },
      options: { mesh_generator: 'oceanmesh2d', model: 'schism+wwm', run_minutes: 360 },
    };
    console.log('Payload to SCHISM:', payload);
    alert(`Payload ready (${(JSON.stringify(payload).length / 1024).toFixed(1)} KB).\nSee the console for the full JSON.`);
  }, [grid, bbox, bathy, sizing, currentForcing]);

  return (
    <div style={{ display: 'flex', height: '100vh', background: '#0d1117', overflow: 'hidden' }}>
      {showSetup && <DomainSetup onLoad={handleDomainLoad} />}
      {showWelcome && (
        <WelcomeModal
          onClose={() => setShowWelcome(false)}
          onDontShowAgain={handleDontShowWelcome}
        />
      )}

      <Toolbar
        onHelp={() => setShowWelcome(true)}
        activeLayer={activeLayer} setActiveLayer={setActiveLayer}
        bathyTool={bathyTool} setBathyTool={setBathyTool}
        sizingValue={sizingValue} setSizingValue={setSizingValue}
        brushRadius={brushRadius} setBrushRadius={setBrushRadius}
        flattenTarget={flattenTarget} setFlattenTarget={setFlattenTarget}
        showSizing={showSizing} setShowSizing={setShowSizing}
        grid={grid} bbox={bbox}
        onReset={() => setShowSetup(true)}
        onNewDomain={() => setShowSetup(true)}
        onSaveBathy={handleSaveBathy}
        onSaveScenario={handleSaveScenario}
      />

      <div style={{
        flex: 1, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12,
        overflow: 'auto',
      }}>
        <BathyCanvas
          bathy={bathy} sizing={sizing}
          showSizing={showSizing && !showSim}
          onBrush={!showSim ? handleBrush : () => {}}
          nx={grid.nx} ny={grid.ny}
          tick={tick}
          baseCanvasRef={baseCanvasRef}
          colorbar={showSim && eta
            ? <SimColorbar
                variable={simVariable}
                colorRange={colorRange}
                eta={eta} uField={uField} vField={vField} bathy={bathy}
                nx={grid.nx} ny={grid.ny}
                dispH={dispH}
              />
            : undefined}
        >
          {showSim && eta && (
            <SimOverlay
              eta={eta} uField={uField} vField={vField} bathy={bathy}
              nx={grid.nx} ny={grid.ny}
              dispW={dispW} dispH={dispH}
              variable={simVariable}
              colorRange={colorRange}
              selectedCell={selectedCell}
              onCellClick={handleCellClick}
              overlayCanvasRef={overlayCanvasRef}
            />
          )}
          <WindArrow speed={windForcing.wind_speed} direction={windForcing.wind_direction} />
          {currentForcing && (
            <BoundaryArrows
              dispW={dispW} dispH={dispH}
              bnd_south={currentForcing.bnd_south}
              bnd_north={currentForcing.bnd_north}
              bnd_west={currentForcing.bnd_west}
              bnd_east={currentForcing.bnd_east}
              waveAngle={currentForcing.wave_angle}
            />
          )}
          {showSim && tsHistory && selectedCell && (
            <TimeSeriesPanel
              history={tsHistory}
              variable={simVariable}
              cell={selectedCell}
              onClose={handleCloseSeries}
            />
          )}
        </BathyCanvas>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          {showSim && (
            recorder.recording
              ? <button onClick={recorder.stop} style={recStopBtn}>■ Stop recording</button>
              : <button onClick={recorder.start} style={recBtn}>● Record movie</button>
          )}
          <button onClick={handleSendToSchism} style={sendBtn}>Send to SCHISM →</button>
        </div>
      </div>

      <SimPanel
        key={scenarioKey}
        initialForcing={initialForcing}
        isReady={isReady}
        isRunning={isRunning}
        simTime={simTime}
        unstable={unstable}
        onInit={handleSimInit}
        onStart={start}
        onPause={pause}
        onReset={handleSimReset}
        onForcingChange={handleForcingChange}
        variable={simVariable}
        onVariableChange={setSimVariable}
        colorRange={colorRange}
        onColorRangeChange={setColorRange}
        geometry={geometry}
        grid={grid}
      />
    </div>
  );
}

const sendBtn = {
  background: '#1a5a2a', border: '1px solid #3a9a4a',
  color: '#aaffbb', borderRadius: 6,
  padding: '8px 24px', cursor: 'pointer', fontSize: 13, fontWeight: 600,
};
const recBtn = {
  background: '#3a1a1a', border: '1px solid #aa4040',
  color: '#ff9999', borderRadius: 6,
  padding: '8px 18px', cursor: 'pointer', fontSize: 13, fontWeight: 600,
};
const recStopBtn = {
  ...recBtn, background: '#aa2020', color: '#fff', border: '1px solid #ff6060',
};
