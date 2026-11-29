// Soil organic matter heat map (SPEC §7.5): each irrigated paddock and a
// ring around it divided into 10 m cells. Every cell runs its own soil
// bucket and organic-matter feedback on the pond's daily irrigation, with
// more water near sprinkler heads and only a little overspray in the ring.
// Only year-end values are kept. Pure functions, no DOM.

import { pastureRunoffMm } from './sim/runoff.js';
import { STATE, cropFactor, feedbackDay, infiltrationFactor, makeFeedback, pastureState, pawFromFeedback, soilStep } from './sim/soil.js';

const CELL_M = 10;
const RING_M = 20;

// Share of the paddock's average irrigation reaching a cell: sprinkler
// overlap varies ±15% across the head layout; the ring gets a little
// overspray near the edge only.
export function waterFactor(dx, dy, radius, spacing) {
  const d = Math.hypot(dx, dy);
  if (d <= radius) return 1 + 0.15 * Math.cos((2 * Math.PI * dx) / spacing) * Math.cos((2 * Math.PI * dy) / spacing);
  if (d <= radius + 5) return 0.15;
  return 0;
}

export function heatMapYears(climate, run, v, pond) {
  const radius = Math.sqrt((v.irrigated_area_ha * 1e4) / Math.PI);
  const half = radius + RING_M;
  const n = Math.max(2, Math.ceil((2 * half) / CELL_M));
  const cells = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const dx = (c + 0.5) * CELL_M - n * CELL_M / 2, dy = n * CELL_M / 2 - (r + 0.5) * CELL_M;
      if (Math.hypot(dx, dy) <= half) cells.push({ r, c, f: waterFactor(dx, dy, radius, v.sprinkler_spacing_m), inside: Math.hypot(dx, dy) <= radius });
    }
  }
  const years = [];
  for (let i = 0; i < climate.n; i++) if (i === climate.n - 1 || climate.year[i + 1] !== climate.year[i]) years.push(i);
  const som = new Float32Array(years.length * n * n).fill(NaN);
  const inside = new Uint8Array(n * n); // 1 = inside the watered paddock
  for (const cell of cells) if (cell.inside) inside[cell.r * n + cell.c] = 1;
  const feedbackOn = (pond?.system?.soil_feedback ?? 'on') !== 'off';
  for (const cell of cells) {
    const fb = makeFeedback(v, feedbackOn);
    let paw = pawFromFeedback(fb, v), theta = 0.5 * paw, dryRun = 0, frosts = 0, yi = 0;
    const ring = new Uint8Array(7);
    for (let i = 0; i < climate.n; i++) {
      const fr = climate.tmin[i] < v.frost_temp_c ? 1 : 0;
      frosts += fr - ring[i % 7]; ring[i % 7] = fr;
      const doy = climate.doy[i], rain = climate.rain[i];
      const q = pastureRunoffMm(rain, theta / paw, v, doy, infiltrationFactor(fb, v));
      const res = soilStep(theta, paw, rain - q + run.irrigationMm[i] * cell.f, climate.pan[i] * cropFactor(doy, v), v.et_stress_point);
      theta = res.theta;
      const frac = theta / paw;
      dryRun = frac < v.dormant_threshold ? dryRun + 1 : 0;
      const state = pastureState(frac, dryRun, frosts, v);
      if (feedbackDay(fb, state, doy, v)) paw = pawFromFeedback(fb, v);
      if (i === years[yi]) { som[yi * n * n + cell.r * n + cell.c] = fb.som; yi++; }
    }
  }
  const baseSom = Float32Array.from(years, (i) => run.somB[i]);
  return { n, cellM: CELL_M, radius, years: years.map((i) => climate.year[i]), yearEnd: years, som, baseSom, somStart: v.som_start_pct, inside };
}

export { STATE };
