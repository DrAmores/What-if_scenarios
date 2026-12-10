import { useState, useRef, useEffect, useCallback, useId } from 'react';
import { PRESETS } from '../utils/presets.js';
import { BATHY_SERVICES, nativeCellsInBbox } from '../utils/bathyServices.js';
import { bboxSizeMetres, cellSizeFromBbox, cellSizeFromSpan, fmtMetres, gridForBbox, isValidBbox, normalizeRotation, parseCoordinate, rotatedFootprint, sideBearing } from '../utils/geo.js';
import { checkDownload, planDownload, downloadRaster, finishDomain } from '../utils/domainPipeline.js';
import { rotationLabel } from '../utils/orientation.js';
import { useRemembered, isFirstOpening, markDialogClosed, urlAsksForScenario } from '../utils/dialogMemory.js';
import { importScenario } from '../utils/scenarioFile.js';
import { importBathy } from '../utils/bathyFile.js';
import { bboxCheckText, errorText, messageText, noticeText } from '../utils/notices.js';
import { COMPASS, compassIndex, fmtKm, fmtNum } from '../utils/format.js';
import { useI18n } from '../i18n/context.js';
import Dialog from './ui/Dialog.jsx';
import Tabs from './ui/Tabs.jsx';
import { Button, Check, Field, Notice, NumberField, SelectField, SliderField } from './ui/controls.jsx';
import BboxMap from './BboxMap';

// Diálogo «Elegir dominio».
//
// Props
//   onLoad(cfg)     obligatorio. cfg.type: 'preset' | 'external' | 'scenario' | 'saved'
//                   (formas en informes/cambios-B-datos.md §6). Si onLoad lanza (useGrid
//                   rechaza la rejilla) el mensaje se muestra aquí.
//   onCancel()      opcional. Con él aparecen «Cancelar», el aspa y Escape.
//   initialError    texto para la caja de error (p. ej. fallo de ?scenario=).
//   initialTab      'api' | 'synthetic' | 'saved': pestaña con la que se abre.
//   deferMap        true = no montar el mapa (Leaflet + teselas) hasta que se pida.
//                   Por defecto solo se difiere en la primera apertura con ?scenario=.
//   confirmNotices  'all' | 'warnings' (por defecto) | 'none': cuándo retener una
//                   descarga hasta que el usuario lea los avisos. La interfaz ya enseña
//                   cfg.notices de forma permanente (paso «Dominio» y barra de estado),
//                   así que solo se retienen las advertencias.
//
// El diálogo recuerda la pestaña y todos los campos entre aperturas (memoria de módulo,
// utils/dialogMemory.js), aunque la app lo desmonte al cerrarlo.
//
// Dominio girado (solo en «Batimetría real»; los sintéticos no tienen recuadro): las cuatro
// coordenadas son SIEMPRE las del marco sin girar y el ángulo lo gira alrededor de su
// centro (utils/geo.js). La descarga se hace sobre el recuadro envolvente y se remuestrea
// una vez (utils/domainPipeline.js).
const TAB_IDS = ['api', 'synthetic', 'saved'];
// Dominios sintéticos: rejilla nx×ny tal cual. Descargados: solo se fija el lado LARGO y
// el otro sale de la forma del recuadro en metros (celdas casi cuadradas, gridForBbox).
const GRID_SIZES = [
  { id: 'small',  nx: 80,  ny: 60  },
  { id: 'medium', nx: 160, ny: 110 },
  { id: 'large',  nx: 400, ny: 280 },
  { id: 'xlarge', nx: 700, ny: 500 },
];
const DEFAULT_BBOX = { west: 3.2478, south: 39.4036, east: 3.30, north: 39.4372 };
const bboxToText = b => ({ west: String(b.west), south: String(b.south), east: String(b.east), north: String(b.north) });
// Un campo solo cuenta cuando contiene un número completo: '' y '-' son NaN, no 0.
const textToBbox = t => ({ west: parseCoordinate(t.west), south: parseCoordinate(t.south), east: parseCoordinate(t.east), north: parseCoordinate(t.north) });

