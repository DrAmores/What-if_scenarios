import { IconButton } from './ui/controls.jsx';
import Icon from './ui/Icon.jsx';
import { useI18n } from '../i18n/context.js';
import { LANGS } from '../i18n/context.js';

const STEPS = ['domain', 'bathy', 'sim', 'analysis'];

// Cabecera: vuelta al sitio, marca, los cuatro pasos del flujo, idioma, tema y ayuda.
export default function TopBar({ step, onStep, theme, onToggleTheme, onHelp }) {
  const { t, lang, setLang } = useI18n();
  const at = STEPS.indexOf(step);
  return (
    <header className="topbar">
      <a className="topbar__back" href={`../../../docencia.html${lang === 'en' ? '?lang=en' : ''}`}>
        <Icon name="back" size={16} /><span>{t('app.back')}</span>
      </a>
      <div className="topbar__brand">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M2 10c2.2 0 2.2-2.4 4.4-2.4S8.600 10 10.800 10s2.200-2.400 4.400-2.400S17.400 10 19.600 10H22" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M2 15.500c2.200 0 2.200-2 4.400-2s2.200 2 4.400 2 2.200-2 4.400-2 2.200 2 4.400 2H22" stroke="var(--surge)" strokeWidth="1.800" strokeLinecap="round" />
        </svg>
        <h1 className="topbar__title">Bay Sandbox</h1>
      </div>

      <nav className="steps" aria-label={t('step.nav')}>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s} className={`steps__item${i === at ? ' is-current' : ''}${i < at ? ' is-done' : ''}`}>
              <button type="button" className="steps__btn" aria-current={i === at ? 'step' : undefined} onClick={() => onStep(s)}>
                <span className="steps__num" aria-hidden="true">{i + 1}</span>
                <span className="steps__label">{t(`step.${s}`)}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="topbar__tools">
        <div className="lang" role="group" aria-label={t('app.language')}>
          {LANGS.map(l => (
            <button key={l} type="button" className={`lang__btn${lang === l ? ' is-on' : ''}`} aria-pressed={lang === l}
              lang={l} onClick={() => setLang(l)} title={l === 'es' ? 'Español' : 'English'}>{l.toUpperCase()}</button>
          ))}
        </div>
        <IconButton icon={theme === 'light' ? 'moon' : 'sun'} label={theme === 'light' ? t('app.toDark') : t('app.toLight')} onClick={onToggleTheme} />
        <IconButton icon="help" label={t('app.help')} onClick={onHelp} />
      </div>
    </header>
  );
}
