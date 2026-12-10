import { Button, IconButton, SelectField } from './ui/controls.jsx';
import Icon from './ui/Icon.jsx';
import { useI18n } from '../i18n/context.js';
import { fmtClock, fmtNum } from '../utils/format.js';
import { VARIABLE_IDS } from '../utils/simColors.js';
import { varLabel } from '../utils/orientation.js';

const SPEEDS = ['batch', '1', '10', '60', '300', 'max'];

// Barra de transporte de la simulación: reproducir/pausa, paso, reiniciar, reloj simulado
// grande, ritmo y variable mostrada. El reloj es una región aria-live «off» (cambia sin
// parar); los avisos de estado sí se anuncian.
export default function Transport({
  isReady, isRunning, simTime, rate, onPlay, onPause, onStep, onReset, needsReset,
  speed, onSpeed, variable, onVariable, recording, onRecord, onPng, unstable, rotation = 0,
}) {
  const { t, lang } = useI18n();
  const speedLabel = s => s === 'batch' ? t('speed.normal') : s === 'max' ? t('speed.max') : `×${s}`;
  return (
    <div className="transport" role="toolbar" aria-label={t('transport.label')}>
      <div className="transport__main">
        {isRunning
          ? <Button variant="primary" size="lg" icon="pause" onClick={onPause} className="transport__play">{t('transport.pause')}</Button>
          : <Button variant="primary" size="lg" icon="play" onClick={onPlay} disabled={!isReady} className="transport__play">{t('transport.play')}</Button>}
        <IconButton icon="step" variant="default" size="lg" label={t('transport.step')} onClick={onStep} disabled={!isReady || isRunning} />
        <span className="transport__reset">
          <IconButton icon="reset" variant={needsReset ? 'attn' : 'default'} size="lg"
            label={needsReset ? t('transport.resetApply') : t('transport.reset')} onClick={onReset} disabled={!isReady} />
          {needsReset && <span className="transport__flag">{t('transport.pending')}</span>}
        </span>
      </div>

      <div className="transport__clock" aria-label={t('transport.clock')}>
        <span className="transport__time" aria-live="off">{fmtClock(simTime)}</span>
        <span className="transport__sub">
          {unstable
            ? <span className="transport__bad" role="alert"><Icon name="warn" size={14} /> {t('transport.unstable')}</span>
            : isRunning && rate > 0 ? t('transport.rate', { x: fmtNum(rate, rate < 10 ? 1 : 0, lang) })
            : isReady ? (simTime > 0 ? t('transport.paused') : t('transport.ready')) : t('transport.notReady')}
        </span>
      </div>

      <div className="transport__opts">
        <label className="transport__opt">
          <span>{t('transport.speed')}</span>
          <SelectField hideLabel label={t('transport.speed')} value={speed} onChange={onSpeed}
            options={SPEEDS.map(s => ({ value: s, label: speedLabel(s) }))} />
        </label>
        <label className="transport__opt transport__opt--var">
          <span>{t('transport.show')}</span>
          <SelectField hideLabel label={t('transport.show')} value={variable} onChange={onVariable}
            options={VARIABLE_IDS.map(v => ({ value: v, label: varLabel(v, rotation, t) }))} />
        </label>
        <span className="transport__sep" />
        <IconButton icon="image" variant="default" size="lg" label={t('export.png')} onClick={onPng} disabled={!isReady} />
        {recording
          ? <Button variant="danger" size="lg" icon="stop" onClick={onRecord} className="transport__rec is-on">{t('export.stop')}</Button>
          : <IconButton icon="record" variant="default" size="lg" className="transport__rec" label={t('export.record')} onClick={onRecord} disabled={!isReady} />}
      </div>
    </div>
  );
}
