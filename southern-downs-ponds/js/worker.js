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

let climate = null;

self.onmessage = (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'climate') { climate = prepareClimate(msg.silo); self.postMessage({ type: 'ready' }); return; }
    if (msg.type === 'farm') {
      const an = { info: new Map(msg.info), order: msg.order, cycles: msg.cycles };
      const results = runFarm(climate, msg.ponds, msg.globals, msg.system, an, msg.extra || {});
      const out = [];
      const transfer = [];
      const cal = calibrationReport(msg.globals, climate);
      for (const r of results.values()) {
        // sensitivity for each pond: if it leaked like the owner's gully ponds
        const p = msg.ponds.find((x) => x.id === r.id);
        const leakyV = { ...r.v, seepage_mm_day: cal.drawdown.gullySeepage };
        const leaky = summarise(simulate(climate, leakyV, r.s, { mix: r.mix }, {}), leakyV, (dr, doy) => valuePerHaDay(leakyV, r.s.value_basis, dr, doy));
        const heat = heatMapYears(climate, r.run, r.v, p);
        const run = { ...r.run };
        delete run.climate;
        const g = run.geometry; // functions can't cross to the page: send the figures
        run.geometry = { capacity: g.capacity, L: g.L, W: g.W, depth: g.depth, warnings: g.warnings };
        for (const k of Object.keys(run)) if (ArrayBuffer.isView(run[k])) transfer.push(run[k].buffer);
        transfer.push(heat.som.buffer);
        out.push({ ...r, run, leaky, heat });
      }
      self.postMessage({ type: 'farm', seq: msg.seq, results: out, calibration: cal }, transfer);
      return;
    }
    if (msg.type === 'optimise') {
      const res = optimise(climate, msg, (progress) => self.postMessage({ type: 'progress', seq: msg.seq, progress }));
      self.postMessage({ type: 'optimise', seq: msg.seq, result: res });
    }
  } catch (err) {
    self.postMessage({ type: 'error', seq: msg.seq, message: String(err && err.stack || err) });
  }
};

export { pondValues, pondSettings };
