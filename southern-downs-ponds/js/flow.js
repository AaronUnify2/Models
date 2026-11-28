// Flow directions in the browser (SPEC §2, §7.1). The flow grid is one byte
// per 2 m cell (data/flowgrid.png): low 4 bits = D8 direction (1–8 = N, NE,
// E, SE, S, SW, W, NW; 0 = none), high bits = surface (0 pasture, 1 sealed,
// 2 gravel, 3 rail). Pure functions, no DOM (except loadFlowGrid).

const OFFS = [null, [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1]]; // [dRow, dCol]
const SURFACES = ['pasture', 'sealed', 'gravel', 'rail'];

const poly = (terms, coef, a, b) => {
  let z = 0;
  for (let k = 0; k < terms.length; k++) z += coef[k] * a ** terms[k][0] * b ** terms[k][1];
  return z;
};

export function createFlowGrid(bytes, meta) {
  const W = meta.width, H = meta.height;
  const cellM2 = meta.res_m * meta.res_m;
  const idx = (r, c) => r * W + c;

  function cellOf(lng, lat) {
    const u = (lng - meta.lon0) * 100, v = (lat - meta.lat0) * 100;
    const c = Math.floor(poly(meta.terms, meta.col, u, v));
    const r = Math.floor(poly(meta.terms, meta.row, u, v));
    return r >= 0 && r < H && c >= 0 && c < W ? idx(r, c) : -1;
  }
  // lon/lat at a fractional grid position (col, row measured in cells)
  function lngLatAt(col, row) {
    const pu = (col / W) * 2 - 1, pv = (row / H) * 2 - 1;
    return [poly(meta.terms, meta.lon, pu, pv), poly(meta.terms, meta.lat, pu, pv)];
  }
  const lngLatOf = (cell) => lngLatAt((cell % W) + 0.5, Math.floor(cell / W) + 0.5);
  const dirOf = (cell) => bytes[cell] & 15;
  const surfaceOf = (cell) => (bytes[cell] >> 4) & 3;
  function downOf(cell) {
    const d = dirOf(cell);
    if (!d) return -1;
    const r = Math.floor(cell / W) + OFFS[d][0], c = (cell % W) + OFFS[d][1];
    return r >= 0 && r < H && c >= 0 && c < W ? idx(r, c) : -1;
  }

  // Cells inside a lon/lat polygon ring (a pond footprint).
  function cellsInRing(ring) {
    const pts = ring.map(([x, y]) => {
      const u = (x - meta.lon0) * 100, v = (y - meta.lat0) * 100;
      return [poly(meta.terms, meta.col, u, v), poly(meta.terms, meta.row, u, v)];
    });
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const c0 = Math.max(0, Math.floor(Math.min(...xs))), c1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
    const r0 = Math.max(0, Math.floor(Math.min(...ys))), r1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
    const out = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const x = c + 0.5, y = r + 0.5;
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i], [xj, yj] = pts[j];
          if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) out.push(idx(r, c));
      }
    }
    return out;
  }

  /**
   * Everything draining into the source cells, traced upslope. Cells in
   * `blocked` (a Map cell → owner id, e.g. other ponds' footprints) are not
   * crossed: their own catchment belongs to them. Returns the cells, the
   * surface mix (m²) and which blocked owners were reached (upstream ponds).
   */
  function catchment(sources, blocked = new Map()) {
    const seen = new Uint8Array(W * H);
    const stack = [];
    const upstreamOwners = new Set();
    for (const s of sources) if (s >= 0 && !seen[s]) { seen[s] = 1; stack.push(s); }
    const cells = [];
    const counts = [0, 0, 0, 0];
    while (stack.length) {
      const cell = stack.pop();
      cells.push(cell);
      counts[surfaceOf(cell)]++;
      const r = Math.floor(cell / W), c = cell % W;
      for (let d = 1; d <= 8; d++) {
        const nr = r - OFFS[d][0], nc = c - OFFS[d][1]; // the neighbour that would flow into us in direction d
        if (nr < 0 || nr >= H || nc < 0 || nc >= W) continue;
        const n = idx(nr, nc);
        if (seen[n] || dirOf(n) !== d) continue;
        seen[n] = 1;
        if (blocked.has(n)) { upstreamOwners.add(blocked.get(n)); continue; }
        stack.push(n);
      }
    }
    const mix = Object.fromEntries(SURFACES.map((k, i) => [k, counts[i] * cellM2]));
    return { cells, area_m2: cells.length * cellM2, mix, upstream: [...upstreamOwners] };
  }

  // Follow the flow downslope from a cell for up to maxM metres.
  function downstream(start, maxM = 3000) {
    const path = [start];
    const seen = new Set([start]);
    let cell = start, dist = 0;
    while (dist < maxM) {
      const next = downOf(cell);
      if (next < 0 || seen.has(next)) break;
      dist += meta.res_m * (dirOf(cell) % 2 === 0 ? Math.SQRT2 : 1);
      seen.add(next);
      path.push(next);
      cell = next;
    }
    return path;
  }

  return { W, H, cellM2, cellOf, lngLatOf, lngLatAt, cellsInRing, catchment, downstream, dirOf, surfaceOf };
}

// Browser: decode data/flowgrid.png to bytes (the red channel of a grey PNG).
export async function loadFlowGrid(url, meta) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const rgba = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  const bytes = new Uint8Array(bmp.width * bmp.height);
  for (let i = 0; i < bytes.length; i++) bytes[i] = rgba[i * 4];
  return createFlowGrid(bytes, meta);
}
