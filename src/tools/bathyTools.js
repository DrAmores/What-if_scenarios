// Registro de herramientas de edición de batimetría.
//
// BathyCanvas solo entiende de punteros y teclado; la paleta (EditBar) y la zona de
// opciones (BathyPanel) se pintan desde este registro, y lo que le pasa al fondo son
// funciones puras de bathyOps.js. Añadir una herramienta = añadir una entrada a BATHY_TOOLS
// (+ su icono en ui/Icon.jsx y los textos edit.<id>, edit.<id>Title y bathy.lead.<id>).
//
// HERRAMIENTA
//   id, icon   identificador y nombre del icono
//   group      'brush' | 'shape' | 'read'   → grupo en la paleta
//   key        tecla de atajo (una letra, sin modificadores)
//   kind       'brush'   gesto pulsar–arrastrar–soltar: onDown / onMove / onHold / onUp(ctx)
//              'shape'   forma de varios clics con vista previa: shape 'polyline' | 'rect' |
//                        'polygon'; se confirma con Intro / doble clic → apply(...)
//              'wand'    un clic elige la celda semilla; se confirma igual → apply(...)
//   options    claves de OPTION_DEFS que muestra el panel, o función (options) → claves
//   cursor     'ring' (círculo del radio, en metros) | 'cross'
//   modifies   true si cambia el fondo (false: cuentagotas, perfil)
//   apply(bathy, grid, draft, options, original) → nº de celdas cambiadas (formas y varita).
//              Se usa igual para la VISTA PREVIA (sobre una copia) que para aplicar.
//
// CONTEXTO ctx de los pinceles (el mismo objeto durante todo el gesto)
//   i, j · i0, j0 · pi, pj   celda actual · donde empezó el gesto · del evento anterior
//   grid          { nx, ny, dx, dy }
//   bathy         Float32Array(nx·ny) MUTABLE, fila 0 = norte, negativo = agua
//   before        valores de ANTES del gesto (la copia sombra del historial; solo lectura)
//   original      la batimetría tal como se cargó
//   options       opciones actuales (ver OPTION_DEFS; radios y anchuras en METROS)
//   state         objeto vacío al empezar el gesto: memoria propia de la herramienta
//   setOption(key, value)   cambia una opción de la interfaz (cuentagotas → target)
//   redraw()      pide repintar el lienzo tras escribir en `bathy`
//   shiftKey, altKey   modificadores del último evento
// El lienzo cierra el gesto con un paso de deshacer (solo guarda el rectángulo cambiado).
import {
  applyArea, applyPolyline, floodSelect, polygonSelect, rectPoints,
  stampAdd, stampFlatten, stampSmooth, stampToward, depthToZ,
} from './bathyOps.js';

export const HOLD_MS = 90;

// Recorre el segmento (pi,pj) → (i,j) con un sello cada medio radio: sin huecos.
function alongStroke(ctx, fn) {
  const { dx, dy } = ctx.grid;
  const gap = Math.max(1, ctx.options.radius / 2 / Math.max(dx, dy));
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(ctx.i - ctx.pi), Math.abs(ctx.j - ctx.pj)) / gap));
  for (let q = 1; q <= n; q++) fn(Math.round(ctx.pi + (ctx.i - ctx.pi) * q / n), Math.round(ctx.pj + (ctx.j - ctx.pj) * q / n));
  ctx.redraw();
}

// Pincel que actúa por pasadas (y por tiempo si se mantiene pulsado).
function passBrush(stampAt) {
  const one = ctx => { stampAt(ctx, ctx.i, ctx.j); ctx.redraw(); };
  return { onDown: one, onHold: one, onMove(ctx) { alongStroke(ctx, (i, j) => stampAt(ctx, i, j)); }, onUp() {} };
}

// Pincel que pinta hacia un valor exacto, sin acumular pasadas (ver stampToward).
function towardBrush(targetOf, onlyOf = () => 'all') {
  const at = (ctx, i, j) => {
    ctx.state.w ??= new Float32Array(ctx.bathy.length);
    stampToward(ctx.bathy, ctx.before, ctx.state.w, ctx.grid, i, j, ctx.options.radius, !!ctx.options.hard, targetOf(ctx), onlyOf(ctx));
  };
  return { onDown(ctx) { at(ctx, ctx.i, ctx.j); ctx.redraw(); }, onMove(ctx) { alongStroke(ctx, (i, j) => at(ctx, i, j)); }, onUp() {} };
}