export default function DomainSetup({ onLoad, onCancel, initialError = '', deferMap, confirmNotices = 'warnings', initialTab }) {
  const { t, lang } = useI18n();
  // La pestaña pedida por quien abre el diálogo manda sobre la recordada hasta que el
  // usuario cambie de pestaña.
  const [tabMem, setTabMem] = useRemembered('tab', 'api');
  const [forcedTab, setForcedTab] = useState(initialTab ?? null);
  const tab = forcedTab ?? tabMem;
  const setTab = useCallback(v => { setForcedTab(null); setTabMem(v); }, [setTabMem]);
  const drawingRef = useRef(false);

  const [presetId,        setPresetId]      = useRemembered('presetId', 'harbor_shelf');
  const [lonSpan,         setLonSpan]       = useRemembered('lonSpan', 0.3);
  const [latSpan,         setLatSpan]       = useRemembered('latSpan', 0.2);
  const [latCenter,       setLatCenter]     = useRemembered('latCenter', 39.5);
  const [gridIdx,         setGridIdx]       = useRemembered('gridIdx', 1);
  const [harborWidthDeg,  setHarborWidth]   = useRemembered('harborWidthDeg', 0.15);
  const [harborLengthDeg, setHarborLength]  = useRemembered('harborLengthDeg', 0.09);
  const [harborLengthM,   setHarborLengthM] = useRemembered('harborLengthM', 600);
  const [harborWidthM,    setHarborWidthM]  = useRemembered('harborWidthM', 400);
  const [shelfDepth,      setShelfDepth]    = useRemembered('shelfDepth', 20);
  const [harborDepth,     setHarborDepth]   = useRemembered('harborDepth', 5);

  const synth = cellSizeFromSpan(lonSpan, latSpan, latCenter, GRID_SIZES[gridIdx].nx, GRID_SIZES[gridIdx].ny);
  const domainLengthM = GRID_SIZES[gridIdx].ny * synth.dy;
  const domainWidthM  = GRID_SIZES[gridIdx].nx * synth.dx;

  const savedRef = useRef(null);                        // parsed file, ready to load
  const [savedMeta,  setSavedMeta]  = useState(null);   // preview of the selected file

  // apiBbox is the last VALID box (what the map shows); bboxText is what is
  // typed in the four fields, which may be half-written.
  const [apiBbox,    setApiBbox]    = useRemembered('apiBbox', DEFAULT_BBOX);
  const [bboxText,   setBboxText]   = useRemembered('bboxText', bboxToText(DEFAULT_BBOX));
  const [apiIdx,     setApiIdx]     = useRemembered('apiIdx', 2);
  const [serviceIdx, setServiceIdx] = useRemembered('serviceIdx', 0);
  // Giro del dominio (grados, horario): rumbo al que apunta el «arriba» de la rejilla.
  const [apiRotation, setApiRotation] = useRemembered('apiRotation', 0);
  const rotation = normalizeRotation(apiRotation);

  const [forceOsmCoast, setForceOsmCoast] = useRemembered('forceOsmCoast', true);
  // Depth (m) given to water cells for which the source has no data.
  const [fillDepth,     setFillDepth]     = useRemembered('fillDepth', 2);

  const [loading, setLoading] = useState(false);
  const [stage,   setStage]   = useState('');          // '' | 'bathymetry' | 'coastline'
  const [error,   setError]   = useState('');
  // A finished download that carries warnings waits here for the user's OK.
  const [pending, setPending] = useState(null);         // { cfg, notices, raw }

  const abortRef   = useRef(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; abortRef.current?.abort(); markDialogClosed(); };
  }, []);

  // The map is not mounted while the page is only waiting for ?scenario=…
  const [mapWanted, setMapWanted] = useState(() => !(deferMap ?? (isFirstOpening() && urlAsksForScenario())));
  const showMap = mapWanted || (deferMap === undefined && !!initialError);

  const service = BATHY_SERVICES[serviceIdx] ?? BATHY_SERVICES[0];
  const typedBbox = textToBbox(bboxText);
  const apiGrid = isValidBbox(typedBbox) ? gridForBbox(typedBbox, GRID_SIZES[apiIdx].nx) : null;
  const bboxCheck = checkDownload({ bbox: typedBbox, rotation, nx: apiGrid?.nx, ny: apiGrid?.ny, service });

  const handleMapBbox = useCallback(next => { setApiBbox(next); setBboxText(bboxToText(next)); }, [setApiBbox, setBboxText]);
  const handleBboxText = (key, text) => {
    const t = { ...bboxText, [key]: text };
    setBboxText(t);
    const b = textToBbox(t);
    if (isValidBbox(b)) setApiBbox(b);          // the map follows only complete, valid boxes
  };

  const cancel = useCallback(() => {
    if (abortRef.current) { abortRef.current.abort(); return; }   // first press: stop the download
    onCancel?.();
  }, [onCancel]);

  // Escape llega por el evento `cancel` del <dialog>: primero sale del modo dibujo del
  // mapa o detiene la descarga; solo después cierra (si hay a dónde volver).
  const handleEscape = useCallback(() => {
    if (drawingRef.current) return true;
    if (abortRef.current) { abortRef.current.abort(); return true; }
    return false;
  }, []);
  // Hand a finished domain to the app. onLoad may throw (invalid grid).
  function deliver(cfg) {
    try { onLoad(cfg); setPending(null); }
    catch (e) { setPending(null); setError(errorText(e, t, lang)); }
  }

  // Coastline step on an already downloaded raster (utils/domainPipeline.js). Returns the cfg + notices.
  async function finishDownload(raw, signal) {
    const dom = await finishDomain(raw, { coast: forceOsmCoast, fillDepth, signal, onStage: setStage });
    const cfg = {
      type: 'external', data: dom.data, nx: dom.nx, ny: dom.ny, bbox: dom.bbox, rotation: dom.rotation,
      // extra, for the interface and for "Save scenario" (scenario.source):
      notices: dom.notices,                      // [{ level: 'info'|'warning', code, message, data }]
      info: dom.info,                            // { bathy, osm, filled } (filled: Uint8Array|null, 1 = water without data)
      source: dom.source,
    };
    return { cfg, notices: dom.notices, raw };
  }

  async function runGuarded(work) {
    setError(''); setPending(null);
    const ctl = new AbortController();
    abortRef.current = ctl;
    setLoading(true);
    try {
      await work(ctl.signal);
    } catch (e) {
      if (mountedRef.current && e?.code !== 'aborted' && e?.name !== 'AbortError') setError(errorText(e, t, lang));
    } finally {
      if (abortRef.current === ctl) abortRef.current = null;
      if (mountedRef.current) { setLoading(false); setStage(''); }
    }
  }

  // Deliver directly, or stop for confirmation when something needs to be read.
  function settle(result) {
    if (!mountedRef.current) return;
    const ask = confirmNotices === 'none' ? false
              : confirmNotices === 'warnings' ? result.notices.some(n => n.level === 'warning')
              : result.notices.length > 0;
    if (ask) setPending(result);
    else deliver(result.cfg);
  }

  function retryCoastline() {
    const raw = pending?.raw;
    if (!raw) return;
    runGuarded(async signal => settle(await finishDownload(raw, signal)));
  }

  function handleLoad() {
    if (forcedTab) setTabMem(forcedTab);
    if (tab === 'synthetic') {
      setError('');
      const { nx, ny } = GRID_SIZES[gridIdx];
      let presetOptions = {};
      if (presetId === 'harbor') {
        presetOptions = {
          harborWidthFrac:  Math.min(0.9, harborWidthDeg  / lonSpan),
          harborLengthFrac: Math.min(0.8, harborLengthDeg / latSpan),
        };
      } else if (presetId === 'harbor_shelf') {
        const { dx, dy } = cellSizeFromSpan(lonSpan, latSpan, latCenter, nx, ny);
        presetOptions = {
          harborWidthCells:  Math.max(1, Math.round(harborWidthM  / dx)),
          harborLengthCells: Math.max(1, Math.round(harborLengthM / dy)),
          shelfDepth, harborDepth,
        };
      }
      deliver({ type: 'preset', presetId, nx, ny, lonSpan, latSpan, latCenter, presetOptions, name: t(`preset.${presetId}`) });
    } else if (tab === 'api') {
      // Nothing is requested until the box is valid for the chosen source.
      if (!bboxCheck.ok) { setError(bboxCheckText(bboxCheck, t, lang)); return; }
      const bbox = { ...typedBbox };
      const { nx, ny } = apiGrid;
      const serviceId = service.id;
      runGuarded(async signal => {
        setStage('bathymetry');
        const raw = await downloadRaster(serviceId, planDownload({ bbox, rotation, nx, ny }), { signal });
        settle(await finishDownload(raw, signal));
      });
    } else {
      setError('');
      const s = savedRef.current;
      if (!s) { setError(savedMeta?.error ? errorText(savedMeta.error, t, lang) : t('setup.pickFile')); return; }
      if (s.kind === 'scenario') {
        const { grid, bbox, rotation: rot, forcing, bathy, sim, probes, source, name, warnings } = s.parsed;
        deliver({
          type: 'scenario', data: bathy, nx: grid.nx, ny: grid.ny, dx: grid.dx, dy: grid.dy, bbox, rotation: rot, forcing,
          sim, probes, source, name: name || s.fileName,   // extra: scenario format 2
          notices: warnings.map(w => ({ level: 'info', ...w })),
        });
      } else {
        const { data, nx, ny, dx, dy, bbox, rotation: rot } = s.parsed;
        deliver({ type: 'saved', data, nx, ny, dx, dy, bbox, rotation: rot, name: s.fileName });
      }
    }
  }

  // Read and VALIDATE the file as soon as it is chosen: the preview shows what
  // will really be loaded, and a bad file is reported at once.
  async function handleFile(file) {
    savedRef.current = null; setError('');
    if (!file) { setSavedMeta(null); return; }
    try {
      if (/\.json$/i.test(file.name)) {
        const parsed = importScenario(await file.text());
        savedRef.current = { kind: 'scenario', parsed, fileName: file.name };
        setSavedMeta({ scenario: true, ...parsed.grid, bbox: parsed.bbox, rotation: parsed.rotation, name: parsed.name, warnings: parsed.warnings });
      } else {
        const parsed = importBathy(await file.arrayBuffer());
        savedRef.current = { kind: 'bay', parsed, fileName: file.name };
        setSavedMeta({ scenario: false, nx: parsed.nx, ny: parsed.ny, dx: parsed.dx, dy: parsed.dy, bbox: parsed.bbox, rotation: parsed.rotation, warnings: [] });
      }
    } catch (e) {
      setSavedMeta({ error: e });
      setError(errorText(e, t, lang));
    }
  }

  const shownError = error || initialError;
  const busyLabel = stage === 'coastline' ? t('setup.busyCoast')
                  : stage === 'bathymetry' ? t('setup.busyBathy', { s: service.shortLabel })
                  : t('setup.busy');
  const canCancel = !!onCancel || loading;
  const idBase = useId();
  const fileId = useId();
  const gridOptions = (withNy) => GRID_SIZES.map((g, i) => ({ value: String(i), label: `${t(`setup.grid.${g.id}`)} (${withNy ? `${g.nx}×${g.ny}` : g.nx})` }));
  return (
    <Dialog title={t('setup.title')} onClose={onCancel && !loading ? onCancel : undefined} onEscape={handleEscape} size="lg" className="setup"
      footer={<>
        {canCancel && <Button onClick={cancel}>{loading ? t('setup.stop') : t('ui.cancel')}</Button>}
        <Button variant="primary" onClick={handleLoad} disabled={loading} className={loading ? 'is-busy' : ''}>
          {loading ? <><span className="spin" aria-hidden="true" /> {busyLabel}</> : t('setup.load')}
        </Button>
      </>}>
      <Tabs label={t('setup.source')} idBase={idBase} value={tab} className="tabs--fill"
        onChange={v => { if (!loading) { setTab(v); setError(''); setPending(null); } }}
        tabs={TAB_IDS.map(id => ({ value: id, label: t(`setup.tab.${id}`), disabled: loading }))} />

      <div role="tabpanel" id={`${idBase}-panel-${tab}`} aria-labelledby={`${idBase}-tab-${tab}`} className="setup__panel">
        {tab === 'synthetic' && (
          <>
            <SelectField label={t('setup.preset')} value={presetId} onChange={setPresetId}
              options={PRESETS.map(p => ({ value: p.id, label: `${t(`preset.${p.id}`)} — ${t(`preset.${p.id}.desc`)}` }))} />
            <SelectField label={t('setup.gridSize')} value={String(gridIdx)} onChange={v => setGridIdx(Number(v))} options={gridOptions(true)} />
            <div className="row">
              <NumberField label={t('setup.lonSpan')} unit="°" value={lonSpan} min={0.01} max={10} step={0.05} onChange={setLonSpan} />
              <NumberField label={t('setup.latSpan')} unit="°" value={latSpan} min={0.01} max={10} step={0.05} onChange={setLatSpan} />
            </div>
            <NumberField label={t('setup.latCenter')} unit="°" value={latCenter} min={-85} max={85} step={0.5} onChange={setLatCenter} />
            <p className="field__hint">{t('setup.synthSize', { w: fmtKm(domainWidthM, lang), h: fmtKm(domainLengthM, lang), dx: fmtMetres(synth.dx), dy: fmtMetres(synth.dy) })}</p>
            {presetId === 'harbor' && (
              <div className="row">
                <NumberField label={t('setup.harborWidthDeg')} unit="°" value={harborWidthDeg} min={0.01} max={lonSpan * 0.9} step={0.005}
                  onChange={v => setHarborWidth(Math.min(v, lonSpan * 0.9))} />
                <NumberField label={t('setup.harborLengthDeg')} unit="°" value={harborLengthDeg} min={0.01} max={latSpan * 0.8} step={0.005}
                  onChange={v => setHarborLength(Math.min(v, latSpan * 0.8))} />
              </div>
            )}
            {presetId === 'harbor_shelf' && (
              <>
                <div className="row">
                  <NumberField label={t('setup.harborWidth')} unit="m" value={harborWidthM} min={50} max={Math.round(domainWidthM * 0.9)} step={10}
                    onChange={v => setHarborWidthM(Math.min(v, domainWidthM * 0.9))} />
                  <NumberField label={t('setup.harborLength')} unit="m" value={harborLengthM} min={50} max={Math.round(domainLengthM * 0.6)} step={10}
                    onChange={v => setHarborLengthM(Math.min(v, domainLengthM * 0.6))} />
                </div>
                <div className="row">
                  <NumberField label={t('setup.shelfDepth')} unit="m" value={shelfDepth} min={1} max={500} step={1} onChange={setShelfDepth} />
                  <NumberField label={t('setup.harborDepth')} unit="m" value={harborDepth} min={1} max={100} step={0.5} onChange={setHarborDepth} />
                </div>
                <p className="field__hint">{t('setup.harborHint', { T: fmtNum(4 * harborLengthM / Math.sqrt(9.81 * harborDepth) / 60, 1, lang) })}</p>
              </>
            )}
          </>
        )}

        {tab === 'api' && (
          <>
            <div className="row">
              <SelectField label={t('setup.service')} value={String(serviceIdx)} onChange={v => setServiceIdx(Number(v))} disabled={loading}
                options={BATHY_SERVICES.map((s, i) => ({ value: String(i), label: s.label }))} />
              <SelectField label={t('setup.apiGrid')} value={String(apiIdx)} onChange={v => setApiIdx(Number(v))} disabled={loading} options={gridOptions(false)} />
            </div>
            <p className="field__hint">{t('setup.drawHint')}</p>
            {showMap
              ? <BboxMap bbox={apiBbox} rotation={rotation} onChange={handleMapBbox} height={230} onDrawingChange={d => { drawingRef.current = d; }} />
              : <button type="button" className="setup__mapstub" onClick={() => setMapWanted(true)}>{t('setup.showMap')}</button>}
            <div className="row row--4">
              {[['west', 'setup.lonW'], ['east', 'setup.lonE'], ['south', 'setup.latS'], ['north', 'setup.latN']].map(([k, key]) => (
                <BboxField key={k} label={t(key)} value={bboxText[k]} disabled={loading} onChange={v => handleBboxText(k, v)} />
              ))}
            </div>
            <div className="anglefield">
              <SliderField label={t('setup.rotation')} unit="°" min={-179.5} max={180} step={0.5} value={rotation} disabled={loading}
                onChange={v => setApiRotation(normalizeRotation(v))} tip={t('setup.rotationTip')}
                hint={rotation ? t('setup.rotationUp', { d: t(`dir.${COMPASS[compassIndex(sideBearing('north', rotation))]}`), deg: fmtNum(sideBearing('north', rotation), 1, lang) }) : t('setup.rotationNorth')} />
              <Button size="sm" onClick={() => setApiRotation(0)} disabled={loading || rotation === 0}>{t('setup.rotationReset')}</Button>
            </div>
            <BoxSummary bbox={typedBbox} rotation={rotation} grid={apiGrid} service={service} check={bboxCheck} />
            <Check label={t('setup.osm')} hint={t('setup.osmHint')} checked={forceOsmCoast} onChange={setForceOsmCoast} disabled={loading} />
            {forceOsmCoast && (
              <NumberField label={t('setup.fillDepth')} unit="m" value={fillDepth} min={0.5} max={200} step={0.5} onChange={setFillDepth}
                hint={t('setup.fillDepthHint')} />
            )}
          </>
        )}

        {tab === 'saved' && (
          <>
            <p className="field__hint">{t('setup.savedHint')}</p>
            <Field label={t('setup.file')} htmlFor={fileId}>
              <input id={fileId} className="input input--file" type="file" accept=".bay,.json" onChange={e => handleFile(e.target.files?.[0])} />
            </Field>
            {savedMeta && !savedMeta.error && (
              <dl className="facts facts--box">
                {savedMeta.scenario && <div><dt>{t('setup.metaType')}</dt><dd>{t('setup.metaScenario')}{savedMeta.name ? ` — ${savedMeta.name}` : ''}</dd></div>}
                <div><dt>{t('domain.grid')}</dt><dd>{savedMeta.nx} × {savedMeta.ny} {t('unit.cells')}</dd></div>
                <div><dt>{t('domain.cell')}</dt><dd>{fmtMetres(savedMeta.dx)} × {fmtMetres(savedMeta.dy)} m</dd></div>
                {savedMeta.bbox && (
                  <div><dt>{t('domain.bbox')}</dt>
                    <dd>{savedMeta.bbox.west.toFixed(3)}°, {savedMeta.bbox.south.toFixed(3)}° → {savedMeta.bbox.east.toFixed(3)}°, {savedMeta.bbox.north.toFixed(3)}°</dd></div>
                )}
                {!!savedMeta.rotation && (
                  <div><dt>{t('domain.rotation')}</dt><dd>{rotationLabel(savedMeta.rotation, t, v => fmtNum(v, 1, lang))}</dd></div>
                )}
                {savedMeta.warnings.map((w, i) => <div key={i}><dt>{t('setup.metaNote')}</dt><dd>{messageText(w, t, lang)}</dd></div>)}
              </dl>
            )}
          </>
        )}

        {pending && (
          <Notice level="warn" role="alert" className="setup__pending">
            <b>{t('setup.pendingTitle')}</b>
            <ul>{pending.notices.map((n, i) => <li key={i}>{noticeText(n, t, lang)}</li>)}</ul>
            <div className="row row--wrap">
              <Button variant="primary" size="sm" onClick={() => deliver(pending.cfg)} disabled={loading}>{t('setup.useIt')}</Button>
              {pending.notices.some(n => n.code === 'osm-unavailable') &&
                <Button size="sm" onClick={retryCoastline} disabled={loading}>{t('setup.retryCoast')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => setPending(null)} disabled={loading}>{t('setup.changeSettings')}</Button>
            </div>
          </Notice>
        )}
        {shownError && <Notice level="danger" role="alert">{shownError}</Notice>}
      </div>
    </Dialog>
  );
}

