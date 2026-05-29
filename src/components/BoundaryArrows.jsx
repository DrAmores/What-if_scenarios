// Overlay arrows showing, for each FORCED boundary, the direction in which the
// incoming wave enters the domain (tilted by the wave angle θ).
//
// Screen convention: x→ = East (+i), y↓ = South (+j) — matches the canvas and
// the solver (u>0 east, v>0 south). The inward unit direction for η>0 mirrors
// waveVelocity() in sweWorker.js exactly:
//   south: ( sinθ, −cosθ)   north: ( sinθ,  cosθ)
//   west:  ( cosθ, −sinθ)   east:  (−cosθ, −sinθ)
// Only 'forced' edges inject a directed wave, so only those get an arrow.

const COLOR = '#ffb347'; // amber — distinct from the wind arrow

export default function BoundaryArrows({
  dispW, dispH,
  bnd_south, bnd_north, bnd_west, bnd_east,
  waveAngle = 0,
}) {
  const t = (waveAngle || 0) * Math.PI / 180;
  const s = Math.sin(t), c = Math.cos(t);
  const M = 24;                                   // margin from the edge
  const L = Math.max(26, Math.min(dispW, dispH) * 0.13); // arrow length

  const arrows = [
    { on: bnd_south === 'forced', cx: dispW / 2,     cy: dispH - M, dx:  s, dy: -c },
    { on: bnd_north === 'forced', cx: dispW / 2,     cy: M,         dx:  s, dy:  c },
    { on: bnd_west  === 'forced', cx: M,             cy: dispH / 2, dx:  c, dy: -s },
    { on: bnd_east  === 'forced', cx: dispW - M,     cy: dispH / 2, dx: -c, dy: -s },
  ].filter(a => a.on);

  if (arrows.length === 0) return null;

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
      {arrows.map((a, idx) => {
        const tipX = a.cx + a.dx * L / 2, tipY = a.cy + a.dy * L / 2;
        const tailX = a.cx - a.dx * L / 2, tailY = a.cy - a.dy * L / 2;
        // arrowhead
        const hs = Math.max(7, L * 0.32);          // head size
        const px = -a.dy, py = a.dx;               // perpendicular
        const h1x = tipX - a.dx * hs + px * hs * 0.5;
        const h1y = tipY - a.dy * hs + py * hs * 0.5;
        const h2x = tipX - a.dx * hs - px * hs * 0.5;
        const h2y = tipY - a.dy * hs - py * hs * 0.5;
        return (
          <g key={idx} filter="url(#ba-glow)">
            <line x1={tailX} y1={tailY} x2={tipX} y2={tipY}
              stroke={COLOR} strokeWidth={3} strokeLinecap="round" />
            <polygon points={`${tipX},${tipY} ${h1x},${h1y} ${h2x},${h2y}`} fill={COLOR} />
          </g>
        );
      })}
    </svg>
  );
}
