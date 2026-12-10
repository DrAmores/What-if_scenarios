// Idioma de la interfaz, sin dependencias. Mismo criterio que el resto del sitio:
// ?lang= manda, luego localStorage["lang"] (la clave que usa angelamores.org) y, si no
// hay nada guardado, el idioma del navegador.
import { createContext, useContext } from 'react';
import es from './es.js';
import en from './en.js';

export const DICT = { es, en };
export const LANGS = ['es', 'en'];

export function initialLang() {
  try {
    const q = new URLSearchParams(window.location.search).get('lang');
    if (q && DICT[q]) return q;
  } catch { /* sin URL */ }
  try {
    const saved = localStorage.getItem('lang');
    if (saved && DICT[saved]) return saved;
  } catch { /* localStorage bloqueado */ }
  const nav = (typeof navigator !== 'undefined' && (navigator.languages?.[0] || navigator.language)) || 'es';
  return String(nav).toLowerCase().startsWith('es') ? 'es' : 'en';
}

// t('clave', { n: 3 }) → texto con {n} sustituido. Clave desconocida → inglés → la clave.
export function makeT(lang) {
  const d = DICT[lang] || DICT.es;
  return (key, vars) => {
    const s = d[key] ?? DICT.en[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : s;
  };
}

export const LangContext = createContext({ lang: 'es', setLang: () => {}, t: makeT('es') });
export const useI18n = () => useContext(LangContext);
