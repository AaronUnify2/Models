// Site-finder scoring: pure functions, no DOM (SPEC §6). The offline script
// stores raw factors per candidate; this module turns them into an expected
// yield, applies the live filters, scores with the live weights and keeps
// the best site within the suppression radius.
//
// v = assumption values (see js/config/defaults.js), s = on/off settings,
// ctx = { selectedParcel: number | null }.

export const FACTORS = [
  { key: 'catchment', weight: 'w_catchment', label: 'Catchment fit' },
  { key: 'road', weight: 'w_road', label: 'Close to road or rail' },
  { key: 'drain', weight: 'w_drain', label: 'Near a drain point' },
  { key: 'landuse', weight: 'w_landuse', label: 'Grazing land' },
  { key: 'slope', weight: 'w_slope', label: 'Gentle slope' },
  { key: 'property', weight: 'w_property', label: 'Inside selected property' },
];

const clamp01 = (x) => Math.max(0, Math.min(1, x));

// Pasture is whatever part of the catchment isn't road, gravel or rail.
export function catchmentMix(p) {
  const sealed = p.sealed_m2 || 0, gravel = p.gravel_m2 || 0, rail = p.rail_m2 || 0;
  return { pasture: Math.max(0, (p.catchment_m2 || 0) - sealed - gravel - rail), sealed, gravel, rail };
}

// Expected runoff in a median year (ML): rain × Σ(area × coefficient).
export function expectedML(p, v) {
  const m = catchmentMix(p);
  const effective = m.pasture * v.runoff_pasture + m.sealed * v.runoff_sealed + m.gravel * v.runoff_gravel + m.rail * v.runoff_rail;
  return (v.median_annual_rain_mm / 1000) * effective / 1000; // m³ → ML
}

export const fillsPerYear = (p, v) => expectedML(p, v) / v.sf_reference_pond_ML;

// Clearance radius (m) of the reference pond: half the diagonal of a
// rectangle holding the volume at the average depth, with the designer's
// length-to-width ratio. Using the half-diagonal keeps the whole footprint
// clear whichever way the pond is turned.
export function pondRadiusM(v) {
  const area = (v.sf_reference_pond_ML * 1000) / v.sf_pond_avg_depth_m;
  const aspect = v.pond_aspect || 1;
  const w = Math.sqrt(area / aspect);
  return Math.hypot(w * aspect, w) / 2;
}

// Catchment fit: full marks for 1–3 fills a year, tapering (on a log scale)
// to zero at half a fill and at six fills.
export function catchmentFit(fills) {
  if (!(fills > 0)) return 0;
  const l = Math.log(fills);
  if (fills < 1) return clamp01((l - Math.log(0.5)) / (0 - Math.log(0.5)));
  if (fills <= 3) return 1;
  return clamp01(1 - (l - Math.log(3)) / (Math.log(6) - Math.log(3)));
}

export function factorScores(p, v, ctx = {}) {
  const inDrainWindow = p.dist_drain_m != null && p.dist_drain_m >= v.sf_drain_min_m && p.dist_drain_m <= v.sf_drain_max_m;
  return {
    catchment: catchmentFit(fillsPerYear(p, v)),
    road: v.sf_max_road_dist_m > 0 ? clamp01(1 - p.dist_road_m / v.sf_max_road_dist_m) : 0,
    drain: inDrainWindow ? 1 : 0,
    landuse: p.grazing ? 1 : 0,
    slope: clamp01(1 - p.slope_pct / v.sf_max_slope_pct),
    property: ctx.selectedParcel != null && p.parcel_id === ctx.selectedParcel ? 1 : 0,
  };
}

// Weighted sum, 0–100. The property weight only counts once a property is selected.
export function scoreSite(p, v, ctx = {}) {
  const f = factorScores(p, v, ctx);
  let total = 0, weights = 0;
  const parts = {};
  for (const { key, weight } of FACTORS) {
    if (key === 'property' && ctx.selectedParcel == null) continue;
    const w = Math.max(0, v[weight] || 0);
    weights += w;
    parts[key] = w * f[key];
    total += parts[key];
  }
  const score = weights > 0 ? (100 * total) / weights : 0;
  const contributions = Object.fromEntries(Object.entries(parts).map(([k, x]) => [k, weights > 0 ? (100 * x) / weights : 0]));
  return { score, factors: f, contributions };
}

