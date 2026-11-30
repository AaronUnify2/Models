// Web Worker: runs the farm simulation off the main thread so the page stays
// smooth (SPEC §5A.8). Receives plain data, returns plain data.

import { prepareClimate } from './sim/climate.js';
import { runFarm } from './farm.js';
import { simulate, summarise } from './sim/engine.js';
import { valuePerHaDay } from './sim/cost.js';
import { calibrationReport } from './sim/calibration.js';
import { pondValues, pondSettings } from './farm.js';
import { heatMapYears } from './heatmap.js';
import { optimise } from './optimiser.js';
import { buildRegion, damOfSites, pondsNeeded, regionResult, spells, waterCheck, whatItTakes } from './region.js';
import { dateOf } from './sim/climate.js';

let climate = null; // Cunningham: the base climate (timeline dates, calibration)
const climates = new Map(); // other climate points (town key → prepared climate), trimmed to the base length

// Same start date and length as the base climate, so ponds and the timeline line up.
function trimTo(c, n) {
  if (c.n <= n) return c;
  const out = { ...c, n };
  for (const [k, v] of Object.entries(c)) if (ArrayBuffer.isView(v) && v.length > n) out[k] = v.subarray(0, n);
  return out;
}
const climateFor = (p) => (p && p.climate && climates.get(p.climate)) || climate;
let region = null; // the regional model: built once per set of assumptions, reused as the pond count changes

self.onmessage = (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'climate') { climate = prepareClimate(msg.silo); self.postMessage({ type: 'ready' }); return; }
    if (msg.type === 'climates') {
      for (const [key, silo] of Object.entries(msg.silos)) {
        const c = prepareClimate(silo);
        if (c.start !== climate.start) throw new Error(`climate ${key} starts ${c.start}, not ${climate.start}`);
        climates.set(key, trimTo(c, climate.n));
      }
      self.postMessage({ type: 'climates-ready', seq: msg.seq });
      return;
    }
    if (msg.type === 'farm') {
      const an = { info: new Map(msg.info), order: msg.order, cycles: msg.cycles };
      const results = runFarm(climateFor, msg.ponds, msg.globals, msg.system, an, msg.extra || {});
      const out = [];
      const transfer = [];
      const cal = calibrationReport(msg.globals, climate);
      for (const r of results.values()) {
        // sensitivity for each pond: if it leaked like the owner's gully ponds
        const p = msg.ponds.find((x) => x.id === r.id);
        const leakyV = { ...r.v, seepage_mm_day: cal.drawdown.gullySeepage };
        const leaky = summarise(simulate(climateFor(p), leakyV, r.s, { mix: r.mix }, {}), leakyV, (dr, doy) => valuePerHaDay(leakyV, r.s.value_basis, dr, doy));
        const heat = heatMapYears(climateFor(p), r.run, r.v, p);
        const run = { ...r.run };
        delete run.climate;
        const g = run.geometry; // functions can't cross to the page: send the figures
        run.geometry = { capacity: g.capacity, L: g.L, W: g.W, R: g.R, shape: g.shape, depth: g.depth, warnings: g.warnings };
        for (const k of Object.keys(run)) if (ArrayBuffer.isView(run[k])) transfer.push(run[k].buffer);
        transfer.push(heat.som.buffer);
        out.push({ ...r, run, leaky, heat, climate: p.climate || 'cunningham' });
      }
      self.postMessage({ type: 'farm', seq: msg.seq, results: out, calibration: cal }, transfer);
      return;
    }
    if (msg.type === 'region-init') {
      region = { data: msg.data, climates: msg.silos.map(prepareClimate), dams: msg.dams, stats: msg.stats, key: null, ctx: null };
      region.damIndex = damOfSites(msg.data, msg.dams);
      self.postMessage({ type: 'region-ready', seq: msg.seq });
      return;
    }
    if (msg.type === 'region') {
      const key = JSON.stringify([msg.values, msg.system]);
      let rebuilt = false;
      if (key !== region.key) {
        region.ctx = buildRegion(region.climates, region.data, msg.values, msg.system);
        region.key = key;
        rebuilt = true;
      }
      const ctx = region.ctx;
      const destock = msg.system.region_destock === 'on';
      const strip = (r) => { const { counts, ...rest } = r; return rest; };
      const result = strip(regionResult(ctx, msg.N, { destock }));
      const other = regionResult(ctx, msg.N, { destock: !destock });
      const targets = [0.25, 0.5, 0.75, 1];
      const g = region.stats.runoff_gauges;
      const area = region.stats.council.area_km2;
      const runoff = g ? [area * g.avg_median_mm, area * g.avg_mean_mm] : [null, null];
      const sp = spells(ctx.drought);
      const label = (i) => dateOf(ctx.climate, i);
      self.postMessage({
        type: 'region', seq: msg.seq, result,
        other: { droughtShare: other.droughtShare, worstShare: other.worst?.share ?? 0, hayAvoidedT: other.hayAvoidedT },
        needed: pondsNeeded(ctx, targets, { destock }),
        takes: whatItTakes(ctx, targets, { destock }),
        water: { low: waterCheck(ctx, msg.N, region.damIndex, region.dams, runoff[1]), high: waterCheck(ctx, msg.N, region.damIndex, region.dams, runoff[0]) },
        worst: sp.length ? { start: label(sp[0][0]), end: label(sp[0][1]), days: sp[0][1] - sp[0][0] + 1 } : null,
        droughtDays: ctx.drought.reduce((a, b) => a + b, 0), days: ctx.n,
        groups: ctx.groups.length, siteRank: rebuilt ? Int32Array.from(ctx.siteRank) : null,
      });
      return;
    }
    if (msg.type === 'optimise') {
      const res = optimise(climateFor({ climate: msg.climateKey }), msg, (progress) => self.postMessage({ type: 'progress', seq: msg.seq, progress }));
      self.postMessage({ type: 'optimise', seq: msg.seq, result: res });
    }
  } catch (err) {
    self.postMessage({ type: 'error', seq: msg.seq, message: String(err && err.stack || err) });
  }
};

export { pondValues, pondSettings };
