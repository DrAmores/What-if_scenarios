// Series de las sondas: del registro del worker a la forma que consumen las pestañas de
// análisis, y exportación a CSV.

import { gridToLonLat, sideBearing } from './geo.js';

const EMPTY_F32 = new Float32Array(0);

// rec = lo que devuelve useSWE.getProbeSeries() (vistas que caducan: aquí se COPIAN).
// probes = lista de la interfaz [{ id, name, color, i, j }].
// Devuelve { series, signal, dt, t0 } — ver la API en components/analysis/AnalysisDock.jsx.
export function buildSeries(rec, probes) {
  const dt = rec?.dt || 0, t0 = rec?.t0 || 0;
  const byId = new Map((rec?.probes ?? []).map(p => [p.id, p]));
  const series = probes.map(p => {
    const r = byId.get(p.id);
    const n = r && dt > 0 ? r.n : 0;
    const t = new Float64Array(n);
    for (let q = 0; q < n; q++) t[q] = t0 + (r.start + q) * dt;
    return { id: p.id, name: p.name, color: p.color, i: p.i, j: p.j, t,
             eta: n ? r.eta.slice(0, n) : EMPTY_F32, u: n ? r.u.slice(0, n) : EMPTY_F32, v: n ? r.v.slice(0, n) : EMPTY_F32 };
  });
  let signal = null;
  if (rec && rec.n > 1 && dt > 0) {
    let any = false;
    for (let q = 0; q < rec.n; q++) if (rec.signal[q] !== 0) { any = true; break; }
    if (any) {
      const t = new Float64Array(rec.n);
      for (let q = 0; q < rec.n; q++) t[q] = t0 + q * dt;
      signal = { t, eta: rec.signal.slice(0, rec.n) };
    }
  }
  return { series, signal, dt, t0 };
}

// Centro de la celda (i, j) en coordenadas geográficas (null sin recuadro). `rotation`:
// giro del dominio (geo.js).
export function cellLonLat(i, j, grid, bbox, rotation = 0) {
  return gridToLonLat(i + 0.5, j + 0.5, grid, bbox, rotation);
}

// CSV con cabecera de metadatos (líneas «# …»). `msg` es el mensaje 'series' completo del
// worker (useSWE.requestSeries()). Punto decimal y coma como separador, para que lo abra
// cualquier programa; los huecos de las sondas añadidas en marcha quedan vacíos.
export function seriesToCsv(msg, probes, { grid, bbox, rotation = 0, forcing, name }) {
  const rot = bbox ? rotation : 0;
  const byId = new Map(msg.probes.map(p => [p.id, p]));
  const cols = probes.filter(p => byId.has(p.id));
  const safe = s => String(s).replace(/[",\n\r]/g, ' ').trim();
  const lines = [
    '# Bay Sandbox — probe time series',
    `# saved: ${new Date().toISOString()}`,
    `# domain: ${safe(name ?? '')}`,
    `# grid: ${grid.nx} x ${grid.ny} cells, dx = ${grid.dx} m, dy = ${grid.dy} m`,
    bbox ? `# bbox (W S E N, deg): ${bbox.west} ${bbox.south} ${bbox.east} ${bbox.north}` : '# bbox: none (synthetic domain)',
    `# sampling: dt = ${msg.dt} s, t0 = ${msg.t0} s, ${msg.n} samples`,
    ...(rot ? [`# rotation (deg, clockwise): ${rot} — the bbox is the UNROTATED frame; the domain is that box turned about its centre, grid "up" (-j) pointing to bearing ${sideBearing('north', rot)} deg`] : []),
    rot
      ? `# units: t in s; eta in m (positive up); u in m/s (positive toward +i, bearing ${sideBearing('east', rot)} deg); v in m/s (positive toward +j, bearing ${sideBearing('south', rot)} deg)`
      : '# units: t in s; eta in m (positive up); u in m/s (positive eastward); v in m/s (positive SOUTHWARD)',
    '# boundary_eta = incident wave at the reference corner of the forced boundary (0 if none)',
    ...cols.map((p, n) => {
      const ll = cellLonLat(p.i, p.j, grid, bbox, rot);
      return `# probe ${n + 1}: "${safe(p.name)}" cell i=${p.i} j=${p.j}${ll ? ` lon=${ll.lon.toFixed(5)} lat=${ll.lat.toFixed(5)}` : ''}`;
    }),
    ...(rot ? ['# forcing bearings (wave_angle, wind_direction, pmove_heading) are GEOGRAPHIC (true north), not relative to the grid'] : []),
    `# forcing: ${JSON.stringify(forcing)}`,
    ['t_s', 'boundary_eta_m', ...cols.flatMap((p, n) => [`p${n + 1}_eta_m`, `p${n + 1}_u_ms`, `p${n + 1}_v_ms`])].join(','),
  ];
  const f = x => (Number.isFinite(x) ? Number(x.toPrecision(6)) : '');
  for (let m = 0; m < msg.n; m++) {
    const row = [Number((msg.t0 + m * msg.dt).toFixed(3)), f(msg.signal[m])];
    for (const p of cols) {
      const r = byId.get(p.id), q = m - r.start;
      if (q >= 0 && q < r.eta.length) row.push(f(r.eta[q]), f(r.u[q]), f(r.v[q]));
      else row.push('', '', '');
    }
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}
