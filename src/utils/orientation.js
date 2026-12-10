// Nombres de lados y direcciones en un dominio que puede estar girado (utils/geo.js).
//
// Las claves `bnd_south|north|west|east`, `ic_type: boundary_S…` y las componentes u, v son
// de la REJILLA (abajo/arriba/izquierda/derecha; u hacia +i, v hacia +j). Con giro 0
// coinciden con los puntos cardinales y la interfaz los llama así, como siempre. Con giro
// ≠ 0 llamar «Sur» a un lado que mira al sureste sería falso: se nombra el lado de la
// rejilla y, entre paréntesis, el rumbo real al que mira — «Abajo (SE)».
import { COMPASS, compassIndex } from './format.js';
import { sideBearing } from './geo.js';

const dirOf = (deg, t) => t(`dir.${COMPASS[compassIndex(deg)]}`);

// Rótulo de un lado: 'north' | 'south' | 'west' | 'east'.
export function sideLabel(side, rotation, t) {
  if (!rotation) return t(`side.${side}`);
  return t('side.rotated', { side: t(`side.grid.${side}`), d: dirOf(sideBearing(side, rotation), t) });
}

// Rótulo de una variable del mapa; solo u y v dependen de la orientación.
export function varLabel(id, rotation, t) {
  if (rotation && id === 'u') return t('var.u.rot', { d: dirOf(sideBearing('east', rotation), t) });
  if (rotation && id === 'v') return t('var.v.rot', { d: dirOf(sideBearing('south', rotation), t) });
  return t(`var.${id}`);
}

// Rótulo de una condición inicial; las de tipo «pulso desde un lado» nombran el lado.
const IC_SIDE = { boundary_S: 'south', boundary_N: 'north', boundary_W: 'west', boundary_E: 'east' };
export function icLabel(ic, rotation, t) {
  if (rotation && IC_SIDE[ic]) return t('ic.boundary.rot', { side: sideLabel(IC_SIDE[ic], rotation, t) });
  return t(`ic.${ic}`);
}

// «30° (arriba → NE)»: el giro y hacia dónde apunta el «arriba» de la rejilla.
export function rotationLabel(rotation, t, fmt = String) {
  return t('domain.rotationValue', { deg: String(fmt(rotation)).replace(/^-/, '−'), d: dirOf(sideBearing('north', rotation), t) });
}
