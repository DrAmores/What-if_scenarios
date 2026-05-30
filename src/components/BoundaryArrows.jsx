// Overlay arrows showing the GLOBAL incoming-wave direction at each forced edge.
//
// waveAngle is now an ABSOLUTE compass bearing of wave travel (degrees from North,
// clockwise): 0=→N, 90=→E, 180=→S, 270=→W — matching forcing.wave_angle in
// sweWorker.js. A single global wavefront, so every forced edge shares the same
// screen direction (sinθ east, −cosθ north). Screen convention: x→ = East, y↓ = South.
//
// An amber arrow is drawn on each forced edge the wave actually ENTERS. If the
// bearing makes the wave leave a forced edge (outward normal component), the solver
// radiates it out instead of injecting — we flag that edge with a faded red marker.

const COLOR     = '#ffb347'; // amber — incoming, distinct from the wind arrow
const COLOR_OUT = '#e0564b'; // red   — forced edge the wave is leaving (ignored)

export default function BoundaryArrows({
  dispW, dispH,
  bnd_south, bnd_north, bnd_west, bnd_east,
  waveAngle = 0,
}) {
  const t = (waveAngle || 0) * Math.PI / 180;
  // Global travel direction in screen coords: east = +x, south(+j) = +y.
  const gx = Math.sin(t);          // east component
  const gy = -Math.cos(t);         // south component (north is −y on screen)
  const M = 24;                                          // margin from the edge
  const L = Math.max(26, Math.min(dispW, dispH) * 0.13); // arrow length

  // For each forced edge, is the wave entering (inward-normal component > 0)?
  const edges = [
    { on: bnd_south === 'forced', cx: dispW / 2, cy: dispH - M, inDot: -gy }, // inward = up
    { on: bnd_north === 'forced', cx: dispW / 2, cy: M,         inDot:  gy }, // inward = down
    { on: bnd_west  === 'forced', cx: M,         cy: dispH / 2, inDot:  gx }, // inward = right
    { on: bnd_east  === 'forced', cx: dispW - M, cy: dispH / 2, inDot: -gx }, // inward = left
  ].filter(e => e.on);

  if (edges.length === 0) return null;

  return (
    <svg
      width={dispW} height={dispH}
      style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none' }}
    >
      <defs>
        <filter id="ba-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feDropShadow dx="0" dy="0" stdDeviation="1.5" floodColor="#000" floodOpacity="0.8" />
        </filter>
      </defs>
      {edges.map((e, idx) => {
        const incoming = e.inDot > 1e-6;
        const color = incoming ? COLOR : COLOR_OUT;
        if (!incoming) {
          // Outgoing/parallel: the wave does not enter here — small ✕ marker.
          const r = 7;
          return (
            <g key={idx} filter="url(#ba-glow)">
              <line x1={e.cx - r} y1={e.cy - r} x2={e.cx + r} y2={e.cy + r}
                stroke={color} strokeWidth={3} strokeLinecap="round" />
              <line x1={e.cx - r} y1={e.cy + r} x2={e.cx + r} y2={e.cy - r}
                stroke={color} strokeWidth={3} strokeLinecap="round" />
            </g>
          );
        }
        // All incoming arrows share the same global direction (gx, gy).
        const tipX = e.cx + gx * L / 2, tipY = e.cy + gy * L / 2;
        const tailX = e.cx - gx * L / 2, tailY = e.cy - gy * L / 2;
        const hs = Math.max(7, L * 0.32);          // head size
        const perpX = -gy, perpY = gx;             // perpendicular
        const h1x = tipX - gx * hs + perpX * hs * 0.5;
        const h1y = tipY - gy * hs + perpY * hs * 0.5;
        const h2x = tipX - gx * hs - perpX * hs * 0.5;
        const h2y = tipY - gy * hs - perpY * hs * 0.5;
        return (
          <g key={idx} filter="url(#ba-glow)">
            <line x1={tailX} y1={tailY} x2={tipX} y2={tipY}
              stroke={color} strokeWidth={3} strokeLinecap="round" />
            <polygon points={`${tipX},${tipY} ${h1x},${h1y} ${h2x},${h2y}`} fill={color} />
          </g>
        );
      })}
    </svg>
  );
}
