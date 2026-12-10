import { useRef, useState, useCallback, useEffect } from 'react';

// React side of the shallow-water worker. The full message protocol, units and sign
// conventions are documented at the top of src/workers/sweWorker.js (and in
// test/README.md); this hook only wraps it.
//
// Returned object
//   state (re-renders):
//     eta, uField, vField  Float32Array(nx·ny) of the last tick (null before init)
//     simTime              s
//     isRunning, isReady, unstable
//     info                 { dt, nu, cfl, stepsPerBatch, probeDt, cRef, hRef, wavelength,
//                            entering:{south,north,west,east}, ibTarget, pmove:{…} } | null
//     diag                 { capCount, clampCount } of the last tick: > 0 means the
//                          wet/dry limiters acted since the previous tick
//     seriesVersion        counter bumped whenever new probe samples arrive
//   existing actions (unchanged signatures; new arguments are optional):
//     initSolver(bathy, nx, ny, dx, dy, forcing, options?)
//     start(), pause(), reset(forcing?), setForcing(forcing)
//   new actions:
//     stepOnce(n?)                    advance n steps while paused
//     setSpeed(mode, factor?)         'batch' | 'factor' | 'max' (see worker header)
//     setProbes(list, interval?)      [{ id, i, j }], interval in simulated seconds
//     getProbeSeries()                the record accumulated so far from the ticks:
//                                     { epoch, t0, dt, n, signal, probes: [{ id, i, j,
//                                     start, n, eta, u, v }] } (typed-array views of
//                                     length n; do not keep them across calls)
//     requestSeries()                 Promise of the worker's complete 'series' message
//     setAnalysis(cfg)                { maps?, arrival_threshold?, modal? }
//     requestMaps()                   Promise of the 'maps' message
//     dispose()                       stop and drop the worker state (domain change)
// Ticks that belong to a previous init/reset are dropped (generation tag).

function emptySeries() {
  return { epoch: null, t0: 0, dt: 0, n: 0, signal: new Float32Array(1024), probes: new Map() };
}

function grow(arr, need) {
  if (arr.length >= need) return arr;
  const next = new Float32Array(Math.max(need, arr.length * 2));
  next.set(arr);
  return next;
}

// Append a probe chunk (as documented in the worker header) to the accumulated record.
function appendChunk(rec, c) {
  if (c.epoch !== rec.epoch) {            // new epoch: the worker restarted or decimated
    rec.epoch = c.epoch; rec.n = 0; rec.probes.clear();
  }
  if (c.from !== rec.n) return false;     // gap (should not happen): caller re-syncs
  rec.t0 = c.t0; rec.dt = c.dt;
  rec.signal = grow(rec.signal, c.from + c.n);
  rec.signal.set(c.signal, c.from);
  const seen = new Set();
  for (const p of c.probes) {
    seen.add(p.id);
    let q = rec.probes.get(p.id);
    if (!q || q.start !== p.start || q.i !== p.i || q.j !== p.j) {
      q = { id: p.id, i: p.i, j: p.j, start: p.start, n: 0,
            eta: new Float32Array(1024), u: new Float32Array(1024), v: new Float32Array(1024) };
      rec.probes.set(p.id, q);
    }
    const at = p.from - p.start;
    if (at !== q.n) return false;
    q.eta = grow(q.eta, at + p.eta.length); q.eta.set(p.eta, at);
    q.u   = grow(q.u,   at + p.u.length);   q.u.set(p.u, at);
    q.v   = grow(q.v,   at + p.v.length);   q.v.set(p.v, at);
    q.n = at + p.eta.length;
  }
  for (const id of [...rec.probes.keys()]) if (!seen.has(id)) rec.probes.delete(id);
  rec.n = c.from + c.n;
  return true;
}

function loadSeries(rec, m) {
  rec.epoch = m.epoch; rec.t0 = m.t0; rec.dt = m.dt; rec.n = m.n;
  rec.signal = Float32Array.from(m.signal);
  rec.probes.clear();
  for (const p of m.probes) {
    rec.probes.set(p.id, { id: p.id, i: p.i, j: p.j, start: p.start, n: p.eta.length,
                           eta: Float32Array.from(p.eta), u: Float32Array.from(p.u), v: Float32Array.from(p.v) });
  }
}

