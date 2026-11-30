// Several ponds on one farm (SPEC §10 Stage 4): per-pond settings, catchments
// from the flow grid, the connection rule (SPEC §2), simulation order for
// ponds in series, the pond score and farm totals. Pure functions, no DOM.

import { pondGeometry } from './sim/pond.js';
import { simulate, summarise } from './sim/engine.js';
import { capitalCost, valuePerHaDay } from './sim/cost.js';

// Assumptions each pond sets for itself; everything else is shared.
export const PER_POND_KEYS = [
  'pond_size_ML', 'pond_depth_m', 'pond_batter', 'seepage_mm_day', 'stock_head', 'stock_L_per_head_day',
  'tank_kL', 'dry_patch_m2', 'transfer_flow_Lmin', 'transfer_head_m', 'transfer_eff', 'transfer_max_hours',
  'pressure_flow_Lmin', 'pressure_kPa', 'pressure_extra_head_m', 'pressure_eff', 'pressure_max_hours',
  'irrigated_area_ha', 'irrigation_efficiency', 'pv_W', 'battery_kWh', 'battery_min_soc', 'performance_ratio', 'controller_eff',
  'smart_trigger', 'smart_target', 'smart_skip_rain_mm', 'smart_skip_days', 'awc_fraction', 'pipe_pond_tank_m', 'pipe_tank_field_m',
];
export const PER_POND_SETTINGS = ['control', 'tank_overflow'];

// Surface area (m²) that gives a pond of `ML` with the given depth, batter and shape.
export function surfaceForSize(ML, depth, batter) {
  let lo = 10, hi = 200000;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    const cap = pondGeometry({ surface_m2: mid, depth_m: depth, batter }).capacity;
    if (cap < ML * 1000) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// The full assumption set for one pond.
export function pondValues(globals, pond) {
  const v = { ...globals, ...(pond.params || {}) };
  v.pond_surface_area_m2 = surfaceForSize(v.pond_size_ML, v.pond_depth_m, v.pond_batter);
  return v;
}
export const pondSettings = (system, pond) => ({ ...system, ...(pond.system || {}) });
export const pondGeometryFor = (v) => pondGeometry({ surface_m2: v.pond_surface_area_m2, depth_m: v.pond_depth_m, batter: v.pond_batter });

// Footprint: the round pond's full water line (lon/lat ring, 48 points).
export function footprintRing(pond, geometry) {
  const kx = 111320 * Math.cos((pond.lat * Math.PI) / 180), ky = 110540;
  const r = geometry.R ?? Math.hypot(geometry.L, geometry.W) / 2;
  const ring = [];
  for (let k = 0; k <= 48; k++) {
    const t = (2 * Math.PI * k) / 48;
    ring.push([pond.lng + (r * Math.cos(t)) / kx, pond.lat + (r * Math.sin(t)) / ky]);
  }
  return ring;
}

/**
 * Catchments and connections for every pond, using the flow grid.
 * Returns per pond: { cells, footprint, mix, area_m2, upstream: [ids], overflow: [cells], grid }
 * and an order (upstream first) plus any cycles (overlapping footprints).
 *
 * `grid` is one flow grid, or a function giving each pond's grid (the 2 m
 * Cunningham grid, or a window of regional 10 m tiles). Ponds on different
 * grids are analysed separately: they are too far apart to be connected.
 */
export function analyseFarm(ponds, globals, grid) {
  if (typeof grid !== 'function') return analyseGroup(ponds, globals, grid);
  const groups = new Map();
  for (const p of ponds) {
    const g = grid(p);
    if (!g) continue;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(p);
  }
  const info = new Map(), order = [], cycles = [];
  for (const [g, ps] of groups) {
    const a = analyseGroup(ps, globals, g);
    for (const [id, x] of a.info) info.set(id, x);
    order.push(...a.order.filter((id) => !a.cycles.includes(id)));
    cycles.push(...a.cycles);
  }
  return { info, order: [...order, ...cycles], cycles };
}

function analyseGroup(ponds, globals, grid) {
  const info = new Map();
  const owner = new Map(); // footprint cell → pond id
  for (const p of ponds) {
    const v = pondValues(globals, p);
    const ring = footprintRing(p, pondGeometryFor(v));
    const cells = grid.cellsInRing(ring);
    if (!cells.length) { const c = grid.cellOf(p.lng, p.lat); if (c >= 0) cells.push(c); }
    for (const c of cells) owner.set(c, p.id);
    info.set(p.id, { footprint: cells, ring, grid });
  }
  for (const p of ponds) {
    const me = info.get(p.id);
    const blocked = new Map([...owner].filter(([, id]) => id !== p.id));
    const c = grid.catchment(me.footprint, blocked);
    me.mix = { ...c.mix };
    me.area_m2 = c.area_m2;
    me.cells = c.cells;
    me.upstream = c.upstream;
    // overflow path: from the footprint cell with the most catchment above it, downslope 3 km
    const centre = grid.cellOf(p.lng, p.lat);
    me.overflow = grid.downstream(centre >= 0 ? centre : me.footprint[0], 3000);
    me.overflowInto = [...new Set(me.overflow.map((cell) => owner.get(cell)).filter((id) => id && id !== p.id))];
    // the paddock (or dry patch) draining into another pond
    const pc = p.irr ? grid.cellOf(p.irr[0], p.irr[1]) : -1;
    me.paddockInto = pc >= 0
      ? [...new Set(grid.downstream(pc, 1500).map((cell) => owner.get(cell)).filter((id) => id && id !== p.id))] : [];
  }
  // order: upstream ponds first (Kahn); anything left over is a cycle
  const order = [], indeg = new Map(ponds.map((p) => [p.id, info.get(p.id).upstream.length]));
  const queue = ponds.filter((p) => indeg.get(p.id) === 0).map((p) => p.id);
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const p of ponds) if (info.get(p.id).upstream.includes(id)) { indeg.set(p.id, indeg.get(p.id) - 1); if (indeg.get(p.id) === 0) queue.push(p.id); }
  }
  const cycles = ponds.map((p) => p.id).filter((id) => !order.includes(id));
  return { info, order: [...order, ...cycles], cycles };
}

