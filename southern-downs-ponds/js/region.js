// The regional view (SPEC Stage 5): scale single-pond results up to the
// whole Southern Downs and ask what they mean for the herd, hay and money.
// Pure functions, no DOM; runs in the Web Worker.
//
//   1. Group the region-wide sites by climate point, catchment yield and how
//      much road they drain, and run one representative pond per group
//      through the daily engine (the default kit at each).
//   2. Rank groups by the feed a pond adds on drought days; the pond-count
//      slider takes the best sites first.
//   3. Day by day over the record: herd demand, extra feed from N ponds
//      (only the extra over the unwatered paddock), the drought gap, hay
//      avoided, any surplus to sell, and capital and upkeep.

import { simulate, summarise } from './sim/engine.js';
import { capitalCost, growthKgDM, valuePerHaDay } from './sim/cost.js';
import { STATE, cropFactor } from './sim/soil.js';
import { pondGeometryFor, pondValues } from './farm.js';

const SURFACE_KEYS = ['sealed_m2', 'gravel_m2', 'rail_m2'];

// ---------------------------------------------------------------- 1. groups
// rows: data.rows from sites.json; fields: data.fields.
export function siteGroups(data, bins = 8) {
  const ix = Object.fromEntries(data.fields.map((f, i) => [f, i]));
  const byClimate = new Map();
  data.rows.forEach((r, i) => {
    const k = r[ix.climate];
    if (!byClimate.has(k)) byClimate.set(k, []);
    byClimate.get(k).push(i);
  });
  const groups = [];
  const groupOf = new Int32Array(data.rows.length).fill(-1);
  for (const [climate, idx] of [...byClimate.entries()].sort((a, b) => a[0] - b[0])) {
    idx.sort((a, b) => data.rows[a][ix.expected_ML] - data.rows[b][ix.expected_ML]);
    const nb = Math.min(bins, idx.length);
    for (let b = 0; b < nb; b++) {
      const part = idx.slice(Math.floor((b * idx.length) / nb), Math.floor(((b + 1) * idx.length) / nb));
      if (!part.length) continue;
      // within a yield band, split sites that drain mostly road from mostly pasture
      const share = (i) => SURFACE_KEYS.reduce((a, k) => a + data.rows[i][ix[k]], 0) / Math.max(1, data.rows[i][ix.catchment_m2]);
      const shares = part.map(share).sort((a, b) => a - b);
      const cut = shares[Math.floor(shares.length / 2)];
      const halves = part.length >= 4 ? [part.filter((i) => share(i) <= cut), part.filter((i) => share(i) > cut)] : [part];
      for (const sites of halves) {
        if (!sites.length) continue;
        const med = (k) => {
          const v = sites.map((i) => data.rows[i][ix[k]]).sort((a, b) => a - b);
          return v[Math.floor(v.length / 2)];
        };
        const catchment = med('catchment_m2');
        const mean = (k) => sites.reduce((a, i) => a + data.rows[i][ix[k]] / Math.max(1, data.rows[i][ix.catchment_m2]), 0) / sites.length;
        const sealed = catchment * mean('sealed_m2'), gravel = catchment * mean('gravel_m2'), rail = catchment * mean('rail_m2');
        const g = groups.length;
        for (const i of sites) groupOf[i] = g;
        groups.push({
          id: g, climate, sites, count: sites.length,
          mix: { pasture: Math.max(0, catchment - sealed - gravel - rail), sealed, gravel, rail },
          catchment_m2: catchment, expected_ML: med('expected_ML'),
        });
      }
    }
  }
  return { groups, groupOf };
}

// ---------------------------------------------------------------- 2. one pond per group
// Extra feed (kg DM) a pond adds each day: its paddock is green and the
// unwatered paddock isn't, times that season's growth and grazing utilisation.
export function extraFeedKg(run, climate, v) {
  const n = run.stateI.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const g = (run.stateI[i] === STATE.GREEN ? 1 : 0) - (run.stateB[i] === STATE.GREEN ? 1 : 0);
    if (g > 0) out[i] = v.irrigated_area_ha * growthKgDM(climate.doy[i], v) * v.grazing_utilisation;
  }
  return out;
}

