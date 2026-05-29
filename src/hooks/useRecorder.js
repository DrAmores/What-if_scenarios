import { useRef, useState, useCallback } from 'react';

// Records the simulation view to a WebM movie.
//
// A hidden record canvas is composited from the base bathymetry canvas + the
// field overlay canvas (plus a burned-in timestamp). MediaRecorder samples that
// canvas via captureStream(fps); call frame() on every simulation tick to keep
// it fresh. On stop the WebM is downloaded.
export function useRecorder({ getBaseCanvas, getOverlayCanvas, dispW, dispH }) {
  const [recording, setRecording] = useState(false);
  const recRef    = useRef(null);
  const chunksRef = useRef([]);
  const canvasRef = useRef(null);
  const ctxRef    = useRef(null);

  const pickMime = () => {
    const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    return candidates.find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
  };

  const start = useCallback(() => {
    if (recording) return;
    if (typeof window.MediaRecorder === 'undefined') {
      alert('Video recording is not supported in this browser.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width  = dispW;
    canvas.height = dispH;
    canvasRef.current = canvas;
    ctxRef.current    = canvas.getContext('2d');

    const stream   = canvas.captureStream(30);
    const mimeType = pickMime();
    const rec = new MediaRecorder(
      stream,
      mimeType ? { mimeType, videoBitsPerSecond: 8_000_000 } : undefined,
    );
    chunksRef.current = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunksRef.current.push(e.data); };
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: 'video/webm' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url;
      a.download = `bay-sim-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
      a.click();
      URL.revokeObjectURL(url);
    };
    recRef.current = rec;
    rec.start();
    setRecording(true);
  }, [recording, dispW, dispH]);

  const stop = useCallback(() => {
    recRef.current?.stop();
    recRef.current = null;
    setRecording(false);
  }, []);

  // Composite one frame onto the record canvas. Safe to call when not recording.
  const frame = useCallback((timeLabel) => {
    const ctx = ctxRef.current;
    const cv  = canvasRef.current;
    if (!ctx || !cv) return;
    const { width: cw, height: ch } = cv;
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, cw, ch);
    const base = getBaseCanvas?.();
    const ov   = getOverlayCanvas?.();
    if (base) ctx.drawImage(base, 0, 0, cw, ch);
    if (ov)   ctx.drawImage(ov, 0, 0, cw, ch);
    if (timeLabel) {
      ctx.font = '14px system-ui, sans-serif';
      ctx.textAlign = 'left';
      const w = ctx.measureText(timeLabel).width;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(6, ch - 26, w + 14, 20);
      ctx.fillStyle = '#fff';
      ctx.fillText(timeLabel, 13, ch - 12);
    }
  }, [getBaseCanvas, getOverlayCanvas]);

  return { recording, start, stop, frame };
}
