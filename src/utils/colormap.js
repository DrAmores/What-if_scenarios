// Returns [r, g, b] (0–255) for a bathymetry depth value (metres).
// Negative = water (blue palette), positive = land (brown/green palette).
export function bathyColor(depth, minDepth, maxDepth) {
  if (!isFinite(depth)) return [10, 10, 10]; // guard against NaN/Inf
  if (depth < 0) {
    const t = Math.min(1, depth / minDepth); // 0 = surface, 1 = deepest
    const r = Math.round(8 + t * (0 - 8));
    const g = Math.round(120 + t * (30 - 120));
    const b = Math.round(200 + t * (80 - 200));
    return [r, g, b];
  } else {
    const t = Math.min(1, depth / Math.max(maxDepth, 1));
    const r = Math.round(180 + t * (120 - 180));
    const g = Math.round(160 + t * (90 - 160));
    const b = Math.round(100 + t * (60 - 100));
    return [r, g, b];
  }
}

// Semi-transparent overlay color for mesh resolution (size in metres).
// Fine (25 m) → red, Medium (100 m) → yellow, Coarse (500 m) → transparent.
export function sizingColor(size) {
  if (size <= 25)  return [220, 50,  50,  160];
  if (size <= 100) return [230, 180, 0,   130];
  if (size <= 250) return [50,  180, 50,  80];
  return [0, 0, 0, 0]; // coarse: no overlay
}
