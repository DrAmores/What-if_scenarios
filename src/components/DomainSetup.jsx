import { useState, useRef } from 'react';
import { PRESETS } from '../utils/presets';
import { BATHY_SERVICES } from '../utils/bathyApi';
import BboxMap from './BboxMap';

const TABS = [
  { id: 'api',       label: 'Bathymetry API' },
  { id: 'synthetic', label: 'Synthetic' },
  { id: 'saved',     label: 'Saved / scenario' },
];

const GRID_SIZES = [
  { label: 'Small (80×60)',       nx: 80,  ny: 60  },
  { label: 'Medium (160×110)',    nx: 160, ny: 110 },
  { label: 'Large (400×280)',     nx: 400, ny: 280 },
  { label: 'Very large (700×500)', nx: 700, ny: 500 },
];

export default function DomainSetup({ onLoad }) {
  const [tab, setTab] = useState('api');

  const [presetId,        setPresetId]      = useState('harbor_shelf');
  const [lonSpan,         setLonSpan]       = useState(0.3);
  const [latSpan,         setLatSpan]       = useState(0.2);
  const [latCenter,       setLatCenter]     = useState(39.5);
  const [gridIdx,         setGridIdx]       = useState(1);
  const [harborWidthDeg,  setHarborWidth]   = useState(0.15);
  const [harborLengthDeg, setHarborLength]  = useState(0.09);
  const [harborLengthM,   setHarborLengthM] = useState(600);
  const [harborWidthM,    setHarborWidthM]  = useState(400);
  const [shelfDepth,      setShelfDepth]    = useState(20);
  const [harborDepth,     setHarborDepth]   = useState(5);

  const dy_m = (latSpan * 111320) / GRID_SIZES[gridIdx].ny;
  const dx_m = (lonSpan * 111320 * Math.cos(latCenter * Math.PI / 180)) / GRID_SIZES[gridIdx].nx;
  const domainLengthM = GRID_SIZES[gridIdx].ny * dy_m;
  const domainWidthM  = GRID_SIZES[gridIdx].nx * dx_m;

  const savedFileRef = useRef(null);
  const [savedMeta,  setSavedMeta]  = useState(null); // parsed preview from .bay / scenario file

  const [apiBbox,    setApiBbox]    = useState({ west: 3.2478, south: 39.4036, east: 3.30, north: 39.4372 });
  const [apiIdx,     setApiIdx]     = useState(2);
  const [serviceIdx, setServiceIdx] = useState(0);

  const [forceOsmCoast, setForceOsmCoast] = useState(true);

  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  async function maybeApplyOsmMask(data, bbox, nx, ny) {
    if (!forceOsmCoast) return data;
    try {
      const { applyOsmCoastlineMask } = await import('../utils/osmCoastline');
      return await applyOsmCoastlineMask(data, { bbox, nx, ny, hDefault: shelfDepth });
    } catch (e) {
      console.warn('OSM coastline mask failed, using raw bathymetry:', e);
      return data;
    }
  }

  async function handleLoad() {
    setError('');
    setLoading(true);
    try {
      if (tab === 'synthetic') {
        const { nx, ny } = GRID_SIZES[gridIdx];
        let presetOptions = {};
        if (presetId === 'harbor') {
          presetOptions = {
            harborWidthFrac:  Math.min(0.9, harborWidthDeg  / lonSpan),
            harborLengthFrac: Math.min(0.8, harborLengthDeg / latSpan),
          };
        } else if (presetId === 'harbor_shelf') {
          const dy = (latSpan * 111320) / ny;
          const dx = (lonSpan * 111320 * Math.cos(latCenter * Math.PI / 180)) / nx;
          presetOptions = {
            harborWidthCells:  Math.max(1, Math.round(harborWidthM  / dx)),
            harborLengthCells: Math.max(1, Math.round(harborLengthM / dy)),
            shelfDepth, harborDepth,
          };
        }
        onLoad({ type: 'preset', presetId, nx, ny, lonSpan, latSpan, latCenter, presetOptions });
      } else if (tab === 'api') {
        const { nx, ny } = GRID_SIZES[apiIdx];
        const { fetchBathymetry } = await import('../utils/bathyApi');
        const serviceId = BATHY_SERVICES[serviceIdx].id;
        let data = await fetchBathymetry(serviceId, { ...apiBbox, nx, ny });
        data = await maybeApplyOsmMask(data, apiBbox, nx, ny);
        onLoad({ type: 'external', data, nx, ny, bbox: apiBbox });
      } else {
        const file = savedFileRef.current?.files?.[0];
        if (!file) throw new Error('Select a .bay or scenario file.');
        const isScenario = /\.json$/i.test(file.name);
        if (isScenario) {
          const { importScenario } = await import('../utils/scenarioFile');
          const { grid, bbox, forcing, bathy } = importScenario(await file.text());
          onLoad({ type: 'scenario', data: bathy, nx: grid.nx, ny: grid.ny, dx: grid.dx, dy: grid.dy, bbox, forcing });
        } else {
          const { importBathy } = await import('../utils/bathyFile');
          const { data, nx, ny, dx, dy, bbox } = importBathy(await file.arrayBuffer());
          onLoad({ type: 'saved', data, nx, ny, dx, dy, bbox });
        }
      }
    } catch (e) {
      setError(e.message);
      setLoading(false);
    }
  }

  return (
    <div style={overlay}>
      <div style={modal}>
        <h2 style={title}>Bay Sandbox — Configure domain</h2>

        <div style={tabBar}>
          {TABS.map(t => (
            <button key={t.id} style={tab === t.id ? tabActive : tabBtn} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'synthetic' && (
          <div>
            <Field label="Preset">
              <select value={presetId} onChange={e => setPresetId(e.target.value)} style={sel}>
                {PRESETS.map(p => (
                  <option key={p.id} value={p.id}>{p.label} — {p.desc}</option>
                ))}
              </select>
            </Field>
            <Field label="Grid size">
              <GridSelect idx={gridIdx} onChange={setGridIdx} />
            </Field>
            <Row>
              <Field label="Domain longitude span (°)">
                <NumInput value={lonSpan} min={0.01} max={10} step={0.05} onChange={setLonSpan} />
              </Field>
              <Field label="Domain latitude span (°)">
                <NumInput value={latSpan} min={0.01} max={10} step={0.05} onChange={setLatSpan} />
              </Field>
            </Row>
            <Field label="Center latitude (to compute dx in m)">
              <NumInput value={latCenter} min={-90} max={90} step={0.5} onChange={setLatCenter} />
            </Field>
            {presetId === 'harbor' && (
              <>
                <p style={hint}>Harbor dimensions (must be smaller than the domain):</p>
                <Row>
                  <Field label="Harbor width (°)">
                    <NumInput value={harborWidthDeg} min={0.01} max={lonSpan * 0.9} step={0.005}
                      onChange={v => setHarborWidth(Math.min(v, lonSpan * 0.9))} />
                  </Field>
                  <Field label="Harbor length (°)">
                    <NumInput value={harborLengthDeg} min={0.01} max={latSpan * 0.8} step={0.005}
                      onChange={v => setHarborLength(Math.min(v, latSpan * 0.8))} />
                  </Field>
                </Row>
              </>
            )}
            {presetId === 'harbor_shelf' && (
              <>
                <p style={hint}>
                  Harbor dimensions in <b>metres</b> (domain: {Math.round(domainWidthM)} m
                  wide × {Math.round(domainLengthM)} m long).<br/>
                  Target ¼-wave resonance: λ_harbor = 4·L_harbor.
                </p>
                <Row>
                  <Field label="Harbor width (m)">
                    <NumInput value={harborWidthM} min={50} max={Math.round(domainWidthM * 0.9)} step={10}
                      onChange={v => setHarborWidthM(Math.min(v, domainWidthM * 0.9))} />
                  </Field>
                  <Field label="Harbor length (m)">
                    <NumInput value={harborLengthM} min={50} max={Math.round(domainLengthM * 0.6)} step={10}
                      onChange={v => setHarborLengthM(Math.min(v, domainLengthM * 0.6))} />
                  </Field>
                </Row>
                <p style={hint}>Depths:</p>
                <Row>
                  <Field label="Sea depth (m)">
                    <NumInput value={shelfDepth} min={1} max={500} step={1} onChange={setShelfDepth} />
                  </Field>
                  <Field label="Harbor depth (m)">
                    <NumInput value={harborDepth} min={1} max={100} step={0.5} onChange={setHarborDepth} />
                  </Field>
                </Row>
              </>
            )}
          </div>
        )}

        {tab === 'api' && (
          <div>
            <Field label="Service">
              <select value={serviceIdx} onChange={e => setServiceIdx(Number(e.target.value))} style={sel}>
                {BATHY_SERVICES.map((s, i) => (
                  <option key={s.id} value={i}>{s.label}</option>
                ))}
              </select>
            </Field>
            <Field label="Output grid size">
              <GridSelect idx={apiIdx} onChange={setApiIdx} />
            </Field>
            <p style={{ ...hint, marginTop: 4 }}>Draw the area of interest on the map, or fine-tune the coordinates:</p>
            <BboxMap bbox={apiBbox} onChange={setApiBbox} />
            <BboxFields bbox={apiBbox} onChange={setApiBbox} />
            <OsmCoastToggle checked={forceOsmCoast} onChange={setForceOsmCoast} />
          </div>
        )}

        {tab === 'saved' && (
          <div>
            <p style={hint}>
              Load a <b>.bay</b> bathymetry or a full <b>.bayscenario.json</b> scenario
              (bathymetry + forcing parameters) saved earlier from the sidebar.
            </p>
            <Field label=".bay or .json file">
              <input
                ref={savedFileRef}
                type="file"
                accept=".bay,.json"
                style={fileInput}
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (!file) { setSavedMeta(null); return; }
                  if (/\.json$/i.test(file.name)) {
                    file.text().then(txt => {
                      try {
                        const obj = JSON.parse(txt);
                        setSavedMeta({ ...obj.grid, bbox: obj.bbox, scenario: true });
                      } catch { setSavedMeta(null); }
                    });
                  } else {
                    file.arrayBuffer().then(buf => {
                      try {
                        const view = new DataView(buf);
                        const hLen = view.getUint32(0, true);
                        const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hLen)));
                        setSavedMeta(meta);
                      } catch { setSavedMeta(null); }
                    });
                  }
                }}
              />
            </Field>
            {savedMeta && (
              <div style={metaBox}>
                {savedMeta.scenario && <div><span style={metaKey}>Type</span> full scenario (bathymetry + forcing)</div>}
                <div><span style={metaKey}>Grid</span> {savedMeta.nx}×{savedMeta.ny} cells</div>
                <div><span style={metaKey}>Cell</span> {savedMeta.dx}×{savedMeta.dy} m</div>
                {savedMeta.bbox && (
                  <div>
                    <span style={metaKey}>Bbox</span>{' '}
                    {savedMeta.bbox.west?.toFixed(3)}° W, {savedMeta.bbox.south?.toFixed(3)}° S
                    {' → '}
                    {savedMeta.bbox.east?.toFixed(3)}° E, {savedMeta.bbox.north?.toFixed(3)}° N
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {error && <p style={errStyle}>{error}</p>}

        <button
          style={{ ...loadBtn, opacity: loading ? 0.75 : 1, cursor: loading ? 'wait' : 'pointer' }}
          onClick={handleLoad}
          disabled={loading}
        >
          {loading ? <><span className="spin" />&nbsp; Loading…</> : 'Load domain →'}
        </button>
      </div>
    </div>
  );
}

function GridSelect({ idx, onChange }) {
  return (
    <select value={idx} onChange={e => onChange(Number(e.target.value))} style={sel}>
      {GRID_SIZES.map((g, i) => (
        <option key={i} value={i}>{g.label}</option>
      ))}
    </select>
  );
}

function BboxFields({ bbox, onChange }) {
  const set = (key, val) => onChange(prev => ({ ...prev, [key]: parseFloat(val) || 0 }));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
      {[['west','Lon. W (°)'], ['east','Lon. E (°)'], ['south','Lat. S (°)'], ['north','Lat. N (°)']].map(([k, lbl]) => (
        <Field key={k} label={lbl}>
          <input type="number" step="0.01" value={bbox[k]} onChange={e => set(k, e.target.value)} style={numInp} />
        </Field>
      ))}
    </div>
  );
}

function OsmCoastToggle({ checked, onChange }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13, color: 'var(--text-muted)', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      Enforce OSM coastline
      <span style={{ ...hint, margin: 0 }}>(sharp OSM coastline + raster depths)</span>
    </label>
  );
}

function Field({ label, children }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <label style={fieldLabel}>{label}</label>
      {children}
    </div>
  );
}

