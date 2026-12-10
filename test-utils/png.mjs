// Decodificador PNG mínimo (8 bits; tipos 0, 2, 3, 4, 6; sin entrelazado) → RGBA.
import zlib from 'node:zlib';
export function decodePng(buf) {
  const b = Buffer.from(buf);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('no es PNG');
  let p = 8, W = 0, H = 0, depth = 0, type = 0, interlace = 0, plte = null, trns = null; const idat = [];
  while (p < b.length) {
    const len = b.readUInt32BE(p), tag = b.toString('latin1', p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
    if (tag === 'IHDR') { W = d.readUInt32BE(0); H = d.readUInt32BE(4); depth = d[8]; type = d[9]; interlace = d[12]; }
    else if (tag === 'PLTE') plte = d; else if (tag === 'tRNS') trns = d; else if (tag === 'IDAT') idat.push(d); else if (tag === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8 || interlace) throw new Error(`PNG no soportado (profundidad ${depth}, entrelazado ${interlace})`);
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], stride = W * ch, raw = zlib.inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(H * stride); let prev = new Uint8Array(stride);
  for (let y = 0; y < H; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), cur = px.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0, up = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v = line[i];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const q = a + up - c, pa = Math.abs(q - a), pb = Math.abs(q - up), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[i] = v;
    }
    prev = cur;
  }
  const out = new Uint8ClampedArray(W * H * 4);
  for (let k = 0; k < W * H; k++) {
    let r, g, bl, al = 255;
    if (type === 6) { r = px[4 * k]; g = px[4 * k + 1]; bl = px[4 * k + 2]; al = px[4 * k + 3]; }
    else if (type === 2) { r = px[3 * k]; g = px[3 * k + 1]; bl = px[3 * k + 2]; }
    else if (type === 3) { const i = px[k]; r = plte[3 * i]; g = plte[3 * i + 1]; bl = plte[3 * i + 2]; al = trns && i < trns.length ? trns[i] : 255; }
    else if (type === 4) { r = g = bl = px[2 * k]; al = px[2 * k + 1]; }
    else { r = g = bl = px[k]; }
    out[4 * k] = r; out[4 * k + 1] = g; out[4 * k + 2] = bl; out[4 * k + 3] = al;
  }
  return { width: W, height: H, data: out, colorType: type };
}