// Descripción en vivo de lo que se va a descargar: tamaño del recuadro, giro (y, con él, el
// recuadro envolvente que de verdad se pide), rejilla, celda y cuántas celdas propias tiene
// ahí la fuente.
function BoxSummary({ bbox, rotation, grid, service, check }) {
  const { t, lang } = useI18n();
  if (!isValidBbox(bbox) || !grid)
    return check.ok ? null : <p className="field__hint is-bad" role="status">{bboxCheckText(check, t, lang)}</p>;
  const { width, height } = bboxSizeMetres(bbox);
  const { dx, dy } = cellSizeFromBbox(bbox, grid.nx, grid.ny);
  const nat = nativeCellsInBbox(service, bbox);
  const sizes = { w: fmtKm(width, lang), h: fmtKm(height, lang), nx: grid.nx, ny: grid.ny, dx: fmtMetres(dx), dy: fmtMetres(dy) };
  const env = rotation ? bboxSizeMetres(rotatedFootprint(bbox, rotation).envelope) : null;
  return (
    <p className="field__hint" role="status">
      {rotation
        ? t('setup.boxSummaryRot', { ...sizes, rot: rotationLabel(rotation, t, v => fmtNum(v, 1, lang)), ew: fmtKm(env.width, lang), eh: fmtKm(env.height, lang) })
        : t('setup.boxSummary', sizes)}
      {nat && <> · {t(nat.exact ? 'setup.native' : 'setup.nativeNominal', { s: service.shortLabel, c: Math.round(nat.cols), r: Math.round(nat.rows) })}</>}
      {!check.ok && <><br /><span className="is-bad">{bboxCheckText(check, t, lang)}</span></>}
    </p>
  );
}

// El campo guarda el texto tal cual se teclea (un campo vacío o a medias NO pasa a 0);
// se interpreta al validar.
function BboxField({ label, value, onChange, disabled }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <input id={id} className="input input--num" type="text" inputMode="decimal" autoComplete="off" spellCheck={false}
        disabled={disabled} value={value} onChange={e => onChange(e.target.value)} />
    </Field>
  );
}
