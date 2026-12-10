// Arnés de puntero: solo con ?ptr=1. Dibuja el recuadro con PointerEvent sintéticos.
(() => {
  if (!new URLSearchParams(location.search).get('ptr')) return;
  const out = [], errs = [];
  addEventListener('error', e => errs.push('error: ' + e.message));
  addEventListener('unhandledrejection', e => errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
  const oe = console.error; console.error = (...a) => { errs.push('console.error: ' + a.map(String).join(' ').slice(0, 200)); oe.apply(console, a); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const btn = t => [...document.querySelectorAll('button')].find(b => b.textContent.includes(t));
  const coords = () => [...document.querySelectorAll('input[inputmode="decimal"]')].map(i => i.value).join(' | ');
  const write = () => { let s = document.getElementById('ptrlog'); if (!s) { s = document.createElement('script'); s.type = 'text/plain'; s.id = 'ptrlog'; document.head.appendChild(s); } s.textContent = 'PTR ' + JSON.stringify({ out, errs }) + ' ENDPTR'; };
  const fire = (el, type, x, y, pointerType, extra = {}) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + x, clientY: r.top + y, ...extra })); };
  (async () => {
    try {
      for (let i = 0; i < 200 && !(btn('Draw rectangle') && !btn('Draw rectangle').disabled); i++) await sleep(100);
      const map = document.querySelector('.leaflet-container'); out.push(['mapa listo', !!map, coords()]);
      const c0 = coords();
      // 1) arrastre táctil
      btn('Draw rectangle').click(); await sleep(150);
      out.push(['modo dibujo', !!btn('Drag on the map'), 'touch-action=' + map.style.touchAction]);
      fire(map, 'pointerdown', 60, 60, 'touch'); await sleep(30); fire(map, 'pointermove', 120, 100, 'touch'); await sleep(30); fire(map, 'pointermove', 200, 160, 'touch'); await sleep(30); fire(map, 'pointerup', 200, 160, 'touch'); await sleep(200);
      const c1 = coords(); out.push(['arrastre táctil cambia el recuadro', c1 !== c0, c1, 'sale del modo dibujo: ' + !!btn('Draw rectangle')]);
      // 2) toque sin arrastre → rechazado
      btn('Draw rectangle').click(); await sleep(150);
      fire(map, 'pointerdown', 100, 100, 'touch'); await sleep(30); fire(map, 'pointerup', 101, 101, 'touch'); await sleep(200);
      out.push(['toque sin arrastre NO cambia el recuadro', coords() === c1, 'aviso: ' + document.body.innerText.includes('Press and drag to draw the box'), 'sigue en modo dibujo: ' + !!btn('Drag on the map')]);
      // 3) pointercancel → se restaura
      fire(map, 'pointerdown', 40, 40, 'touch'); await sleep(30); fire(map, 'pointermove', 220, 200, 'touch'); await sleep(30); fire(map, 'pointercancel', 220, 200, 'touch'); await sleep(200);
      out.push(['pointercancel NO cambia el recuadro', coords() === c1]);
      // 4) Escape sale del modo dibujo sin cerrar el diálogo
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await sleep(200);
      out.push(['Escape sale del modo dibujo', !!btn('Draw rectangle'), 'diálogo sigue: ' + document.body.innerText.includes('Configure domain')]);
      // 5) arrastre con ratón
      btn('Draw rectangle').click(); await sleep(150);
      fire(map, 'pointerdown', 220, 180, 'mouse'); await sleep(30); fire(map, 'pointermove', 90, 70, 'mouse'); await sleep(30); fire(map, 'pointerup', 90, 70, 'mouse'); await sleep(200);
      const c2 = coords(); out.push(['arrastre con ratón (hacia el NO) cambia el recuadro', c2 !== c1, c2]);
      const [w, e, s, n] = c2.split(' | ').map(Number); out.push(['recuadro ordenado W<E y S<N', w < e && s < n]);
      // 6) campo a medio escribir: no se vuelve 0
      const inp = document.querySelector('input[inputmode="decimal"]'); const set = v => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, v); inp.dispatchEvent(new Event('input', { bubbles: true })); };
      set(''); await sleep(150); out.push(['campo vacío se queda vacío (antes: 0)', inp.value === '', 'mensaje: ' + /Fill in the four coordinates/.test(document.body.innerText)]);
      set('-'); await sleep(150); out.push(['campo «-» se conserva', inp.value === '-']);
      set(String(w)); await sleep(150);
      // 7) memoria del diálogo: Synthetic → cargar → reabrir
      btn('Synthetic').click(); await sleep(150); btn('Load domain').click(); await sleep(400);
      out.push(['dominio sintético cargado y diálogo cerrado', !document.body.innerText.includes('Configure domain')]);
      btn('Change domain').click(); await sleep(400);
      out.push(['al reabrir sigue en la pestaña Synthetic', document.body.innerText.includes('Configure domain') && document.body.innerText.includes('Harbor width')]);
      btn('Bathymetry API').click(); await sleep(1500);
      out.push(['y la pestaña API recuerda el recuadro dibujado', coords() === c2, coords()]);
    } catch (e) { errs.push('arnés: ' + e.message); }
    write();
  })();
})();
