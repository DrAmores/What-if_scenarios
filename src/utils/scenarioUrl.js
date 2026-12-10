// Scenario given in the page URL: ?scenario=file.bayscenario.json[&run=1]
// Lets the teaching notes link to a ready-made case. Only files of the same
// site are accepted.
import { importScenario } from './scenarioFile.js';

// Error with `code`: 'bad-name' | 'cross-origin' | 'not-found' | 'http'
//                    | 'network' | 'invalid' | 'aborted'
// (dictionary key err.url.<code>; `message` is the English text).
export class ScenarioUrlError extends Error {
  constructor(code, message, extra = {}) {
    super(message, extra.cause ? { cause: extra.cause } : undefined);
    this.name = 'ScenarioUrlError';
    this.code = code;
    this.data = extra.data ?? {};      // { name, status?, why? }: what the translated text mentions
  }
}

// Turn the value of ?scenario= into an absolute same-origin URL, or throw.
// The old filter (/^[a-z]+:|^\/\//) let "/\host/x" and "\\host/x" through:
// browsers treat "\" as "/" and resolve both to https://host/x. Here the value
// is resolved the way the browser will and the ORIGIN is compared; on top of
// that, anything that is not a plain relative path to a .json file is refused.
export function resolveScenarioUrl(q, baseHref) {
  if (typeof q !== 'string' || !q.trim())
    throw new ScenarioUrlError('bad-name', 'No scenario file was given in the link.');
  const name = q.trim();
  // No backslashes, control characters, scheme, or leading "//"
  if (name.includes('\\') || hasControlChars(name) || /^[a-z][a-z0-9+.-]*:/i.test(name) || /^\s*\/\//.test(name) || name.length > 300)
    throw new ScenarioUrlError('bad-name', `“${name.slice(0, 80)}” is not a valid scenario file name: only files of this site can be opened.`, { data: { name: name.slice(0, 80) } });
  let base, url;
  try { base = new URL(baseHref); url = new URL(name, base); }
  catch (e) { throw new ScenarioUrlError('bad-name', `“${name.slice(0, 80)}” is not a valid scenario file name.`, { cause: e, data: { name: name.slice(0, 80) } }); }
  if (url.origin !== base.origin || url.username || url.password)
    throw new ScenarioUrlError('cross-origin', 'Scenarios can only be loaded from this site, not from other servers.');
  if (!/\.json$/i.test(url.pathname))
    throw new ScenarioUrlError('bad-name', `“${name.slice(0, 80)}” is not a scenario file (it must end in .json).`, { data: { name: name.slice(0, 80) } });
  return url.href;
}

function hasControlChars(str) {
  for (let k = 0; k < str.length; k++) { const c = str.charCodeAt(k); if (c < 32 || c === 127) return true; }
  return false;
}

// Download and validate the scenario named in ?scenario=.
// Resolves to the object returned by importScenario plus { url }.
// Rejects with ScenarioUrlError (coded: the interface translates it, notices.js).
//   options: { baseHref (default: location.href), fetchImpl, signal }
export async function loadScenarioFromUrl(q, { baseHref, fetchImpl = fetch, signal } = {}) {
  const href = resolveScenarioUrl(q, baseHref ?? globalThis.location?.href);
  const shown = String(q).trim().slice(0, 80);
  let res, text;
  try {
    res  = await fetchImpl(href, { cache: 'no-store', signal });
    text = await res.text();
  } catch (e) {
    if (signal?.aborted) throw new ScenarioUrlError('aborted', 'Scenario download cancelled.', { cause: e });
    throw new ScenarioUrlError('network', `Could not download the scenario “${shown}” (${e?.message ?? 'network error'}).`, { cause: e, data: { name: shown } });
  }
  if (res.status === 404)
    throw new ScenarioUrlError('not-found', `The scenario “${shown}” does not exist on this site. Check the link.`, { data: { name: shown } });
  if (!res.ok)
    throw new ScenarioUrlError('http', `Could not download the scenario “${shown}” (HTTP ${res.status}).`, { data: { name: shown, status: res.status } });
  // Static hosts (Cloudflare Pages, vite) answer 200 with the home page for a
  // file that does not exist: recognise it instead of saying "not valid JSON".
  const type = res.headers?.get?.('content-type') ?? '';
  if (/text\/html/i.test(type) || /^\s*<(!doctype|html)/i.test(text))
    throw new ScenarioUrlError('not-found', `The scenario “${shown}” does not exist on this site (the server answered with a web page). Check the link.`, { data: { name: shown } });
  try {
    return { ...importScenario(text), url: href };
  } catch (e) {
    throw new ScenarioUrlError('invalid', `The scenario “${shown}” could not be read: ${e.message}`, { cause: e, data: { name: shown, why: e } });
  }
}

// Convenience for the page: what the current URL asks for.
// Returns { scenario: string|null, run: boolean }.
export function readScenarioParams(search = globalThis.location?.search ?? '') {
  const p = new URLSearchParams(search);
  const scenario = p.get('scenario');
  return { scenario: scenario && scenario.trim() ? scenario : null, run: p.get('run') === '1' };
}
