// Textos de los avisos y errores de la capa de datos en el idioma de la interfaz.
// Las utilidades (bathyApi, osmCoastline, scenarioFile, geo…) acompañan cada mensaje de
// un `code` y de los datos que menciona (utils/messages.js): aquí se busca la clave del
// diccionario y se interpolan los datos con el formato numérico del idioma. El texto
// inglés del módulo (`message`) solo se enseña si faltara la clave —y la prueba
// test-utils/i18n.test.mjs impide que falte—.
import { fmtNum, fmtSig } from './format.js';
import { errorKey, noticeKeys } from './messages.js';

// Valor de `data` → texto: números con el separador del idioma, mensajes anidados
// (p. ej. `why`) traducidos, lo demás tal cual.
function show(v, t, lang) {
  if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? String(v) : fmtSig(v, 6, lang)) : '–';
  if (v && typeof v === 'object') return typeof v.code === 'string' || v instanceof Error ? messageText(v, t, lang) : JSON.stringify(v);
  return v === undefined || v === null ? undefined : String(v);
}
function render(key, data, t, lang) {
  if (!key || t(key) === key) return null;
  const vars = {};
  for (const [k, v] of Object.entries(data || {})) { const s = show(v, t, lang); if (s !== undefined) vars[k] = s; }
  return t(key, vars);
}

// Mensaje con código ({ code, data, message } o un Error con `code`) → texto.
export function messageText(m, t, lang) {
  if (m instanceof Error) return errorText(m, t, lang);
  if (typeof m === 'string') return m;
  return render(`msg.${m?.code}`, m?.data, t, lang) ?? m?.message ?? String(m);
}

export function noticeText(n, t, lang) {
  const d = n.data || {};
  // name of a coastline source ('emodnet-wms'; 'overpass' only in old files) in the interface language
  const srcName = id => { const k = `coast.source.${id}`, s = t(k); return s !== k ? s : String(id); };
  const srcSuffix = id => (id ? ' ' + t('notice.coastSource', { src: srcName(id) }) : '');
  switch (n.code) {
    case 'osm-unavailable': {
      // which services were asked and failed
      const failed = (d.tried || []).filter(x => !x.ok).map(x => srcName(x.source)).join(', ');
      return t('notice.osmUnavailable') + (failed ? ' ' + t('notice.coastTried', { list: failed }) : '');
    }
    case 'osm-no-coastline': return t('notice.osmNoCoastline') + srcSuffix(d.source);
    case 'sea-filled': {
      const s = d.stats;
      if (!s) break;
      return t(s.seaFillSignificant ? 'notice.seaFilledBig' : 'notice.seaFilled', {
        n: s.seaFilled, pct: fmtNum((s.seaFilledFraction ?? 0) * 100, 0, lang), depth: fmtNum(s.fillDepth ?? 2, 1, lang), gap: s.seaFilledMaxGap ?? 0,
      }) + srcSuffix(d.source);
    }
    default: {
      const s = render(noticeKeys(n.code)[0], d, t, lang);
      if (s) return s;
    }
  }
  return n.message;
}

// Error → texto. Admite BathyError (.code, .bboxCode), ScenarioUrlError, CoastWmsError,
// DataError (todos con .code y .data) y cualquier Error.
export function errorText(e, t, lang) {
  return render(errorKey(e), e?.data, t, lang) ?? e?.message ?? String(e);
}

// Resultado de checkDownloadBbox → texto.
export function bboxCheckText(check, t, lang) {
  if (!check || check.ok) return '';
  return render(`err.bbox.${check.code}`, check.data, t, lang) ?? check.message;
}
