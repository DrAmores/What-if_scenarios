import Dialog from './ui/Dialog.jsx';
import { Button } from './ui/controls.jsx';
import { useI18n } from '../i18n/context.js';

const STEPS = ['domain', 'bathy', 'sim', 'analysis'];

// Guía breve: los cuatro pasos, los convenios de dirección y los atajos.
export default function WelcomeModal({ onClose, onDontShowAgain, firstVisit }) {
  const { t } = useI18n();
  return (
    <Dialog title={t('help.title')} onClose={onClose} size="md" className="help"
      footer={<>
        {firstVisit && <Button variant="ghost" onClick={onDontShowAgain}>{t('help.dontShow')}</Button>}
        <Button variant="primary" onClick={onClose}>{t('help.start')}</Button>
      </>}>
      <p className="help__lead">{t('help.lead')}</p>
      <ol className="help__steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <span className="help__num" aria-hidden="true">{i + 1}</span>
            <div><b>{t(`step.${s}`)}</b><p>{t(`help.${s}`)}</p></div>
          </li>
        ))}
      </ol>
      <h3 className="help__h">{t('help.conventions')}</h3>
      <ul className="help__list">
        <li>{t('help.conv.wind')}</li>
        <li>{t('help.conv.wave')}</li>
        <li>{t('help.conv.pressure')}</li>
        <li>{t('help.conv.depth')}</li>
      </ul>
      <h3 className="help__h">{t('help.shortcuts')}</h3>
      <ul className="keys keys--grid">
        <li><kbd>{t('key.space')}</kbd> {t('help.key.play')}</li>
        <li><kbd>.</kbd> {t('help.key.step')}</li>
        <li><kbd>R</kbd> {t('help.key.reset')}</li>
        <li><kbd>1</kbd>–<kbd>4</kbd> {t('help.key.steps')}</li>
        <li><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Y</kbd> {t('help.key.undo')}</li>
        <li><kbd>Esc</kbd> {t('help.key.esc')}</li>
      </ul>
      <p className="help__note">{t('help.model')}</p>
    </Dialog>
  );
}
