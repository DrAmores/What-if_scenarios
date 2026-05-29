const BATHY_TOOLS = [
  { id: 'dig',     label: 'Dragar'    },
  { id: 'build',   label: 'Construir' },
  { id: 'flatten', label: 'Nivelar'   },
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
  onReset, onNewDomain, onSaveBathy,
}) {
  return (
    <div style={styles.panel}>
      <h2 style={styles.title}>Bay Sandbox</h2>

      {/* Domain info */}
      <section style={styles.section}>
        <label style={styles.label}>Dominio</label>
        <div style={styles.info}>
          {grid.nx}×{grid.ny} celdas · {grid.dx}×{grid.dy} m
        </div>
        {bbox && (
          <div style={styles.info}>
            [{bbox.west.toFixed(3)}°, {bbox.south.toFixed(3)}°] →<br />
            [{bbox.east.toFixed(3)}°, {bbox.north.toFixed(3)}°]
          </div>
        )}
        <button style={styles.btn} onClick={onNewDomain}>Cambiar dominio</button>
        <button style={styles.saveBtn} onClick={onSaveBathy}>Guardar batimetría…</button>
      </section>

      {/* Layer selector */}
      <section style={styles.section}>
        <label style={styles.label}>Capa activa</label>
        <div style={styles.btnGroup}>
          {['bathy', 'sizing'].map(l => (
            <button key={l}
              style={activeLayer === l ? styles.btnActive : styles.btn}
              onClick={() => setActiveLayer(l)}
            >
              {l === 'bathy' ? 'Batimetría' : 'Resolución malla'}
            </button>
          ))}
        </div>
      </section>

      {/* Bathy tools */}
      {activeLayer === 'bathy' && (
        <section style={styles.section}>
          <label style={styles.label}>Herramienta</label>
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
              <label style={styles.label}>Profundidad objetivo (m)</label>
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
          <label style={styles.label}>Resolución de malla (m)</label>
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
        <label style={styles.label}>Radio del pincel: {brushRadius} celdas</label>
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
          Mostrar overlay resolución
        </label>
      </section>

      {/* Sizing legend */}
      {showSizing && (
        <section style={styles.section}>
          <label style={styles.label}>Leyenda resolución</label>
          {[
            { color: '#dc3232', label: '≤ 25 m — Fino' },
            { color: '#e6b400', label: '≤ 100 m — Medio' },
            { color: '#32b432', label: '≤ 250 m — Refinado' },
            { color: '#555',    label: '> 250 m — Grueso' },
          ].map(r => (
            <div key={r.label} style={styles.legendRow}>
              <span style={{ ...styles.legendDot, background: r.color }} />
              <span style={styles.legendText}>{r.label}</span>
            </div>
          ))}
        </section>
      )}

      <button style={styles.resetBtn} onClick={onReset}>Restablecer batimetría</button>
    </div>
  );
}

const styles = {
  panel: {
    width: 230, minWidth: 230,
    background: '#1a1f2e', color: '#dde',
    padding: '14px 12px',
    display: 'flex', flexDirection: 'column', gap: 2,
    overflowY: 'auto', fontFamily: 'system-ui, sans-serif', fontSize: 13,
  },
  title:   { margin: '0 0 12px', fontSize: 15, color: '#7ecfff' },
  section: { marginBottom: 12 },
  label:   { display: 'block', marginBottom: 5, color: '#aac', fontSize: 11 },
  info:    { fontSize: 11, color: '#668', marginBottom: 4, lineHeight: 1.5 },
  btnGroup:{ display: 'flex', flexDirection: 'column', gap: 3 },
  btn: {
    background: '#2a3044', border: '1px solid #3a4060', color: '#ccd',
    borderRadius: 4, padding: '5px 8px', cursor: 'pointer', textAlign: 'left', fontSize: 12,
  },
  btnActive: {
    background: '#1a4a7a', border: '1px solid #7ecfff', color: '#7ecfff',
    borderRadius: 4, padding: '5px 8px', cursor: 'pointer', textAlign: 'left', fontSize: 12,
  },
  chip: {
    background: '#2a3044', border: '1px solid #3a4060', color: '#aac',
    borderRadius: 3, padding: '3px 6px', cursor: 'pointer', fontSize: 11,
  },
  chipActive: {
    background: '#1a4a7a', border: '1px solid #7ecfff', color: '#7ecfff',
    borderRadius: 3, padding: '3px 6px', cursor: 'pointer', fontSize: 11,
  },
  numInput: {
    width: '100%', background: '#2a3044', border: '1px solid #3a4060',
    color: '#dde', borderRadius: 4, padding: '5px 8px', fontSize: 13,
    boxSizing: 'border-box',
  },
  legendRow:  { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 },
  legendDot:  { width: 10, height: 10, borderRadius: 2, flexShrink: 0 },
  legendText: { fontSize: 11, color: '#aac' },
  resetBtn: {
    marginTop: 'auto', background: '#3a2020', border: '1px solid #7a3030',
    color: '#ffaaaa', borderRadius: 4, padding: '6px', cursor: 'pointer', fontSize: 12,
  },
  saveBtn: {
    marginTop: 4, background: '#1a3a2a', border: '1px solid #3a7a5a',
    color: '#aaffcc', borderRadius: 4, padding: '5px 8px', cursor: 'pointer', fontSize: 12,
    width: '100%',
  },
};