// Rules each pond must respect (SPEC §2). Severity: 'danger' breaks a rule.
export function pondRules(pond, v, run, an, ponds, extraWarnings = []) {
  const name = (id) => ponds.find((p) => p.id === id)?.name ?? id;
  const me = an.info.get(pond.id);
  const rules = [];
  const ml = run.geometry.capacity / 1000;
  rules.push({ key: 'capacity', ok: ml <= v.max_pond_capacity_ML, severity: 'danger',
    text: ml <= v.max_pond_capacity_ML ? `${ml.toFixed(1)} ML, within the ${v.max_pond_capacity_ML} ML limit` : `${ml.toFixed(1)} ML is over the ${v.max_pond_capacity_ML} ML limit` });
  const series = [...me.upstream, ...me.overflowInto];
  rules.push({ key: 'connected', ok: series.length === 0 && !an.cycles.includes(pond.id), severity: 'danger',
    text: series.length ? `Connected in series with ${[...new Set(series)].map(name).join(', ')} (overflow flows from one into the other)`
      : an.cycles.includes(pond.id) ? 'Overlaps another pond' : 'Not connected to any other pond' });
  if (me.paddockInto.length) {
    rules.push({ key: 'paddock', ok: false, severity: 'warn', text: `Its paddock drains towards ${me.paddockInto.map(name).join(', ')}` });
  }
  for (const w of extraWarnings) rules.push(w);
  return rules;
}