export function runGroups(climates, groups, v, s) {
  return groups.map((g) => {
    const climate = climates[g.climate];
    const run = simulate(climate, v, s, { mix: g.mix });
    const sum = summarise(run, v, (dr, doy) => valuePerHaDay(v, s.value_basis, dr, doy));
    return {
      id: g.id, climate: g.climate, extraKg: extraFeedKg(run, climate, v), drought: run.drought,
      irrigationMm: run.irrigationMm, capturedMLPerYr: sum.capturedMLPerYr, appliedMLPerYr: sum.appliedMLPerYr,
      reliabilityPct: sum.reliabilityPct,
    };
  });
}

// ---------------------------------------------------------------- 3. the region, day by day
// A day counts as a regional drought when at least half the climate points are in a dry spell.
export function regionalDrought(runs, nClimates, n) {
  const byClimate = new Array(nClimates).fill(null);
  for (const r of runs) if (!byClimate[r.climate]) byClimate[r.climate] = r.drought;
  const present = byClimate.filter(Boolean);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let k = 0;
    for (const d of present) k += d[i];
    out[i] = present.length && k / present.length >= 0.5 ? 1 : 0;
  }
  return out;
}

// Drought spells as [start, end] day indices (inclusive), longest first.
export function spells(flags) {
  const out = [];
  let s = -1;
  for (let i = 0; i <= flags.length; i++) {
    const on = i < flags.length && flags[i];
    if (on && s < 0) s = i;
    if (!on && s >= 0) { out.push([s, i - 1]); s = -1; }
  }
  return out.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
}

// Herd size each day: steady, or destocked through droughts and rebuilt after.
export function herdSeries(drought, v, destock) {
  const n = drought.length;
  const out = new Float32Array(n).fill(v.region_herd_head);
  if (!destock) return out;
  const low = 1 - v.region_destock_frac;
  const down = Math.max(1, v.region_destock_months * 30.4), up = Math.max(1, v.region_restock_months * 30.4);
  let level = 1, run = 0;
  for (let i = 0; i < n; i++) {
    if (drought[i]) { run++; level = Math.max(low, level - (1 - low) / down); }
    else { run = 0; level = Math.min(1, level + (1 - low) / up); }
    out[i] = v.region_herd_head * level;
  }
  return out;
}

// Order groups best first by the feed one pond adds on regional drought days;
// then the order sites are taken in (best group first, then site score).
export function rankGroups(runs, groups, drought) {
  const worth = runs.map((r) => {
    let k = 0;
    for (let i = 0; i < drought.length; i++) if (drought[i]) k += r.extraKg[i];
    return k;
  });
  const order = groups.map((g) => g.id).sort((a, b) => worth[b] - worth[a] || a - b);
  return { order, worth };
}

export function siteOrder(groups, order, scoreOf) {
  const out = [];
  for (const g of order) out.push(...[...groups[g].sites].sort((a, b) => scoreOf(b) - scoreOf(a)));
  return out;
}

// How many ponds of each group the first N sites take.
export function countsFor(N, groups, order) {
  const counts = new Float64Array(groups.length);
  let left = Math.max(0, Math.round(N));
  for (const g of order) {
    const k = Math.min(left, groups[g].count);
    counts[g] = k;
    left -= k;
    if (!left) break;
  }
  return counts;
}

export function capitalPerPond(v) {
  return capitalCost(v, pondGeometryFor(v)).total;
}