const pick = ctx => {
  const z = ctx.bathy[ctx.j * ctx.grid.nx + ctx.i];
  if (z === z) ctx.setOption('target', Math.round(-z * 100) / 100);
};

// Selección de la forma en curso → { mask, count, i0, j0, i1, j1 }
export function draftSelection(bathy, grid, draft, options) {
  if (!draft) return null;
  if (draft.kind === 'wand') return floodSelect(bathy, grid, draft.seed.i, draft.seed.j, options.wandMax);
  if (draft.kind === 'rect') return draft.pts.length === 2 ? polygonSelect(grid, rectPoints(draft.pts[0], draft.pts[1])) : null;
  if (draft.kind === 'polygon') return polygonSelect(grid, draft.pts);
  return null;
}

const areaOpts = o => {
  const a = o.areaAction;
  return ['areaAction',
    ...(a === 'land' ? ['crest'] : a === 'dredge' || a === 'set' ? ['target'] : a === 'add' ? ['delta'] : a === 'smooth' ? ['sigma', 'keepCoast'] : []),
    'only'];
};
const applyAreaTool = (bathy, grid, draft, o, original) => applyArea(bathy, grid, draftSelection(bathy, grid, draft, o),
  { action: o.areaAction, crest: o.crest, target: o.target, delta: o.delta, only: o.only, original, sigma: o.sigma, keepCoast: o.keepCoast });

export const BATHY_TOOLS = [
  // ── pinceles ──
  { id: 'dig', icon: 'dig', group: 'brush', key: 'd', kind: 'brush', options: ['radius', 'strength'], cursor: 'ring', modifies: true,
    ...passBrush((ctx, i, j) => stampAdd(ctx.bathy, ctx.grid, i, j, ctx.options.radius, -ctx.options.strength)) },
  { id: 'build', icon: 'build', group: 'brush', key: 'f', kind: 'brush', options: ['radius', 'strength'], cursor: 'ring', modifies: true,
    ...passBrush((ctx, i, j) => stampAdd(ctx.bathy, ctx.grid, i, j, ctx.options.radius, +ctx.options.strength)) },
  { id: 'flatten', icon: 'flatten', group: 'brush', key: 'n', kind: 'brush', options: ['radius', 'target'], cursor: 'ring', modifies: true,
    ...passBrush((ctx, i, j) => stampFlatten(ctx.bathy, ctx.grid, i, j, ctx.options.radius, depthToZ(ctx.options.target))) },
  { id: 'smooth', icon: 'smooth', group: 'brush', key: 's', kind: 'brush', options: ['radius', 'amount', 'keepCoast'], cursor: 'ring', modifies: true,
    ...passBrush((ctx, i, j) => stampSmooth(ctx.bathy, ctx.grid, i, j, ctx.options.radius, ctx.options.amount, ctx.options.keepCoast)) },
  { id: 'set', icon: 'setdepth', group: 'brush', key: 'p', kind: 'brush', options: ['radius', 'target', 'hard', 'only'], cursor: 'ring', modifies: true,
    ...towardBrush(ctx => { const z = depthToZ(ctx.options.target); return () => z; }, ctx => ctx.options.only) },
  { id: 'picker', icon: 'picker', group: 'brush', key: 'i', kind: 'brush', options: ['target'], cursor: 'cross', modifies: false,
    onDown: pick, onMove: pick, onUp() {} },
  // ── formas ──
  { id: 'line', icon: 'line', group: 'shape', key: 'l', kind: 'shape', shape: 'polyline', cursor: 'cross', modifies: true,
    options: o => ['lineMode', 'width', o.lineMode === 'dike' ? 'crest' : 'target', 'slope', 'only'],
    apply: (bathy, grid, draft, o) => applyPolyline(bathy, grid, draft.pts,
      { mode: o.lineMode, widthM: o.width, crest: o.crest, depth: o.target, slope: o.slope, only: o.only }) },
  { id: 'rect', icon: 'rect', group: 'shape', key: 'r', kind: 'shape', shape: 'rect', cursor: 'cross', modifies: true, options: areaOpts, apply: applyAreaTool },
  { id: 'polygon', icon: 'polygon', group: 'shape', key: 'g', kind: 'shape', shape: 'polygon', cursor: 'cross', modifies: true, options: areaOpts, apply: applyAreaTool },
  { id: 'wand', icon: 'wand', group: 'shape', key: 'w', kind: 'wand', cursor: 'cross', modifies: true,
    options: o => ['wandMax', ...areaOpts(o)], apply: applyAreaTool },
  // ── lectura y comparación ──
  { id: 'profile', icon: 'profile', group: 'read', key: 't', kind: 'shape', shape: 'polyline', cursor: 'cross', modifies: false, options: [] },
  { id: 'revert', icon: 'eraser', group: 'read', key: 'o', kind: 'brush', options: ['radius', 'hard'], cursor: 'ring', modifies: true,
    ...towardBrush(ctx => k => ctx.original[k]) },
];

