// Coded messages of the data layer (no React, no DOM: importable from Node).
//
// Every error or warning a data module can hand to the interface carries
//   code     machine-readable, a LITERAL string at the place it is raised
//   message  the text in English (logs, tests, and last-resort fallback)
//   data     the raw values the text mentions (numbers NOT formatted, so the
//            interface can write them with the decimal separator of its language;
//            a value may itself be a coded message — e.g. `why` — and is then
//            translated recursively)
// The interface never shows `message` directly: utils/notices.js turns the code
// into a dictionary key (errorKey / noticeKeys below) and interpolates `data`.
// test-utils/i18n.test.mjs scans the sources for the codes raised and fails if
// one of them has no key in es.js and en.js.

// Error of the file / grid layer (scenarioFile, bathyFile, geo, useGrid).
export class DataError extends Error {
  constructor(code, message, data = {}, extra = {}) {
    super(message, extra.cause ? { cause: extra.cause } : undefined);
    this.name = 'DataError';
    this.code = code;
    this.data = data;
  }
}

// A coded message that is not thrown (warnings, validation results).
export function note(code, message, data = {}) { return { code, message, data }; }

// Coded message → DataError (keeps code, text and data).
export function toError(n, extra) { return new DataError(n.code, n.message, n.data, extra); }

// Dictionary key of an error, by the class that raised it; null if it has no code.
export function errorKey(e) {
  const code = e?.code;
  if (typeof code !== 'string' || !code) return null;
  switch (e?.name) {
    case 'ScenarioUrlError': return `err.url.${code}`;
    case 'BathyError':       return code === 'bbox' && e.bboxCode ? `err.bbox.${e.bboxCode}` : `err.bathy.${code}`;
    case 'CoastWmsError':    return `err.coast.${code}`;
    case 'DataError':        return `msg.${code}`;
    default:                 return null;
  }
}

// Dictionary keys a notice code needs. A few notices are composed from several
// sentences (notices.js); every other code has exactly one key, `msg.<code>`.
const NOTICE_KEYS = {
  'osm-unavailable':  ['notice.osmUnavailable', 'notice.coastTried'],
  'osm-no-coastline': ['notice.osmNoCoastline', 'notice.coastSource'],
  'sea-filled':       ['notice.seaFilled', 'notice.seaFilledBig', 'notice.coastSource'],
  'coarse-source':    ['notice.coarse'],
  'holes':            ['notice.holes'],
};
export function noticeKeys(code) { return NOTICE_KEYS[code] ?? [`msg.${code}`]; }
