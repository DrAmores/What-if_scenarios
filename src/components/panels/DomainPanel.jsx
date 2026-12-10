import { Button, Notice } from '../ui/controls.jsx';
import Icon from '../ui/Icon.jsx';
import { useI18n } from '../../i18n/context.js';
import { fmtMetres, bboxSizeMetres } from '../../utils/geo.js';
import { fmtKm, fmtNum } from '../../utils/format.js';
import { noticeText } from '../../utils/notices.js';
import { rotationLabel } from '../../utils/orientation.js';

const EXAMPLES = [
  { id: 'portocolomOriginal', file: 'scenario_Portocolom_Original.bayscenario.json' },
  { id: 'portocolomModified', file: 'scenario_Portocolom_Modified.bayscenario.json' },
];

// Paso 1 · Dominio: qué hay cargado (con sus avisos, siempre a la vista) y cómo cambiarlo.
export default function DomainPanel({ domain, grid, bbox, rotation = 0, stats, onOpenSetup, onExample, onSaveScenario, onNext, busyExample }) {
  const { t, lang } = useI18n();
  const size = bbox ? bboxSizeMetres(bbox) : { width: grid.nx * grid.dx, height: grid.ny * grid.dy };
  const coast = domain.source?.osm_coastline;
  return (
    <div className="panel">
      <div className="panel__block">
        <h3 className="panel__title">{t('domain.current')}</h3>
        <p className="panel__lead">{domain.name || t(`domain.kind.${domain.kind}`)}</p>
        <dl className="facts">
          <div><dt>{t('domain.grid')}</dt><dd>{grid.nx} × {grid.ny} {t('unit.cells')}</dd></div>
          <div><dt>{t('domain.cell')}</dt><dd>{fmtMetres(grid.dx)} × {fmtMetres(grid.dy)} m</dd></div>
          <div><dt>{t('domain.extent')}</dt><dd>{fmtKm(size.width, lang)} × {fmtKm(size.height, lang)}</dd></div>
          <div><dt>{t('domain.meanDepth')}</dt><dd>{fmtNum(stats.meanDepth, 1, lang)} m ({t('domain.maxDepth', { d: fmtNum(stats.maxDepth, 0, lang) })})</dd></div>
          {bbox && (
            <div><dt>{t(rotation ? 'domain.bboxFrame' : 'domain.bbox')}</dt>
              <dd>{fmtNum(bbox.west, 4, lang)}°, {fmtNum(bbox.south, 4, lang)}° → {fmtNum(bbox.east, 4, lang)}°, {fmtNum(bbox.north, 4, lang)}°</dd></div>
          )}
          {bbox && !!rotation && (
            <div><dt>{t('domain.rotation')}</dt><dd>{rotationLabel(rotation, t, v => fmtNum(v, 1, lang))}</dd></div>
          )}
          <div><dt>{t('domain.source')}</dt><dd>{t(`domain.kind.${domain.kind}`)}{domain.source?.service ? ` · ${domain.source.service === 'emodnet' ? 'EMODnet' : 'NOAA / GEBCO'}` : ''}</dd></div>
          {coast && (
            <div><dt>{t('domain.coast')}</dt>
              <dd><span className={`chip chip--${coast === 'applied' ? 'ok' : coast === 'unavailable' ? 'warn' : 'muted'}`}>{t(`coast.${coast}`)}</span></dd></div>
          )}
        </dl>
        {domain.notices?.map((nt, i) => (
          <Notice key={i} level={nt.level === 'warning' ? 'warn' : 'info'}>{noticeText(nt, t, lang)}</Notice>
        ))}
      </div>

      <div className="panel__block">
        <h3 className="panel__title">{t('domain.change')}</h3>
        <div className="choices">
          <button type="button" className="choice" onClick={() => onOpenSetup('api')}>
            <Icon name="globe" size={22} /><span><b>{t('domain.real')}</b><small>{t('domain.realDesc')}</small></span>
          </button>
          <button type="button" className="choice" onClick={() => onOpenSetup('synthetic')}>
            <Icon name="layers" size={22} /><span><b>{t('domain.synthetic')}</b><small>{t('domain.syntheticDesc')}</small></span>
          </button>
          <button type="button" className="choice" onClick={() => onOpenSetup('saved')}>
            <Icon name="open" size={22} /><span><b>{t('domain.file')}</b><small>{t('domain.fileDesc')}</small></span>
          </button>
        </div>
      </div>

      <div className="panel__block">
        <h3 className="panel__title">{t('domain.examples')}</h3>
        <div className="choices">
          {EXAMPLES.map(ex => (
            <button key={ex.id} type="button" className="choice choice--slim" disabled={!!busyExample} onClick={() => onExample(ex.file)}>
              <Icon name="wave" size={20} /><span><b>{t(`example.${ex.id}`)}</b><small>{t(`example.${ex.id}.desc`)}</small></span>
            </button>
          ))}
        </div>
      </div>

      <div className="panel__foot">
        <Button icon="save" onClick={onSaveScenario}>{t('domain.saveScenario')}</Button>
        <Button variant="primary" onClick={onNext}>{t('step.next.bathy')}</Button>
      </div>
    </div>
  );
}