// The regional result for N ponds.
export function regionResult(ctx, N, opts = {}) {
  const { climate, groups, runs, order, drought, v } = ctx;
  const destock = !!opts.destock;
  const n = drought.length;
  const counts = countsFor(N, groups, order);
  const feed = new Float64Array(n);
  for (const r of runs) {
    const k = counts[r.id];
    if (!k) continue;
    for (let i = 0; i < n; i++) feed[i] += k * r.extraKg[i];
  }
  const herd = herdSeries(drought, v, destock);
  const kgToHayT = (kg) => kg / v.hay_dm_fraction / (1 - v.hay_wastage) / 1000;
  const years = new Map();
  let hayAvoidedT = 0, hayAvoidedValue = 0, exportsValue = 0, droughtDays = 0;
  for (let i = 0; i < n; i++) {
    const y = climate.year[i];
    if (!years.has(y)) years.set(y, { year: y, days: 0, droughtDays: 0, demandKg: 0, gapKg: 0, avoidedKg: 0, hayT: 0, hayCost: 0, hayCostWith: 0, avoided$: 0, exports$: 0 });
    const yr = years.get(y);
    yr.days++;
    const demand = herd[i] * v.intake_kg_day;
    yr.demandKg += demand;
    if (!drought[i]) continue;
    droughtDays++;
    yr.droughtDays++;
    const gap = demand; // dormant pasture grows next to nothing: the whole ration is bought in
    const avoided = Math.min(feed[i], gap);
    const surplus = Math.max(0, feed[i] - gap);
    yr.gapKg += gap;
    yr.avoidedKg += avoided;
    const price = v.hay_price_drought;
    yr.hayCost += kgToHayT(gap) * price;
    yr.hayCostWith += kgToHayT(gap - avoided) * price;
    yr.avoided$ += kgToHayT(avoided) * price;
    yr.exports$ += (surplus / v.hay_dm_fraction / 1000) * price * v.export_net_fraction;
    hayAvoidedT += kgToHayT(avoided);
    hayAvoidedValue += kgToHayT(avoided) * price;
    exportsValue += (surplus / v.hay_dm_fraction / 1000) * price * v.export_net_fraction;
  }
  // capital at the start and again each asset life; upkeep every year
  const cap = capitalPerPond(v) * Math.round(N);
  const upkeep = cap * (v.maintenance_pct / 100);
  let net = 0;
  const yearly = [...years.values()].map((yr, k) => {
    const capital = k % Math.max(1, Math.round(v.asset_life_yrs)) === 0 ? cap : 0;
    const flow = yr.avoided$ + yr.exports$ - capital - upkeep * (yr.days / 365);
    net += flow;
    return { ...yr, capital, upkeep: upkeep * (yr.days / 365), net, flow };
  });

  // the worst drought on record: the longest regional dry spell
  const sp = spells(drought);
  let worst = null;
  if (sp.length) {
    const [a, b] = sp[0];
    let f = 0, d = 0, minShare = Infinity;
    for (let i = a; i <= b; i++) {
      const dem = herd[i] * v.intake_kg_day;
      f += Math.min(feed[i], dem);
      d += dem;
      minShare = Math.min(minShare, Math.min(1, feed[i] / dem));
    }
    worst = { start: a, end: b, days: b - a + 1, share: d ? f / d : 0, minShare: Number.isFinite(minShare) ? minShare : 0, demandKg: d, feedKg: f };
  }
  let dDem = 0, dAv = 0;
  for (const yr of yearly) { dDem += yr.gapKg; dAv += yr.avoidedKg; }
  return {
    droughtShare: dDem ? dAv / dDem : 0,
    N: Math.round(N), counts, capital: cap, upkeepPerYr: upkeep, hayAvoidedT, hayAvoidedValue, exportsValue, droughtDays,
    yearly, worst, net,
    costPerHeadCarried: worst && worst.share > 0 ? cap / (worst.share * v.region_herd_head) : null,
    capturedMLPerYr: runs.reduce((a, r) => a + counts[r.id] * r.capturedMLPerYr, 0),
    storageML: Math.round(N) * pondGeometryFor(v).capacity / 1000,
  };
}

// Ponds needed to carry a share of the herd through the worst drought (best sites first).
export function pondsNeeded(ctx, targets, opts = {}) {
  const { groups, runs, order, drought, v } = ctx;
  const sp = spells(drought);
  if (!sp.length) return targets.map((t) => ({ target: t, ponds: null }));
  const [a, b] = sp[0];
  const herd = herdSeries(drought, v, !!opts.destock);
  let demand = 0;
  for (let i = a; i <= b; i++) demand += herd[i] * v.intake_kg_day;
  // per-pond feed over the spell, by group (capped per day later: ignore the cap here, it only binds near 100%)
  const per = new Map(runs.map((r) => {
    let k = 0;
    for (let i = a; i <= b; i++) k += r.extraKg[i];
    return [r.id, k];
  }));
  const total = groups.reduce((s, g) => s + g.count, 0);
  return targets.map((t) => {
    let need = t * demand, ponds = 0;
    for (const g of order) {
      const p = per.get(g);
      if (p <= 0) continue;
      const k = Math.min(groups[g].count, Math.ceil(need / p));
      ponds += k;
      need -= k * p;
      if (need <= 0) break;
    }
    return { target: t, ponds: need <= 0 ? ponds : null, available: total };
  });
}

