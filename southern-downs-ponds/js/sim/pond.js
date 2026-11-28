// Pond geometry: a rectangular truncated pyramid (SPEC §7.1). Surface area
// shrinks as the pond drains, which matters a lot for evaporation. No DOM.
//
// Inputs: full surface area (m²), depth (m), batter b (horizontal per
// vertical) and aspect (length ÷ width at the surface).

export function pondGeometry({ surface_m2, depth_m, batter, aspect }) {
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
    L, W, Lb, Wb, depth, capacity, warnings,
    volAt, levelAt,
    surfaceAt: (v) => { if (v <= 0) return 0; const h = levelAt(v); return lenAt(h) * widAt(h); },
    wettedAt: (v) => (v <= 0 ? 0 : wettedAt(levelAt(v))),
    // earth moved ≈ the hole's volume to full depth (spoil heaped nearby)
    excavation_m3: capacity,
  };
}