export function useSWE() {
  const workerRef  = useRef(null);
  const genRef     = useRef(0);
  const seriesRef  = useRef(null);
  const pendingRef = useRef(null);       // requestId → resolve
  const reqRef     = useRef(0);
  const [eta,       setEta]       = useState(null);
  const [uField,    setUField]    = useState(null);
  const [vField,    setVField]    = useState(null);
  const [simTime,   setSimTime]   = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [isReady,   setIsReady]   = useState(false);
  const [unstable,  setUnstable]  = useState(false);
  const [info,      setInfo]      = useState(null);
  const [diag,      setDiag]      = useState(null);
  const [seriesVersion, setSeriesVersion] = useState(0);

  useEffect(() => {
    const worker = new Worker(
      new URL('../workers/sweWorker.js', import.meta.url),
      { type: 'module' }
    );
    seriesRef.current  = emptySeries();
    pendingRef.current = new Map();
    worker.onmessage = ({ data }) => {
      // Replies to explicit requests carry a requestId and are always delivered.
      if (data.type === 'series' || data.type === 'maps') {
        if (data.type === 'series' && data.gen === genRef.current) {
          loadSeries(seriesRef.current, data);
          setSeriesVersion(n => n + 1);
        }
        const resolve = pendingRef.current.get(data.requestId);
        if (resolve) { pendingRef.current.delete(data.requestId); resolve(data); }
        return;
      }
      if (typeof data.gen === 'number' && data.gen !== genRef.current) return;   // stale
      if (data.type === 'tick') {
        setEta(new Float32Array(data.eta));
        setUField(new Float32Array(data.u));
        setVField(new Float32Array(data.v));
        setSimTime(data.simTime);
        if (data.diag) setDiag(data.diag);
        if (data.probes) {
          if (!appendChunk(seriesRef.current, data.probes)) worker.postMessage({ type: 'getSeries', requestId: 0 });
          setSeriesVersion(n => n + 1);
        }
      } else if (data.type === 'ready') {
        setInfo({ dt: data.dt, nu: data.nu, cfl: data.cfl, stepsPerBatch: data.stepsPerBatch,
                  probeDt: data.probeDt, ...data.info });
      } else if (data.type === 'info') {
        setInfo(prev => ({ ...(prev || {}), ...data.info }));
      } else if (data.type === 'unstable' || data.type === 'error') {
        setIsRunning(false);
        setUnstable(true);
      }
    };
    workerRef.current = worker;
    return () => worker.terminate();
  }, []);

  const initSolver = useCallback((bathy, nx, ny, dx, dy, forcing, options) => {
    setIsReady(false);
    setIsRunning(false);
    setSimTime(0);
    setEta(null);
    setUField(null);
    setVField(null);
    setUnstable(false);
    setDiag(null);
    genRef.current += 1;
    if (seriesRef.current) seriesRef.current = emptySeries();
    const bathyCopy = bathy.slice();
    workerRef.current?.postMessage(
      { type: 'init', gen: genRef.current, bathy: bathyCopy.buffer, nx, ny, dx, dy, forcing, options },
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

  // The worker stops its loop on reset (it used to keep running). `forcing` is
  // optional: pass it to apply a changed initial condition without a new init.
  const reset = useCallback((forcing) => {
    setUnstable(false);
    genRef.current += 1;
    if (seriesRef.current) seriesRef.current = emptySeries();
    const msg = { type: 'reset', gen: genRef.current };
    if (forcing && typeof forcing === 'object' && !('nativeEvent' in forcing)) msg.forcing = forcing;
    workerRef.current?.postMessage(msg);
    setIsRunning(false);
    setSimTime(0);
  }, []);

  const setForcing = useCallback((forcing) => {
    workerRef.current?.postMessage({ type: 'setForcing', forcing });
  }, []);

  const stepOnce = useCallback((n) => {
    workerRef.current?.postMessage({ type: 'step', n });
  }, []);

  const setSpeed = useCallback((mode, factor) => {
    workerRef.current?.postMessage({ type: 'setSpeed', mode, factor });
  }, []);

  const setProbes = useCallback((probes, interval) => {
    workerRef.current?.postMessage({ type: 'setProbes', probes, interval });
  }, []);

  const getProbeSeries = useCallback(() => {
    const rec = seriesRef.current;
    if (!rec) return null;
    return {
      epoch: rec.epoch, t0: rec.t0, dt: rec.dt, n: rec.n,
      signal: rec.signal.subarray(0, rec.n),
      probes: [...rec.probes.values()].map(p => ({
        id: p.id, i: p.i, j: p.j, start: p.start, n: p.n,
        eta: p.eta.subarray(0, p.n), u: p.u.subarray(0, p.n), v: p.v.subarray(0, p.n),
      })),
    };
  }, []);

  const request = useCallback((type) => new Promise((resolve) => {
    reqRef.current += 1;
    const requestId = reqRef.current;
    pendingRef.current?.set(requestId, resolve);
    workerRef.current?.postMessage({ type, requestId });
  }), []);
  const requestSeries = useCallback(() => request('getSeries'), [request]);
  const requestMaps   = useCallback(() => request('getMaps'), [request]);

  const setAnalysis = useCallback((cfg) => {
    workerRef.current?.postMessage({ type: 'setAnalysis', ...cfg });
  }, []);

  const dispose = useCallback(() => {
    genRef.current += 1;
    workerRef.current?.postMessage({ type: 'dispose' });
    setIsRunning(false);
    setIsReady(false);
    setEta(null);
    setUField(null);
    setVField(null);
    setSimTime(0);
  }, []);

  return {
    eta, uField, vField,
    simTime, isRunning, isReady, unstable,
    info, diag, seriesVersion,
    initSolver, start, pause, reset, setForcing,
    stepOnce, setSpeed, setProbes, getProbeSeries, requestSeries,
    setAnalysis, requestMaps, dispose,
  };
}
