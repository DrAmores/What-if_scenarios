import { useState, useEffect, useCallback } from 'react';

const DIR_LABELS = ['N','NE','E','SE','S','SW','W','NW'];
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
  { id: 'eta',   label: 'η — Free surface' },
  { id: 'H',     label: 'H — Total depth' },
  { id: 'u',     label: 'u — E-W velocity' },
  { id: 'v',     label: 'v — N-S velocity' },
  { id: 'speed', label: '|U| — Speed' },
];

const IC_OPTIONS = [
  { id: 'none',       label: 'No perturbation' },
  { id: 'gaussian',   label: 'Central Gaussian' },
  { id: 'boundary_S', label: 'Pulse from S' },
  { id: 'boundary_N', label: 'Pulse from N' },
  { id: 'boundary_W', label: 'Pulse from W' },
  { id: 'boundary_E', label: 'Pulse from E' },
];

const BND_TYPES = [
  { id: 'wall',   label: 'Wall' },
  { id: 'open',   label: 'Open (OBC)' },
  { id: 'sponge', label: 'Sponge' },
  { id: 'forced', label: 'Forced' },
];

const DURATION_MODES = [
  { id: 'continuous', label: 'Continuous' },
  { id: 'periods',    label: 'N periods' },
  { id: 'minutes',    label: 'N minutes' },
];

const G_ACC = 9.81;

const SIDES = [
  { id: 'bnd_south', label: 'S' },
  { id: 'bnd_north', label: 'N' },
  { id: 'bnd_west',  label: 'W' },
  { id: 'bnd_east',  label: 'E' },
];

