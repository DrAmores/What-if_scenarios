import { useState, useRef } from 'react';
import { PRESETS } from '../utils/presets';
import { BATHY_SERVICES } from '../utils/bathyApi';
import BboxMap from './BboxMap';

const TABS = [
  { id: 'synthetic', label: 'Sintético' },
  { id: 'upload',    label: 'Subir GEBCO' },
  { id: 'api',       label: 'GEBCO API' },
];

const GRID_SIZES = [
  { label: 'Pequeño (80×60)',     nx: 80,  ny: 60  },
  { label: 'Medio (160×110)',     nx: 160, ny: 110 },
  { label: 'Grande (400×280)',    nx: 400, ny: 280 },
  { label: 'Muy grande (700×500)', nx: 700, ny: 500 },
];

export default function DomainSetup({ onLoad }) {
  const [tab, setTab] = useState('synthetic');

  const [presetId,       setPresetId]      = useState('harbor_shelf');
  const [lonSpan,        setLonSpan]       = useState(0.3);
  const [latSpan,        setLatSpan]       = useState(0.2);
  const [latCenter,      setLatCenter]     = useState(39.5);
  const [gridIdx,        setGridIdx]       = useState(1);
  const [harborWidthDeg, setHarborWidth]   = useState(0.15);  // harbor E-W extent (°), used by 'harbor'
  const [harborLengthDeg,setHarborLength]  = useState(0.09);  // harbor N-S extent (°), used by 'harbor'
  const [harborLengthM,  setHarborLengthM] = useState(600);   // harbor N-S extent in METRES, used by 'harbor_shelf'
  const [harborWidthM,   setHarborWidthM]  = useState(400);   // harbor E-W extent in METRES, used by 'harbor_shelf'
  const [shelfDepth,     setShelfDepth]    = useState(20);    // sea water depth (m)
  const [harborDepth,    setHarborDepth]   = useState(5);     // harbor water depth (m)

  // Derived metres-per-cell for the current domain config (same formula as useGrid).
  // Don't destructure nx/ny here — handleLoad already declares them inside its branches.
  const dy_m = (latSpan * 111320) / GRID_SIZES[gridIdx].ny;
  const dx_m = (lonSpan * 111320 * Math.cos(latCenter * Math.PI / 180)) / GRID_SIZES[gridIdx].nx;
  const domainLengthM = GRID_SIZES[gridIdx].ny * dy_m;
  const domainWidthM  = GRID_SIZES[gridIdx].nx * dx_m;

  const fileRef = useRef(null);
  const [uploadBbox, setUploadBbox] = useState({ west: 3.2478, south: 39.4036, east: 3.30, north: 39.4372 });
  const [uploadIdx,  setUploadIdx]  = useState(1);

  const [apiBbox,    setApiBbox]    = useState({ west: 3.2478, south: 39.4036, east: 3.30, north: 39.4372 });
  const [apiIdx,     setApiIdx]     = useState(1);
  const [serviceIdx, setServiceIdx] = useState(0); // 0 = EMODnet

  const [forceOsmCoast, setForceOsmCoast] = useState(true); // OSM coastline mask (MVP)

  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  // Reconcile the raster with a sharp OSM coastline: the OSM land/sea mask is
  // authoritative, depths come from the raster, the conflict band is filled by
  // relaxation. Non-fatal: if Overpass fails, fall back to the raw raster.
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
          // For meteotsunami work the user specifies the harbor size in METRES
          // so they can target the 1/4-wave resonance: λ_harbor = 4·L_port.
          const dy = (latSpan * 111320) / ny;
          const dx = (lonSpan * 111320 * Math.cos(latCenter * Math.PI / 180)) / nx;
          presetOptions = {
            harborWidthCells:  Math.max(1, Math.round(harborWidthM  / dx)),
            harborLengthCells: Math.max(1, Math.round(harborLengthM / dy)),
            shelfDepth, harborDepth,
          };
        }
        onLoad({ type: 'preset', presetId, nx, ny, lonSpan, latSpan, latCenter, presetOptions });
      } else if (tab === 'upload') {
        const file = fileRef.current?.files?.[0];
        if (!file) throw new Error('Selecciona un archivo NetCDF.');
        const { nx, ny } = GRID_SIZES[uploadIdx];
        const buffer = await file.arrayBuffer();
        const { parseGebcoNetCDF } = await import('../utils/bathyApi');
        let data = await parseGebcoNetCDF(buffer, { ...uploadBbox, nx, ny });
        data = await maybeApplyOsmMask(data, uploadBbox, nx, ny);
        onLoad({ type: 'external', data, nx, ny, bbox: uploadBbox });
      } else {
        const { nx, ny } = GRID_SIZES[apiIdx];
        const { fetchBathymetry } = await import('../utils/bathyApi');
        const serviceId = BATHY_SERVICES[serviceIdx].id;
        let data = await fetchBathymetry(serviceId, { ...apiBbox, nx, ny });
        data = await maybeApplyOsmMask(data, apiBbox, nx, ny);
        onLoad({ type: 'external', data, nx, ny, bbox: apiBbox });
      }
    } catch (e) {
      setError(e.message);
      setLoading(false);
    }
  }

  return (
    <div style={overlay}>
      <div style={modal}>
        <h2 style={title}>Bay Sandbox — Configurar dominio</h2>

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
            <Field label="Tamaño de rejilla">
              <GridSelect idx={gridIdx} onChange={setGridIdx} />
            </Field>
            <Row>
              <Field label="Longitud del dominio (°)">
                <NumInput value={lonSpan} min={0.01} max={10} step={0.05} onChange={setLonSpan} />
              </Field>
              <Field label="Latitud del dominio (°)">
                <NumInput value={latSpan} min={0.01} max={10} step={0.05} onChange={setLatSpan} />
              </Field>
            </Row>
            <Field label="Latitud central (para calcular dx en m)">
              <NumInput value={latCenter} min={-90} max={90} step={0.5} onChange={setLatCenter} />
            </Field>
            {presetId === 'harbor' && (
              <>
                <p style={hint}>Dimensiones del puerto (deben ser menores que el dominio):</p>
                <Row>
                  <Field label="Anchura del puerto (°)">
                    <NumInput value={harborWidthDeg} min={0.01} max={lonSpan * 0.9} step={0.005}
                      onChange={v => setHarborWidth(Math.min(v, lonSpan * 0.9))} />
                  </Field>
                  <Field label="Longitud del puerto (°)">
                    <NumInput value={harborLengthDeg} min={0.01} max={latSpan * 0.8} step={0.005}
                      onChange={v => setHarborLength(Math.min(v, latSpan * 0.8))} />
                  </Field>
                </Row>
              </>
            )}
            {presetId === 'harbor_shelf' && (
              <>
                <p style={hint}>
                  Dimensiones del puerto en <b>metros</b> (dominio: {Math.round(domainWidthM)} m
                  ancho × {Math.round(domainLengthM)} m largo).<br/>
                  Resonancia 1/4-onda objetivo: λ_puerto = 4·L_puerto.
                </p>
                <Row>
                  <Field label="Anchura del puerto (m)">
                    <NumInput value={harborWidthM} min={50} max={Math.round(domainWidthM * 0.9)} step={10}
                      onChange={v => setHarborWidthM(Math.min(v, domainWidthM * 0.9))} />
                  </Field>
                  <Field label="Longitud del puerto (m)">
                    <NumInput value={harborLengthM} min={50} max={Math.round(domainLengthM * 0.6)} step={10}
                      onChange={v => setHarborLengthM(Math.min(v, domainLengthM * 0.6))} />
                  </Field>
                </Row>
                <p style={hint}>Profundidades:</p>
                <Row>
                  <Field label="Prof. mar (m)">
                    <NumInput value={shelfDepth} min={1} max={500} step={1} onChange={setShelfDepth} />
                  </Field>
                  <Field label="Prof. puerto (m)">
                    <NumInput value={harborDepth} min={1} max={100} step={0.5} onChange={setHarborDepth} />
                  </Field>
                </Row>
              </>
            )}
          </div>
        )}

        {tab === 'upload' && (
          <div>
            <p style={hint}>
              Sube un recorte regional del NetCDF de GEBCO. Descárgalo desde{' '}
              <a href="https://download.gebco.net" target="_blank" rel="noreferrer" style={{ color: '#7ecfff' }}>
                download.gebco.net
              </a>{' '}
              (no subas el fichero global de 8 GB).
            </p>
            <Field label="Archivo NetCDF (.nc)">
              <input ref={fileRef} type="file" accept=".nc" style={fileInput} />
            </Field>
            <Field label="Tamaño de rejilla de salida">
              <GridSelect idx={uploadIdx} onChange={setUploadIdx} />
            </Field>
            <p style={{ ...hint, marginTop: 4 }}>Dibuja el área a recortar del archivo sobre el mapa, o ajusta las coordenadas:</p>
            <BboxMap bbox={uploadBbox} onChange={setUploadBbox} />
            <BboxFields bbox={uploadBbox} onChange={setUploadBbox} />
            <OsmCoastToggle checked={forceOsmCoast} onChange={setForceOsmCoast} />
          </div>
        )}

        {tab === 'api' && (
          <div>
            <Field label="Servicio">
              <select value={serviceIdx} onChange={e => setServiceIdx(Number(e.target.value))} style={sel}>
                {BATHY_SERVICES.map((s, i) => (
                  <option key={s.id} value={i}>{s.label}</option>
                ))}
              </select>
            </Field>
            <Field label="Tamaño de rejilla de salida">
              <GridSelect idx={apiIdx} onChange={setApiIdx} />
            </Field>
            <p style={{ ...hint, marginTop: 4 }}>Dibuja el área de interés sobre el mapa, o ajusta las coordenadas:</p>
            <BboxMap bbox={apiBbox} onChange={setApiBbox} />
            <BboxFields bbox={apiBbox} onChange={setApiBbox} />
            <OsmCoastToggle checked={forceOsmCoast} onChange={setForceOsmCoast} />
          </div>
        )}

        {error && <p style={errStyle}>{error}</p>}

        <button style={loadBtn} onClick={handleLoad} disabled={loading}>
          {loading ? 'Cargando…' : 'Cargar dominio →'}
        </button>
      </div>
    </div>
  );
}

