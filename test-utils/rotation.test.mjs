// Dominios girados: geometría (utils/geo.js), descarga por el recuadro envolvente y
// remuestreo (utils/domainPipeline.js), forzamiento en ejes de rejilla, rótulos y
// persistencia. Las pruebas están pensadas para DISCRIMINAR errores de signo y de espejo
// (j crece hacia abajo): rejillas con nx ≠ ny, rasgos fuera del centro y de las diagonales,
// y ángulos que no son múltiplos de 90°. La coherencia con el solver (por dónde entra la
// onda, hacia dónde apila el viento) está en test/rotation.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mod, makeTiff, noSleep, useFetch, readExample, EXAMPLES, DEFAULT_BOX, EXAMPLE_BOX, HERE } from './helpers.mjs';
import { decodePng } from './png.mjs';

const geo = () => mod('src/utils/geo.js');
const pipe = () => mod('src/utils/domainPipeline.js');
const fx = f => fs.readFileSync(path.join(HERE, 'fixtures', f));
const ab = f => { const b = fx(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const RAD = Math.PI / 180, R = 6371000;
const BOX = { west: 3.24, south: 39.40, east: 3.30, north: 39.43 };           // ≈ 5,15 × 3,34 km
const GRID = { nx: 60, ny: 37 };
const ANGLES = [17, 30, -30, 45, 90, -90, 135, 180, -179.5, 0.25];
// metros al este y al norte de p respecto a q (plano local en la latitud central de BOX)
const latC = (BOX.south + BOX.north) / 2;
const en = (p, q) => ({ e: (p.lon - q.lon) * RAD * R * Math.cos(latC * RAD), n: (p.lat - q.lat) * RAD * R });
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} esperado ${b} ± ${tol}, obtenido ${a}`);

// ------------------------------------------------------------------ geometría
test('normalizeRotation: (−180, 180], sin −0, y 0 para lo que no es un número', async () => {
  const { normalizeRotation: n } = await geo();
  assert.deepEqual([0, 30, -30, 180, -180, 181, 270, 360, 720.5, -270, 359.5].map(n), [0, 30, -30, 180, 180, -179, -90, 0, 0.5, 90, -0.5]);
  assert.ok(Object.is(n(-0), 0) && Object.is(n(360), 0) && Object.is(n(-360), 0));
  for (const v of [NaN, Infinity, '30', null, undefined, {}]) assert.equal(n(v), 0);
});

test('rotación 0: gridToLonLat es BIT A BIT la interpolación lineal de siempre (lectura, series y perfil)', async () => {
  const { gridToLonLat, lonLatToGrid, rotatedFootprint } = await geo();
  const { cellLonLat } = await mod('src/utils/series.js');
  const ops = await mod('src/tools/bathyOps.js');
  for (const [box, g] of [[BOX, GRID], [DEFAULT_BOX, { nx: 400, ny: 333 }], [EXAMPLE_BOX, { nx: 400, ny: 280 }]]) {
    for (let j = 0; j < g.ny; j += 7) for (let i = 0; i < g.nx; i += 11) {
      const old = { lon: box.west + ((i + 0.5) / g.nx) * (box.east - box.west), lat: box.north - ((j + 0.5) / g.ny) * (box.north - box.south) };
      const a = gridToLonLat(i + 0.5, j + 0.5, g, box, 0), b = cellLonLat(i, j, g, box), c = cellLonLat(i, j, g, box, 0);
      assert.ok(a.lon === old.lon && a.lat === old.lat && b.lon === old.lon && b.lat === old.lat && c.lon === old.lon && c.lat === old.lat, `celda ${i},${j}`);
    }
    assert.deepEqual(rotatedFootprint(box, 0).envelope, box);
    assert.deepEqual(rotatedFootprint(box).corners, [{ lon: box.west, lat: box.north }, { lon: box.east, lat: box.north }, { lon: box.east, lat: box.south }, { lon: box.west, lat: box.south }]);
  }
  assert.equal(gridToLonLat(1, 1, GRID, null, 30), null); assert.equal(cellLonLat(1, 1, GRID, null), null); assert.equal(lonLatToGrid(3, 39, GRID, null), null);
  // perfil: las mismas cuentas que hacía sampleProfile (x / nx, sin el medio)
  const G = { nx: 120, ny: 80, dx: 25, dy: 30 }, b = new Float32Array(G.nx * G.ny).fill(-5);
  const pts = [{ x: 3.25, y: 70.5 }, { x: 100.75, y: 11.125 }];
  const p = ops.sampleProfile(b, null, G, pts, { bbox: BOX });
  assert.ok(p.n > 100);
  for (let q = 0; q < p.n; q++) {
    // (p.x/p.y se guardan en Float32: la posición se recalcula aquí en doble precisión, como dentro de sampleProfile)
    const f = (p.s[q] - p.vertices[0]) / (p.vertices[1] - p.vertices[0]);
    const x = pts[0].x + (pts[1].x - pts[0].x) * f, y = pts[0].y + (pts[1].y - pts[0].y) * f;
    assert.ok(p.lon[q] === BOX.west + x / G.nx * (BOX.east - BOX.west), `lon del punto ${q}`);
    assert.ok(p.lat[q] === BOX.north - y / G.ny * (BOX.north - BOX.south), `lat del punto ${q}`);
  }
  // y girado, el perfil da las coordenadas de geo.gridToLonLat
  const pr = ops.sampleProfile(b, null, G, pts, { bbox: BOX, rotation: 30 });
  const first = gridToLonLat(pts[0].x, pts[0].y, G, BOX, 30), last = gridToLonLat(pts[1].x, pts[1].y, G, BOX, 30);
  assert.ok(Math.abs(pr.lon[0] - first.lon) < 1e-12 && Math.abs(pr.lat[0] - first.lat) < 1e-12);
  assert.ok(Math.abs(pr.lon[pr.n - 1] - last.lon) < 1e-9 && Math.abs(pr.lat[pr.n - 1] - last.lat) < 1e-9);
  assert.equal(pr.length, p.length, 'la longitud del perfil no depende del giro');
});

test('ida y vuelta lon/lat ↔ rejilla para varios ángulos (posiciones fraccionarias, también fuera del dominio)', async () => {
  const { gridToLonLat, lonLatToGrid } = await geo();
  for (const rot of [0, ...ANGLES]) {
    for (const [fx_, fy] of [[0, 0], [GRID.nx, GRID.ny], [0.5, 0.5], [13.25, 30.75], [59.5, 0.5], [-4, 41], [30, 18.5]]) {
      const ll = gridToLonLat(fx_, fy, GRID, BOX, rot), back = lonLatToGrid(ll.lon, ll.lat, GRID, BOX, rot);
      near(back.fx, fx_, 1e-7, `rot ${rot}: fx`); near(back.fy, fy, 1e-7, `rot ${rot}: fy`);
    }
    // el centro no se mueve
    const c = gridToLonLat(GRID.nx / 2, GRID.ny / 2, GRID, BOX, rot);
    near(c.lon, (BOX.west + BOX.east) / 2, 1e-12); near(c.lat, (BOX.south + BOX.north) / 2, 1e-12);
  }
});

test('sentido del giro: «arriba» de la rejilla apunta al rumbo `rotation` y «derecha» a rotation + 90 (ni espejo ni signo)', async () => {
  const { gridToLonLat, cellSizeFromBbox, sideBearing } = await geo();
  const { dx, dy } = cellSizeFromBbox(BOX, GRID.nx, GRID.ny);
  const bearing = v => ((Math.atan2(v.e, v.n) / RAD) + 360) % 360;
  for (const rot of [0, ...ANGLES]) {
    const c = gridToLonLat(20.5, 10.5, GRID, BOX, rot);
    const up = en(gridToLonLat(20.5, 9.5, GRID, BOX, rot), c), right = en(gridToLonLat(21.5, 10.5, GRID, BOX, rot), c);
    const d = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    assert.ok(d(bearing(up), (rot + 360) % 360) < 1e-6, `rot ${rot}: arriba apunta a ${bearing(up)}`);
    assert.ok(d(bearing(right), (rot + 90 + 360) % 360) < 1e-6, `rot ${rot}: derecha apunta a ${bearing(right)}`);
    // el giro es rígido: una celda sigue midiendo dx × dy sobre el terreno
    near(Math.hypot(up.e, up.n), dy, 1e-6, 'dy'); near(Math.hypot(right.e, right.n), dx, 1e-6, 'dx');
    assert.ok(d(sideBearing('north', rot), bearing(up)) < 1e-6 && d(sideBearing('east', rot), bearing(right)) < 1e-6);
    assert.ok(d(sideBearing('south', rot), bearing(up) + 180) < 1e-6 && d(sideBearing('west', rot), bearing(right) + 180) < 1e-6);
  }
  // casos que se pueden decir de memoria. rot = 90: arriba es el ESTE y la derecha el SUR.
  const c = gridToLonLat(30, 18.5, GRID, BOX, 90), top = gridToLonLat(30, 0, GRID, BOX, 90), rightSide = gridToLonLat(60, 18.5, GRID, BOX, 90);
  assert.ok(top.lon > c.lon && Math.abs(top.lat - c.lat) < 1e-12, 'rot 90: el lado de arriba está al este');
  assert.ok(rightSide.lat < c.lat && Math.abs(rightSide.lon - c.lon) < 1e-12, 'rot 90: el lado derecho está al sur');
  // rot = −90: arriba es el OESTE y la derecha el NORTE
  assert.ok(gridToLonLat(30, 0, GRID, BOX, -90).lon < c.lon && gridToLonLat(60, 18.5, GRID, BOX, -90).lat > c.lat);
});

test('rotatedFootprint: cuatro esquinas en orden de rejilla, envolvente que las contiene y área conservada', async () => {
  const { rotatedFootprint, bboxSizeMetres } = await geo();
  const { width, height } = bboxSizeMetres(BOX);
  for (const rot of ANGLES) {
    const { corners, envelope } = rotatedFootprint(BOX, rot);
    assert.equal(corners.length, 4);
    for (const c of corners) assert.ok(c.lon >= envelope.west - 1e-12 && c.lon <= envelope.east + 1e-12 && c.lat >= envelope.south - 1e-12 && c.lat <= envelope.north + 1e-12);
    const P = corners.map(c => en(c, corners[0]));
    let area = 0; for (let k = 0; k < 4; k++) { const a = P[k], b = P[(k + 1) % 4]; area += a.e * b.n - b.e * a.n; }
    near(Math.abs(area) / 2, width * height, 1e-3 * width * height, `rot ${rot}: área`);
    assert.ok(area < 0, `rot ${rot}: las esquinas van en sentido horario (arriba-izq., arriba-dcha., abajo-dcha., abajo-izq.)`);
    const e = bboxSizeMetres(envelope), t = rot * RAD, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
    near(e.width, width * c + height * s, 1e-3 * width, `rot ${rot}: ancho de la envolvente`);
    near(e.height, width * s + height * c, 1e-3 * width, `rot ${rot}: alto de la envolvente`);
    near((envelope.west + envelope.east) / 2, (BOX.west + BOX.east) / 2, 1e-12); near((envelope.south + envelope.north) / 2, latC, 1e-12);
  }
});

// ------------------------------------------------------------------ descarga y remuestreo
test('planDownload: sin giro la rejilla de trabajo ES la pedida; con giro, la envolvente con celdas no más gruesas', async () => {
  const { planDownload, WORK_GRID_LIMITS } = await pipe();
  const { cellSizeFromBbox, bboxSizeMetres, rotatedFootprint, GRID_LIMITS } = await geo();
  const p0 = planDownload({ bbox: DEFAULT_BOX, nx: 400, ny: 333 });
  assert.equal(p0.rotated, false); assert.deepEqual(p0.work, { bbox: DEFAULT_BOX, nx: 400, ny: 333 }); assert.equal(p0.target.rotation, 0); assert.deepEqual(p0.notices, []);
  assert.deepEqual(planDownload({ bbox: DEFAULT_BOX, rotation: 360, nx: 400, ny: 333 }).work, p0.work);
  for (const rot of ANGLES) {
    const p = planDownload({ bbox: BOX, rotation: rot, ...GRID });
    assert.equal(p.rotated, true); assert.equal(p.target.rotation, rot); assert.deepEqual(p.target.bbox, BOX);
    assert.deepEqual(p.work.bbox, rotatedFootprint(BOX, rot).envelope);
    const t = cellSizeFromBbox(BOX, GRID.nx, GRID.ny), w = cellSizeFromBbox(p.work.bbox, p.work.nx, p.work.ny), fine = Math.min(t.dx, t.dy);
    assert.ok(w.dx <= fine * (1 + 1e-9) && w.dy <= fine * (1 + 1e-9), `rot ${rot}: celda de trabajo ${w.dx}×${w.dy} frente a ${fine}`);
    assert.ok(w.dx > 0.9 * fine || p.work.nx <= GRID_LIMITS.minCells, 'ni mucho más fina de lo necesario');
    assert.deepEqual(p.notices, []);
  }
  // peor caso que ofrece el diálogo: 700 celdas en el lado largo, recuadro cuadrado, 45° → ≈ 2× celdas, dentro de límites
  const sq = { west: 3.2, east: 3.2 + 0.06 / Math.cos(39.4 * RAD), south: 39.37, north: 39.43 };
  const worst = planDownload({ bbox: sq, rotation: 45, nx: 700, ny: 700 });
  assert.ok(worst.work.nx <= 992 && worst.work.ny <= 992 && worst.work.nx >= 988, `rejilla de trabajo ${worst.work.nx}×${worst.work.ny}`);
  assert.ok(worst.work.nx * worst.work.ny <= WORK_GRID_LIMITS.maxCells && worst.work.nx * worst.work.ny > 1.9 * 700 * 700);
  assert.deepEqual(worst.notices, []);
  // por encima del límite (solo llamando al módulo a mano) no se rechaza: se degrada y se avisa
  const big = planDownload({ bbox: sq, rotation: 45, nx: 1000, ny: 1000 });
  assert.ok(big.work.nx * big.work.ny <= WORK_GRID_LIMITS.maxCells && big.work.nx <= WORK_GRID_LIMITS.maxCellsPerSide);
  assert.deepEqual(big.notices.map(n => [n.level, n.code]), [['warning', 'work-grid-coarse']]);
  const cell = bboxSizeMetres(sq).width / 1000;
  assert.ok(big.notices[0].data.got > cell && Math.abs(big.notices[0].data.want - cell) < 0.06);
});

test('checkDownload: cobertura, tamaño máximo y celda mínima se comprueban sobre la ENVOLVENTE', async () => {
  const { checkDownload } = await pipe();
  const { checkDownloadBbox } = await geo();
  const { BATHY_SERVICES } = await mod('src/utils/bathyServices.js');
  const emod = BATHY_SERVICES.find(s => s.id === 'emodnet');
  const code = o => { const r = checkDownload(o); return r.ok ? 'ok' : r.code; };
  const g = { nx: 400, ny: 280 };
  assert.deepEqual(checkDownload({ bbox: DEFAULT_BOX, ...g, service: emod }), checkDownloadBbox(DEFAULT_BOX, { ...g, service: emod }));
  assert.equal(code({ bbox: DEFAULT_BOX, rotation: 30, ...g, service: emod }), 'ok');
  // 3,9° × 0,5° cabe sin girar (máximo 4° × 3°); puesto de pie (90°) la envolvente mide ≈ 3,02° de latitud: no cabe
  const wide = { west: 0, east: 3.9, south: 39, north: 39.5 };
  assert.equal(code({ bbox: wide, ...g, service: emod }), 'ok');
  assert.equal(code({ bbox: wide, rotation: 90, ...g, service: emod }), 'too-large');
  assert.equal(code({ bbox: wide, rotation: 10, ...g, service: emod }), 'ok');
  // pegado al borde sur de la cobertura de EMODnet (11° N): girado, la envolvente se sale
  const edge = { west: -17.6, east: -17.4, south: 11.01, north: 11.03 };
  assert.equal(code({ bbox: edge, ...g, service: emod }), 'ok');
  assert.equal(code({ bbox: edge, rotation: 45, ...g, service: emod }), 'out-of-coverage');
  // los errores del recuadro tecleado se dicen sobre SUS números, haya giro o no
  assert.equal(code({ bbox: { ...DEFAULT_BOX, west: NaN }, rotation: 30, ...g, service: emod }), 'incomplete');
  assert.equal(code({ bbox: { ...DEFAULT_BOX, west: 3.31 }, rotation: 30, ...g, service: emod }), 'inverted');
  assert.equal(code({ bbox: { west: 3.2640, east: 3.2641, south: 39.4170, north: 39.4171 }, rotation: 30, ...g }), 'cell-too-small');
});

// Ráster de trabajo sintético sobre la envolvente de un dominio girado.
async function work(rot, fill) {
  const { planDownload } = await pipe();
  const plan = planDownload({ bbox: BOX, rotation: rot, ...GRID });
  const { nx, ny, bbox } = plan.work, data = new Float32Array(nx * ny);
  const lonOf = i => bbox.west + (i + 0.5) / nx * (bbox.east - bbox.west), latOf = j => bbox.north - (j + 0.5) / ny * (bbox.north - bbox.south);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) data[j * nx + i] = fill(lonOf(i), latOf(j), i, j);
  return { plan, data, lonOf, latOf };
}

test('remuestreo: un campo lineal en lon/lat se reproduce en cada celda donde la lectura de coordenadas dice (signos, espejo y medio píxel)', async () => {
  const { resampleToRotated } = await pipe();
  const { cellLonLat } = await mod('src/utils/series.js');
  // profundidad = plano inclinado distinto en lon y en lat: cualquier trueque o espejo lo delata
  const z = (lon, lat) => -(200 + 9000 * (lon - 3.2) - 14000 * (lat - 39.4));
  for (const rot of ANGLES) {
    const { plan, data } = await work(rot, z);
    const r = resampleToRotated({ data, filled: null }, plan.work, plan.target);
    assert.equal(r.data.length, GRID.nx * GRID.ny); assert.equal(r.filled, null);
    let worst = 0;
    for (let j = 0; j < GRID.ny; j++) for (let i = 0; i < GRID.nx; i++) {
      const ll = cellLonLat(i, j, GRID, BOX, rot);
      worst = Math.max(worst, Math.abs(r.data[j * GRID.nx + i] - z(ll.lon, ll.lat)));
    }
    // el plano cae ≈ 7 m entre celdas vecinas: un desplazamiento de media celda daría ≈ 3 m de error
    assert.ok(worst < 0.02, `rot ${rot}: error máximo ${worst} m`);
  }
});

test('remuestreo: un islote en un lon/lat conocido del ráster envolvente acaba en la celda que dice la lectura de coordenadas', async () => {
  const { resampleToRotated } = await pipe();
  const { lonLatToGrid, gridToLonLat, cellSizeFromBbox } = await geo();
  const { cellLonLat } = await mod('src/utils/series.js');
  const { dx, dy } = cellSizeFromBbox(BOX, GRID.nx, GRID.ny), diag = Math.hypot(dx, dy);
  for (const rot of ANGLES) {
    // islote de 3×3 celdas de trabajo centrado en un punto del dominio lejos del centro y de las diagonales
    const at = gridToLonLat(47.5, 8.5, GRID, BOX, rot);
    const { plan, data, lonOf, latOf } = await work(rot, () => -10);
    const { nx, ny, bbox } = plan.work;
    const ci = Math.floor((at.lon - bbox.west) / (bbox.east - bbox.west) * nx), cj = Math.floor((bbox.north - at.lat) / (bbox.north - bbox.south) * ny);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) data[(cj + dj) * nx + ci + di] = 5;
    const isle = { lon: lonOf(ci), lat: latOf(cj) };                      // centro real del islote
    const r = resampleToRotated({ data, filled: null }, plan.work, plan.target);
    const land = []; for (let k = 0; k < r.data.length; k++) if (r.data[k] > 0) land.push([k % GRID.nx, Math.floor(k / GRID.nx)]);
    assert.ok(land.length >= 4 && land.length <= 16, `rot ${rot}: ${land.length} celdas de tierra`);
    assert.ok(land.every(([i, j]) => r.data[j * GRID.nx + i] === 5), 'la tierra no se mezcla con el mar');
    // (1) la celda que la lectura inversa asigna al islote es tierra
    const g = lonLatToGrid(isle.lon, isle.lat, GRID, BOX, rot), gi = Math.floor(g.fx), gj = Math.floor(g.fy);
    assert.ok(Math.abs(gi - 47) <= 1 && Math.abs(gj - 8) <= 1, `rot ${rot}: el islote cae en (${gi}, ${gj}), se puso en (47, 8)`);
    assert.ok(r.data[gj * GRID.nx + gi] > 0, `rot ${rot}: la celda (${gi}, ${gj}) debería ser tierra`);
    // (2) y la lectura directa de TODAS las celdas de tierra cae sobre el islote (a menos de 1,5 celdas + media diagonal)
    for (const [i, j] of land) {
      const d = en(cellLonLat(i, j, GRID, BOX, rot), isle);
      assert.ok(Math.hypot(d.e, d.n) < 1.5 * Math.max(dx, dy) + diag, `rot ${rot}: tierra en (${i}, ${j}) a ${Math.hypot(d.e, d.n).toFixed(0)} m del islote`);
    }
    // (3) el centroide de la tierra coincide con el islote a mejor que una celda
    const cx = land.reduce((a, c) => a + c[0] + 0.5, 0) / land.length, cy = land.reduce((a, c) => a + c[1] + 0.5, 0) / land.length;
    const dc = en(gridToLonLat(cx, cy, GRID, BOX, rot), isle);
    assert.ok(Math.hypot(dc.e, dc.n) < 0.75 * Math.max(dx, dy), `rot ${rot}: centroide a ${Math.hypot(dc.e, dc.n).toFixed(1)} m`);
  }
});

test('remuestreo: mojado/seco por vecino más próximo y profundidad solo entre vecinos de la misma clase (la costa no se emborrona)', async () => {
  const { resampleToRotated } = await pipe();
  const { cellLonLat } = await mod('src/utils/series.js');
  for (const rot of [30, -30, 45, 135]) {
    // costa E–O geográfica en la latitud central: tierra (+50) al norte, mar al sur con fondo en pendiente
    const { plan, data } = await work(rot, (lon, lat) => (lat > latC ? 50 : -(20 + 4000 * (latC - lat))));
    const filled = new Uint8Array(data.length); for (let k = 0; k < data.length; k++) filled[k] = data[k] < 0 && data[k] > -22 ? 1 : 0;
    const r = resampleToRotated({ data, filled }, plan.work, plan.target);
    const wy = (plan.work.bbox.north - plan.work.bbox.south) / plan.work.ny;       // alto de una celda de trabajo, en grados
    let land = 0, sea = 0, f1 = 0;
    for (let j = 0; j < GRID.ny; j++) for (let i = 0; i < GRID.nx; i++) {
      const k = j * GRID.nx + i, v = r.data[k], ll = cellLonLat(i, j, GRID, BOX, rot);
      if (v > 0) { land++; assert.equal(v, 50, 'tierra pura'); assert.ok(ll.lat > latC - wy, `rot ${rot}: tierra al sur de la costa`); }
      else {
        sea++;
        assert.ok(ll.lat < latC + wy, `rot ${rot}: mar al norte de la costa`);
        // nunca más somero que el mar real más cercano a la costa: no ha entrado ni un metro de la tierra (+50)
        assert.ok(v <= -20, `rot ${rot}: mar contaminado por la tierra (${v})`);
        near(v, -(20 + 4000 * (latC - ll.lat)), 4000 * wy, 'pendiente del fondo');
      }
      if (r.filled[k]) { f1++; assert.ok(v < 0); }
    }
    assert.ok(land > 0.3 * GRID.nx * GRID.ny && sea > 0.3 * GRID.nx * GRID.ny, `rot ${rot}: ${land} tierra / ${sea} mar`);
    assert.ok(f1 > 0);
  }
});

// ------------------------------------------------------------------ tubería completa
const tiffFetch = f => useFetch(async () => new Response(ab(f)));
const PNG = 'coast-emodnet-portocolom-1600x1120.png';
const pngWms = () => ({ fetchImpl: useFetch(async () => new Response(ab(PNG), { status: 200 })), decodeImpl: async buf => decodePng(Buffer.from(buf)), sleepImpl: noSleep });

test('regresión · rotación 0: la tubería da EXACTAMENTE lo que daban fetchBathymetryDetailed + applyOsmCoastlineMask (fijos TIFF/PNG reales)', async () => {
  const { planDownload, downloadRaster, finishDomain } = await pipe();
  const api = await mod('src/utils/bathyApi.js'), osm = await mod('src/utils/osmCoastline.js');
  const nx = 400, ny = 280;
  // como antes de que existiera la rotación
  const before = await api.fetchBathymetryDetailed('emodnet', { ...DEFAULT_BOX, nx, ny }, { fetchImpl: tiffFetch('emodnet-portocolom.tif') });
  const ref = await osm.applyOsmCoastlineMask(before.data, { bbox: DEFAULT_BOX, nx, ny, fillDepth: 2, wms: pngWms() });
  // por la tubería nueva
  const plan = planDownload({ bbox: DEFAULT_BOX, rotation: 0, nx, ny });
  const raw = await downloadRaster('emodnet', plan, { fetchImpl: tiffFetch('emodnet-portocolom.tif') });
  assert.deepEqual(raw.data, before.data);
  const stages = [];
  const dom = await finishDomain(raw, { coast: true, fillDepth: 2, wms: pngWms(), onStage: s => stages.push(s) });
  assert.deepEqual(stages, ['coastline']);
  assert.deepEqual(dom.data, ref.data); assert.deepEqual(dom.info.filled, ref.filled); assert.deepEqual(dom.info.osm.stats, ref.osm.stats);
  assert.deepEqual([dom.nx, dom.ny, dom.rotation], [nx, ny, 0]); assert.deepEqual(dom.bbox, DEFAULT_BOX);
  assert.equal(dom.info.osm.stats.seaFilled, 4698);
  assert.deepEqual(dom.source, { service: 'emodnet', osm_coastline: 'applied', osm_coastline_source: 'emodnet-wms', fill_depth_m: 2, sea_cells_filled: 4698 });
  assert.deepEqual(dom.notices.map(n => [n.level, n.code]), [['info', 'sea-filled']]);
  assert.equal(dom.notices[0].data.stats, dom.info.osm.stats);
  // fillStats reproduce, sobre la salida de reconcile, sus mismas estadísticas
  assert.deepEqual(osm.fillStats(ref.data, ref.filled, nx, ny, 2), ref.osm.stats);
  // sin costa: el ráster tal cual
  const off = await finishDomain(raw, { coast: false });
  assert.equal(off.data, raw.data); assert.equal(off.info.filled, null); assert.equal(off.source.osm_coastline, 'off'); assert.deepEqual(off.notices, []);
  // NOAA, mismo camino
  const noaa = await api.fetchBathymetryDetailed('gebco', { ...DEFAULT_BOX, nx, ny }, { fetchImpl: tiffFetch('noaa-portocolom-80x60.tif') });
  const raw2 = await downloadRaster('gebco', plan, { fetchImpl: tiffFetch('noaa-portocolom-80x60.tif') });
  assert.deepEqual(raw2.data, noaa.data); assert.deepEqual(raw2.info.warnings.map(w => w.code), noaa.info.warnings.map(w => w.code));
  const dom2 = await finishDomain(raw2, { coast: true, fillDepth: 2, wms: pngWms() });
  // Huellas (FNV-1a de los bytes) del resultado de la tubería ANTERIOR a la rotación, calculadas con la
  // copia original del proyecto el 2026-12-10, cuando se comprobó elemento a elemento que el ráster, la
  // batimetría final y `filled` de la tubería nueva con giro 0 eran idénticos a los suyos. Quedan aquí
  // para que la regresión siga atada a aquel resultado y no solo al código de hoy.
  const fnv = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let h = 0x811c9dc5; for (let k = 0; k < u.length; k++) { h ^= u[k]; h = Math.imul(h, 0x01000193) >>> 0; } return h; };
  assert.deepEqual([fnv(raw.data), fnv(dom.data), fnv(dom.info.filled)], [672134934, 2915662737, 3951231665], 'EMODnet');
  assert.deepEqual([fnv(raw2.data), fnv(dom2.data), fnv(dom2.info.filled)], [2452389712, 3632735139, 1206857755], 'NOAA');
});

// Servicios simulados para un dominio girado: WCS con un GeoTIFF sintético sobre la envolvente
// y WMS con la costa (una recta E–O geográfica en la latitud `coastLat`) dibujada a 4 px/celda.
async function rotatedServices(plan, { coastLat, raster }) {
  const cw = await mod('src/utils/coastWms.js');
  const { nx, ny, bbox } = plan.work;
  const vals = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
    vals[j * nx + i] = raster(bbox.west + (i + 0.5) / nx * (bbox.east - bbox.west), bbox.north - (j + 0.5) / ny * (bbox.north - bbox.south));
  const tiff = await makeTiff(vals, nx, ny, [bbox.west, bbox.south, bbox.east, bbox.north]);
  const { width, height } = cw.planCoastImage(nx, ny);
  const img = new Uint8ClampedArray(width * height * 4);
  const row = Math.round((bbox.north - coastLat) / (bbox.north - bbox.south) * height);
  for (let x = 0; x < width; x++) img.set([128, 128, 128, 255], 4 * (row * width + x));
  const asked = { wcs: [], wms: [] };
  return {
    asked,
    wcs: { fetchImpl: useFetch(async u => { asked.wcs.push(String(u)); return new Response(tiff); }), sleepImpl: noSleep },
    wms: { fetchImpl: async u => { asked.wms.push(String(u)); return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])); }, decodeImpl: async () => ({ width, height, data: img }), sleepImpl: noSleep },
  };
}

test('tubería girada: se pide la envolvente, la costa cae donde dice la lectura y los avisos cuentan celdas de la rejilla FINAL', async () => {
  const { planDownload, downloadRaster, finishDomain } = await pipe();
  const { cellLonLat } = await mod('src/utils/series.js');
  const coastLat = 39.418;                                          // costa E–O algo al norte del centro
  // el ráster (grosero) pone la costa 0,004° más al sur que OSM: entre ambas, mar sin dato → relleno
  const raster = (lon, lat) => (lat > coastLat - 0.004 ? 30 : -12);
  for (const rot of [90, 30, -30]) {
    const plan = planDownload({ bbox: BOX, rotation: rot, ...GRID });
    const sv = await rotatedServices(plan, { coastLat, raster });
    const raw = await downloadRaster('gebco', plan, sv.wcs);
    // (a) lo que se pide a los servicios es la ENVOLVENTE con la rejilla de trabajo
    const e = plan.work.bbox;
    assert.equal(sv.asked.wcs.length, 1);
    assert.equal(new URL(sv.asked.wcs[0]).searchParams.get('BBOX'), `${e.west},${e.south},${e.east},${e.north}`);
    assert.equal(new URL(sv.asked.wcs[0]).searchParams.get('WIDTH'), String(plan.work.nx));
    const dom = await finishDomain(raw, { coast: true, fillDepth: 3, wms: sv.wms });
    assert.equal(sv.asked.wms.length, 1);
    assert.equal(new URL(sv.asked.wms[0]).searchParams.get('BBOX'), `${e.south},${e.west},${e.north},${e.east}`);
    // (b) resultado en la rejilla pedida, con su giro
    assert.deepEqual([dom.nx, dom.ny, dom.rotation, dom.data.length, dom.info.filled.length], [GRID.nx, GRID.ny, rot, GRID.nx * GRID.ny, GRID.nx * GRID.ny]);
    assert.deepEqual(dom.bbox, BOX); assert.equal(dom.info.osm.status, 'applied');
    // (c) tierra al norte de la costa, mar al sur, según la lectura de coordenadas de cada celda
    const tol = 1.6 * (e.north - e.south) / plan.work.ny;
    let sea = 0, filled = 0;
    for (let j = 0; j < GRID.ny; j++) for (let i = 0; i < GRID.nx; i++) {
      const k = j * GRID.nx + i, ll = cellLonLat(i, j, GRID, BOX, rot), v = dom.data[k];
      if (ll.lat > coastLat + tol) assert.ok(v >= 0.5, `rot ${rot}: (${i}, ${j}) debería ser tierra`);
      if (ll.lat < coastLat - tol) assert.ok(v <= -0.5, `rot ${rot}: (${i}, ${j}) debería ser mar`);
      if (v < 0) sea++;
      if (dom.info.filled[k] === 1) { filled++; assert.ok(v < 0 && ll.lat > coastLat - 0.004 - tol && ll.lat < coastLat + tol, 'el relleno está en la franja entre las dos costas'); }
      if (ll.lat < coastLat - 0.004 - 3 * tol) assert.equal(v, -12);   // lejos de la costa, el dato real intacto
    }
    assert.ok(filled > 100, `rot ${rot}: ${filled} celdas rellenadas`);
    // (d) estadísticas y avisos recalculados sobre la rejilla final (no sobre la de trabajo, que tiene más celdas)
    const st = dom.info.osm.stats;
    assert.equal(st.cells, GRID.nx * GRID.ny); assert.equal(st.seaCells, sea); assert.equal(st.seaFilled, filled); assert.equal(st.fillDepth, 3);
    assert.notEqual(dom.info.osm.workStats.cells, st.cells); assert.notEqual(dom.info.osm.workStats.seaFilled, st.seaFilled);
    assert.equal(dom.source.sea_cells_filled, filled);
    const n = dom.notices.find(x => x.code === 'sea-filled');
    assert.equal(n.data.stats, st); assert.equal(n.level, st.seaFillSignificant ? 'warning' : 'info');
    assert.match(n.message, new RegExp(`${filled.toLocaleString('en')} water cells`));
  }
  // rot = 90 se puede decir de memoria: arriba es el este, así que el NORTE (la tierra) queda a la IZQUIERDA
  const plan = planDownload({ bbox: BOX, rotation: 90, ...GRID });
  const sv = await rotatedServices(plan, { coastLat, raster });
  const dom = await finishDomain(await downloadRaster('gebco', plan, sv.wcs), { coast: true, wms: sv.wms });
  for (let j = 0; j < GRID.ny; j++) { assert.ok(dom.data[j * GRID.nx + 2] > 0, 'columna izquierda: tierra'); assert.ok(dom.data[j * GRID.nx + GRID.nx - 3] < 0, 'columna derecha: mar'); }
});

test('tubería girada sin costa, o con el servicio de costa caído: el ráster se gira igual y se dice', async () => {
  const { planDownload, downloadRaster, finishDomain } = await pipe();
  const { cellLonLat } = await mod('src/utils/series.js');
  const raster = (lon, lat) => (lat > 39.418 ? 30 : -12);
  const plan = planDownload({ bbox: BOX, rotation: 30, ...GRID });
  const sv = await rotatedServices(plan, { coastLat: 39.418, raster });
  const raw = await downloadRaster('gebco', plan, sv.wcs);
  const check = dom => {
    assert.equal(dom.data.length, GRID.nx * GRID.ny); assert.equal(dom.info.filled, null); assert.equal(dom.rotation, 30);
    for (let j = 0; j < GRID.ny; j += 3) for (let i = 0; i < GRID.nx; i += 3) {
      const ll = cellLonLat(i, j, GRID, BOX, 30);
      if (Math.abs(ll.lat - 39.418) > 0.001) assert.equal(dom.data[j * GRID.nx + i], ll.lat > 39.418 ? 30 : -12);
    }
  };
  const off = await finishDomain(raw, { coast: false });
  check(off); assert.equal(off.source.osm_coastline, 'off'); assert.equal(off.source.sea_cells_filled, null);
  const down = await finishDomain(raw, { coast: true, wms: { ...sv.wms, fetchImpl: async () => new Response('x', { status: 503 }) } });
  check(down); assert.equal(down.source.osm_coastline, 'unavailable'); assert.deepEqual(down.notices.map(n => n.code).filter(c => c !== 'coarse-source'), ['osm-unavailable']);
  // «reintentar la costa» reutiliza el ráster ya descargado
  const again = await finishDomain(raw, { coast: true, wms: sv.wms });
  assert.equal(again.source.osm_coastline, 'applied'); assert.equal(sv.asked.wcs.length, 1);
});

// ------------------------------------------------------------------ forzamiento y rótulos
test('forzamiento: los rumbos geográficos pasan a ejes de rejilla con UNA función (rumbo − giro); con giro 0, el mismo objeto', async () => {
  const { toGridBearing } = await geo();
  const { forcingForGrid, waveEnters, BEARING_KEYS, DEFAULT_FORCING } = await mod('src/utils/forcingDefaults.js');
  assert.deepEqual(BEARING_KEYS, ['wave_angle', 'wind_direction', 'pmove_heading']);
  assert.equal(forcingForGrid(DEFAULT_FORCING, 0), DEFAULT_FORCING); assert.equal(forcingForGrid(DEFAULT_FORCING), DEFAULT_FORCING);
  assert.equal(toGridBearing(329, 0), 329); assert.equal(toGridBearing(-10, 0), -10);       // sin giro no se toca nada
  const f = { ...DEFAULT_FORCING, wave_angle: 90, wind_direction: 270, pmove_heading: 10 };
  const g = forcingForGrid(f, 90);
  assert.deepEqual([g.wave_angle, g.wind_direction, g.pmove_heading], [0, 180, 280]);
  assert.deepEqual([f.wave_angle, f.wind_direction, f.pmove_heading], [90, 270, 10], 'el original no se modifica');
  for (const k of Object.keys(f)) if (!BEARING_KEYS.includes(k)) assert.equal(g[k], f[k], k);
  assert.deepEqual([toGridBearing(30, -30), toGridBearing(0, 30), toGridBearing(10, 180), toGridBearing(359, -1.5)], [60, 330, 190, 0.5]);
  // giro 90 (arriba = este): una onda con rumbo geográfico ESTE entra por ABAJO y solo por abajo…
  const enters = (geoBearing, rot) => ['south', 'north', 'west', 'east'].filter(s => waveEnters(s, toGridBearing(geoBearing, rot)));
  assert.deepEqual(enters(90, 90), ['south']);
  // …y una con rumbo SUR, por la IZQUIERDA (con un espejo este–oeste entraría por la derecha)
  assert.deepEqual(enters(180, 90), ['west']);
  assert.deepEqual(enters(0, 90), ['east']); assert.deepEqual(enters(270, 90), ['north']);
  assert.deepEqual(enters(30, 30), ['south']); assert.deepEqual(enters(60, -30), ['west']); assert.deepEqual(enters(75, 30), ['south', 'west']);
  assert.deepEqual(enters(329, 0), ['south', 'east']);                                     // el ejemplo de la cabecera del worker
});

test('rótulos: con giro los lados se llaman por el rumbo real al que miran; sin giro, como siempre', async () => {
  const { sideLabel, varLabel, icLabel, rotationLabel } = await mod('src/utils/orientation.js');
  for (const [lang, exp] of [['es', { s0: 'Sur', s135: 'Abajo (NO)', n135: 'Arriba (SE)', e30: 'Derecha (SE)', w30: 'Izquierda (NO)', s90: 'Abajo (O)' }],
                             ['en', { s0: 'South', s135: 'Bottom (NW)', n135: 'Top (SE)', e30: 'Right (SE)', w30: 'Left (NW)', s90: 'Bottom (W)' }]]) {
    const d = (await mod(`src/i18n/${lang}.js`)).default;
    const t = (k, v) => { const s = d[k] ?? k; return v ? s.replace(/\{(\w+)\}/g, (m, n) => (v[n] ?? m)) : s; };
    assert.equal(sideLabel('south', 0, t), exp.s0); assert.equal(sideLabel('south', 135, t), exp.s135); assert.equal(sideLabel('north', 135, t), exp.n135);
    assert.equal(sideLabel('east', 30, t), exp.e30); assert.equal(sideLabel('west', 30, t), exp.w30); assert.equal(sideLabel('south', 90, t), exp.s90);
    assert.equal(varLabel('u', 0, t), d['var.u']); assert.equal(varLabel('eta', 40, t), d['var.eta']);
    assert.notEqual(varLabel('u', 40, t), d['var.u']); assert.doesNotMatch(varLabel('v', 40, t), /\{|var\./);
    assert.equal(icLabel('boundary_S', 0, t), d['ic.boundary_S']); assert.match(icLabel('boundary_S', 135, t), new RegExp(exp.s135.replace(/[()]/g, '\\$&')));
    assert.equal(icLabel('gaussian', 135, t), d['ic.gaussian']);
    assert.doesNotMatch(rotationLabel(-30, t), /\{|domain\./);
  }
});

// ------------------------------------------------------------------ persistencia
test('regresión · los ejemplos de Examples/ se cargan con rotación 0 y, reexportados, dan el MISMO fichero', async () => {
  const { importScenario, buildScenarioObject } = await mod('src/utils/scenarioFile.js');
  const { cellSizeFromBbox } = await geo();
  for (const f of EXAMPLES) {
    const raw = JSON.parse(readExample(f)), sc = importScenario(readExample(f));
    assert.equal(sc.rotation, 0); assert.equal(sc.version, 2); assert.deepEqual(sc.warnings, []);
    const cell = cellSizeFromBbox(raw.bbox, raw.grid.nx, raw.grid.ny);
    assert.ok(sc.grid.dx === cell.dx && sc.grid.dy === cell.dy, 'dx/dy siguen saliendo del bbox, bit a bit');
    const same = (a, b) => { if (a.length !== b.length) return false; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false; return true; };
    assert.ok(same(sc.bathy, Float32Array.from(raw.bathymetry)), 'batimetría idéntica a la del fichero');
    assert.deepEqual(sc.forcing, raw.forcing); assert.deepEqual(sc.bbox, raw.bbox); assert.deepEqual(sc.source, raw.source); assert.deepEqual(sc.probes, raw.probes);
    const again = buildScenarioObject({ grid: sc.grid, bbox: sc.bbox, rotation: sc.rotation, forcing: sc.forcing, bathy: sc.bathy, sim: sc.sim, probes: sc.probes, source: sc.source, name: sc.name });
    assert.equal('rotation' in again, false, 'sin giro no se escribe la clave');
    // mismo fichero salvo la fecha y el redondeo al centímetro de la batimetría (los ejemplos traen milímetros)
    const { bathymetry: b1, savedAt: s1, grid: g1, ...rest1 } = again, { bathymetry: b2, savedAt: s2, grid: g2, ...rest2 } = raw;
    assert.deepEqual(rest1, rest2); assert.ok(s1 && s2);
    assert.deepEqual(Object.keys(again), Object.keys(raw), 'mismas claves y en el mismo orden');
    assert.ok(b1.length === b2.length && b1.every((v, k) => Math.abs(v - b2[k]) <= 0.00501));
    near(g1.dx, g2.dx, 1e-9 * g2.dx); near(g1.dy, g2.dy, 1e-9 * g2.dy);
  }
});

test('escenario girado: guardar → cargar conserva el ángulo; se escribe como versión 3, que un lector de la versión 2 rechaza', async () => {
  const { exportScenario, importScenario, buildScenarioObject, parseScenarioObject, SCENARIO_VERSION } = await mod('src/utils/scenarioFile.js');
  const { gridForBathy } = await mod('src/hooks/useGrid.js');
  const bathy = Float32Array.from({ length: 30 }, (_, i) => i - 14.25);
  const base = { grid: { nx: 6, ny: 5, dx: 850, dy: 660 }, bbox: BOX, bathy, forcing: { wave_angle: 329, wind_direction: 270, bnd_south: 'forced' }, probes: [{ i: 2, j: 3 }] };
  for (const rot of [30, -30, 90, 180, 0.5]) {
    const text = await exportScenario({ ...base, rotation: rot }).text(), obj = JSON.parse(text);
    assert.equal(obj.version, 3); assert.equal(obj.rotation, rot); assert.deepEqual(obj.bbox, BOX);
    const sc = importScenario(text);
    assert.equal(sc.rotation, rot); assert.equal(sc.version, 3); assert.deepEqual(sc.bbox, BOX);
    assert.deepEqual([sc.forcing.wave_angle, sc.forcing.wind_direction], [329, 270], 'los rumbos se guardan geográficos, no en ejes de rejilla');
    assert.deepEqual(sc.probes, [{ i: 2, j: 3 }]);
    // y llega al estado de la rejilla
    assert.equal(gridForBathy(sc.bathy, 6, 5, sc.bbox, sc.grid.dx, sc.grid.dy, sc.rotation).rotation, rot);
    // Un lector «v2» (el publicado antes de la rotación) lo rechaza: su comprobación era
    // `version > 2` → error. (Comprobado además con el lector antiguo de verdad; ver informe.)
    const V2_MAX = 2;
    assert.ok(obj.version > V2_MAX, 'un fichero girado no puede llevar una versión que el lector antiguo acepte');
  }
  assert.equal(SCENARIO_VERSION, 3);
  await assert.rejects(async () => importScenario(JSON.stringify({ ...buildScenarioObject({ ...base, rotation: 30 }), version: 4 })), e => e.code === 'scenario.newer');
  // el ángulo se normaliza a (−180, 180]
  assert.equal(buildScenarioObject({ ...base, rotation: 270 }).rotation, -90); assert.equal(buildScenarioObject({ ...base, rotation: 390 }).rotation, 30);
  // rotación 0 (o 360): versión 2 y sin clave, para que las versiones ya publicadas lo sigan leyendo
  for (const rot of [0, 360, undefined, null]) { const o = buildScenarioObject({ ...base, rotation: rot }); assert.equal(o.version, 2); assert.equal('rotation' in o, false); assert.equal(parseScenarioObject(o).rotation, 0); }
  assert.throws(() => buildScenarioObject({ ...base, rotation: NaN }), e => e.code === 'scenario.save-rotation');
  assert.throws(() => buildScenarioObject({ ...base, rotation: '30' }), e => e.code === 'scenario.save-rotation');
  // sin recuadro no hay nada que girar
  const noBox = buildScenarioObject({ ...base, bbox: null, rotation: 30 });
  assert.equal(noBox.version, 2); assert.equal('rotation' in noBox, false);
  // v1/v2 se leen como rotación 0 aunque traigan una clave `rotation` ajena al formato
  const v3 = buildScenarioObject({ ...base, rotation: 30 });
  assert.equal(parseScenarioObject({ ...v3, version: 2 }).rotation, 0); assert.equal(parseScenarioObject({ ...v3, version: 1 }).rotation, 0);
  // un v3 sin ángulo válido se rechaza (no se carga sin girar); con ángulo pero sin recuadro, se avisa
  for (const bad of [undefined, null, '30', NaN, {}]) assert.throws(() => parseScenarioObject({ ...v3, rotation: bad }), e => e.code === 'scenario.bad-rotation');
  const orphan = parseScenarioObject({ ...v3, bbox: null });
  assert.equal(orphan.rotation, 0); assert.deepEqual(orphan.warnings.map(w => w.code), ['scenario.rotation-no-bbox']);
  assert.equal(parseScenarioObject({ ...v3, rotation: 0 }).rotation, 0);
});

test('.bay girado: la cabecera lleva versión 2 y el ángulo; sin giro sigue siendo versión 1 (la única que aceptan los lectores antiguos)', async () => {
  const { importBathy, exportBathy, readBathyHeader } = await mod('src/utils/bathyFile.js');
  const header = buf => JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, new DataView(buf).getUint32(0, true))));
  const bathy = Float32Array.from({ length: 20 }, (_, i) => i - 5.5), g = { nx: 5, ny: 4, dx: 1030, dy: 834 };
  const rotated = await exportBathy(bathy, { ...g, bbox: BOX, rotation: -30 }).arrayBuffer();
  assert.deepEqual([header(rotated).version, header(rotated).rotation], [2, -30]);
  const back = importBathy(rotated);
  assert.equal(back.rotation, -30); assert.deepEqual(back.bbox, BOX); assert.deepEqual([...back.data], [...bathy]);
  assert.equal(readBathyHeader(rotated).rotation, -30);
  // el lector antiguo hacía `meta.version !== 1 → error`: con 2 lo rechaza
  assert.notEqual(header(rotated).version, 1);
  for (const rot of [0, undefined, 360]) {
    const plain = await exportBathy(bathy, { ...g, bbox: BOX, rotation: rot }).arrayBuffer();
    assert.equal(header(plain).version, 1); assert.equal('rotation' in header(plain), false); assert.equal(importBathy(plain).rotation, 0);
  }
  assert.equal(header(await exportBathy(bathy, { ...g, bbox: {}, rotation: 45 }).arrayBuffer()).version, 1);   // sin recuadro no hay giro
  assert.throws(() => exportBathy(bathy, { ...g, bbox: BOX, rotation: 'x' }), e => e.code === 'bay.save-rotation');
  const mk = hdr => { const hb = new TextEncoder().encode(JSON.stringify(hdr)); const out = new Uint8Array(4 + hb.length + 80); new DataView(out.buffer).setUint32(0, hb.length, true); out.set(hb, 4); return out.buffer; };
  assert.throws(() => importBathy(mk({ version: 2, ...g, bbox: BOX })), e => e.code === 'bay.rotation');
  assert.throws(() => importBathy(mk({ version: 2, ...g, bbox: BOX, rotation: '30' })), e => e.code === 'bay.rotation');
  assert.throws(() => importBathy(mk({ version: 2, ...g, rotation: 30 })), e => e.code === 'bay.rotation');
  assert.throws(() => importBathy(mk({ version: 3, ...g, bbox: BOX, rotation: 30 })), e => e.code === 'bay.version');
  assert.equal(importBathy(mk({ version: 1, ...g, bbox: BOX, rotation: 30 })).rotation, 0);       // en la versión 1 esa clave no existe
});

test('useGrid y CSV de series: la rotación viaja con el dominio; sin recuadro es 0 y sin giro la cabecera no cambia', async () => {
  const { gridForBathy } = await mod('src/hooks/useGrid.js');
  const { seriesToCsv, cellLonLat } = await mod('src/utils/series.js');
  const d = new Float32Array(GRID.nx * GRID.ny);
  assert.equal(gridForBathy(d, GRID.nx, GRID.ny, BOX).rotation, 0);
  assert.equal(gridForBathy(d, GRID.nx, GRID.ny, BOX, undefined, undefined, 30).rotation, 30);
  assert.equal(gridForBathy(d, GRID.nx, GRID.ny, BOX, undefined, undefined, 270).rotation, -90);
  assert.equal(gridForBathy(d, GRID.nx, GRID.ny, null, 10, 10, 30).rotation, 0);
  const g0 = gridForBathy(d, GRID.nx, GRID.ny, BOX).grid, g30 = gridForBathy(d, GRID.nx, GRID.ny, BOX, undefined, undefined, 30).grid;
  assert.deepEqual(g30, g0, 'dx/dy salen del bbox: no dependen del giro');
  const msg = { dt: 1, t0: 0, n: 2, signal: Float32Array.of(0, 0.1), probes: [{ id: 'a', start: 0, eta: Float32Array.of(0, 1), u: Float32Array.of(0, 0), v: Float32Array.of(0, 0) }] };
  const probes = [{ id: 'a', name: 'S1', i: 47, j: 8 }], forcing = { wave_angle: 329 };
  const head = csv => csv.split('\n').filter(l => l.startsWith('#') && !l.startsWith('# saved'));
  const plain = head(seriesToCsv(msg, probes, { grid: g0, bbox: BOX, forcing, name: 'x' }));
  assert.deepEqual(head(seriesToCsv(msg, probes, { grid: g0, bbox: BOX, rotation: 0, forcing, name: 'x' })), plain);
  assert.ok(plain.includes('# units: t in s; eta in m (positive up); u in m/s (positive eastward); v in m/s (positive SOUTHWARD)'));
  assert.ok(!plain.some(l => /rotation/.test(l)));
  const rot = head(seriesToCsv(msg, probes, { grid: g0, bbox: BOX, rotation: 30, forcing, name: 'x' }));
  assert.ok(rot.some(l => /^# rotation \(deg, clockwise\): 30 /.test(l)));
  assert.ok(rot.some(l => /u in m\/s \(positive toward \+i, bearing 120 deg\); v in m\/s \(positive toward \+j, bearing 210 deg\)/.test(l)));
  assert.ok(!rot.some(l => /eastward|SOUTHWARD/.test(l)), 'con giro, u y v ya no son este y sur');
  assert.ok(rot.some(l => l.includes('"wave_angle":329')), 'el forzamiento se escribe con rumbos geográficos');
  const ll = cellLonLat(47, 8, g0, BOX, 30);
  assert.ok(rot.some(l => l.includes(`lon=${ll.lon.toFixed(5)} lat=${ll.lat.toFixed(5)}`)), 'la sonda lleva su posición girada');
  assert.ok(!head(seriesToCsv(msg, probes, { grid: g0, bbox: null, rotation: 30, forcing, name: 'x' })).some(l => /rotation/.test(l)));
});