export default function SimPanel({
  isReady, isRunning, simTime, unstable,
  onInit, onStart, onPause, onReset, onForcingChange,
  variable, onVariableChange,
  colorRange, onColorRangeChange,
  geometry, grid,
  initialForcing,
}) {
  const f0 = initialForcing || {};

  const [wind_speed,     setWindSpeed]  = useState(f0.wind_speed ?? 0);
  const [wind_direction, setWindDir]    = useState(f0.wind_direction ?? 270);
  const [pressure_anomaly, setPressure] = useState(f0.pressure_anomaly ?? 0);

  // Global wave
  const [wave_amplitude, setWaveAmp]    = useState(f0.wave_amplitude ?? 0.4);
  const [wave_period,    setWavePeriod] = useState(f0.wave_period ?? 10);
  const [wave_angle,     setWaveAngle]  = useState(f0.wave_angle ?? 0);
  const [tide_duration_mode,  setDurMode]  = useState(f0.tide_duration_mode ?? 'continuous');
  const [tide_duration_value, setDurValue] = useState(f0.tide_duration_value ?? 1);

  // Per-boundary types
  const [bnd_south, setBndSouth] = useState(f0.bnd_south ?? 'forced');
  const [bnd_north, setBndNorth] = useState(f0.bnd_north ?? 'wall');
  const [bnd_west,  setBndWest]  = useState(f0.bnd_west  ?? 'wall');
  const [bnd_east,  setBndEast]  = useState(f0.bnd_east  ?? 'wall');
  const [sponge_width, setSpongeWidth] = useState(f0.sponge_width ?? 12);

  // Color scale
  const [crAuto, setCrAuto] = useState(true);
  const [crLo,   setCrLo]   = useState(-0.5);
  const [crHi,   setCrHi]   = useState(0.5);

  // IC
  const [ic_type,          setIcType]    = useState(f0.ic_type ?? 'none');
  const [eta_perturbation, setEtaPerturb] = useState(f0.eta_perturbation ?? 0.5);

  const forcing = {
    wind_speed, wind_direction, pressure_anomaly,
    wave_amplitude, wave_period, wave_angle,
    tide_duration_mode, tide_duration_value,
    bnd_south, bnd_north, bnd_west, bnd_east,
    sponge_width,
    eta_perturbation, ic_type,
  };

  // Push runtime forcing (excludes IC — those are consumed at init/reset)
  useEffect(() => {
    onForcingChange({
      wind_speed, wind_direction, pressure_anomaly,
      wave_amplitude, wave_period, wave_angle,
      tide_duration_mode, tide_duration_value,
      bnd_south, bnd_north, bnd_west, bnd_east,
      sponge_width,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    wind_speed, wind_direction, pressure_anomaly,
    wave_amplitude, wave_period, wave_angle,
    tide_duration_mode, tide_duration_value,
    bnd_south, bnd_north, bnd_west, bnd_east,
    sponge_width,
  ]);

  // ── Derived quantities for harbor_shelf geometry ──────────────────────────
  const isHarborShelf = geometry?.kind === 'harbor_shelf';
  const T_seconds   = wave_period * 60;
  const c_shelf     = isHarborShelf ? Math.sqrt(G_ACC * geometry.h_shelf)  : null;
  const c_harbor    = isHarborShelf ? Math.sqrt(G_ACC * geometry.h_harbor) : null;
  const lambdaShelf = isHarborShelf ? c_shelf * T_seconds : null;
  const L_port_m    = isHarborShelf ? geometry.L_port_cells * grid.dy : null;
  const T_res_s     = isHarborShelf ? 4 * L_port_m / c_harbor : null;
  const T_res_min   = isHarborShelf ? T_res_s / 60 : null;

  const snapToResonance = useCallback(() => {
    if (T_res_min == null) return;
    setWavePeriod(Math.max(0.1, Math.round(T_res_min * 10) / 10));
  }, [T_res_min]);

  // Color range
  useEffect(() => {
    onColorRangeChange({ auto: crAuto, lo: crLo, hi: crHi });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crAuto, crLo, crHi]);

  const handleLoChange = useCallback(v => { setCrLo(v); if (v >= crHi) setCrHi(v + 0.01); }, [crHi]);
  const handleHiChange = useCallback(v => { setCrHi(v); if (v <= crLo) setCrLo(v - 0.01); }, [crLo]);

  const anyNonWall = [bnd_south, bnd_north, bnd_west, bnd_east].some(t => t !== 'wall');
  const anySpongeLike = [bnd_south, bnd_north, bnd_west, bnd_east].some(t => t === 'sponge' || t === 'forced');

  return (
    <div style={styles.panel}>
      <h3 style={styles.title}>SWE simulation</h3>

      {/* Time */}
      <div style={styles.timeBox}>
        <span style={styles.timeLabel}>Simulated time</span>
        <span style={styles.timeValue}>{fmtTime(simTime)}</span>
      </div>

      {unstable && (
        <div style={styles.warnBox}>
          ⚠ Numerical instability. Lower the amplitude and reset.
        </div>
      )}

      {/* Controls */}
      <div style={styles.btnRow}>
        <button style={styles.btnGreen} onClick={() => onInit(forcing)} disabled={isRunning}>Initialize</button>
        {isRunning
          ? <button style={styles.btnYellow} onClick={onPause}>Pause</button>
          : <button style={styles.btnGreen}  onClick={onStart} disabled={!isReady}>Run</button>
        }
        <button style={styles.btnRed} onClick={onReset} disabled={!isReady}>Reset</button>
      </div>

      <hr style={styles.hr} />

      {/* Variable */}
      <Section label="Displayed variable">
        <select value={variable} onChange={e => onVariableChange(e.target.value)} style={styles.select}>
          {VAR_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </Section>

      {/* Color scale */}
      <Section label="Color scale">
        <label style={styles.checkRow}>
          <input type="checkbox" checked={crAuto} onChange={e => setCrAuto(e.target.checked)} style={{ marginRight: 5 }} />
          Auto
        </label>
        {!crAuto && (
          <>
            <Slider label={`Min: ${crLo.toFixed(2)}`} value={crLo} min={-10} max={10} step={0.01} onChange={handleLoChange} />
            <Slider label={`Max: ${crHi.toFixed(2)}`} value={crHi} min={-10} max={10} step={0.01} onChange={handleHiChange} />
          </>
        )}
      </Section>

      <hr style={styles.hr} />

      {/* Wind */}
      <Section label="Wind">
        <Slider label={`Speed: ${wind_speed} m/s`}
          value={wind_speed} min={0} max={40} step={1} onChange={setWindSpeed} />
        <Slider label={`Direction: ${wind_direction}° ${dirLabel(wind_direction)} (from)`}
          value={wind_direction} min={0} max={359} step={1} onChange={setWindDir} />
      </Section>

      {/* Pressure */}
      <Section label="Atmospheric pressure">
        <Slider label={`Anomaly: ${pressure_anomaly > 0 ? '+' : ''}${pressure_anomaly} hPa`}
          value={pressure_anomaly} min={-30} max={30} step={1} onChange={setPressure} />
        <p style={styles.hint}>
          Inverted barometer: {(-(pressure_anomaly * 100) / (1025 * 9.81)).toFixed(3)} m
        </p>
      </Section>

      <hr style={styles.hr} />

      {/* Wave properties */}
      <Section label="Wave (global properties)">
        <Slider label={`Amplitude: ${wave_amplitude.toFixed(2)} m`}
          value={wave_amplitude} min={0} max={2} step={0.05} onChange={setWaveAmp} />

        <div style={{ marginBottom: 8 }}>
          <div style={styles.hint2}>Period T (min)</div>
          <input type="number" min={0.1} max={1500} step={0.1} value={wave_period}
            onChange={e => setWavePeriod(Math.max(0.1, parseFloat(e.target.value) || 0.1))}
            style={styles.numInput} />
        </div>

        <Slider label={`Direction: ${wave_angle}° → ${dirLabel(wave_angle)} (from N)`}
          value={wave_angle} min={0} max={359} step={1} onChange={setWaveAngle} />
        <p style={styles.hint}>
          Absolute compass bearing of wave travel (0°=N, 90°=E, 180°=S, 270°=W).
          One global wavefront: every forced edge gets the same geographic wave.
          An edge the wave is leaving is skipped (red ✕ on its arrow).
        </p>

        <div style={{ marginBottom: 6 }}>
          <div style={styles.hint2}>Forcing duration</div>
          <select value={tide_duration_mode} onChange={e => setDurMode(e.target.value)} style={styles.select}>
            {DURATION_MODES.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          {tide_duration_mode !== 'continuous' && (
            <input type="number" min={0.1} step={0.25} value={tide_duration_value}
              onChange={e => setDurValue(Math.max(0.1, parseFloat(e.target.value) || 0.1))}
              style={{ ...styles.numInput, marginTop: 4 }} />
          )}
          {tide_duration_mode === 'periods' && (
            <p style={styles.hint}>
              ≈ {(tide_duration_value * wave_period).toFixed(1)} min · {tide_duration_value < 1 ? 'sub-λ burst' : `${tide_duration_value} periods`}
            </p>
          )}
        </div>

        {/* Harbor resonance info */}
        {isHarborShelf && (
          <div style={styles.derivedBox}>
            <DerivedRow label="λ shelf" value={lambdaShelf >= 1000 ? `${(lambdaShelf/1000).toFixed(2)} km` : `${lambdaShelf.toFixed(0)} m`} />
            <DerivedRow label="L harbor" value={`${L_port_m.toFixed(0)} m`} />
            <DerivedRow label="T resonance ¼λ" value={`${T_res_min.toFixed(2)} min`} />
            <button onClick={snapToResonance} style={styles.resBtn}>Snap T to resonance</button>
            <p style={styles.hint}>c_shelf={c_shelf.toFixed(1)} m/s · c_harbor={c_harbor.toFixed(1)} m/s</p>
          </div>
        )}
      </Section>

      <hr style={styles.hr} />

      {/* Boundaries */}
      <Section label="Boundaries">
        <div style={{ display: 'grid', gridTemplateColumns: '28px 1fr', gap: '4px 6px', alignItems: 'center' }}>
          {SIDES.map(({ id, label }) => {
            const val = id === 'bnd_south' ? bnd_south
                      : id === 'bnd_north' ? bnd_north
                      : id === 'bnd_west'  ? bnd_west
                      : bnd_east;
            const set = id === 'bnd_south' ? setBndSouth
                      : id === 'bnd_north' ? setBndNorth
                      : id === 'bnd_west'  ? setBndWest
                      : setBndEast;
            return [
              <span key={id+'-lbl'} style={styles.bndLabel}>{label}</span>,
              <select key={id} value={val} onChange={e => set(e.target.value)} style={styles.select}>
                {BND_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>,
            ];
          })}
        </div>

        {anySpongeLike && (
          <div style={{ marginTop: 8 }}>
            <div style={styles.hint2}>Sponge width (cells)</div>
            <input type="number" min={2} max={50} step={1} value={sponge_width}
              onChange={e => setSpongeWidth(Math.max(2, parseInt(e.target.value) || 2))}
              style={styles.numInput} />
            <p style={styles.hint}>
              Active on Sponge and Forced edges. Width ≈ ½λ recommended.
            </p>
          </div>
        )}

        {anyNonWall && (
          <div style={styles.bndLegend}>
            <div><span style={styles.bndTag}>Wall</span> total reflection</div>
            <div><span style={styles.bndTag}>Open</span> 1st-order Mur OBC</div>
            <div><span style={styles.bndTag}>Sponge</span> damping toward rest</div>
            <div><span style={styles.bndTag}>Forced</span> incoming wave + anti-reflection sponge</div>
          </div>
        )}
      </Section>

      <hr style={styles.hr} />

      {/* IC */}
      <Section label="Initial condition η">
        <select value={ic_type} onChange={e => setIcType(e.target.value)} style={styles.select}>
          {IC_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        {ic_type !== 'none' && (
          <Slider label={`Amplitude: ${eta_perturbation} m`}
            value={eta_perturbation} min={-3} max={3} step={0.1} onChange={setEtaPerturb} />
        )}
        <p style={styles.hint}>Applied on initialize / reset.</p>
      </Section>
    </div>
  );
}

function Section({ label, children }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ fontSize: 10, color: 'var(--accent)', marginBottom: 8, fontWeight: 600, letterSpacing: '0.9px', textTransform: 'uppercase' }}>{label}</div>
      {children}
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange }) {
  return (
    <div style={{ marginBottom: 9 }}>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}>{label}</div>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={e => onChange(Number(e.target.value))} style={{ width: '100%' }} />
    </div>
  );
}

function DerivedRow({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 5 }}>
      <span style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span style={{ color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>{value}</span>
    </div>
  );
}

const styles = {
  panel: {
    width: 248, minWidth: 248,
    background: 'var(--surface)', color: 'var(--text)',
    padding: '16px 14px',
    display: 'flex', flexDirection: 'column',
    overflowY: 'auto',
    fontSize: 13,
    borderLeft: '1px solid var(--border)',
  },
  title:     { margin: '0 0 14px', fontSize: 13, fontWeight: 700, letterSpacing: '0.4px', color: 'var(--text-muted)', textTransform: 'uppercase' },
  timeBox:   { background: 'var(--bg-1)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '10px 12px', marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 3 },
  timeLabel: { fontSize: 9.5, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 1.2, fontWeight: 600 },
  timeValue: { fontSize: 21, fontFamily: 'var(--font-mono)', fontWeight: 500, color: 'var(--accent)', letterSpacing: '0.5px' },
  warnBox:   { background: 'var(--warn-bg)', border: '1px solid var(--warn-border)', color: 'var(--warn)', borderRadius: 'var(--r-sm)', padding: '7px 9px', fontSize: 11, marginBottom: 10, lineHeight: 1.4 },
  btnRow:    { display: 'flex', gap: 6, marginBottom: 14 },
  btnGreen:  { flex:1, background:'var(--ok-bg)', border:'1px solid var(--ok-border)', color:'var(--ok)', borderRadius:'var(--r-sm)', padding:'7px 4px', cursor:'pointer', fontSize:12, fontWeight:600, fontFamily:'inherit' },
  btnYellow: { flex:1, background:'var(--warn-bg)', border:'1px solid var(--warn-border)', color:'var(--warn)', borderRadius:'var(--r-sm)', padding:'7px 4px', cursor:'pointer', fontSize:12, fontWeight:600, fontFamily:'inherit' },
  btnRed:    { flex:1, background:'var(--danger-bg)', border:'1px solid var(--danger-border)', color:'var(--danger)', borderRadius:'var(--r-sm)', padding:'7px 4px', cursor:'pointer', fontSize:12, fontWeight:600, fontFamily:'inherit' },
  hr:        { border:'none', borderTop:'1px solid var(--border)', margin:'2px 0 14px' },
  hint:      { fontSize: 10, color: 'var(--text-faint)', margin: '2px 0 4px', lineHeight: 1.45 },
  hint2:     { fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 },
  select:    { width: '100%', background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--border-strong)', borderRadius: 'var(--r-sm)', padding: '6px 8px', fontSize: 12, marginBottom: 4, fontFamily: 'inherit' },
  numInput:  { width: '100%', background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--border-strong)', borderRadius: 'var(--r-sm)', padding: '6px 8px', fontSize: 12, fontFamily: 'var(--font-mono)', boxSizing: 'border-box' },
  checkRow:  { display: 'flex', alignItems: 'center', fontSize: 11, color: 'var(--text-muted)', marginBottom: 6, cursor: 'pointer' },
  derivedBox:{ background: 'var(--bg-1)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '9px 11px', marginTop: 6 },
  resBtn:    { width: '100%', marginTop: 7, background: 'var(--accent-deep)', border: '1px solid var(--accent-strong)', color: 'var(--accent)', borderRadius: 'var(--r-sm)', padding: '6px', cursor: 'pointer', fontSize: 11, fontWeight: 600, fontFamily: 'inherit' },
  bndLabel:  { fontSize: 13, color: 'var(--accent)', fontWeight: 700, textAlign: 'center', fontFamily: 'var(--font-mono)' },
  bndLegend: { marginTop: 10, fontSize: 10, color: 'var(--text-faint)', lineHeight: 1.9 },
  bndTag:    { color: 'var(--text-muted)', fontWeight: 600, marginRight: 4 },
};
