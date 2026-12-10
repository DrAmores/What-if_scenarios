// What the "Configure domain" dialog remembers between openings. The app
// unmounts the dialog every time it closes, so its state lives here, at module
// level, for the lifetime of the page (nothing is written to storage).
import { useState, useCallback } from 'react';

const memory = new Map();
let closedOnce = false;

// useState whose value survives unmounting. `key` must be a constant string.
export function useRemembered(key, initial) {
  const [value, setValue] = useState(() => (memory.has(key) ? memory.get(key) : initial));
  const set = useCallback(next => {
    setValue(prev => {
      const v = typeof next === 'function' ? next(prev) : next;
      memory.set(key, v);
      return v;
    });
  }, [key]);
  return [value, set];
}

export function forgetDialogMemory() { memory.clear(); closedOnce = false; }

// True until the dialog has been closed for the first time in this page.
export function isFirstOpening() { return !closedOnce; }
export function markDialogClosed() { closedOnce = true; }

// Does the page URL ask for a scenario (?scenario=…)? In that case the dialog
// is only on screen while the file downloads, and the map (Leaflet + tiles)
// must not be loaded for nothing.
export function urlAsksForScenario() {
  try { return !!new URLSearchParams(globalThis.location?.search ?? '').get('scenario'); }
  catch { return false; }
}
