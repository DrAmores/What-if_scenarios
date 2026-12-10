import { useState, useRef, useCallback } from 'react';
import { generatePreset } from '../utils/presets.js';
import { assertGrid, cellSizeFromSpan, normalizeRotation, resolveCellSize } from '../utils/geo.js';
import { DataError } from '../utils/messages.js';

export const DEFAULT_GRID = { nx: 120, ny: 80, dx: 100, dy: 100 };

function defaultSizing(nx, ny) {
  const d = new Float32Array(nx * ny);
  d.fill(500);
  return d;
}

// Pure part of loadBathy/loadPreset, exported so it can be tested without React.
//
// Cell size of a loaded bathymetry. dx/dy are REAL numbers (never rounded to
// whole metres: that shifted every resonance period by 2–6 %). Priority:
//   1. a valid bbox → dx/dy derived from it (the bbox is the truth; values
//      stored in old files were rounded);
//   2. the dx/dy that came with the file (domains without bbox);
//   3. DEFAULT_GRID's cell.
// Throws a DataError (coded message, utils/messages.js) if the grid is unusable (dx ≤ 0,
// non-integer nx/ny, array of the wrong length, absurd sizes…).
// `rotation` (degrees, see geo.js) only makes sense with a bbox: without one it is 0.
export function gridForBathy(data, nx, ny, bbox, overrideDx, overrideDy, rotation = 0) {
  const r = resolveCellSize({
    nx, ny, bbox,
    dx: overrideDx ?? DEFAULT_GRID.dx,
    dy: overrideDy ?? DEFAULT_GRID.dy,
  });
  const grid = assertGrid({ nx, ny, dx: r.dx, dy: r.dy });
  if (!data || data.length !== nx * ny)
    throw new DataError('grid.length', `The bathymetry has ${data?.length ?? 0} values but the grid is ${nx}×${ny} = ${nx * ny} cells.`, { have: data?.length ?? 0, nx, ny, need: nx * ny });
  return { grid, bbox: r.bbox, rotation: r.bbox ? normalizeRotation(rotation) : 0 };
}

export function gridForPreset(nx, ny, lonSpan, latSpan, latCenter) {
  return assertGrid({ nx, ny, ...cellSizeFromSpan(lonSpan, latSpan, latCenter, nx, ny) });
}

function initialArrays() {
  return {
    bathy:  generatePreset('bay', DEFAULT_GRID.nx, DEFAULT_GRID.ny).data,
    sizing: defaultSizing(DEFAULT_GRID.nx, DEFAULT_GRID.ny),
  };
}

export function useGrid() {
  const [grid, setGrid]   = useState(DEFAULT_GRID);
  const [bbox, setBbox]   = useState(null);
  const [rotation, setRotation] = useState(0);        // degrees clockwise; 0 without bbox
  const [geometry, setGeometry] = useState(null);
  // tick increments once per animation frame during painting to drive canvas re-renders
  const [tick, setTick]   = useState(0);

  // The arrays are mutated in place by the brush (no copy per stroke). The same
  // objects are held in state (what the component returns) and in refs (what
  // the callbacks write to); `tick` is what triggers the redraw.
  const [arrays, setArrays] = useState(initialArrays);
  const bathyRef  = useRef(arrays.bathy);
  const sizingRef = useRef(arrays.sizing);
  const gridRef   = useRef(DEFAULT_GRID);
  const rafRef    = useRef(null);

  // Schedule at most one re-render per animation frame
  const scheduleTick = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setTick(t => t + 1);
    });
  }, []);

  const applyBrush = useCallback((layer, ci, cj, radius, tool, value) => {
    const { nx, ny } = gridRef.current;
    const data = layer === 'bathy' ? bathyRef.current : sizingRef.current;
    const r = Math.ceil(radius);
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        const dist = Math.sqrt(di * di + dj * dj);
        if (dist > radius) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || ni >= nx || nj < 0 || nj >= ny) continue;
        const idx = nj * nx + ni;
        const falloff = 1.0 - dist / radius;
        if (layer === 'sizing') {
          data[idx] = value;
        } else if (tool === 'flatten') {
          data[idx] += (value - data[idx]) * falloff * 0.4;
        } else {
          data[idx] += value * falloff;
        }
      }
    }
    scheduleTick();
  }, [scheduleTick]);

  const install = useCallback((data, newGrid, newBbox, meta, newRotation = 0) => {
    const next = { bathy: data, sizing: defaultSizing(newGrid.nx, newGrid.ny) };
    bathyRef.current  = next.bathy;
    sizingRef.current = next.sizing;
    gridRef.current   = newGrid;
    setArrays(next);
    setGrid(newGrid);
    setBbox(newBbox);
    setRotation(newRotation);
    setGeometry(meta);
    setTick(t => t + 1);
  }, []);

  // Both loaders THROW (before changing anything) if the grid is unusable.
  const loadPreset = useCallback((presetId, nx, ny, lonSpan, latSpan, latCenter, presetOptions = {}) => {
    const newGrid = gridForPreset(nx, ny, lonSpan, latSpan, latCenter);
    const { data, meta } = generatePreset(presetId, nx, ny, presetOptions);
    install(data, newGrid, null, meta);
  }, [install]);

  const loadBathy = useCallback((newBathy, nx, ny, newBbox, overrideDx, overrideDy, newRotation = 0) => {
    const { grid: newGrid, bbox: cleanBbox, rotation: rot } = gridForBathy(newBathy, nx, ny, newBbox, overrideDx, overrideDy, newRotation);
    install(newBathy, newGrid, cleanBbox, null, rot);
  }, [install]);

  return {
    grid, bbox, rotation, tick, geometry,
    bathy:  arrays.bathy,
    sizing: arrays.sizing,
    applyBrush, loadBathy, loadPreset,
  };
}
