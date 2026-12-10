import Icon from './ui/Icon.jsx';
import { IconButton } from './ui/controls.jsx';
import { useI18n } from '../i18n/context.js';
import { BATHY_TOOLS, TOOL_GROUPS } from '../tools/bathyTools.js';
import { fmtNum } from '../utils/format.js';

// Barra del paso «Batimetría». La paleta sale del registro de herramientas (añadir una
// allí la añade aquí), agrupada en pinceles · formas · lectura, solo con iconos (rótulo y
// atajo en el título y en aria-label; el nombre de la activa se lee al lado). Después:
// capas (diferencias, isóbatas), deshacer/rehacer/historial e indicador de cambios.
// En pantallas estrechas la paleta es una sola fila con desplazamiento horizontal.
export default function EditBar({ edit }) {
  const { t, lang } = useI18n();
  const { tool, setTool, hist, layers, setLayer, summary, dirty } = edit;
  const keyOf = k => k.toUpperCase();
  return (
    <div className="editbar" role="toolbar" aria-label={t('edit.label')}>
      <div className="tools">
        {TOOL_GROUPS.map(group => (
          <div key={group} className="tools__group" role="radiogroup" aria-label={t(`edit.group.${group}`)}>
            {BATHY_TOOLS.filter(tl => tl.group === group).map(tl => {
              const name = `${t(`edit.${tl.id}Title`)} (${keyOf(tl.key)})`;
              return (
                <button key={tl.id} type="button" role="radio" aria-checked={tool === tl.id} data-tool={tl.id}
                  className={`tools__btn${tool === tl.id ? ' is-on' : ''}`} title={name} aria-label={name} onClick={() => setTool(tl.id)}>
                  <Icon name={tl.icon} size={19} />
                </button>
              );
            })}
          </div>
        ))}
        <div className="tools__group" role="group" aria-label={t('edit.group.layers')}>
          <button type="button" className={`tools__btn${layers.diff ? ' is-on' : ''}`} aria-pressed={layers.diff} data-layer="diff"
            title={`${t('edit.diffTitle')} (C)`} aria-label={`${t('edit.diffTitle')} (C)`} onClick={() => setLayer('diff', v => !v)}>
            <Icon name="compare" size={19} />
          </button>
          <button type="button" className={`tools__btn${layers.iso ? ' is-on' : ''}`} aria-pressed={layers.iso} data-layer="iso"
            title={`${t('edit.isoTitle')} (B)`} aria-label={`${t('edit.isoTitle')} (B)`} onClick={() => setLayer('iso', v => !v)}>
            <Icon name="isobath" size={19} />
          </button>
        </div>
      </div>
      <span className="editbar__name" aria-hidden="true"><b>{t(`edit.${tool}`)}</b><kbd>{keyOf(edit.toolDef.key)}</kbd></span>
      <span className="editbar__grow" />
      <div className="editbar__actions">
        <IconButton icon="undo" variant="default" size="lg" label={`${t('edit.undo')} (Ctrl+Z)`} onClick={edit.undo} disabled={!hist.canUndo} data-act="undo" />
        <IconButton icon="redo" variant="default" size="lg" label={`${t('edit.redo')} (Ctrl+Y)`} onClick={edit.redo} disabled={!hist.canRedo} data-act="redo" />
        <button type="button" className={`editbar__changes${dirty ? ' is-dirty' : ''}`} aria-pressed={layers.history} data-act="history"
          title={`${t('edit.historyTitle')} (H)`} onClick={() => setLayer('history', v => !v)}>
          <Icon name="history" size={17} />
          <span>{dirty ? t('edit.changed', { n: fmtNum(summary.cells, 0, lang) }) : t('edit.unchanged')}</span>
        </button>
        <IconButton icon="reset" variant="ghost" size="lg" label={t('edit.restore')} onClick={edit.restoreOriginal} disabled={!dirty} data-act="restore" />
      </div>
    </div>
  );
}
