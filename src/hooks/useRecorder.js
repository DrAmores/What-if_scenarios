import { useRef, useState, useCallback, useEffect } from 'react';
import { downloadBlob, stamp } from '../utils/download.js';

// Graba la vista en vídeo. El llamante pasa `compose(ctx)` (dibuja un fotograma completo:
// mapa, barra de color, reloj…) y llama a frame() en cada tick de la simulación. Si el
// navegador lo permite (captureStream(0) + requestFrame) cada tick es un fotograma; si
// no, se muestrea a 30 fps. El tamaño se fija al empezar: quien cambie de dominio o de
// paso debe llamar a stop().
//   start(W, H) → null si arrancó, o un código de error: 'unsupported' | 'failed'
export function useRecorder({ compose }) {
  const [recording, setRecording] = useState(false);
  const st = useRef(null);            // { rec, canvas, ctx, track, chunks, mime }
  const composeRef = useRef(compose);
  useEffect(() => { composeRef.current = compose; }, [compose]);

  const start = useCallback((W, H) => {
    if (st.current) return null;
    if (typeof window.MediaRecorder === 'undefined') return 'unsupported';
    try {
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      composeRef.current?.(ctx);
      let stream = canvas.captureStream(0);
      let track = stream.getVideoTracks()[0];
      if (!track || typeof track.requestFrame !== 'function') { stream = canvas.captureStream(30); track = null; }
      const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
      const mimeType = candidates.find(m => window.MediaRecorder.isTypeSupported?.(m)) || '';
      const rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 8_000_000 } : undefined);
      const chunks = [];
      rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        const type = (rec.mimeType || mimeType || 'video/webm').split(';')[0];
        if (chunks.length) downloadBlob(new Blob(chunks, { type }), `bay-sandbox-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`);
      };
      st.current = { rec, canvas, ctx, track };
      rec.start();
      setRecording(true);
      return null;
    } catch {
      st.current = null;
      return 'failed';
    }
  }, []);

  const stop = useCallback(() => {
    const s = st.current;
    if (!s) return;
    st.current = null;
    try { s.rec.stop(); } catch { /* ya parado */ }
    setRecording(false);
  }, []);

  const frame = useCallback(() => {
    const s = st.current;
    if (!s) return;
    composeRef.current?.(s.ctx);
    s.track?.requestFrame?.();
  }, []);

  useEffect(() => () => { const s = st.current; st.current = null; try { s?.rec.stop(); } catch { /* nada */ } }, []);

  return { recording, start, stop, frame };
}
