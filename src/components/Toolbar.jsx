const BATHY_TOOLS = [
  { id: 'dig',     label: 'Dig'     },
  { id: 'build',   label: 'Build'   },
  { id: 'flatten', label: 'Flatten' },
];

const SIZING_PRESETS = [
  { label: '25 m',  value: 25  },
  { label: '50 m',  value: 50  },
  { label: '100 m', value: 100 },
  { label: '250 m', value: 250 },
  { label: '500 m', value: 500 },
];

export default function Toolbar({
  activeLayer, setActiveLayer,
  bathyTool, setBathyTool,
  sizingValue, setSizingValue,
  brushRadius, setBrushRadius,
  flattenTarget, setFlattenTarget,
  showSizing, setShowSizing,
  grid, bbox,
  onReset, onNewDomain, onSaveBathy, onSaveScenario, onHelp,
}) {
  return (
    <div style={styles.panel}>
      <div style={styles.titleRow}>
        <h2 style={styles.title}>Bay Sandbox</h2>
        {onHelp && (
          <button style={styles.helpBtn} onClick={onHelp} title="How to use">
            ? How to use
          </button>
        )}
      </div>

      {/* Domain info */}
      <section style={styles.section}>
        <label style={styles.label}>Domain</label>
        <div style={styles.info}>
          {grid.nx}×{grid.ny} cells · {grid.dx}×{grid.dy} m
        </div>
        {bbox && (
          <div style={styles.info}>
            [{bbox.west.toFixed(3)}°, {bbox.south.toFixed(3)}°] →<br />
            [{bbox.east.toFixed(3)}°, {bbox.north.toFixed(3)}°]
          </div>
        )}
        <button style={styles.btn} onClick={onNewDomain}>Change domain</button>
        <button style={styles.saveBtn} onClick={onSaveBathy}>Save bathymetry…</button>
        <button style={styles.saveBtn} onClick={onSaveScenario}>Save scenario…</button>
      </section>

      {/* Layer selector */}
      <section style={styles.section}>
        <label style={styles.label}>Active layer</label>
        <div style={styles.btnGroup}>
          {['bathy', 'sizing'].map(l => (
            <button key={l}
              style={activeLayer === l ? styles.btnActive : styles.btn}
              onClick={() => setActiveLayer(l)}
            >
              {l === 'bathy' ? 'Bathymetry' : 'Mesh resolution'}
            </button>
          ))}
        </div>
      </section>

      {/* Bathy tools */}
      {activeLayer === 'bathy' && (
        <section style={styles.section}>
          <label style={styles.label}>Tool</label>
          <div style={styles.btnGroup}>
            {BATHY_TOOLS.map(t => (
              <button key={t.id}
                style={bathyTool === t.id ? styles.btnActive : styles.btn}
                onClick={() => setBathyTool(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          {bathyTool === 'flatten' && (
            <div style={{ marginTop: 6 }}>
              <label style={styles.label}>Target depth (m)</label>
              <input type="number"
                value={flattenTarget}
                onChange={e => setFlattenTarget(parseFloat(e.target.value) || 0)}
                style={styles.numInput}
              />
            </div>
          )}
        </section>
      )}

      {/* Sizing */}
      {activeLayer === 'sizing' && (
        <section style={styles.section}>
          <label style={styles.label}>Mesh resolution (m)</label>
          <input
            type="number" min={5} max={10000} step={5}
            value={sizingValue}
            onChange={e => setSizingValue(Math.max(5, parseFloat(e.target.value) || 5))}
            style={styles.numInput}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
            {SIZING_PRESETS.map(p => (
              <button key={p.value}
                style={sizingValue === p.value ? styles.chipActive : styles.chip}
                onClick={() => setSizingValue(p.value)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Brush radius */}
      <section style={styles.section}>
        <label style={styles.label}>Brush radius: {brushRadius} cells</label>
        <input type="range" min={1} max={20} value={brushRadius}
          onChange={e => setBrushRadius(Number(e.target.value))}
          style={{ width: '100%' }}
        />
      </section>

      {/* Overlay toggle */}
      <section style={styles.section}>
        <label style={{ ...styles.label, cursor: 'pointer' }}>
          <input type="checkbox" checked={showSizing}
            onChange={e => setShowSizing(e.target.checked)}
            style={{ marginRight: 6 }}
          />
          Show resolution overlay
        </label>
      </section>

      {/* Sizing legend */}
      {showSizing && (
        <section style={styles.section}>
          <label style={styles.label}>Resolution legend</label>
          {[
            { color: '#dc3232', label: '≤ 25 m — Fine' },
            { color: '#e6b400', label: '≤ 100 m — Medium' },
            { color: '#32b432', label: '≤ 250 m — Refined' },
            { color: '#555',    label: '> 250 m — Coarse' },
          ].map(r => (
            <div key={r.label} style={styles.legendRow}>
              <span style={{ ...styles.legendDot, background: r.color }} />
              <span style={styles.legendText}>{r.label}</span>
            </div>
          ))}
        </section>
      )}

      <button style={styles.resetBtn} onClick={onReset}>Reset bathymetry</button>
    </div>
  );
}

const styles = {
  panel: {
    width: 236, minWidth: 236,
    background: 'var(--surface)', color: 'var(--text)',
    padding: '16px 14px',
    display: 'flex', flexDirection: 'column', gap: 2,
    overflowY: 'auto', fontSize: 13,
    borderRight: '1px solid var(--border)',
  },
  titleRow:{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 14 },
  title:   { margin: 0, fontSize: 13, fontWeight: 700, letterSpacing: '0.4px', color: 'var(--text-muted)', textTransform: 'uppercase' },
  helpBtn: {
    background: 'var(--surface-2)', border: '1px solid var(--border-strong)', color: 'var(--accent)',
    borderRadius: 'var(--r-sm)', padding: '3px 9px', cursor: 'pointer', fontSize: 11, whiteSpace: 'nowrap', fontFamily: 'inherit',
  },
  section: { marginBottom: 16 },
  label:   { display: 'block', marginBottom: 7, color: 'var(--accent)', fontSize: 10, fontWeight: 600, letterSpacing: '0.9px', textTransform: 'uppercase' },
  info:    { fontSize: 11, color: 'var(--text-faint)', marginBottom: 4, lineHeight: 1.5, fontFamily: 'var(--font-mono)' },
  btnGroup:{ display: 'flex', flexDirection: 'column', gap: 4 },
  btn: {
    background: 'var(--surface-2)', border: '1px solid var(--border-strong)', color: 'var(--text-muted)',
    borderRadius: 'var(--r-sm)', padding: '6px 10px', cursor: 'pointer', textAlign: 'left', fontSize: 12, fontFamily: 'inherit',
  },
  btnActive: {
    background: 'var(--accent-tint)', border: '1px solid var(--accent)', color: 'var(--accent)',
    borderRadius: 'var(--r-sm)', padding: '6px 10px', cursor: 'pointer', textAlign: 'left', fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
  },
  chip: {
    background: 'var(--surface-2)', border: '1px solid var(--border-strong)', color: 'var(--text-muted)',
    borderRadius: 'var(--r-sm)', padding: '4px 8px', cursor: 'pointer', fontSize: 11, fontFamily: 'inherit',
  },
  chipActive: {
    background: 'var(--accent-tint)', border: '1px solid var(--accent)', color: 'var(--accent)',
    borderRadius: 'var(--r-sm)', padding: '4px 8px', cursor: 'pointer', fontSize: 11, fontWeight: 600, fontFamily: 'inherit',
  },
  numInput: {
    width: '100%', background: 'var(--surface-2)', border: '1px solid var(--border-strong)',
    color: 'var(--text)', borderRadius: 'var(--r-sm)', padding: '6px 9px', fontSize: 13,
    boxSizing: 'border-box', fontFamily: 'var(--font-mono)',
  },
  legendRow:  { display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 },
  legendDot:  { width: 10, height: 10, borderRadius: 2, flexShrink: 0 },
  legendText: { fontSize: 11, color: 'var(--text-muted)' },
  resetBtn: {
    marginTop: 'auto', background: 'var(--danger-bg)', border: '1px solid var(--danger-border)',
    color: 'var(--danger)', borderRadius: 'var(--r-sm)', padding: '8px', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', fontWeight: 600,
  },
  saveBtn: {
    marginTop: 5, background: 'var(--surface-2)', border: '1px solid var(--border-strong)',
    color: 'var(--text-muted)', borderRadius: 'var(--r-sm)', padding: '6px 10px', cursor: 'pointer', fontSize: 12,
    width: '100%', textAlign: 'left', fontFamily: 'inherit',
  },
};
