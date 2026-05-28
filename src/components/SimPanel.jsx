import { useState, useEffect, useCallback } from 'react';

const DIR_LABELS = ['N','NE','E','SE','S','SO','O','NO'];
function dirLabel(deg) {
  return DIR_LABELS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
}
function fmtTime(s) {
  const h  = Math.floor(s / 3600);
  const m  = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  return `${h}h ${String(m).padStart(2,'0')}m ${String(ss).padStart(2,'0')}s`;
}

const VAR_OPTIONS = [
  { id: 'eta',   label: 'η — Superficie libre' },
  { id: 'H',     label: 'H — Profundidad total' },
  { id: 'u',     label: 'u — Velocidad E-O' },
  { id: 'v',     label: 'v — Velocidad N-S' },
  { id: 'speed', label: '|U| — Módulo velocidad' },
];

const IC_OPTIONS = [
  { id: 'gaussian',   label: 'Gaussiana central' },
  { id: 'boundary_S', label: 'Pulso desde S' },
  { id: 'boundary_N', label: 'Pulso desde N' },
  { id: 'boundary_W', label: 'Pulso desde O' },
  { id: 'boundary_E', label: 'Pulso desde E' },
  { id: 'none',       label: 'Sin perturbación' },
];

const BOUNDARY_OPTIONS = [
  { id: 'bottom', label: 'Inferior (plataforma)' },
  { id: 'top',    label: 'Superior' },
  { id: 'left',   label: 'Izquierdo' },
  { id: 'right',  label: 'Derecho' },
  { id: 'all',    label: 'Los 4 lados' },
];

const DURATION_MODES = [
  { id: 'continuous', label: 'Continuo' },
  { id: 'periods',    label: 'N períodos' },
  { id: 'minutes',    label: 'N minutos' },
];

const G_ACC = 9.81;

