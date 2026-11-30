// Pond geometry (SPEC §7.1). Surface area shrinks as the pond drains, which
// matters a lot for evaporation. No DOM.
//
// Designed ponds are round: a truncated cone, the most common farm-dam shape
// (round or polygonal), close enough as an approximation; a site inspection
// sets the real outline. Inputs: full surface area (m²), depth (m) and
// batter b (horizontal per vertical).
//
// Passing `aspect` (length ÷ width) gives a rectangular truncated pyramid
// instead: used only for the owner's existing gully ponds (calibration).

export function pondGeometry({ surface_m2, depth_m, batter, aspect }) {
  return aspect ? rectGeometry({ surface_m2, depth_m, batter, aspect }) : roundGeometry({ surface_m2, depth_m, batter });
}

function roundGeometry({ surface_m2, depth_m, batter }) {
  const R = Math.sqrt(surface_m2 / Math.PI);
  let depth = depth_m;
  const warnings = [];
  if (R - batter * depth <= 0) {
    depth = (R / batter) * 0.98;
    warnings.push(`The batters meet before ${depth_m} m; usable depth is about ${depth.toFixed(2)} m.`);
  }
  const Rb = R - batter * depth;
  const rAt = (h) => Rb + batter * h;
  // V(h) = ∫ π (Rb + bh)² dh
  const volAt = (h) => Math.PI * (Rb * Rb * h + Rb * batter * h * h + (batter * batter * h ** 3) / 3);
  const slant = Math.sqrt(1 + batter * batter);
  // floor plus the sloping side (a frustum's lateral area: π (r1 + r2) × slant length)
  const wettedAt = (h) => Math.PI * Rb * Rb + Math.PI * (Rb + rAt(h)) * h * slant;
  return finish({ L: 2 * R, W: 2 * R, Lb: 2 * Rb, Wb: 2 * Rb, R, Rb, shape: 'round' }, depth, warnings, volAt,
    (h) => Math.PI * rAt(h) ** 2, wettedAt);
}

function rectGeometry({ surface_m2, depth_m, batter, aspect }) {
  const W = Math.sqrt(surface_m2 / aspect);
  const L = W * aspect;
  let depth = depth_m;
  const warnings = [];
  // bottom dimensions; if the batters meet before full depth, cap the depth
  if (W - 2 * batter * depth <= 0) {
    depth = (W / (2 * batter)) * 0.98;
    warnings.push(`The batters meet before ${depth_m} m; usable depth is about ${depth.toFixed(2)} m.`);
  }
  const Lb = L - 2 * batter * depth;
  const Wb = W - 2 * batter * depth;
  const lenAt = (h) => Lb + 2 * batter * h;
  const widAt = (h) => Wb + 2 * batter * h;
  // V(h) = ∫ (Lb + 2bh)(Wb + 2bh) dh
  const volAt = (h) => Lb * Wb * h + batter * (Lb + Wb) * h * h + (4 / 3) * batter * batter * h ** 3;
  const slant = Math.sqrt(1 + batter * batter);
  const wettedAt = (h) => Lb * Wb + (Lb + lenAt(h)) * h * slant + (Wb + widAt(h)) * h * slant;
  return finish({ L, W, Lb, Wb, R: Math.hypot(L, W) / 2, shape: 'rect' }, depth, warnings, volAt, (h) => lenAt(h) * widAt(h), wettedAt);
}

// Shared: capacity, the volume → level lookup, and the functions the engine uses.
function finish(dims, depth, warnings, volAt, areaAt, wettedAt) {
  const capacity = volAt(depth);

  // lookup table volume → level for fast daily inversion
  const N = 400;
  const hs = new Float64Array(N + 1);
  const vs = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) { hs[i] = (depth * i) / N; vs[i] = volAt(hs[i]); }
  function levelAt(v) {
    if (v <= 0) return 0;
    if (v >= capacity) return depth;
    let lo = 0, hi = N;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (vs[mid] <= v) lo = mid; else hi = mid; }
    const t = (v - vs[lo]) / (vs[hi] - vs[lo]);
    return hs[lo] + t * (hs[hi] - hs[lo]);
  }
  return {
    ...dims, depth, capacity, warnings,
    volAt, levelAt,
    surfaceAt: (v) => { if (v <= 0) return 0; return areaAt(levelAt(v)); },
    wettedAt: (v) => (v <= 0 ? 0 : wettedAt(levelAt(v))),
    // earth moved ≈ the hole's volume to full depth (spoil heaped nearby)
    excavation_m3: capacity,
  };
}