export const TOOL_GROUPS = ['brush', 'shape', 'read'];
export const findTool = id => BATHY_TOOLS.find(tl => tl.id === id) ?? BATHY_TOOLS[0];
export const toolOptions = (def, options) => (typeof def.options === 'function' ? def.options(options) : def.options);

// Opciones que sabe pintar BathyPanel.
//   type 'slider' (por defecto): min, max, step, unit | unitKey; `range(grid)` los calcula
//        según la rejilla (radios y anchuras: de media celda a un cuarto del dominio)
//   type 'check'   casilla
//   type 'choice'  valores excluyentes (`values`; textos bathy.<clave>.<valor>)
const cell = g => Math.min(g.dx, g.dy);
const nice = v => { const e = Math.pow(10, Math.floor(Math.log10(v))); const m = v / e; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e; };
const metric = (minCells, maxCells) => g => {
  const step = nice(cell(g) / 4);
  return { min: Math.max(step, Math.round(minCells * cell(g) / step) * step), max: Math.round(maxCells * cell(g) / step) * step, step,
           inputMin: 0, inputMax: Math.max(g.nx * g.dx, g.ny * g.dy) };
};
export const OPTION_DEFS = {
  radius:    { unit: 'm', range: metric(0.5, 40), cells: true },
  strength:  { min: 0.1, max: 3, step: 0.1, unit: 'm' },
  target:    { min: -10, max: 60, step: 0.5, unit: 'm', inputMin: -200, inputMax: 5000 },
  hard:      { type: 'check' },
  amount:    { min: 0.1, max: 1, step: 0.1 },
  keepCoast: { type: 'check' },
  lineMode:  { type: 'choice', values: ['dike', 'channel'] },
  width:     { unit: 'm', range: metric(0, 30), cells: true },
  crest:     { min: 0.5, max: 20, step: 0.5, unit: 'm', inputMin: 0, inputMax: 500 },
  slope:     { min: 0, max: 10, step: 0.5, inputMax: 100 },
  only:      { type: 'choice', values: ['all', 'water', 'land'] },
  areaAction:{ type: 'choice', values: ['dredge', 'set', 'land', 'add', 'smooth', 'restore'], select: true },
  delta:     { min: -10, max: 10, step: 0.1, unit: 'm', inputMin: -500, inputMax: 500 },
  sigma:     { unit: 'm', range: metric(0.5, 20) },
  wandMax:   { min: 0.5, max: 60, step: 0.5, unit: 'm', inputMax: 5000 },
};
export const optionRange = (key, grid) => { const d = OPTION_DEFS[key]; return d.range ? { ...d, ...d.range(grid) } : d; };

// Valores por defecto. Los que van en metros sobre el terreno dependen de la rejilla.
export function defaultOptions(grid) {
  const c = cell(grid), r = key => { const o = optionRange(key, grid); return v => Math.min(o.max, Math.max(o.min, Math.round(v / o.step) * o.step)); };
  return {
    radius: r('radius')(5 * c), strength: 0.5, target: 5, hard: true, amount: 0.6, keepCoast: true,
    lineMode: 'dike', width: r('width')(2 * c), crest: 2, slope: 0, only: 'all',
    areaAction: 'dredge', delta: -1, sigma: r('sigma')(2 * c), wandMax: 10,
    gMin: 0.5, gScale: 1.2, gRise: 0.5, gSigma: r('sigma')(1.5 * c), gSlope: 0.5,
  };
}

// Operaciones globales del panel (no usan puntero). run(bathy, grid, options) → resumen.
export const GLOBAL_OPS = ['minDepth', 'scale', 'rise', 'smoothAll', 'slope'];