function Row({ children }) {
  return <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>{children}</div>;
}

function NumInput({ value, min, max, step, onChange }) {
  return (
    <input
      type="number" min={min} max={max} step={step} value={value}
      onChange={e => onChange(parseFloat(e.target.value) || 0)}
      style={numInp}
    />
  );
}

const overlay = {
  position: 'fixed', inset: 0, background: 'rgba(5,10,16,0.74)',
  backdropFilter: 'blur(3px)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
  padding: 16,
};
const modal = {
  background: 'linear-gradient(180deg, var(--surface), var(--bg-1))',
  borderRadius: 'var(--r-lg)', padding: 26, width: 500, maxWidth: '95vw', maxHeight: '92vh', overflowY: 'auto',
  border: '1px solid var(--border-strong)', color: 'var(--text)', fontFamily: 'var(--font-sans)',
  boxShadow: 'var(--shadow-3)',
};
const title     = { margin: '0 0 18px', fontSize: 16, fontWeight: 700, color: 'var(--text)', letterSpacing: '0.2px' };
const tabBar    = { display: 'flex', gap: 3, marginBottom: 18, background: 'var(--bg-1)', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: 3 };
const tabBtn    = { flex: 1, background: 'transparent', border: '1px solid transparent', color: 'var(--text-muted)', borderRadius: 'var(--r-sm)', padding: '7px 0', cursor: 'pointer', fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit', transition: 'all 120ms ease' };
const tabActive = { ...tabBtn, background: 'var(--surface-2)', border: '1px solid var(--accent-line)', color: 'var(--accent)', fontWeight: 600 };
const hint      = { fontSize: 12, color: 'var(--text-faint)', marginBottom: 10, lineHeight: 1.5 };
const fieldLabel = { display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 5, fontWeight: 500 };
const sel    = { width: '100%', background: 'var(--surface-2)', border: '1px solid var(--border-strong)', color: 'var(--text)', borderRadius: 'var(--r-sm)', padding: '7px 9px', fontSize: 13, fontFamily: 'inherit' };
const numInp = { width: '100%', background: 'var(--surface-2)', border: '1px solid var(--border-strong)', color: 'var(--text)', borderRadius: 'var(--r-sm)', padding: '7px 9px', fontSize: 13, boxSizing: 'border-box', fontFamily: 'var(--font-mono)' };
const errStyle  = { color: 'var(--danger)', background: 'var(--danger-bg)', border: '1px solid var(--danger-border)', borderRadius: 'var(--r-sm)', padding: '9px 11px', fontSize: 12, marginTop: 14, lineHeight: 1.5, whiteSpace: 'pre-wrap' };
const loadBtn   = { marginTop: 18, width: '100%', background: 'var(--accent-deep)', border: '1px solid var(--accent-strong)', color: 'var(--accent)', borderRadius: 'var(--r-md)', padding: '11px', cursor: 'pointer', fontSize: 14, fontWeight: 600, fontFamily: 'inherit', letterSpacing: '0.2px' };
const fileInput = { color: 'var(--text-muted)', fontSize: 13, width: '100%' };
const metaBox   = { background: 'var(--bg-1)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '9px 11px', fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.8, marginTop: 6, fontFamily: 'var(--font-mono)' };
const metaKey   = { color: 'var(--accent)', marginRight: 6 };
