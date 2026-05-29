// Save/load a full, reproducible simulation scenario as a single JSON file:
// grid + bbox + every forcing parameter + the bathymetry array. One file is
// enough to repeat the exact same run later.
//
// Format (.bayscenario.json):
//   { kind, version, savedAt, grid:{nx,ny,dx,dy}, bbox, forcing:{...}, bathymetry:[...] }

const SCENARIO_KIND    = 'bay-sandbox-scenario';
const SCENARIO_VERSION = 1;

export function exportScenario({ grid, bbox, forcing, bathy }) {
  const obj = {
    kind:    SCENARIO_KIND,
    version: SCENARIO_VERSION,
    savedAt: new Date().toISOString(),
    grid:    { nx: grid.nx, ny: grid.ny, dx: grid.dx, dy: grid.dy },
    bbox:    bbox ?? null,
    forcing: forcing ?? {},
    // mm precision keeps the file smaller without affecting the simulation
    bathymetry: Array.from(bathy, v => Math.round(v * 1000) / 1000),
  };
  return new Blob([JSON.stringify(obj)], { type: 'application/json' });
}

export function importScenario(text) {
  let obj;
  try { obj = JSON.parse(text); }
  catch { throw new Error('Invalid scenario file (not valid JSON).'); }

  if (obj.kind !== SCENARIO_KIND)
    throw new Error('Not a Bay Sandbox scenario file.');
  const { grid, bbox, forcing, bathymetry } = obj;
  if (!grid || !grid.nx || !grid.ny)
    throw new Error('Scenario file missing grid metadata.');
  if (!Array.isArray(bathymetry) || bathymetry.length !== grid.nx * grid.ny)
    throw new Error(`Scenario bathymetry length mismatch (expected ${grid.nx * grid.ny}, got ${bathymetry?.length}).`);

  return {
    grid:    { nx: grid.nx, ny: grid.ny, dx: grid.dx, dy: grid.dy },
    bbox:    bbox ?? null,
    forcing: forcing ?? {},
    bathy:   Float32Array.from(bathymetry),
  };
}