export default function SimPanel({
  isReady, isRunning, simTime, unstable,
  onInit, onStart, onPause, onReset, onForcingChange,
  variable, onVariableChange,
  colorRange, onColorRangeChange,
  geometry, grid,
}) {
  const [wind_speed,       setWindSpeed]     = useState(0);
  const [wind_direction,   setWindDir]       = useState(270);
  const [pressure_anomaly, setPressure]      = useState(0);
  const [tide_amplitude,   setTideAmp]       = useState(0.0);
  const [tide_period,      setTidePeriod]    = useState(10);   // minutes (meteotsunami scale)
  const [tide_boundary,    setTideBoundary]  = useState('bottom');
  const [tide_duration_mode,  setDurationMode]  = useState('continuous');
  const [tide_duration_value, setDurationValue] = useState(2);
  const [sponge_south,        setSpongeSouth]   = useState(true);
  const [eta_perturbation, setEtaPerturb]    = useState(0.0);
  const [ic_type,          setIcType]        = useState('none');

  const [crAuto, setCrAuto]   = useState(true);
  const [crLo,   setCrLo]     = useState(-0.5);
  const [crHi,   setCrHi]     = useState(0.5);

  const forcing = {
    wind_speed, wind_direction, pressure_anomaly,
    tide_amplitude, tide_period, tide_boundary,
    tide_duration_mode, tide_duration_value,
    sponge_south,
    eta_perturbation, ic_type,
  };

  // Propagate forcing changes to solver (exclude IC params)
  useEffect(() => {
    onForcingChange({
      wind_speed, wind_direction, pressure_anomaly,
      tide_amplitude, tide_period, tide_boundary,
      tide_duration_mode, tide_duration_value,
      sponge_south,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    wind_speed, wind_direction, pressure_anomaly,
    tide_amplitude, tide_period, tide_boundary,
    tide_duration_mode, tide_duration_value,
    sponge_south,
  ]);

  // ── Derived quantities for harbor_shelf geometry ─────────────────────────────
  // λ_shelf (wave length on the shelf) = T · √(g · h_shelf), from the SWE
  // dispersion relation for the free long-wave propagating into the bay.
  // T_resonance (1/4-wave open–closed harbor seiche) = 4·L_port / √(g · h_harbor),
  // gives a node at the bocana and an antinode at the back wall.
  const isHarborShelf = geometry?.kind === 'harbor_shelf';
  const T_seconds   = tide_period * 60;
  const c_shelf     = isHarborShelf ? Math.sqrt(G_ACC * geometry.h_shelf)  : null;
  const c_harbor    = isHarborShelf ? Math.sqrt(G_ACC * geometry.h_harbor) : null;
  const lambdaShelf = isHarborShelf ? c_shelf * T_seconds : null;
  const L_port_m    = isHarborShelf ? geometry.L_port_cells * grid.dy : null;
  const T_res_s     = isHarborShelf ? 4 * L_port_m / c_harbor : null;
  const T_res_min   = isHarborShelf ? T_res_s / 60 : null;

  const snapToResonance = useCallback(() => {
    if (T_res_min == null) return;
    // Round to slider step (0.1 min) — keeps the UI happy without hiding the click effect.
    setTidePeriod(Math.max(0.1, Math.round(T_res_min * 10) / 10));
  }, [T_res_min]);

  // Propagate color range
  useEffect(() => {
    onColorRangeChange({ auto: crAuto, lo: crLo, hi: crHi });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crAuto, crLo, crHi]);

  const handleLoChange = useCallback(v => {
    setCrLo(v);
    if (v >= crHi) setCrHi(v + 0.01);
  }, [crHi]);
  const handleHiChange = useCallback(v => {
    setCrHi(v);
    if (v <= crLo) setCrLo(v - 0.01);
  }, [crLo]);

  return (
    <div style={styles.panel}>
      <h3 style={styles.title}>Simulación SWE</h3>

      {/* Time display */}
      <div style={styles.timeBox}>
        <span style={styles.timeLabel}>Tiempo simulado</span>
        <span style={styles.timeValue}>{fmtTime(simTime)}</span>
      </div>

      {/* Instability warning */}
      {unstable && (
        <div style={styles.warnBox}>
          ⚠ Inestabilidad numérica. Reduce la marea o perturbación y reinicia.
        </div>
      )}

      {/* Controls */}
      <div style={styles.btnRow}>
        <button style={styles.btnGreen} onClick={() => onInit(forcing)} disabled={isRunning}>
          Inicializar
        </button>
        {isRunning
          ? <button style={styles.btnYellow} onClick={onPause}>Pausar</button>
          : <button style={styles.btnGreen}  onClick={onStart} disabled={!isReady}>Correr</button>
        }
        <button style={styles.btnRed} onClick={onReset} disabled={!isReady}>Reset</button>
      </div>

      <hr style={styles.hr} />

      {/* Variable selector */}
      <Section label="Variable mostrada">
        <select value={variable} onChange={e => onVariableChange(e.target.value)}
          style={styles.select}>
          {VAR_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </Section>

      {/* Color range */}
      <Section label="Escala de color">
        <label style={styles.checkRow}>
          <input type="checkbox" checked={crAuto}
            onChange={e => setCrAuto(e.target.checked)} style={{ marginRight: 5 }} />
          Automática
        </label>
        {!crAuto && (
          <>
            <Slider label={`Mín: ${crLo.toFixed(2)}`}
              value={crLo} min={-10} max={10} step={0.01}
              onChange={handleLoChange} />
            <Slider label={`Máx: ${crHi.toFixed(2)}`}
              value={crHi} min={-10} max={10} step={0.01}
              onChange={handleHiChange} />
          </>
        )}
      </Section>

      <hr style={styles.hr} />

      {/* Wind */}
      <Section label="Viento">
        <Slider label={`Velocidad: ${wind_speed} m/s`}
          value={wind_speed} min={0} max={40} step={1}
          onChange={setWindSpeed} />
        <Slider label={`Dirección: ${wind_direction}° ${dirLabel(wind_direction)} (desde)`}
          value={wind_direction} min={0} max={359} step={1}
          onChange={setWindDir} />
      </Section>

      {/* Pressure */}
      <Section label="Presión atmosférica">
        <Slider label={`Anomalía: ${pressure_anomaly > 0 ? '+' : ''}${pressure_anomaly} hPa`}
          value={pressure_anomaly} min={-30} max={30} step={1}
          onChange={setPressure} />
        <p style={styles.hint}>
          Barómetro invertido: {(-(pressure_anomaly * 100) / (1025 * 9.81)).toFixed(3)} m
        </p>
      </Section>

      {/* Harmonic boundary forcing — meteotsunami: incoming wave from a chosen edge */}
      <Section label="Onda armónica (contorno)">
        <select value={tide_boundary} onChange={e => setTideBoundary(e.target.value)} style={styles.select}>
          {BOUNDARY_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <Slider label={`Amplitud: ${tide_amplitude.toFixed(2)} m`}
          value={tide_amplitude} min={0} max={2} step={0.05}
          onChange={setTideAmp} />

        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: '#aac', marginBottom: 3 }}>Periodo T (min)</div>
          <input type="number" min={0.1} max={1500} step={0.1} value={tide_period}
            onChange={e => setTidePeriod(Math.max(0.1, parseFloat(e.target.value) || 0.1))}
            style={styles.numInput} />
        </div>

        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: '#aac', marginBottom: 3 }}>Duración del forzamiento</div>
          <select value={tide_duration_mode} onChange={e => setDurationMode(e.target.value)} style={styles.select}>
            {DURATION_MODES.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          {tide_duration_mode !== 'continuous' && (
            <input type="number" min={0.1} step={tide_duration_mode === 'periods' ? 1 : 0.5}
              value={tide_duration_value}
              onChange={e => setDurationValue(Math.max(0.1, parseFloat(e.target.value) || 0.1))}
              style={styles.numInput} />
          )}
          {tide_duration_mode === 'periods' && (
            <p style={styles.hint}>≈ {(tide_duration_value * tide_period).toFixed(1)} min totales</p>
          )}
        </div>

        <label style={styles.checkRow}>
          <input type="checkbox" checked={sponge_south}
            onChange={e => setSpongeSouth(e.target.checked)} style={{ marginRight: 5 }} />
          Sponge en borde sur (anti-reflexión)
        </label>

        {isHarborShelf && (
          <div style={styles.derivedBox}>
            <div style={styles.derivedRow}>
              <span style={styles.derivedLabel}>λ plataforma</span>
              <span style={styles.derivedValue}>
                {lambdaShelf >= 1000
                  ? `${(lambdaShelf / 1000).toFixed(2)} km`
                  : `${lambdaShelf.toFixed(0)} m`}
              </span>
            </div>
            <div style={styles.derivedRow}>
              <span style={styles.derivedLabel}>L puerto</span>
              <span style={styles.derivedValue}>{L_port_m.toFixed(0)} m</span>
            </div>
            <div style={styles.derivedRow}>
              <span style={styles.derivedLabel}>T resonancia 1/4-onda</span>
              <span style={styles.derivedValue}>{T_res_min.toFixed(2)} min</span>
            </div>
            <button onClick={snapToResonance} style={styles.resBtn}>
              Ajustar T a resonancia
            </button>
            <p style={styles.derivedHint}>
              Resonancia: λ_puerto = 4·L_puerto, nodo en bocana, antinodo al fondo.
              c_plat = {c_shelf.toFixed(1)} m/s, c_puerto = {c_harbor.toFixed(1)} m/s.
            </p>
          </div>
        )}
      </Section>

      {/* Initial condition */}
      <Section label="Condición inicial η">
        <select value={ic_type} onChange={e => setIcType(e.target.value)} style={styles.select}>
          {IC_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        {ic_type !== 'none' && (
          <Slider label={`Amplitud: ${eta_perturbation} m`}
            value={eta_perturbation} min={-3} max={3} step={0.1}
            onChange={setEtaPerturb} />
        )}
        <p style={styles.hint}>Aplica al inicializar/reset.</p>
      </Section>
    </div>
  );
}

function Section({ label, children }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 11, color: '#7ecfff', marginBottom: 6, fontWeight: 600 }}>{label}</div>
      {children}
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange }) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 11, color: '#aac', marginBottom: 3 }}>{label}</div>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={e => onChange(Number(e.target.value))}
        style={{ width: '100%' }} />
    </div>
  );
}

