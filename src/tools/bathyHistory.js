// Historial de edición de la batimetría (deshacer / rehacer), sin DOM ni React.
//
// No guarda el array entero por gesto. Mantiene UNA copia «sombra» del estado confirmado;
// al cerrar un gesto compara el array vivo con la sombra BIT A BIT (vista Uint32: distingue
// NaN y −0), halla el rectángulo mínimo que cambió y guarda solo ese rectángulo. Cada paso
// tiene un único búfer que se INTERCAMBIA con el array al deshacer y al rehacer (antes ↔
// después), así que la memoria es la mitad que guardando las dos versiones.
//
// Sirve para cualquier herramienta (no tienen que declarar qué han tocado) y la sombra da
// además rollback(): cancelar un gesto a medias (pellizco, pointercancel, Escape).
//
//   const h = new BathyHistory();
//   h.attach(bathy)             // al instalar un array nuevo: vacía el historial
//   …la herramienta escribe en bathy…
//   h.commit(bathy, 'dig')      // → paso | null si no cambió nada
//   h.undo(bathy) / h.redo(bathy) / h.goTo(bathy, n)
//   h.before                    // sombra: valores de antes del gesto en curso (solo lectura)

const bitsOf = a => new Uint32Array(a.buffer, a.byteOffset, a.length);

export class BathyHistory {
  constructor({ maxSteps = 100, minSteps = 50, maxBytes = 256 * 1024 * 1024 } = {}) {
    this.maxSteps = maxSteps; this.minSteps = minSteps; this.maxBytes = maxBytes;
    this.target = null; this.shadow = null; this.nx = 0;
    this.entries = []; this.pos = 0; this.seq = 0; this.dropped = 0;
  }

  // Asocia el historial a un array (y a su anchura). Si es otro array, empieza de cero.
  attach(bathy, nx) {
    if (this.target === bathy && this.nx === nx) return false;
    this.target = bathy; this.nx = nx; this.shadow = bathy.slice();
    this.entries = []; this.pos = 0; this.dropped = 0;
    return true;
  }

  get before() { return this.shadow; }
  get canUndo() { return this.pos > 0; }
  get canRedo() { return this.pos < this.entries.length; }
  get bytes() { let b = 0; for (const e of this.entries) b += e.buf.byteLength; return b; }

  // ¿Hay cambios sin confirmar en el array?
  isDirty(bathy) {
    const a = bitsOf(bathy), b = bitsOf(this.shadow);
    for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return true;
    return false;
  }

  // Cierra un gesto: guarda el rectángulo cambiado. Devuelve el paso o null si no hay cambio.
  commit(bathy, label = '', meta = null) {
    const nx = this.nx, a = bitsOf(bathy), b = bitsOf(this.shadow);
    let i0 = nx, i1 = -1, j0 = -1, j1 = -1, cells = 0;
    for (let k = 0; k < a.length; k++) {
      if (a[k] === b[k]) continue;
      const i = k % nx, j = (k - i) / nx;
      if (j0 < 0) j0 = j;
      j1 = j; if (i < i0) i0 = i; if (i > i1) i1 = i;
      cells++;
    }
    if (!cells) return null;
    const w = i1 - i0 + 1, h = j1 - j0 + 1;
    const buf = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      const off = (j + j0) * nx + i0;
      buf.set(this.shadow.subarray(off, off + w), j * w);        // lo de ANTES
      this.shadow.set(bathy.subarray(off, off + w), off);        // la sombra pasa a lo de ahora
    }
    this.entries.length = this.pos;                               // se pierde lo rehacible
    const entry = { id: ++this.seq, label, meta, i0, j0, w, h, cells, buf };
    this.entries.push(entry);
    this.pos = this.entries.length;
    this.#trim();
    return entry;
  }

  // Descarta lo escrito desde el último commit (gesto cancelado).
  rollback(bathy) { bathy.set(this.shadow); }

  #swap(bathy, e) {
    const nx = this.nx, tmp = new Float32Array(e.w);
    for (let j = 0; j < e.h; j++) {
      const off = (j + e.j0) * nx + e.i0;
      tmp.set(bathy.subarray(off, off + e.w));
      const row = e.buf.subarray(j * e.w, (j + 1) * e.w);
      bathy.set(row, off); this.shadow.set(row, off);
      row.set(tmp);
    }
  }

  undo(bathy) {
    if (this.pos <= 0) return null;
    const e = this.entries[--this.pos];
    this.#swap(bathy, e);
    return e;
  }

  redo(bathy) {
    if (this.pos >= this.entries.length) return null;
    const e = this.entries[this.pos++];
    this.#swap(bathy, e);
    return e;
  }

  // Lleva el array al estado en que hay `n` pasos aplicados.
  goTo(bathy, n) {
    const to = Math.max(0, Math.min(this.entries.length, n));
    let moved = 0;
    while (this.pos > to) { this.undo(bathy); moved++; }
    while (this.pos < to) { this.redo(bathy); moved++; }
    return moved;
  }

  // Lista para la interfaz: [{ id, label, meta, cells }], y cuántos están aplicados.
  list() { return { steps: this.entries.map(e => ({ id: e.id, label: e.label, meta: e.meta, cells: e.cells })), pos: this.pos, dropped: this.dropped }; }

  #trim() {
    let bytes = this.bytes;
    while (this.entries.length > this.maxSteps || (bytes > this.maxBytes && this.entries.length > this.minSteps)) {
      bytes -= this.entries.shift().buf.byteLength;
      this.pos--; this.dropped++;
    }
  }
}
