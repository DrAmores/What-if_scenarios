// Save/load bathymetry to/from a .bay binary file.
//
// Format:
//   [4 bytes uint32 LE] length of JSON header (H)
//   [H bytes UTF-8]     JSON: { version, nx, ny, dx, dy, bbox[, rotation] }
//   [nx*ny*4 bytes]     Float32Array LE — depth values (m), j=0=NORTH
//
// dx/dy are stored unrounded. On import, if the header has a valid bbox the
// cell size is recomputed from it (older files stored whole metres).
//
// Versions: 1 = unrotated domain; 2 = version 1 + `rotation` (degrees clockwise,
// see geo.js; bbox is the unrotated frame). Readers before rotation existed
// accept ONLY version 1 (strict equality), so a rotated bathymetry is written as
// version 2 — they refuse it instead of loading it unrotated — and an unrotated
// one is still written as version 1, which they keep reading.
import { cellSizeFromBbox, gridIssue, normalizeBbox, normalizeRotation, GRID_LIMITS } from './geo.js';
import { DataError } from './messages.js';

const VERSION_UNROTATED = 1, VERSION_ROTATED = 2;
const MAX_ABS_DEPTH = 12000;

// Returns a Blob ready to download.
export function exportBathy(bathy, { nx, ny, dx, dy, bbox, rotation }) {
  const gp = gridIssue({ nx, ny, dx, dy });
  if (gp) throw new DataError('bay.save-grid', `Cannot save the bathymetry: ${gp.message}`, { why: gp });
  if (!bathy || bathy.length !== nx * ny)
    throw new DataError('bay.save-length', `Cannot save the bathymetry: it has ${bathy?.length ?? 0} values and the grid ${nx * ny} cells.`, { have: bathy?.length ?? 0, need: nx * ny });
  const box = normalizeBbox(bbox);
  if (rotation !== undefined && rotation !== null && !(typeof rotation === 'number' && Number.isFinite(rotation)))
    throw new DataError('bay.save-rotation', `Cannot save the bathymetry: the rotation is not a number (${String(rotation)}).`, { value: String(rotation) });
  const rot = box ? normalizeRotation(rotation ?? 0) : 0;
  const header = JSON.stringify(rot
    ? { version: VERSION_ROTATED, nx, ny, dx, dy, bbox: box, rotation: rot }
    : { version: VERSION_UNROTATED, nx, ny, dx, dy, bbox: box });
  const headerBytes = new TextEncoder().encode(header);
  const lenBuf = new ArrayBuffer(4);
  new DataView(lenBuf).setUint32(0, headerBytes.length, true); // little-endian

  const f32 = bathy instanceof Float32Array ? bathy : Float32Array.from(bathy);
  const dataBuf = f32.buffer.slice(f32.byteOffset, f32.byteOffset + f32.byteLength);

  return new Blob([lenBuf, headerBytes, dataBuf], { type: 'application/octet-stream' });
}

// Read only the header of a .bay file (for a preview). Throws on error.
export function readBathyHeader(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 4) throw new DataError('bay.too-short', 'Invalid .bay file (too short).');
  const view = new DataView(buffer);
  const headerLen = view.getUint32(0, true);
  if (headerLen > 65536 || buffer.byteLength < 4 + headerLen)
    throw new DataError('bay.truncated', 'This is not a .bay file, or it is truncated.');

  const headerStr = new TextDecoder().decode(new Uint8Array(buffer, 4, headerLen));
  let meta;
  try { meta = JSON.parse(headerStr); } catch {
    throw new DataError('bay.header-json', 'Corrupt .bay header (invalid JSON).');
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta))
    throw new DataError('bay.header', 'Corrupt .bay header.');
  if (meta.version !== VERSION_UNROTATED && meta.version !== VERSION_ROTATED)
    throw new DataError('bay.version', `Unsupported .bay version: ${JSON.stringify(meta.version)}.`, { found: JSON.stringify(meta.version) ?? String(meta.version) });

  const { nx, ny } = meta;
  const L = GRID_LIMITS;
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < L.minCells || ny < L.minCells)
    throw new DataError('bay.grid-size', `Invalid grid size in the .bay file: nx=${JSON.stringify(nx)}, ny=${JSON.stringify(ny)}.`, { nx: JSON.stringify(nx) ?? String(nx), ny: JSON.stringify(ny) ?? String(ny) });
  if (nx > L.maxCellsPerSide || ny > L.maxCellsPerSide || nx * ny > L.maxCells)
    throw new DataError('bay.grid-too-large', `Grid too large in the .bay file: ${nx}×${ny} cells.`, { nx, ny });

  const bbox = normalizeBbox(meta.bbox);
  let { dx, dy } = meta;
  if (bbox) ({ dx, dy } = cellSizeFromBbox(bbox, nx, ny));
  const gp = gridIssue({ nx, ny, dx, dy });
  if (gp) throw new DataError('bay.invalid', `Invalid .bay file: ${gp.message}`, { why: gp });
  let rotation = 0;
  if (meta.version === VERSION_ROTATED) {
    if (typeof meta.rotation !== 'number' || !Number.isFinite(meta.rotation) || !bbox)
      throw new DataError('bay.rotation', `Invalid rotation in the .bay file (${JSON.stringify(meta.rotation) ?? String(meta.rotation)}${bbox ? '' : ', and no geographic box'}).`,
        { value: JSON.stringify(meta.rotation) ?? String(meta.rotation) });
    rotation = normalizeRotation(meta.rotation);
  }
  return { nx, ny, dx, dy, bbox, rotation, dataOffset: 4 + headerLen };
}

// Parses an ArrayBuffer produced by exportBathy.
// Returns { data: Float32Array, nx, ny, dx, dy, bbox, rotation } or throws on error.
export function importBathy(buffer) {
  const { nx, ny, dx, dy, bbox, rotation, dataOffset } = readBathyHeader(buffer);

  const expectedBytes = nx * ny * 4;
  if (buffer.byteLength - dataOffset < expectedBytes)
    throw new DataError('bay.incomplete', `Incomplete .bay data: expected ${expectedBytes} bytes, found ${buffer.byteLength - dataOffset}.`, { need: expectedBytes, have: buffer.byteLength - dataOffset });

  // Float32Array requires the byte offset to be a multiple of 4. dataOffset =
  // 4 + headerLen and headerLen is rarely a multiple of 4, so we always slice
  // the data region into its own aligned ArrayBuffer before wrapping it.
  const aligned = buffer.slice(dataOffset, dataOffset + expectedBytes);
  const data = new Float32Array(aligned);
  for (let k = 0; k < data.length; k++) {
    if (!Number.isFinite(data[k]) || Math.abs(data[k]) > MAX_ABS_DEPTH)
      throw new DataError('bay.bad-depth', `The .bay file has an invalid depth at cell ${k} (row ${Math.floor(k / nx)}, column ${k % nx}).`, { k, row: Math.floor(k / nx), col: k % nx });
  }
  return { data, nx, ny, dx, dy, bbox, rotation };
}