const styles = {
  panel: {
    width: 230, minWidth: 230,
    background: '#1a1f2e', color: '#dde',
    padding: '14px 12px',
    display: 'flex', flexDirection: 'column',
    overflowY: 'auto',
    fontFamily: 'system-ui, sans-serif', fontSize: 13,
    borderLeft: '1px solid #2a3044',
  },
  title:     { margin: '0 0 12px', fontSize: 14, color: '#7ecfff' },
  timeBox:   {
    background: '#0d1117', borderRadius: 6, padding: '8px 10px',
    marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 2,
  },
  timeLabel: { fontSize: 10, color: '#556', textTransform: 'uppercase', letterSpacing: 1 },
  timeValue: { fontSize: 18, fontFamily: 'monospace', color: '#7ecfff' },
  warnBox:   {
    background: '#2a1a0a', border: '1px solid #8a5010',
    color: '#ffcc88', borderRadius: 4, padding: '6px 8px',
    fontSize: 11, marginBottom: 10,
  },
  btnRow:    { display: 'flex', gap: 6, marginBottom: 12 },
  btnGreen:  { flex:1, background:'#1a5a2a', border:'1px solid #3a9a4a', color:'#aaffbb', borderRadius:4, padding:'5px 4px', cursor:'pointer', fontSize:12 },
  btnYellow: { flex:1, background:'#4a3a0a', border:'1px solid #8a6a1a', color:'#ffdd88', borderRadius:4, padding:'5px 4px', cursor:'pointer', fontSize:12 },
  btnRed:    { flex:1, background:'#3a1a1a', border:'1px solid #7a3030', color:'#ffaaaa', borderRadius:4, padding:'5px 4px', cursor:'pointer', fontSize:12 },
  hr:        { border:'none', borderTop:'1px solid #2a3044', margin:'4px 0 12px' },
  hint:      { fontSize:10, color:'#556', margin:'2px 0 0' },
  select:    {
    width: '100%', background: '#0d1117', color: '#aac',
    border: '1px solid #2a3044', borderRadius: 4,
    padding: '4px 6px', fontSize: 11, marginBottom: 6,
  },
  numInput:  {
    width: '100%', background: '#0d1117', color: '#dde',
    border: '1px solid #2a3044', borderRadius: 4,
    padding: '4px 6px', fontSize: 12, fontFamily: 'monospace',
    boxSizing: 'border-box',
  },
  checkRow:  { display: 'flex', alignItems: 'center', fontSize: 11, color: '#aac', marginBottom: 6, cursor: 'pointer' },
  derivedBox:  {
    background: '#0d1117', border: '1px solid #2a3044',
    borderRadius: 5, padding: '8px 10px', marginTop: 8,
  },
  derivedRow:   { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 11, marginBottom: 4 },
  derivedLabel: { color: '#7ecfff' },
  derivedValue: { color: '#dde', fontFamily: 'monospace' },
  derivedHint:  { fontSize: 10, color: '#556', margin: '6px 0 0', lineHeight: 1.35 },
  resBtn:       {
    width: '100%', marginTop: 6,
    background: '#1a3a5a', border: '1px solid #3a7ab0',
    color: '#aaddff', borderRadius: 4, padding: '5px 6px',
    cursor: 'pointer', fontSize: 11, fontWeight: 600,
  },
};
