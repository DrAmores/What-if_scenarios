import { niceTicks, pickUnit, fmtSig } from '../utils/format.js';
import { useI18n } from '../i18n/context.js';

// Barra de color vertical. El degradado es CSS y los rótulos son texto HTML: heredan el
// tema (legibles en claro y en oscuro) y el idioma sin redibujar nada.
//   stops: colores de abajo arriba · lo/hi en la unidad base · base: 'm' | 'm/s' | 's'
export default function Colorbar({ title, stops, lo, hi, base, height, note, sqrtDepth }) {
  const { lang } = useI18n();
  const { unit, k } = pickUnit(Math.max(Math.abs(lo), Math.abs(hi)), base);
  const ticks = niceTicks(lo * k, hi * k, height > 260 ? 6 : 4);
  const span = (hi - lo) * k || 1;
  // batimetría: el color va con la raíz de la profundidad (más contraste en aguas someras)
  const pos = v => (sqrtDepth ? 1 - Math.sqrt(Math.min(1, Math.max(0, v / (lo * k || -1)))) : (v - lo * k) / span);
  return (
    <div className="cbar" style={{ height }} role="img"
      aria-label={`${title}: ${fmtSig(lo * k, 3, lang)} … ${fmtSig(hi * k, 3, lang)} ${unit}`}>
      <div className="cbar__title">{title}<span>{unit}</span></div>
      <div className="cbar__body">
        <div className="cbar__ramp" style={{ background: `linear-gradient(to top, ${stops.join(',')})` }} />
        <div className="cbar__ticks" aria-hidden="true">
          {ticks.map(v => (
            <span key={v} className="cbar__tick" style={{ bottom: `${pos(v) * 100}%` }}>
              {v > 0 && lo < 0 ? '+' : ''}{fmtSig(v, 3, lang)}
            </span>
          ))}
        </div>
      </div>
      {note && <div className="cbar__note">{note}</div>}
    </div>
  );
}
