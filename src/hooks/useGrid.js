import { useState, useRef, useCallback } from 'react';
import { generatePreset } from '../utils/presets';

export const DEFAULT_GRID = { nx: 120, ny: 80, dx: 100, dy: 100 };

function defaultSizing(nx, ny) {
  const d = new Float32Array(nx * ny);
  d.fill(500);
  return d;
}

export function useGrid() {
  const [grid, setGrid]   = useState(DEFAULT_GRID);
  const [bbox, setBbox]   = useState(null);
  const [geometry, setGeometry] = useState(null);
  // tick increments once per animation frame during painting to drive canvas re-renders
  const [tick, setTick]   = useState(0);

  // Mutable data stored in refs — no array copy on every brush stroke
  const initial = generatePreset('bay', DEFAULT_GRID.nx, DEFAULT_GRID.ny);
  const bathyRef  = useRef(initial.data);
  const sizingRef = useRef(defaultSizing(DEFAULT_GRID.nx, DEFAULT_GRID.ny));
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

  const loadPreset = useCallback((presetId, nx, ny, lonSpan, latSpan, latCenter, presetOptions = {}) => {
    const dx = haversineDx(0, lonSpan, latCenter, nx);
    const dy = haversineDy(0, latSpan, ny);
    const newGrid = { nx, ny, dx: Math.round(dx), dy: Math.round(dy) };
    const { data, meta } = generatePreset(presetId, nx, ny, presetOptions);
    bathyRef.current  = data;
    sizingRef.current = defaultSizing(nx, ny);
    gridRef.current   = newGrid;
    setGrid(newGrid);
    setBbox(null);
    setGeometry(meta);
    setTick(t => t + 1);
  }, []);

  const loadBathy = useCallback((newBathy, nx, ny, newBbox, overrideDx, overrideDy) => {
    const dx = overrideDx ?? (newBbox ? haversineDx(newBbox.west, newBbox.east, (newBbox.south + newBbox.north) / 2, nx) : DEFAULT_GRID.dx);
    const dy = overrideDy ?? (newBbox ? haversineDy(newBbox.south, newBbox.north, ny) : DEFAULT_GRID.dy);
    const newGrid = { nx, ny, dx: Math.round(dx), dy: Math.round(dy) };
    bathyRef.current  = newBathy;
    sizingRef.current = defaultSizing(nx, ny);
    gridRef.current   = newGrid;
    setGrid(newGrid);
    setBbox(newBbox ?? null);
    setGeometry(null);
    setTick(t => t + 1);
  }, []);

  return {
    grid, bbox, tick, geometry,
    bathy:  bathyRef.current,
    sizing: sizingRef.current,
    applyBrush, loadBathy, loadPreset,
  };
}

function haversineDx(lonWest, lonEast, latCenter, nx) {
  const R = 6371000;
  return R * Math.abs(lonEast - lonWest) * (Math.PI / 180) * Math.cos(latCenter * Math.PI / 180) / nx;
}

function haversineDy(latSouth, latNorth, ny) {
  return 6371000 * Math.abs(latNorth - latSouth) * (Math.PI / 180) / ny;
}
