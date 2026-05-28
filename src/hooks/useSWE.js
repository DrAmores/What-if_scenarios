import { useRef, useState, useCallback, useEffect } from 'react';

export function useSWE() {
  const workerRef = useRef(null);
  const [eta,       setEta]       = useState(null);
  const [uField,    setUField]    = useState(null);
  const [vField,    setVField]    = useState(null);
  const [simTime,   setSimTime]   = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [isReady,   setIsReady]   = useState(false);
  const [unstable,  setUnstable]  = useState(false);

  useEffect(() => {
    const worker = new Worker(
      new URL('../workers/sweWorker.js', import.meta.url),
      { type: 'module' }
    );
    worker.onmessage = ({ data }) => {
      if (data.type === 'tick') {
        setEta(new Float32Array(data.eta));
        setUField(new Float32Array(data.u));
        setVField(new Float32Array(data.v));
        setSimTime(data.simTime);
      } else if (data.type === 'unstable') {
        setIsRunning(false);
        setUnstable(true);
      }
    };
    workerRef.current = worker;
    return () => worker.terminate();
  }, []);

  const initSolver = useCallback((bathy, nx, ny, dx, dy, forcing) => {
    setIsReady(false);
    setIsRunning(false);
    setSimTime(0);
    setEta(null);
    setUField(null);
    setVField(null);
    setUnstable(false);
    const bathyCopy = bathy.slice();
    workerRef.current?.postMessage(
      { type: 'init', bathy: bathyCopy.buffer, nx, ny, dx, dy, forcing },
      [bathyCopy.buffer]
    );
    setIsReady(true);
  }, []);

  const start = useCallback(() => {
    setUnstable(false);
    workerRef.current?.postMessage({ type: 'run' });
    setIsRunning(true);
  }, []);

  const pause = useCallback(() => {
    workerRef.current?.postMessage({ type: 'pause' });
    setIsRunning(false);
  }, []);

  const reset = useCallback(() => {
    setUnstable(false);
    workerRef.current?.postMessage({ type: 'reset' });
    setIsRunning(false);
    setSimTime(0);
  }, []);

  const setForcing = useCallback((forcing) => {
    workerRef.current?.postMessage({ type: 'setForcing', forcing });
  }, []);

  return {
    eta, uField, vField,
    simTime, isRunning, isReady, unstable,
    initSolver, start, pause, reset, setForcing,
  };
}
