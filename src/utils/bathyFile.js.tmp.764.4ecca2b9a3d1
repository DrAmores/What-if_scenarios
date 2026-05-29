// Save/load bathymetry to/from a .bay binary file.
//
// Format:
//   [4 bytes uint32 LE] length of JSON header (H)
//   [H bytes UTF-8]     JSON: { version, nx, ny, dx, dy, bbox }
//   [nx*ny*4 bytes]     Float32Array LE — depth values (m), j=0=NORTH

const MAGIC_VERSION = 1;

// Returns a Blob ready to download.
export function exportBathy(bathy, { nx, ny, dx, dy, bbox }) {
  const header = JSON.stringify({ version: MAGIC_VERSION, nx, ny, dx, dy, bbox });
  const headerBytes = new TextEncoder().encode(header);
  const lenBuf = new ArrayBuffer(4);
  new DataView(lenBuf).setUint32(0, headerBytes.length, true); // little-endian

  const dataBuf = bathy.buffer.slice
    ? bathy.buffer.slice(bathy.byteOffset, bathy.byteOffset + bathy.byteLength)
    : new Float32Array(bathy).buffer;

  return new Blob([lenBuf, headerBytes, dataBuf], { type: 'application/octet-stream' });
}

// Parses an ArrayBuffer produced by exportBathy.
// Returns { data: Float32Array, nx, ny, dx, dy, bbox } or throws on error.
export function importBathy(buffer) {
  if (buffer.byteLength < 4) throw new Error('Archivo .bay inválido (demasiado corto).');

  const view = new DataView(buffer);
  const headerLen = view.getUint32(0, true);
  if (buffer.byteLength < 4 + headerLen) throw new Error('Archivo .bay truncado.');

  const headerStr = new TextDecoder().decode(new Uint8Array(buffer, 4, headerLen));
  let meta;
  try { meta = JSON.parse(headerStr); } catch {
    throw new Error('Cabecera .bay corrupta (JSON inválido).');
  }

  const { version, nx, ny, dx, dy, bbox } = meta;
  if (version !== MAGIC_VERSION) throw new Error(`Versión .bay no soportada: ${version}.`);
  if (!nx || !ny) throw new Error('Metadata .bay incompleta (nx/ny).');

  const expectedBytes = nx * ny * 4;
  const dataOffset = 4 + headerLen;
  if (buffer.byteLength - dataOffset < expectedBytes)
    throw new Error(`Datos .bay incompletos: se esperaban ${expectedBytes} bytes, hay ${buffer.byteLength - dataOffset}.`);

  // Float32Array requires the byte offset to be a multiple of 4. dataOffset =
  // 4 + headerLen and headerLen is rarely a multiple of 4, so we always slice
  // the data region into its own aligned ArrayBuffer before wrapping it.
  const aligned = buffer.slice(dataOffset, dataOffset + expectedBytes);
  const data = new Float32Array(aligned);
  return { data, nx, ny, dx, dy, bbox };
}
