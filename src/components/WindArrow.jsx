// Renders a wind speed+direction arrow as an SVG overlay on the canvas corner.
// direction: degrees, oceanographic "from" convention (270 = wind from W, blows eastward)
export default function WindArrow({ speed, direction }) {
  if (!speed || speed < 0.1) return null;

  const SIZE    = 64;
  const CX      = SIZE / 2;
  const CY      = SIZE / 2;
  const MAX_LEN = 22;

  // Arrow points in the direction the wind blows TO
  const toRad = ((270 - direction) * Math.PI) / 180;
  const len   = Math.min(MAX_LEN, 6 + (speed / 40) * MAX_LEN);
  const tipX  = CX + Math.cos(toRad) * len;
  const tipY  = CY - Math.sin(toRad) * len;
  const tailX = CX - Math.cos(toRad) * (len * 0.6);
  const tailY = CY + Math.sin(toRad) * (len * 0.6);

  // Arrowhead
  const headLen = 7;
  const headAngle = 0.45;
  const h1x = tipX - headLen * Math.cos(toRad - headAngle);
  const h1y = tipY + headLen * Math.sin(toRad - headAngle);
  const h2x = tipX - headLen * Math.cos(toRad + headAngle);
  const h2y = tipY + headLen * Math.sin(toRad + headAngle);

  // Color based on speed: white → yellow → orange → red
  const t   = Math.min(1, speed / 25);
  const r   = 255;
  const g   = Math.round(255 * (1 - t * 0.7));
  const b   = Math.round(255 * (1 - t));
  const col = `rgb(${r},${g},${b})`;

  return (
    <div style={{
      position: 'absolute', top: 10, right: 10,
      background: 'rgba(10,19,28,0.82)',
      border: '1px solid var(--border)',
      borderRadius: 10, padding: 5,
      backdropFilter: 'blur(4px)',
      pointerEvents: 'none',
    }}>
      <svg width={SIZE} height={SIZE}>
        {/* Compass ring */}
        <circle cx={CX} cy={CY} r={26} fill="none" stroke="#2b4760" strokeWidth={1} />
        {['N','E','S','W'].map((label, i) => {
          const a = i * Math.PI / 2;
          return (
            <text key={label}
              x={CX + Math.sin(a) * 20} y={CY - Math.cos(a) * 20 + 3.5}
              textAnchor="middle" fontSize={8} fill="#647d92" fontFamily="'IBM Plex Mono', monospace">
              {label}
            </text>
          );
        })}
        {/* Arrow shaft */}
        <line x1={tailX} y1={tailY} x2={tipX} y2={tipY}
          stroke={col} strokeWidth={2.5} strokeLinecap="round" />
        {/* Arrowhead */}
        <polygon points={`${tipX},${tipY} ${h1x},${h1y} ${h2x},${h2y}`}
          fill={col} />
      </svg>
      <div style={{ textAlign: 'center', fontSize: 10, color: col, marginTop: -2, fontFamily: 'var(--font-mono)' }}>
        {speed.toFixed(0)} m/s
      </div>
    </div>
  );
}
