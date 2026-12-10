import { useRef, useState } from 'react';
import { SIDES, waveEnters } from '../utils/forcingDefaults.js';
import { useI18n } from '../i18n/context.js';
import { COMPASS, compassIndex, fmtNum } from '../utils/format.js';
import { niceScaleLength, screenToCell, visibleSpan } from '../utils/mapView.js';
import { toGridBearing } from '../utils/geo.js';

// Indicadores vectoriales sobre el mapa: tipo de cada contorno, dirección de la onda
// incidente, viento, perturbación de presión móvil, sondas, escala gráfica y norte.
// Un SVG del tamaño del mapa EN PANTALLA, fuera de la transformación de zoom: todo se
// coloca con la geometría de la vista `g` ({ ox, oy, cellW, cellH, w, h, z } de
// utils/mapView.js), así que trazos y rótulos no engordan al ampliar y las sondas caen
// siempre sobre su celda. No captura el puntero salvo en las sondas, que son botones:
// se arrastran (se sueltan solo en agua), las flechas las mueven y Supr las borra.
//
// Contornos con zoom: cada borde se dibuja donde está; si queda fuera de la vista no se
// pinta. Las flechas de la onda incidente se reparten por el tramo VISIBLE del borde
// forzado y, si ese borde no se ve, se quedan pegadas al lado del mapa por donde entra
// la onda, a trazos, para no perder de vista de dónde viene.
//
// Dominio girado (`rotation`, utils/geo.js): el mapa se pinta con la rejilla derecha, así
// que el norte ya no está arriba. Los rumbos del forzamiento son geográficos; TODO lo que
// aquí se dibuja con un rumbo (flechas de la onda, por qué lados entra, agujas del viento
// y de la presión móvil, recta de la perturbación) pasa antes por geo.toGridBearing, la
// misma conversión con la que se envía el forzamiento al solver. La flecha del norte gira
// −rotation. Los rótulos («NO», «270°») siguen diciendo el rumbo geográfico. La escala
// gráfica no cambia: dx es la anchura de una celda sobre el terreno, gire o no.

const rad = d => d * Math.PI / 180;
const ARROW = 'M0 10V-8M-5.5 -2.5 0 -9 5.5 -2.5';

function Edge({ side, type, g, band, entering, theta, clear = 0 }) {
  const { w, h } = g;
  const horiz = side === 'north' || side === 'south';
  const X0 = g.ox, X1 = g.ox + g.nx * g.cellW, Y0 = g.oy, Y1 = g.oy + g.ny * g.cellH;
  const o = 2;                                                    // separación del borde
  const pos = side === 'north' ? Y0 + o : side === 'south' ? Y1 - o : side === 'west' ? X0 + o : X1 - o;   // coordenada fija
  const size = horiz ? h : w;
  const span = horiz ? visibleSpan(X0 + o, X1 - o, w) : visibleSpan(Y0 + o, Y1 - o, h);
  const inView = pos >= -3 && pos <= size + 3 && !!span;
  const cls = `decor__edge decor__edge--${type}${type === 'forced' && !entering ? ' is-idle' : ''}`;
  const arrows = [];
  if (type === 'forced' && entering) {
    // tramo por el que repartir las flechas y a qué distancia del borde (del dominio o del mapa)
    const [a0, b] = span ?? (horiz ? [0, w] : [0, h]);
    const a = Math.min(Math.max(a0, clear), b);                   // `clear`: hueco que ocupa la escala gráfica (borde sur)
    const inset = inView ? pos + (side === 'north' || side === 'west' ? 18 : -18) : (side === 'north' || side === 'west' ? 18 : size - 18);
    const n = b - a > 260 ? 3 : b - a > 120 ? 2 : 1;
    for (let q = 1; q <= n; q++) {
      const along = a + (b - a) * q / (n + 1);
      const tr = `translate(${horiz ? along : inset} ${horiz ? inset : along}) rotate(${theta})`;
      arrows.push(<path key={`c${q}`} className="decor__arrow decor__arrow--case" d={ARROW} transform={tr} />);
      arrows.push(<path key={q} className={`decor__arrow${inView ? '' : ' is-far'}`} d={ARROW} transform={tr} />);
    }
  }
  return (
    <g>
      {type === 'sponge' && band > 0 && (
        <rect className="decor__sponge"
          x={side === 'east' ? X1 - band : X0} y={side === 'south' ? Y1 - band : Y0}
          width={horiz ? X1 - X0 : band} height={horiz ? band : Y1 - Y0} />
      )}
      {inView && (horiz
        ? <line className={cls} x1={span[0]} y1={pos} x2={span[1]} y2={pos} />
        : <line className={cls} x1={pos} y1={span[0]} x2={pos} y2={span[1]} />)}
      {arrows}
    </g>
  );
}

