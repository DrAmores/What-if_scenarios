// Generates a synthetic bay bathymetry on an nx×ny regular grid.
// Depths are in metres: negative = below sea level, positive = above (land).
export function generateSyntheticBathy(nx, ny) {
  const data = new Float32Array(nx * ny);

  const cx = nx * 0.5;
  const cy = ny * 0.5;
  const bayRadX = nx * 0.38;
  const bayRadY = ny * 0.32;

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const dx = (i - cx) / bayRadX;
      const dy = (j - cy) / bayRadY;
      const r = Math.sqrt(dx * dx + dy * dy);

      let depth;
      if (r > 1.0) {
        // Land surrounding the bay
        depth = 2.0 + (r - 1.0) * 8.0;
      } else {
        // Bay interior: deeper in centre, shoaling toward edges
        depth = -(1.0 - r) * 15.0 - 1.0;
      }

      // Add a navigation channel from the south opening
      const channelWidth = nx * 0.06;
      if (Math.abs(i - cx) < channelWidth && j > cy) {
        const channelDepth = -18.0;
        const blend = Math.max(0, 1.0 - Math.abs(i - cx) / channelWidth);
        depth = Math.min(depth, channelDepth * blend + depth * (1 - blend));
      }

      data[j * nx + i] = depth;
    }
  }

  return data;
}

// Default mesh sizing: coarse everywhere (500 m)
export function generateDefaultSizing(nx, ny) {
  const data = new Float32Array(nx * ny);
  data.fill(500);
  return data;
}
