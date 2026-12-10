import { useState } from 'react';
import Section from '../ui/Section.jsx';
import { Button, Check, Notice, NumberField, Readout, Segmented, SelectField, SliderField } from '../ui/controls.jsx';
import { useI18n } from '../../i18n/context.js';
import { COMPASS, compassIndex, fmtKm, fmtNum, fmtSig, pickUnit } from '../../utils/format.js';
import { G, SIDES } from '../../utils/forcingDefaults.js';
import { VARIABLE_IDS, VARIABLES, isDiverging } from '../../utils/simColors.js';
import { icLabel, sideLabel, varLabel } from '../../utils/orientation.js';

const BND_TYPES = ['wall', 'open', 'sponge', 'forced'];
const IC_TYPES = ['none', 'gaussian', 'boundary_S', 'boundary_N', 'boundary_W', 'boundary_E'];

// Inspector del paso «Simular»: forzamientos en secciones plegables (Vista · Onda ·
// Viento · Presión · Contornos · Física). Cada control: deslizador + campo + unidad.
// Los rumbos (onda, viento, presión móvil) son SIEMPRE geográficos. Con el dominio girado
// (`rotation`), los cuatro contornos son lados de la rejilla y se rotulan con el rumbo real
// al que miran — «Abajo (SE)» —, igual que u, v y los pulsos iniciales (utils/orientation.js).
export default function SimPanel({
  forcing, setF, sim, setSim, info, grid, geometry, stats, isReady, limit, onFixScale, rotation = 0,
}) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState('wave');
  const sec = id => ({ open: open === id, onToggle: o => setOpen(o ? id : null) });
  const dir = deg => t(`dir.${COMPASS[compassIndex(deg)]}`);
  const n = (v, d = 2) => fmtNum(v, d, lang);
  const signed = (v, d = 1) => { const r = Number(v.toFixed(d)); return `${r > 0 ? '+' : r < 0 ? '−' : ''}${fmtNum(Math.abs(r), d, lang)}`; };

  const f = forcing;
  const walls = SIDES.every(s => f[s.key] === 'wall');
  const anyForced = SIDES.some(s => f[s.key] === 'forced');
  const anySponge = SIDES.some(s => f[s.key] === 'sponge');

  // ── cifras derivadas ───────────────────────────────────────────────────────
  const hRef = info?.hRef > 0 ? info.hRef : stats.meanDepth;
  const cRef = Math.sqrt(G * Math.max(hRef, 0.01));
  const Tsec = f.wave_period * 60;
  const lambda = cRef * Tsec;
  const cellsPerWave = lambda / Math.max(grid.dx, grid.dy);
  const cMean = Math.sqrt(G * Math.max(stats.meanDepth, 0.01));
  const froude = f.pmove_speed / cMean;
  const ib = -(f.pressure_anomaly * 100) / (1025 * G);
  const pmEta = -(f.pmove_amplitude * 100) / (1025 * G);

  const harbor = geometry?.kind === 'harbor_shelf' ? geometry : null;
  const Lport = harbor ? harbor.L_port_cells * grid.dy : 0;
  const Tres = harbor ? 4 * Lport / Math.sqrt(G * harbor.h_harbor) / 60 : 0;

  // ── escala de color ────────────────────────────────────────────────────────
  const v = sim.variable;
  const base = VARIABLES[v].unit;
  const fixed = sim.scale_fixed?.[v] ?? limit;
  const { unit: sUnit, k: sK } = pickUnit(Math.max(fixed, 1e-9), base);
  const setFixed = x => setSim({ scale_fixed: { ...(sim.scale_fixed || {}), [v]: x / sK } });

  const waveSummary = f.wave_amplitude === 0 || !anyForced ? t('sim.off')
    : f.wave_shape === 'sine' ? `${n(f.wave_amplitude)} m · ${n(f.wave_period, 1)} min · ${dir(f.wave_angle)}`
    : `${n(f.wave_amplitude)} m · ${t(`wave.shape.${f.wave_shape}`)}`;

  return (
    <div className="panel">
      <Section title={t('sim.view')} icon="eye" summary={varLabel(v, rotation, t)} {...sec('view')}>
        <SelectField label={t('sim.variable')} value={v} onChange={x => setSim({ variable: x })}
          options={VARIABLE_IDS.map(id => ({ value: id, label: varLabel(id, rotation, t) }))}
          hint={VARIABLES[v].source === 'maps' ? t('sim.mapsHint') : undefined} />
        <div className="field">
          <div className="field__head"><span className="field__label" id="scale-mode">{t('sim.scale')}</span></div>
          <Segmented label={t('sim.scale')} value={sim.scale_mode}
            onChange={x => setSim(x === 'fixed' && !(sim.scale_fixed?.[v] > 0)
              ? { scale_mode: x, scale_fixed: { ...(sim.scale_fixed || {}), [v]: limit > 0 ? limit : (base === 's' ? 600 : 0.5) } }
              : { scale_mode: x })}
            options={[
            { value: 'auto', label: t('sim.scaleAuto') }, { value: 'fixed', label: t('sim.scaleFixed') },
          ]} />
        </div>
        {sim.scale_mode === 'fixed' ? (
          <div className="row">
            <NumberField label={isDiverging(v) ? t('sim.scaleLimitSym') : t('sim.scaleLimitMax')} unit={sUnit}
              value={Number((fixed * sK).toPrecision(4))} min={1e-4} max={1e5} step={sK >= 100 ? 1 : 0.05} onChange={setFixed} />
            <Button onClick={onFixScale} title={t('sim.scaleUseCurrentTitle')}>{t('sim.scaleUseCurrent')}</Button>
          </div>
        ) : (
          <p className="field__hint">{t(isDiverging(v) ? 'sim.scaleAutoHintDiv' : 'sim.scaleAutoHint')}</p>
        )}
        {VARIABLES[v].source === 'maps' && v === 'arrival' && (
          <SliderField label={t('sim.arrivalThreshold')} unit="cm" min={0.1} max={10} step={0.1}
            value={sim.arrival_threshold * 100} onChange={x => setSim({ arrival_threshold: x / 100 })} tip={t('sim.arrivalTip')} />
        )}
      </Section>

      <Section title={t('sim.wave')} icon="wave" summary={waveSummary} {...sec('wave')}>
        {!anyForced && <Notice level="warn">{t('sim.waveNeedsForced')}</Notice>}
        <div className="field">
          <div className="field__head"><span className="field__label">{t('wave.shape')}</span></div>
          <Segmented label={t('wave.shape')} value={f.wave_shape} onChange={x => setF({ wave_shape: x })} options={[
            { value: 'sine', label: t('wave.shape.sine') },
            { value: 'broadband', label: t('wave.shape.broadband'), title: t('wave.shape.broadbandTitle') },
            { value: 'chirp', label: t('wave.shape.chirp'), title: t('wave.shape.chirpTitle') },
          ]} />
        </div>
        <SliderField label={t('wave.amplitude')} unit="m" min={0} max={2} step={0.01} inputMax={10}
          value={f.wave_amplitude} onChange={x => setF({ wave_amplitude: x })}
          tip={f.wave_shape === 'broadband' ? t('wave.amplitudeBbTip') : undefined} />
        {f.wave_shape === 'sine' ? (
          <SliderField label={t('wave.period')} unit="min" min={0.5} max={120} step={0.5} inputMin={0.1} inputMax={1500}
            value={f.wave_period} onChange={x => setF({ wave_period: x })} />
        ) : (
          <>
            <div className="row">
              <NumberField label={t('wave.bbMin')} unit="min" min={0.5} max={60} step={0.5} value={f.bb_period_min}
                onChange={x => setF({ bb_period_min: Math.min(x, f.bb_period_max - 0.5) })} />
              <NumberField label={t('wave.bbMax')} unit="min" min={1} max={60} step={0.5} value={f.bb_period_max}
                onChange={x => setF({ bb_period_max: Math.max(x, f.bb_period_min + 0.5) })} />
            </div>
            <div className="row">
              {f.wave_shape === 'broadband' && (
                <NumberField label={t('wave.seed')} min={1} max={999} step={1} value={f.bb_seed}
                  onChange={x => setF({ bb_seed: Math.round(x) })} tip={t('wave.seedTip')} />
              )}
              <NumberField label={t('wave.repeat')} unit="min" min={0} max={600} step={10} value={f.bb_repeat}
                onChange={x => setF({ bb_repeat: x })} tip={t('wave.repeatTip')} />
            </div>
          </>
        )}
        <SliderField label={t('wave.heading')} unit="°" min={0} max={359} step={1} suffix={t('wave.toward', { d: dir(f.wave_angle) })}
          value={f.wave_angle} onChange={x => setF({ wave_angle: x })} tip={t('wave.headingTip')} />
        <div className="row">
          <SelectField label={t('wave.duration')} value={f.tide_duration_mode} onChange={x => setF({ tide_duration_mode: x })} options={[
            { value: 'continuous', label: t('wave.dur.continuous') },
            { value: 'periods', label: t('wave.dur.periods') },
            { value: 'minutes', label: t('wave.dur.minutes') },
          ]} />
          {f.tide_duration_mode !== 'continuous' && (
            <NumberField label={f.tide_duration_mode === 'periods' ? t('wave.durPeriods') : t('wave.durMinutes')}
              min={0.1} max={10000} step={0.5} value={f.tide_duration_value} onChange={x => setF({ tide_duration_value: x })} />
          )}
        </div>
        {f.wave_shape === 'sine' && (
          <SliderField label={t('wave.ramp')} unit={t('unit.periods')} min={0} max={3} step={0.5}
            value={f.wave_ramp_periods} onChange={x => setF({ wave_ramp_periods: x })} tip={t('wave.rampTip')} />
        )}
        <div className="readouts">
          <Readout label={t('wave.cRef')} value={`${n(cRef, 1)} m/s`} />
          <Readout label={t('wave.hRef')} value={`${n(hRef, 1)} m`} />
          {f.wave_shape === 'sine' && <Readout label={t('wave.lambda')} value={fmtKm(lambda, lang)} />}
          {f.wave_shape === 'sine' && <Readout label={t('wave.cellsPerWave')} value={fmtSig(cellsPerWave, 3, lang)} />}
        </div>
        {f.wave_shape === 'sine' && cellsPerWave < 20 && <Notice level="warn">{t('wave.coarse')}</Notice>}
        {harbor && (
          <div className="callout">
            <div className="readouts">
              <Readout label={t('wave.harborL')} value={`${n(Lport, 0)} m`} />
              <Readout label={t('wave.harborT')} value={`${n(Tres, 2)} min`} emphasis />
            </div>
            <Button block onClick={() => setF({ wave_period: Math.max(0.1, Math.round(Tres * 10) / 10), wave_shape: 'sine' })}>{t('wave.snap')}</Button>
            <p className="field__hint">{t('wave.snapHint')}</p>
          </div>
        )}
      </Section>

      <Section title={t('sim.wind')} icon="wind" {...sec('wind')}
        summary={f.wind_speed > 0 ? `${n(f.wind_speed, 0)} m/s · ${t('wind.from', { d: dir(f.wind_direction) })}` : t('sim.off')}>
        <SliderField label={t('wind.speed')} unit="m/s" min={0} max={40} step={1} value={f.wind_speed} onChange={x => setF({ wind_speed: x })} />
        <SliderField label={t('wind.direction')} unit="°" min={0} max={359} step={1} suffix={t('wind.from', { d: dir(f.wind_direction) })}
          value={f.wind_direction} onChange={x => setF({ wind_direction: x })} tip={t('wind.directionTip')} />
      </Section>

      <Section title={t('sim.pressure')} icon="pressure" {...sec('pressure')}
        summary={f.pmove_amplitude !== 0 ? `${t('press.moving')} ${n(f.pmove_amplitude, 1)} hPa · Fr ${n(froude)}`
          : f.pressure_anomaly !== 0 ? `${n(f.pressure_anomaly, 0)} hPa` : t('sim.off')}>
        <h4 className="sub">{t('press.uniform')}</h4>
        <SliderField label={t('press.anomaly')} unit="hPa" min={-30} max={30} step={1} disabled={walls}
          value={f.pressure_anomaly} onChange={x => setF({ pressure_anomaly: x })} tip={t('press.anomalyTip')} />
        {walls
          ? <Notice level="warn">{t('press.walls')}</Notice>
          : <div className="readouts"><Readout label={t('press.ib')} value={`${signed(ib * 100)} cm`} /></div>}

        <h4 className="sub">{t('press.movingTitle')}</h4>
        <SliderField label={t('press.amplitude')} unit="hPa" min={-10} max={10} step={0.5} value={f.pmove_amplitude}
          onChange={x => setF({ pmove_amplitude: x })} tip={t('press.amplitudeTip')} />
        {f.pmove_amplitude !== 0 && (
          <>
            <SliderField label={t('press.speed')} unit="m/s" min={0} max={40} step={0.5} inputMax={300}
              value={f.pmove_speed} onChange={x => setF({ pmove_speed: x })} />
            <div className={`froude${Math.abs(froude - 1) < 0.1 ? ' is-resonant' : ''}`}>
              <div className="froude__num">
                <span className="froude__label">{t('press.froude')}</span>
                <span className="froude__value">{n(froude)}</span>
              </div>
              <div className="froude__meter" aria-hidden="true">
                <span className="froude__mark" style={{ left: `${Math.min(100, froude / 2 * 100)}%` }} />
              </div>
              <p className="field__hint">{t('press.froudeHint', { h: n(stats.meanDepth, 1), c: n(cMean, 1) })}</p>
              <Button block onClick={() => setF({ pmove_speed: Number(cMean.toFixed(1)) })}>{t('press.proudman', { c: n(cMean, 1) })}</Button>
            </div>
            <SliderField label={t('press.heading')} unit="°" min={0} max={359} step={1} suffix={t('wave.toward', { d: dir(f.pmove_heading) })}
              value={f.pmove_heading} onChange={x => setF({ pmove_heading: x })} tip={t('press.headingTip')} />
            <SliderField label={t('press.width')} unit="km" min={0.5} max={50} step={0.5} value={f.pmove_width / 1000}
              onChange={x => setF({ pmove_width: x * 1000 })} tip={t('press.widthTip')} />
            <div className="field">
              <div className="field__head"><span className="field__label">{t('press.shape')}</span></div>
              <Segmented label={t('press.shape')} value={f.pmove_shape} onChange={x => setF({ pmove_shape: x })} options={[
                { value: 'gaussian', label: t('press.shape.gaussian') }, { value: 'front', label: t('press.shape.front') },
              ]} />
            </div>
            <SliderField label={t('press.cross')} unit="km" min={0} max={50} step={1} value={f.pmove_cross_width / 1000}
              onChange={x => setF({ pmove_cross_width: x * 1000 })} hint={f.pmove_cross_width === 0 ? t('press.crossInf') : undefined} />
            <div className="readouts"><Readout label={t('press.static')} value={`${signed(pmEta * 100)} cm`} /></div>
            <p className="field__hint">{t('press.resetHint')}</p>
          </>
        )}
      </Section>

      <Section title={t('sim.boundaries')} icon="boundary" {...sec('bnd')}
        summary={SIDES.map(s => t(`bnd.short.${f[s.key]}`)).join(' · ')}>
        <div className="bnd">
          {SIDES.map(s => (
            <div key={s.id} className={`bnd__cell bnd__cell--${s.id}`}>
              <SelectField label={sideLabel(s.id, rotation, t)} value={f[s.key]} onChange={x => setF({ [s.key]: x })}
                options={BND_TYPES.map(b => ({ value: b, label: t(`bnd.${b}`) }))} />
            </div>
          ))}
          <div className="bnd__map" aria-hidden="true">
            {SIDES.map(s => <span key={s.id} className={`bnd__edge bnd__edge--${s.id} bnd__edge--t-${f[s.key]}`} />)}
          </div>
        </div>
        {anySponge && (
          <SliderField label={t('bnd.spongeWidth')} unit={t('unit.cells')} min={2} max={50} step={1} value={f.sponge_width}
            onChange={x => setF({ sponge_width: Math.round(x) })} tip={t('bnd.spongeTip')} />
        )}
        <dl className="legend">
          {BND_TYPES.map(b => (
            <div key={b} className="legend__row">
              <dt><span className={`legend__swatch legend__swatch--${b}`} aria-hidden="true" />{t(`bnd.${b}`)}</dt>
              <dd>{t(`bnd.${b}.desc`)}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title={t('sim.physics')} icon="physics" {...sec('phys')}
        summary={f.ic_type !== 'none' ? icLabel(f.ic_type, rotation, t) : `Cd ${fmtSig(f.friction_cd, 2, lang)}`}>
        <h4 className="sub">{t('phys.initial')}</h4>
        <SelectField label={t('phys.ic')} value={f.ic_type}
          onChange={x => setF(x !== 'none' && !f.eta_perturbation ? { ic_type: x, eta_perturbation: 0.5 } : { ic_type: x })}
          options={IC_TYPES.map(x => ({ value: x, label: icLabel(x, rotation, t) }))} hint={t('phys.icHint')} />
        {f.ic_type !== 'none' && (
          <SliderField label={t('phys.icAmp')} unit="m" min={-3} max={3} step={0.1} value={f.eta_perturbation} onChange={x => setF({ eta_perturbation: x })} />
        )}
        <h4 className="sub">{t('phys.friction')}</h4>
        <SliderField label={t('phys.cd')} min={0} max={0.01} step={0.0005} value={f.friction_cd} onChange={x => setF({ friction_cd: x })} tip={t('phys.cdTip')} />
        <SliderField label={t('phys.r0')} unit="mm/s" min={0} max={2} step={0.1} value={f.friction_r0 * 1000}
          onChange={x => setF({ friction_r0: x / 1000 })} tip={t('phys.r0Tip')} />
        <h4 className="sub">{t('phys.viscosity')}</h4>
        <Check label={t('phys.viscAuto')} checked={sim.viscosity === 'auto'}
          onChange={c => setSim({ viscosity: c ? 'auto' : Number((info?.nu ?? 2).toFixed(2)) })} />
        {sim.viscosity !== 'auto' && (
          <SliderField label={t('phys.nu')} unit="m²/s" min={0} max={10} step={0.1} value={sim.viscosity} onChange={x => setSim({ viscosity: x })} />
        )}
        {isReady && info && (
          <div className="readouts">
            <Readout label="ν" value={`${n(info.nu ?? 0, 2)} m²/s`} />
            <Readout label="Δt" value={`${fmtSig(info.dt ?? 0, 3, lang)} s`} />
          </div>
        )}
        <p className="field__hint">{t('phys.viscHint')}</p>
      </Section>
    </div>
  );
}
