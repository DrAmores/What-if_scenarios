// Synthetic topobathymetry presets.
// Returns { data: Float32Array(nx*ny), meta: object|null }
// Convention: negative = below sea level (water), positive = above (land).

export const PRESETS = [
  { id: 'harbor_shelf', label: 'Puerto + Plataforma',    desc: 'Puerto rectangular sobre plataforma (meteotsunami)' },
  { id: 'bay',          label: 'Bahía',                  desc: 'Bahía semicircular con canal de navegación' },
  { id: 'island',       label: 'Isla',                   desc: 'Isla circular con plataforma somera' },
  { id: 'harbor',       label: 'Puerto',                 desc: 'Puerto rectangular con bocana estrecha' },
  { id: 'river',        label: 'Estuario / Río',         desc: 'Canal fluvial que desemboca en la costa' },
  { id: 'shelf',        label: 'Plataforma',             desc: 'Plataforma continental con talud y cuenca' },
  { id: 'flat',         label: 'Dominio plano',          desc: 'Lámina de agua uniforme para empezar desde cero' },
];

function idx(nx, i, j) { return j * nx + i; }

// options is an optional object.
//   'harbor':        { harborWidthFrac, harborLengthFrac }
//   'harbor_shelf':  { harborWidthCells, harborLengthCells,
//                      shelfDepth, harborDepth, wallThicknessCells }
export function generatePreset(id, nx, ny, options = {}) {
  const data = new Float32Array(nx * ny);
  const cx = nx / 2, cy = ny / 2;
  let meta = null;

  switch (id) {
    case 'bay': {
      const rx = nx * 0.38, ry = ny * 0.32;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const r = Math.sqrt(((i - cx) / rx) ** 2 + ((j - cy) / ry) ** 2);
        let d = r > 1 ? 2 + (r - 1) * 8 : -(1 - r) * 15 - 1;
        // navigation channel from south
        const chW = nx * 0.06;
        if (Math.abs(i - cx) < chW && j > cy) {
          const b = Math.max(0, 1 - Math.abs(i - cx) / chW);
          d = Math.min(d, -18 * b + d * (1 - b));
        }
        data[idx(nx, i, j)] = d;
      }
      break;
    }
    case 'island': {
      const islandR = Math.min(nx, ny) * 0.18;
      const shelfR  = Math.min(nx, ny) * 0.38;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const r = Math.sqrt((i - cx) ** 2 + (j - cy) ** 2);
        let d;
        if (r < islandR)      d = 10 * (1 - r / islandR);          // island hill
        else if (r < shelfR)  d = -8 * ((r - islandR) / (shelfR - islandR)); // shallow shelf
        else                  d = -8 - (r - shelfR) * 0.3;          // deep ocean
        data[idx(nx, i, j)] = d;
      }
      break;
    }
    case 'harbor': {
      const wFrac = Math.max(0.10, Math.min(0.90, options.harborWidthFrac  ?? 0.50));
      const lFrac = Math.max(0.10, Math.min(0.80, options.harborLengthFrac ?? 0.45));
      data.fill(5); // all land
      const bx0 = Math.floor(cx - nx * wFrac / 2);
      const bx1 = Math.floor(cx + nx * wFrac / 2);
      const by0 = Math.floor(ny * 0.15);
      const by1 = Math.floor(ny * 0.15 + ny * lFrac);
      // Basin
      for (let j = by0; j < by1; j++) for (let i = bx0; i < bx1; i++) {
        const distEdge = Math.min(i - bx0, bx1 - i, j - by0, by1 - j);
        data[idx(nx, i, j)] = -5 - distEdge * 0.05;
      }
      // Entrance channel (at far end of basin, toward domain boundary)
      const entW  = Math.max(2, Math.floor(nx * 0.08));
      const entX0 = Math.floor(cx - entW / 2);
      const entX1 = entX0 + entW;
      for (let j = by1; j < ny; j++) for (let i = entX0; i < entX1; i++) {
        data[idx(nx, i, j)] = -6;
      }
      break;
    }
    case 'river': {
      // Land everywhere, sinuous river channel entering from north and widening to estuary at south
      data.fill(8);
      for (let j = 0; j < ny; j++) {
        const t = j / ny;
        // Meander: channel centre oscillates in x
        const chCx = cx + nx * 0.12 * Math.sin(t * Math.PI * 2.5);
        // Width grows toward the mouth (south)
        const chW = nx * (0.04 + t * 0.14);
        const depth = -(3 + t * 8); // deeper toward the sea
        for (let i = 0; i < nx; i++) {
          const dist = Math.abs(i - chCx);
          if (dist < chW) {
            const b = 1 - dist / chW;
            data[idx(nx, i, j)] = Math.min(data[idx(nx, i, j)], depth * b);
          }
        }
      }
      break;
    }
    case 'harbor_shelf': {
      // Coastal harbor: land fills the northern part of the domain (the coast),
      // sea fills the southern part. The harbor is a rectangular basin carved
      // INTO the coast from the south. It is pinned as far north as the wall
      // thickness allows, so the coast above the harbor is just one wall cell
      // thick (= "tierra ≈ longitud del puerto").
      //
      // The lateral walls of the harbor are formed implicitly by the coastal
      // land on either side of the harbor's column range — no need to draw
      // them explicitly.
      const h_shelf  = options.shelfDepth  ?? 20;
      const h_harbor = options.harborDepth ?? 5;
      const wallT    = Math.max(1, Math.min(5, Math.round(options.wallThicknessCells ?? 1)));

      // Interior dimensions (water cells inside the harbor)
      const wCells = Math.max(1, Math.round(options.harborWidthCells  ?? Math.floor(nx * 0.10)));
      const lCells = Math.max(1, Math.round(options.harborLengthCells ?? Math.floor(ny * 0.10)));
      // Clamp so the harbor + walls fit: 2 wall cells + 1 sea margin on each side
      // for the width; at least 1 sea row south of the mouth for the length.
      const wCellsClamped = Math.min(wCells, nx - 2 * wallT - 2);
      const lCellsClamped = Math.min(lCells, ny - wallT - 1);

      // Layout (top → bottom):
      //   rows [0, wallT)               → back wall (land)
      //   rows [wallT, wallT+lCells)    → harbor interior (water), with land on E/W
      //   rows [wallT+lCells, ny)       → open sea (shelf)
      const by0 = wallT;                          // first row of harbor interior (closed end / antinode)
      const by1 = wallT + lCellsClamped;          // mouth row (= shelfJ0)
      const shelfJ0 = by1;
      const bx0 = Math.floor(cx - wCellsClamped / 2);
      const bx1 = bx0 + wCellsClamped;

      // Step 1: land everywhere by default (5 m above MSL = coast)
      data.fill(5);

      // Step 2: open sea (shelf) in the southern rows, with 1-cell land margins
      // at i=0 and i=nx-1 so the east/west boundaries act as closed walls.
      for (let j = shelfJ0; j < ny; j++)
        for (let i = 1; i < nx - 1; i++)
          data[idx(nx, i, j)] = -h_shelf;

      // Step 3: harbor interior carved into the coast
      for (let j = by0; j < by1; j++)
        for (let i = bx0; i < bx1; i++)
          data[idx(nx, i, j)] = -h_harbor;

      meta = {
        kind: 'harbor_shelf',
        h_shelf, h_harbor,
        L_port_cells: by1 - by0,    // harbor length in cells (mouth → back wall)
        W_port_cells: bx1 - bx0,    // harbor width  in cells
        shelfJ0,                    // mouth row
        harborBackJ: by0,           // antinode row (closed end of harbor)
        harborX0: bx0, harborX1: bx1,
        wallThicknessCells: wallT,
      };
      break;
    }

    case 'shelf': {
      // West → east: deep ocean, shelf break, shelf, coast, land
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const t = i / nx;
        let d;
        if (t < 0.35)       d = -2000 + t * 100;                     // deep basin
        else if (t < 0.50)  d = -1000 * (1 - (t - 0.35) / 0.15);    // continental slope
        else if (t < 0.75)  d = -80 * (1 - (t - 0.50) / 0.25);      // shelf
        else if (t < 0.80)  d = 0;                                    // shoreline
        else                d = (t - 0.80) * 200;                     // land
        // Add gentle along-shore variability
        d += Math.sin(j / ny * Math.PI * 4) * 15;
        data[idx(nx, i, j)] = d;
      }
      break;
    }
    case 'flat':
    default: {
      data.fill(-20);
      break;
    }
  }

  return { data, meta };
}
