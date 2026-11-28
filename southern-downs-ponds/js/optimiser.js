// Design optimiser (SPEC §8). Pure functions, no DOM; runs in the worker.
//   area:     the largest irrigated area this pond and kit keep alive with zero
//             drought-kill days across the record (bisection)
//   cheapest: the cheapest pond size, tank, battery and solar that keep a
//             given area alive, with every design tried kept for the chart;
//             if one pond can't, add the next-best unconnected candidate ponds
//             nearby, each with its own system and share of the area

import { simulate, summarise } from './sim/engine.js';
import { capitalCost, valuePerHaDay } from './sim/cost.js';
import { pondValues, pondSettings } from './farm.js';

export const KIT = {
  pond_size_ML: [0.5, 1, 1.5, 2, 3, 4, 5],
  pv_W: [500, 1000, 2000],
  tank_kL: [10, 27, 45, 90],
  battery_kWh: [0, 5, 10],
};

function evaluate(climate, globals, system, pond, mix, params) {
  const p = { ...pond, params: { ...(pond.params || {}), ...params } };
  const v = pondValues(globals, p);
  const s = pondSettings(system, p);
  const run = simulate(climate, v, s, { mix });
  const sum = summarise(run, v, (dr, doy) => valuePerHaDay(v, s.value_basis, dr, doy));
  const cost = capitalCost(v, run.geometry);
  return { params, reliability: sum.reliabilityPct, meets: sum.meetsTarget, failedYears: sum.failedYears, cost: cost.total, sum };
}

// Largest area (ha) with zero drought-kill days, to ±1%.
export function maxArea(climate, globals, system, pond, mix, progress = () => {}) {
  const at = (ha) => evaluate(climate, globals, system, pond, mix, { irrigated_area_ha: ha });
  let lo = 0.02;
  const first = at(lo);
  if (!first.meets) return { area: 0, bestReliability: first.reliability, failedYears: first.failedYears, sims: 1 };
  let hi = 0.25, sims = 1;
  while (hi < 20 && at(hi).meets) { lo = hi; hi *= 2; sims++; progress(Math.min(0.4, sims / 20)); }
  sims++;
  for (let k = 0; k < 12 && (hi - lo) / hi > 0.01; k++) {
    const mid = (lo + hi) / 2;
    if (at(mid).meets) lo = mid; else hi = mid;
    sims++;
    progress(0.4 + 0.6 * (k / 12));
  }
  return { area: lo, sims };
}

// Cheapest kit for one pond to keep `area` alive. Reliability isn't always
// monotonic in tank size (a bigger tank can spend drought water keeping grass
// greener), so every combination in KIT is tried: 252 runs, a few seconds.
export function cheapestKit(climate, globals, system, pond, mix, area, progress = () => {}) {
  const points = [];
  let best = null, bestFail = null;
  const total = KIT.pond_size_ML.length * KIT.pv_W.length * KIT.tank_kL.length * KIT.battery_kWh.length;
  let done = 0;
  for (const size of KIT.pond_size_ML) for (const pv of KIT.pv_W) for (const tank of KIT.tank_kL) for (const bat of KIT.battery_kWh) {
    const e = evaluate(climate, globals, system, pond, mix, { irrigated_area_ha: area, pond_size_ML: size, pv_W: pv, tank_kL: tank, battery_kWh: bat });
    delete e.sum;
    points.push(e);
    if (e.meets && (!best || e.cost < best.cost)) best = e;
    if (!bestFail || e.reliability > bestFail.reliability || (e.reliability === bestFail.reliability && e.cost < bestFail.cost)) bestFail = e;
    if (++done % 12 === 0) progress(done / total);
  }
  return { best, bestFail, points };
}

/**
 * msg: { mode: 'area' | 'cheapest', pond, mix, globals, system, area,
 *        extraSites: [{ id, lng, lat, mix, label }] (unconnected, nearby, best first) }
 */
export function optimise(climate, msg, progress = () => {}) {
  const { globals, system, pond, mix } = msg;
  if (msg.mode === 'area') return { mode: 'area', ...maxArea(climate, globals, system, pond, mix, progress) };

  const area = msg.area;
  const single = cheapestKit(climate, globals, system, pond, mix, area, (f) => progress(0.5 * f));
  if (single.best || !msg.extraSites?.length) {
    return { mode: 'cheapest', area, best: single.best, bestFail: single.bestFail, points: single.points, plan: single.best ? [{ site: 'this', area, kit: single.best }] : null };
  }
  // One pond can't do it: share the area across this pond and nearby unconnected sites,
  // in proportion to the most each can keep alive with the biggest kit.
  const bigKit = { pond_size_ML: 5, pv_W: 2000, tank_kL: 90, battery_kWh: 10 };
  const sites = [{ id: 'this', mix, pond }, ...msg.extraSites.slice(0, 4).map((s) => ({ id: s.id, mix: s.mix, label: s.label, pond: { ...pond, id: s.id, lng: s.lng, lat: s.lat } }))];
  const caps = [];
  let total = 0;
  for (let k = 0; k < sites.length && total < area; k++) {
    const g = { ...globals, ...bigKit };
    const m = maxArea(climate, g, system, sites[k].pond, sites[k].mix);
    caps.push({ ...sites[k], max: m.area });
    total += m.area;
    progress(0.5 + 0.25 * ((k + 1) / sites.length));
  }
  if (total < area) {
    return { mode: 'cheapest', area, best: null, bestFail: single.bestFail, points: single.points, plan: null,
      reachable: total, note: `Even ${caps.length} ponds with the biggest kit keep only ${total.toFixed(2)} ha alive.` };
  }
  const plan = [];
  for (const [k, s] of caps.entries()) {
    if (s.max <= 0) continue;
    const share = (area * s.max) / total;
    const r = cheapestKit(climate, globals, system, s.pond, s.mix, share);
    plan.push({ site: s.id, label: s.label, lng: s.pond.lng, lat: s.pond.lat, mix: s.mix, area: share, kit: r.best || r.bestFail });
    progress(0.75 + 0.25 * ((k + 1) / caps.length));
  }
  return { mode: 'cheapest', area, best: null, bestFail: single.bestFail, points: single.points, plan, multi: true };
}
