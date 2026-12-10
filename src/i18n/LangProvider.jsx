import { useCallback, useEffect, useMemo, useState } from 'react';
import { LangContext, DICT, initialLang, makeT } from './context.js';

export default function LangProvider({ children }) {
  const [lang, setLangState] = useState(initialLang);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = makeT(lang)('app.docTitle');
  }, [lang]);

  // Solo se guarda una elección explícita (el conmutador o ?lang=), como hace el sitio:
  // una suposición a partir del idioma del navegador no debe cambiar el resto de la web.
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('lang');
      if (q && DICT[q]) localStorage.setItem('lang', q);
    } catch { /* bloqueado */ }
  }, []);

  const setLang = useCallback(l => {
    if (!DICT[l]) return;
    setLangState(l);
    try { localStorage.setItem('lang', l); } catch { /* bloqueado */ }
  }, []);
  const value = useMemo(() => ({ lang, setLang, t: makeT(lang) }), [lang, setLang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}