// Pond score (owner-confirmed, Nov 2026): 50% Water (survival reliability),
// 30% Pasture (extra green days, organic matter gained), 20% Money (value
// against yearly cost). A broken rule caps it at 40.
export function pondScore(sum, cost, v, rules) {
  const water = Math.max(0, Math.min(1, sum.reliabilityPct / 100));
  const somGain = (sum.somEndI ?? v.som_start_pct) - (sum.somStart ?? v.som_start_pct);
  const pasture = 0.75 * Math.min(1, sum.extraGreenPerYr / v.score_green_days_full) + 0.25 * Math.max(0, Math.min(1, somGain / v.score_som_gain_full));
  const yearlyCost = cost.total / v.asset_life_yrs + cost.maintenancePerYr;
  const bcr = yearlyCost > 0 ? sum.valuePerYr / yearlyCost : 0;
  const money = Math.max(0, Math.min(1, bcr));
  const wsum = v.score_w_water + v.score_w_pasture + v.score_w_money || 1;
  let score = (100 * (v.score_w_water * water + v.score_w_pasture * pasture + v.score_w_money * money)) / wsum;
  const broken = rules.some((r) => !r.ok && r.severity === 'danger');
  if (broken) score = Math.min(score, 40);
  return { score, broken, parts: { water, pasture, money }, bcr, yearlyCost, somGain };
}

export function verdict(s) {
  if (s.broken) return 'Breaks a water rule: fix the red items first.';
  if (s.score >= 80) return 'A strong design: keeps the paddock alive almost every year.';
  if (s.score >= 60) return 'Good, with a few dry years it can\'t carry.';
  if (s.score >= 40) return 'Helps in most years, but the grass dies back in droughts.';
  return 'Struggles: too little water for this paddock, or too costly for what it grows.';
}

/**
 * Simulate every pond (upstream first, spill passed downstream) and score
 * them. `extra` = { [pondId]: [warnings] } from geometry checks done elsewhere.
 */
// climate: one prepared climate, or a function giving each pond's climate
// (the nearest climate point). All climates must share start date and length.
export function runFarm(climateIn, ponds, globals, system, an, extra = {}, opts = {}) {
  const results = new Map();
  for (const id of an.order) {
    const p = ponds.find((x) => x.id === id);
    const climate = typeof climateIn === 'function' ? climateIn(p) : climateIn;
    const v = pondValues(globals, p);
    const s = pondSettings(system, p);
    const me = an.info.get(id);
    let inflowExtra = null;
    for (const up of me.upstream) {
      const r = results.get(up);
      if (!r) continue;
      inflowExtra = inflowExtra || new Float32Array(climate.n);
      for (let i = 0; i < climate.n; i++) inflowExtra[i] += r.run.spill[i];
    }
    const run = simulate(climate, v, s, { mix: me.mix }, { inflowExtra });
    const value = (dr, doy) => valuePerHaDay(v, s.value_basis, dr, doy);
    const sum = summarise(run, v, value);
    const cost = capitalCost(v, run.geometry);
    const rules = pondRules(p, v, run, an, ponds, extra[id] || []);
    const score = pondScore(sum, cost, v, rules);
    results.set(id, { id, v, s, run, sum, cost, rules, score, mix: me.mix, area_m2: me.area_m2 });
    if (opts.light) { delete results.get(id).run; }
  }
  return results;
}

export function farmTotals(results) {
  const rs = [...results.values()];
  const t = { ponds: rs.length, ML: 0, haGreen: 0, extraGreenHaDays: 0, capital: 0, valuePerYr: 0, upkeep: 0 };
  for (const r of rs) {
    t.ML += r.run.geometry.capacity / 1000;
    if (r.sum.meetsTarget) t.haGreen += r.v.irrigated_area_ha;
    t.extraGreenHaDays += r.sum.extraGreenPerYr * r.v.irrigated_area_ha;
    t.capital += r.cost.total;
    t.valuePerYr += r.sum.valuePerYr;
    t.upkeep += r.cost.maintenancePerYr;
  }
  t.score = rs.length ? rs.reduce((a, r) => a + r.score.score * r.v.irrigated_area_ha, 0) / Math.max(1e-9, rs.reduce((a, r) => a + r.v.irrigated_area_ha, 0)) : 0;
  return t;
}