// What would it take: to carry a share of the herd through the worst drought,
// how many hectares must stay green, and how much stored water that needs at
// the start of the drought, against the water the region's sites could catch.
export function whatItTakes(ctx, targets, opts = {}) {
  const { runs, drought, v, climates } = ctx;
  const sp = spells(drought);
  if (!sp.length) return null;
  const [a, b] = sp[0];
  const herd = herdSeries(drought, v, !!opts.destock);
  let demand = 0, fullPerHa = 0;
  for (let i = a; i <= b; i++) {
    demand += herd[i] * v.intake_kg_day;
    fullPerHa += growthKgDM(ctx.climate.doy[i], v) * v.grazing_utilisation; // green right through the spell
  }
  // water to keep a hectare green through the spell: pasture water use less rain,
  // averaged over the climate points, allowing for sprinkler losses (1 mm on 1 ha = 0.01 ML)
  let mm = 0;
  for (const c of climates) {
    let k = 0;
    for (let i = a; i <= b; i++) k += Math.max(0, c.pan[i] * cropFactor(c.doy[i], v) - c.rain[i]);
    mm += k / climates.length;
  }
  const mlPerHa = mm / 100 / v.irrigation_efficiency;
  // what the ponds actually grew over the spell
  let pondFeed = 0;
  for (const r of runs) for (let i = a; i <= b; i++) pondFeed += ctx.groups[r.id].count * r.extraKg[i];
  return {
    spellStart: a, spellDays: b - a + 1, demandKg: demand, fullPerHa, waterMm: mm, mlPerHa, pondFeedAllSitesKg: pondFeed,
    allSitesStorageML: ctx.groups.reduce((t, g) => t + g.count, 0) * pondGeometryFor(v).capacity / 1000,
    allSitesCaptureMLPerYr: runs.reduce((t, r) => t + ctx.groups[r.id].count * r.capturedMLPerYr, 0),
    rows: targets.map((t) => {
      const ha = fullPerHa > 0 ? (t * demand) / fullPerHa : null;
      return { target: t, ha, storedML: ha == null ? null : ha * mlPerHa };
    }),
  };
}

// Which dam catchment (if any) each site sits in. polygons: dams.geojson features.
export function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function pointInPolygon(x, y, geom) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  return polys.some((rings) => pointInRing(x, y, rings[0]) && !rings.slice(1).some((h) => pointInRing(x, y, h)));
}
export function damOfSites(data, dams) {
  const ix = Object.fromEntries(data.fields.map((f, i) => [f, i]));
  return data.rows.map((r) => {
    const k = dams.findIndex((d) => pointInPolygon(r[ix.lon], r[ix.lat], d.geometry));
    return k;
  });
}

// Water taken from downstream by the first N sites: per dam and region-wide.
export function waterCheck(ctx, N, damIndex, dams, regionRunoffML) {
  const { groupOf, siteRank, runs } = ctx;
  const capturedBySite = (i) => runs[groupOf[i]]?.capturedMLPerYr ?? 0;
  const perDam = dams.map(() => 0);
  let total = 0;
  for (let k = 0; k < Math.min(N, siteRank.length); k++) {
    const i = siteRank[k];
    const ml = capturedBySite(i);
    total += ml;
    if (damIndex[i] >= 0) perDam[damIndex[i]] += ml;
  }
  return {
    totalML: total, regionRunoffML, regionPct: regionRunoffML ? (100 * total) / regionRunoffML : null,
    dams: dams.map((d, k) => ({
      name: d.properties.name, capturedML: perDam[k], inflowLow: d.properties.inflow_ML_median, inflowHigh: d.properties.inflow_ML_mean,
      pctHigh: d.properties.inflow_ML_median ? (100 * perDam[k]) / d.properties.inflow_ML_median : null,
      pctLow: d.properties.inflow_ML_mean ? (100 * perDam[k]) / d.properties.inflow_ML_mean : null,
      estimated: !!d.properties.estimated,
    })),
  };
}

// Everything the panel needs, built once per set of assumptions.
export function buildRegion(climates, data, values, s) {
  const v = pondValues(values, { params: {} }); // the default kit at every site
  const { groups, groupOf } = siteGroups(data);
  const runs = runGroups(climates, groups, v, s);
  const n = Math.min(...climates.map((c) => c.n));
  const drought = regionalDrought(runs, climates.length, n);
  const { order, worth } = rankGroups(runs, groups, drought);
  const ix = Object.fromEntries(data.fields.map((f, i) => [f, i]));
  const siteRank = siteOrder(groups, order, (i) => data.rows[i][ix.score]);
  return { climate: climates[0], climates, groups, groupOf, runs, drought, order, worth, siteRank, v, n };
}