// Reusable grid size selector — uses index as value to avoid whitespace issues
function GridSelect({ idx, onChange }) {
  return (
    <select
      value={idx}
      onChange={e => onChange(Number(e.target.value))}
      style={sel}
    >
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
      {[['west','Lon. O (°)'], ['east','Lon. E (°)'], ['south','Lat. S (°)'], ['north','Lat. N (°)']].map(([k, lbl]) => (
        <Field key={k} label={lbl}>
          <input type="number" step="0.01" value={bbox[k]} onChange={e => set(k, e.target.value)} style={numInp} />
        </Field>
      ))}
    </div>
  );
}

function OsmCoastToggle({ checked, onChange }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13, color: '#aac', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      Forzar línea de costa OSM
      <span style={{ ...hint, margin: 0 }}>(costa nítida OSM + profundidades del ráster)</span>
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
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
};
const modal = {
  background: '#1a1f2e', borderRadius: 10, padding: 28, width: 480, maxWidth: '95vw',
  border: '1px solid #2e3a50', color: '#dde', fontFamily: 'system-ui, sans-serif',
};
const title    = { margin: '0 0 18px', fontSize: 17, color: '#7ecfff' };
const tabBar   = { display: 'flex', gap: 4, marginBottom: 18 };
const tabBtn   = { flex: 1, background: '#2a3044', border: '1px solid #3a4060', color: '#aac', borderRadius: 5, padding: '6px 0', cursor: 'pointer', fontSize: 13 };
const tabActive = { ...tabBtn, background: '#1a4a7a', border: '1px solid #7ecfff', color: '#7ecfff' };
const hint     = { fontSize: 12, color: '#7a9aaa', marginBottom: 10 };
const fieldLabel = { display: 'block', fontSize: 12, color: '#aac', marginBottom: 4 };
const sel = { width: '100%', background: '#2a3044', border: '1px solid #3a4060', color: '#dde', borderRadius: 4, padding: '5px 8px', fontSize: 13 };
const numInp = { width: '100%', background: '#2a3044', border: '1px solid #3a4060', color: '#dde', borderRadius: 4, padding: '5px 8px', fontSize: 13, boxSizing: 'border-box' };
const fileInput = { color: '#aac', fontSize: 13, width: '100%' };
const errStyle  = { color: '#ff8888', fontSize: 12, marginTop: 10 };
const loadBtn = { marginTop: 18, width: '100%', background: '#1a5a2a', border: '1px solid #3a9a4a', color: '#aaffbb', borderRadius: 6, padding: '9px', cursor: 'pointer', fontSize: 14, fontWeight: 600 };
