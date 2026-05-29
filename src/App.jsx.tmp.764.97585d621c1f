import { useState, useCallback, useEffect, useRef } from 'react';
import { useGrid } from './hooks/useGrid';
import { useSWE }  from './hooks/useSWE';
import BathyCanvas     from './components/BathyCanvas';
import Toolbar         from './components/Toolbar';
import DomainSetup     from './components/DomainSetup';
import SimOverlay      from './components/SimOverlay';
import SimColorbar     from './components/SimColorbar';
import SimPanel        from './components/SimPanel';
import WindArrow       from './components/WindArrow';
import TimeSeriesPanel, { appendHistory } from './components/TimeSeriesPanel';

export default function App() {
  const { grid, bathy, sizing, bbox, tick, geometry, applyBrush, loadBathy, loadPreset } = useGrid();
  const {
    eta, uField, vField,
    simTime, isRunning, isReady, unstable,
    initSolver, start, pause, reset, setForcing,
  } = useSWE();

  const [showSetup, setShowSetup]         = useState(true);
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

  // Time series state
  const [selectedCell,  setSelectedCell]  = useState(null);
  const [tsHistory,     setTsHistory]     = useState(null);
  const tsActiveRef = useRef(false);

  // Accumulate time series whenever eta/fields change
  useEffect(() => {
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
    } else if (cfg.type === 'saved') {
      // Saved files carry dx/dy directly — skip the haversine recalculation.
      loadBathy(cfg.data, cfg.nx, cfg.ny, cfg.bbox, cfg.dx, cfg.dy);
    } else {
      loadBathy(cfg.data, cfg.nx, cfg.ny, cfg.bbox);
    }
    setShowSetup(false);
    setShowSim(false);
    setSelectedCell(null);
    setTsHistory(null);
  }, [loadBathy, loadPreset]);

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
    setWindForcing({ wind_speed: f.wind_speed, wind_direction: f.wind_direction });
  }, [setForcing]);

  const handleSaveBathy = useCallback(async () => {
    const { exportBathy } = await import('./utils/bathyFile');
    const blob            = exportBathy(bathy, { ...grid, bbox: bbox ?? {} });
    const suggestedName   = `bathy_${grid.nx}x${grid.ny}.bay`;

    // Use the File System Access API when available (Chrome/Edge) so the user
    // gets a proper "Save As" dialog with a choosable name and location.
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{
            description: 'Bay Sandbox bathymetry',
            accept: { 'application/octet-stream': ['.bay'] },
          }],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return;
      } catch (e) {
        if (e.name === 'AbortError') return; // user cancelled — do nothing
        // fall through to the download fallback
      }
    }

    // Fallback for Firefox / Safari: trigger a normal browser download.
    const url = URL.createObjectURL(blob);
    const a   = document.createElement('a');
    a.href = url; a.download = suggestedName; a.click();
    URL.revokeObjectURL(url);
  }, [bathy, grid, bbox]);

  const handleSendToSchism = useCallback(() => {
    const payload = {
      grid, bbox: bbox ?? null,
      bathymetry:  Array.from(bathy),
      mesh_sizing: Array.from(sizing),
      forcing: { wind_speed: 0, wind_direction: 0, pressure_anomaly: 0, tide_amplitude: 0.4, tide_period: 12.42 },
      initial_conditions: { eta_perturbation: 0.0 },
      options: { mesh_generator: 'oceanmesh2d', model: 'schism+wwm', run_minutes: 360 },
    };
    console.log('Payload to SCHISM:', payload);
    alert(`Payload preparado (${(JSON.stringify(payload).length / 1024).toFixed(1)} KB).\nVer consola para el JSON completo.`);
  }, [grid, bbox, bathy, sizing]);

  // Canvas display dimensions (mirror BathyCanvas calculation)
  const MAX_W = 960, MAX_H = 680;
  const scale = Math.min(MAX_W / grid.nx, MAX_H / grid.ny, 8);
  const dispW = Math.round(grid.nx * scale);
  const dispH = Math.round(grid.ny * scale);

  return (
    <div style={{ display: 'flex', height: '100vh', background: '#0d1117', overflow: 'hidden' }}>
      {showSetup && <DomainSetup onLoad={handleDomainLoad} />}

      <Toolbar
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
            />
          )}
          {showSim && (
            <WindArrow speed={windForcing.wind_speed} direction={windForcing.wind_direction} />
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

        <button onClick={handleSendToSchism} style={sendBtn}>
          Enviar a SCHISM →
        </button>
      </div>

      <SimPanel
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
