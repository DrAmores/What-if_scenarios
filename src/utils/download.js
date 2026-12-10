// Descargas: con el selector de ficheros del navegador si existe, si no como enlace.

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Devuelve true si se guardó, false si el usuario canceló.
export async function saveBlob(blob, suggestedName, description, ext, mime) {
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName, types: [{ description, accept: { [mime]: [ext] } }] });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (e) {
      if (e?.name === 'AbortError') return false;
      // cualquier otro fallo (permisos, iframe…): se cae a la descarga normal
    }
  }
  downloadBlob(blob, suggestedName);
  return true;
}

export function stamp() { return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'); }
