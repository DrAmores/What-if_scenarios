import { useEffect, useRef, useState } from 'react';
import { useElementSize } from '../../hooks/useElementSize.js';
import { useI18n } from '../../i18n/context.js';
import { Button, IconButton } from '../ui/controls.jsx';
import { cssVar, fmtKm, fmtNum, fmtSig, niceTicks } from '../../utils/format.js';

const M = { l: 58, r: 16, t: 12, b: 30 };

// Perfil transversal: corte del fondo a lo largo de la línea A–B trazada en el mapa, con
// la distancia en metros. Dos curvas sobre un único eje: el fondo actual (continua) y el
// original (a trazos), más la línea del nivel medio del mar. Panel acoplado bajo el mapa,
// como el de análisis; se actualiza en vivo al editar.
export default function ProfileDock({ profile, theme, changed, onCsv, onClose }) {
  const { t, lang } = useI18n();
  const [box, setBox] = useState(null);
  const size = useElementSize(box);
  const canvasRef = useRef(null);
  const geomRef = useRef(null);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !profile || size.w < 80 || size.h < 60) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.width = Math.round(size.w * dpr); cv.height = Math.round(size.h * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const ink = cssVar('--text-muted', '#888'), faint = cssVar('--text-faint', '#888'), strong = cssVar('--text', '#fff');
    const gridC = cssVar('--plot-grid', 'rgba(128,128,128,.25)'), zeroC = cssVar('--plot-zero', 'rgba(128,128,128,.5)');
    const accent = cssVar('--accent', '#56AEC0'), tint = cssVar('--accent-tint', 'rgba(86,174,192,.14)');
    const font = cssVar('--font-sans', 'sans-serif');
    const pw = size.w - M.l - M.r, ph = size.h - M.t - M.b;
    const { n, s, z, z0, length } = profile;

    let lo = 0, hi = 0;
    for (let q = 0; q < n; q++) { lo = Math.min(lo, z[q], z0 ? z0[q] : 0); hi = Math.max(hi, z[q], z0 ? z0[q] : 0); }
    const pad = Math.max(0.5, (hi - lo) * 0.08);
    lo -= pad; hi += hi > 0 ? pad : pad * 0.6;
    const X = d => M.l + (d / length) * pw, Y = v => M.t + (1 - (v - lo) / (hi - lo)) * ph;
    geomRef.current = { pw, length };

    ctx.font = `12px ${font}`; ctx.lineWidth = 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const v of niceTicks(lo, hi, ph > 120 ? 5 : 3)) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.strokeStyle = v === 0 ? zeroC : gridC; ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(M.l + pw, y); ctx.stroke();
      ctx.fillStyle = ink; ctx.fillText(fmtSig(v, 3, lang), M.l - 8, y);
    }
    const axisTitle = t('bathy.profile.distance');
    const axisW = ctx.measureText(axisTitle).width;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of niceTicks(0, length, pw > 500 ? 8 : 4)) {
      const x = Math.round(X(v)) + 0.5;
      ctx.strokeStyle = gridC; ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, M.t + ph); ctx.stroke();
      if (x < M.l + pw - axisW - 14) { ctx.fillStyle = ink; ctx.fillText(fmtSig(v, 4, lang), x, M.t + ph + 6); }
    }
    ctx.fillStyle = faint; ctx.textAlign = 'right'; ctx.fillText(axisTitle, M.l + pw, M.t + ph + 6);
    ctx.save(); ctx.translate(13, M.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = ink; ctx.fillText(t('bathy.profile.elevation'), 0, 0); ctx.restore();
    // extremos A y B, y vértices intermedios de la línea
    ctx.textBaseline = 'top'; ctx.fillStyle = strong; ctx.font = `600 12px ${font}`;
    ctx.textAlign = 'left'; ctx.fillText('A', M.l + 5, M.t + 2);
    ctx.textAlign = 'right'; ctx.fillText('B', M.l + pw - 5, M.t + 2);
    ctx.setLineDash([2, 4]); ctx.strokeStyle = zeroC;
    for (const v of profile.vertices.slice(1, -1)) { const x = Math.round(X(v)) + 0.5; ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, M.t + ph); ctx.stroke(); }
    ctx.setLineDash([]);

    // el fondo es constante en cada celda: se dibuja en escalones (lo que ve el solver)
    const trace = arr => { ctx.beginPath(); for (let q = 0; q < n; q++) { const x = X(s[q]), y = Y(arr[q]); if (q) { ctx.lineTo(x, Y(arr[q - 1])); ctx.lineTo(x, y); } else ctx.moveTo(x, y); } };
    ctx.save(); ctx.beginPath(); ctx.rect(M.l, M.t - 2, pw, ph + 4); ctx.clip();
    // agua: entre el nivel del mar y el fondo actual
    ctx.beginPath(); ctx.moveTo(X(0), Y(0));
    for (let q = 0; q < n; q++) { const x = X(s[q]); if (q) ctx.lineTo(x, Y(Math.min(0, z[q - 1]))); ctx.lineTo(x, Y(Math.min(0, z[q]))); }
    ctx.lineTo(X(length), Y(0)); ctx.closePath(); ctx.fillStyle = tint; ctx.fill();
    ctx.lineJoin = 'round';
    if (z0) { trace(z0); ctx.strokeStyle = faint; ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]); }
    trace(z); ctx.strokeStyle = accent; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  }, [profile, size, theme, lang, t]);

  const onMove = e => {
    const g = geomRef.current;
    if (!g || !profile?.n) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (x < M.l || x > M.l + g.pw) { setHover(null); return; }
    const q = Math.max(0, Math.min(profile.n - 1, Math.round(((x - M.l) / g.pw) * (profile.n - 1))));
    setHover({ x, s: profile.s[q], z: profile.z[q], z0: profile.z0 ? profile.z0[q] : null });
  };
  const zText = v => (v < 0 ? t('status.depth', { z: fmtNum(-v, 2, lang) }) : t('status.land', { z: fmtNum(v, 2, lang) }));

  return (
    <section className="dock is-open pdock" aria-label={t('bathy.profile.title')}>
      <header className="dock__head">
        <span className="pdock__title">{t('bathy.profile.title')}</span>
        {profile && <span className="dock__count">A–B · {fmtKm(profile.length, lang)}</span>}
        <ul className="pdock__legend">
          <li><i className="pdock__sw pdock__sw--now" />{t('bathy.profile.current')}</li>
          <li><i className="pdock__sw pdock__sw--orig" />{t('bathy.profile.original')}{!changed && <span> ({t('bathy.profile.same')})</span>}</li>
        </ul>
        <span className="dock__grow" />
        <Button size="sm" icon="csv" onClick={onCsv} disabled={!profile}>CSV</Button>
        <IconButton icon="close" size="sm" label={t('bathy.profile.close')} onClick={onClose} />
      </header>
      <div className="dock__body">
        <div className="series" ref={setBox} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          <canvas ref={canvasRef} className="series__canvas" role="img" aria-label={t('bathy.profile.aria')} />
          {hover && (
            <>
              <div className="series__cross" style={{ left: hover.x }} />
              <div className={`series__tip${hover.x > size.w * 0.6 ? ' is-left' : ''}`} style={{ left: hover.x }}>
                <b>{fmtNum(hover.s, 0, lang)} m</b>
                <span><i className="pdock__dot pdock__dot--now" />{t('bathy.profile.current')}: {zText(hover.z)}</span>
                {hover.z0 != null && <span><i className="pdock__dot pdock__dot--orig" />{t('bathy.profile.original')}: {zText(hover.z0)}</span>}
                {hover.z0 != null && hover.z !== hover.z0 && <span>Δ {fmtNum(hover.z - hover.z0, 2, lang)} m</span>}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