export default function MapDecor({
  g, dx, dy, rotation = 0, forcing, simTime, pmoveStart, showForcing,
  probes, activeProbe, onProbeFocus, onProbeMove, onProbeNudge, onProbeRemove, canPlace, showScale = true,
}) {
  const { t, lang } = useI18n();
  const { w, h, nx, ny, cellW, cellH, ox, oy } = g;
  const dirName = deg => t(`dir.${COMPASS[compassIndex(deg)]}`);
  // rumbos en ejes de rejilla (0 = hacia arriba del mapa)
  const waveG = toGridBearing(forcing.wave_angle, rotation);
  const windG = toGridBearing(forcing.wind_direction, rotation);
  const pmoveG = toGridBearing(forcing.pmove_heading, rotation);
  const svgRef = useRef(null);
  const dragRef = useRef(null);                  // { id, x, y, moved } mientras se arrastra una sonda
  const [drag, setDrag] = useState(null);        // { id, i, j }: posición provisional (se confirma al soltar)

  // escala gráfica: un número redondo que ocupe ≈ 1/5 del ancho VISIBLE
  const barM = niceScaleLength(nx * dx / g.z);
  const barPx = barM / dx * cellW;
  const barLabel = barM >= 1000 ? `${fmtNum(barM / 1000, barM % 1000 ? 1 : 0, lang)} km` : `${fmtNum(barM, barM < 1 ? 1 : 0, lang)} m`;

  // perturbación de presión móvil: recta que pasa por su centro, perpendicular al rumbo
  let pmLine = null;
  if (showForcing && forcing.pmove_amplitude !== 0 && typeof pmoveStart === 'number') {
    const hx = Math.sin(rad(pmoveG)), hy = -Math.cos(rad(pmoveG));
    const sc = pmoveStart + forcing.pmove_speed * simTime;           // m a lo largo del rumbo, desde el centro
    const sx = cellW / dx, sy = cellH / dy;                           // píxeles por metro
    const at = d => ({ x: ox + (0.5 * nx * dx + (sc + d) * hx) * sx, y: oy + (0.5 * ny * dy + (sc + d) * hy) * sy });
    const c = at(0);
    const L = (w + h) * Math.max(1, g.z);
    const tx = -hy, ty = hx;                                          // dirección de la recta
    const off = forcing.pmove_width;
    const seg = d => { const p = at(d); return { x1: p.x - tx * L, y1: p.y - ty * L, x2: p.x + tx * L, y2: p.y + ty * L }; };
    if (c.x > -L && c.x < 2 * L && c.y > -L && c.y < 2 * L) {
      pmLine = (
        <g className="decor__pm">
          {forcing.pmove_shape !== 'front' && <line className="decor__pm-side" {...seg(-off)} />}
          {forcing.pmove_shape !== 'front' && <line className="decor__pm-side" {...seg(off)} />}
          <line className="decor__pm-centre" {...seg(0)} />
        </g>
      );
    }
  }

  // ── arrastre de sondas ──
  const cellAt = ev => {
    const r = svgRef.current.getBoundingClientRect();
    return screenToCell(g, ev.clientX - r.left, ev.clientY - r.top);
  };
  const onDown = (ev, p) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    ev.stopPropagation();                                             // que el mapa no lo tome por un arrastre de la vista
    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch { /* puntero sintético */ }
    dragRef.current = { id: p.id, pid: ev.pointerId, x: ev.clientX, y: ev.clientY, moved: false, i: p.i, j: p.j };
    onProbeFocus?.(p.id);
  };
  const onMove = ev => {
    const d = dragRef.current;
    if (!d || ev.pointerId !== d.pid) return;
    ev.stopPropagation();
    if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < (ev.pointerType === 'touch' ? 8 : 4)) return;
    d.moved = true;
    const c = cellAt(ev);
    if ((c.i !== d.i || c.j !== d.j) && (canPlace ? canPlace(c.i, c.j) : true)) { d.i = c.i; d.j = c.j; setDrag({ id: d.id, i: c.i, j: c.j }); }
  };
  const onUp = ev => {
    const d = dragRef.current;
    if (!d || ev.pointerId !== d.pid) return;
    dragRef.current = null;
    setDrag(null);
    if (!d.moved) return;
    // el «click» que cierra el arrastre no debe llegar al mapa (colocaría otra sonda donde se soltó)
    const eat = e => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 350);
    if (ev.type === 'pointerup') onProbeMove?.(d.id, d.i, d.j);
  };

  return (
    <svg ref={svgRef} className="decor" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden={probes?.length ? undefined : true}>
      {showForcing && pmLine}
      {showForcing && SIDES.map(s => (
        <Edge key={s.id} side={s.id} type={forcing[s.key]} g={g} clear={s.id === 'south' && showScale ? Math.max(barPx, 44) + 34 : 0}
          band={forcing.sponge_width * (s.id === 'north' || s.id === 'south' ? cellH : cellW)}
          entering={forcing.wave_amplitude !== 0 && waveEnters(s.id, waveG)} theta={waveG} />
      ))}

      {showForcing && forcing.wind_speed > 0 && (
        <g className="decor__badge" transform="translate(14 14)">
          <rect width="156" height="34" rx="6" />
          <g transform="translate(17 17)">
            <circle r="11" className="decor__dial" />
            {/* el viento viene DE wind_direction: la flecha apunta hacia donde sopla */}
            <path className="decor__needle" d="M0 8V-7M-4 -3 0 -8 4 -3" transform={`rotate(${windG + 180})`} />
          </g>
          <text x="35" y="15">{t('decor.wind')}</text>
          <text x="35" y="28" className="decor__val">{fmtNum(forcing.wind_speed, 0, lang)} m/s · {dirName(forcing.wind_direction)}</text>
        </g>
      )}
      {showForcing && forcing.pmove_amplitude !== 0 && (
        <g className="decor__badge" transform={`translate(14 ${forcing.wind_speed > 0 ? 54 : 14})`}>
          <rect width="156" height="34" rx="6" />
          <g transform="translate(17 17)">
            <circle r="11" className="decor__dial" />
            <path className="decor__needle decor__needle--pm" d="M0 8V-7M-4 -3 0 -8 4 -3" transform={`rotate(${pmoveG})`} />
          </g>
          <text x="35" y="15">{t('decor.pmove')}</text>
          <text x="35" y="28" className="decor__val">{fmtNum(forcing.pmove_amplitude, 1, lang)} hPa · {fmtNum(forcing.pmove_speed, 0, lang)} m/s</text>
        </g>
      )}

      {showScale && (
        <g className="decor__scale" transform={`translate(${14} ${h - 16})`}>
          <rect x="-6" y="-20" width={Math.max(barPx, 44) + 12} height="28" rx="5" className="decor__scale-bg" />
          <path d={`M0 -4V0H${barPx}V-4`} />
          <text x={Math.max(barPx, 44) / 2} y="-7" textAnchor="middle">{barLabel}</text>
        </g>
      )}
      {showScale && (
        <g className="decor__north" data-north={-rotation} transform={`translate(${w - 24} ${h - 26})`}>
          <circle r="13" className="decor__scale-bg" />
          {/* el norte geográfico visto desde la rejilla: −rotation; la letra viaja con la punta, derecha */}
          <g transform={`rotate(${-rotation})`}>
            <path d="M0 -9 4 5 0 2 -4 5Z" />
            <text y="-14" textAnchor="middle" className="decor__n" transform={rotation ? `rotate(${rotation} 0 -18)` : undefined}>{t('decor.north')}</text>
          </g>
        </g>
      )}

      {probes?.map(p => {
        const at = drag?.id === p.id ? drag : p;
        const x = ox + (at.i + 0.5) * cellW, y = oy + (at.j + 0.5) * cellH;
        if (x < -12 || y < -12 || x > w + 12 || y > h + 12) return null;       // fuera de la vista
        const flip = x > w - 90;
        const active = activeProbe === p.id;
        return (
          <g key={p.id} className={`decor__probe${active ? ' is-active' : ''}${drag?.id === p.id ? ' is-dragging' : ''}`} transform={`translate(${x} ${y})`}
            role="button" tabIndex={0} aria-label={t('probe.aria', { name: p.name, i: p.i, j: p.j })} data-probe={p.name}
            onFocus={() => onProbeFocus?.(p.id)}
            onPointerDown={ev => onDown(ev, p)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            onClick={ev => ev.stopPropagation()}
            onKeyDown={ev => {
              const d = ev.shiftKey ? 10 : 1;
              const mv = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[ev.key];
              if (mv) { ev.preventDefault(); ev.stopPropagation(); onProbeNudge?.(p.id, mv[0], mv[1]); }
              else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); ev.stopPropagation(); onProbeRemove?.(p.id); }
            }}>
            {/* la celda que ocupa (se ve al ampliar) y el aro de la sonda seleccionada */}
            {cellW >= 7 && <rect className="decor__probe-cell" x={-cellW / 2} y={-cellH / 2} width={cellW} height={cellH} />}
            {active && <circle r="14" className="decor__probe-ring" />}
            <circle r="11" className="decor__probe-hit" />
            <circle r="9" className="decor__probe-halo" />
            <circle r="5.5" fill={p.color} className="decor__probe-dot" />
            <text x={flip ? -13 : 13} y="4" textAnchor={flip ? 'end' : 'start'} className="decor__probe-label">{p.name}</text>
          </g>
        );
      })}
    </svg>
  );
}