// Hard filters. Returns null if the site passes, or the reason it doesn't.
export function filterReason(p, v, s = {}, ctx = {}) {
  const wc = p.dist_watercourse_m == null ? Infinity : p.dist_watercourse_m;
  if (wc - pondRadiusM(v) < v.watercourse_buffer_m) return 'buffer';
  if (p.dist_reserve_m != null && p.dist_reserve_m - pondRadiusM(v) < v.sf_road_setback_m) return 'reserve';
  if (p.dist_road_m > v.sf_max_road_dist_m) return 'road';
  if (p.catchment_m2 > v.sf_max_catchment_ha * 1e4) return 'catchment_max';
  if (fillsPerYear(p, v) < v.sf_min_fills_per_yr) return 'catchment_min';
  if (p.slope_pct > v.sf_max_slope_pct) return 'slope';
  if (s.grazing_only && !p.grazing) return 'landuse';
  if (s.within_property && ctx.selectedParcel != null && p.parcel_id !== ctx.selectedParcel) return 'property';
  if (s.show_coarse === false && p.dem === 'coarse') return 'coarse';
  return null;
}

export const FILTER_LABELS = {
  buffer: 'inside the watercourse buffer (pond footprint included)',
  reserve: 'pond would reach into the road reserve (footprint plus setback)',
  road: 'too far from road or rail',
  catchment_max: 'catchment too big (stream-like)',
  catchment_min: 'catchment too small to fill the pond',
  slope: 'too steep',
  landuse: 'not grazing land',
  property: 'outside the selected property',
  coarse: 'coarse elevation (hidden)',
};

// Keep the best site within radius metres (sites must be sorted best first).
export function suppress(sites, radiusM, coord = (x) => x.coord) {
  if (!sites.length || radiusM <= 0) return sites.slice();
  const lat0 = coord(sites[0])[1] * (Math.PI / 180);
  const mx = 111320 * Math.cos(lat0), my = 110540;
  const grid = new Map();
  const kept = [];
  const key = (i, j) => `${i},${j}`;
  for (const site of sites) {
    const [lon, lat] = coord(site);
    const x = lon * mx, y = lat * my;
    const i = Math.floor(x / radiusM), j = Math.floor(y / radiusM);
    let clash = false;
    for (let di = -1; di <= 1 && !clash; di++) {
      for (let dj = -1; dj <= 1 && !clash; dj++) {
        for (const [ox, oy] of grid.get(key(i + di, j + dj)) || []) {
          if ((ox - x) ** 2 + (oy - y) ** 2 < radiusM * radiusM) { clash = true; break; }
        }
      }
    }
    if (clash) continue;
    kept.push(site);
    const k = key(i, j);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, y]);
  }
  return kept;
}

// The whole pipeline: filter → score → sort (score, then id) → suppress → rank.
export function runSiteFinder(features, v, s = {}, ctx = {}, radiusM = 50) {
  const excluded = {};
  const passed = [];
  for (const f of features) {
    const p = f.properties;
    const reason = filterReason(p, v, s, ctx);
    if (reason) { excluded[reason] = (excluded[reason] || 0) + 1; continue; }
    const { score, factors, contributions } = scoreSite(p, v, ctx);
    passed.push({ id: p.id, coord: f.geometry.coordinates, props: p, score, factors, contributions,
      expectedML: expectedML(p, v), fills: fillsPerYear(p, v) });
  }
  passed.sort((a, b) => b.score - a.score || a.id - b.id);
  const sites = suppress(passed, radiusM);
  sites.forEach((site, i) => { site.rank = i + 1; });
  return { sites, total: features.length, passed: passed.length, excluded };
}
