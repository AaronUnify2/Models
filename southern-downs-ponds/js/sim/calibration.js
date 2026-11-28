// Checks the pond and runoff modules against the owner's two hand-dug
// gully ponds on heavy clay (SPEC §7.7). No DOM.
//
// Observations (owner, Nov 2026): about 10 mm falling within a couple of hours
// fills a pond from empty once the ground is flowing; 10 mm spread over a day,
// or drizzle, doesn't. No stock drink from them. The last time they dried out
// (autumn into winter) it took about a month. Rough sizes:
//   big:   ~30 kL, about 2 m × 12 m at the surface, 0.5–2 m deep
//   small: ~20 kL, about 40 m² at the surface, about 0.5 m deep
// These ponds sit in a gully line that may be a watercourse: the model only
// validates against them; they are not compliant examples.

import { pondGeometry } from './pond.js';
import { pastureBurstRunoffMm, pastureRunoffMm } from './runoff.js';
import { STATE, cropFactor, pastureState, pawCapacityMm, soilStep } from './soil.js';

// Depth that makes a pond of this shape hold `targetM3`.
function solveDepth(shape, targetM3) {
  let lo = 0.05, hi = 6;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    const g = pondGeometry({ ...shape, depth_m: mid });
    if (g.capacity < targetM3) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

export const OWNER_PONDS = {
  big: { label: '30 kL gully pond (≈ 2 m × 12 m)', capacity: 30, shape: { surface_m2: 24, aspect: 6, batter: 0.25 } },
  small: { label: '20 kL gully pond (≈ 40 m²)', capacity: 20, shape: { surface_m2: 40, aspect: 2, batter: 0.5 } },
};

export function ownerPondGeometry(key) {
  const p = OWNER_PONDS[key];
  return pondGeometry({ ...p.shape, depth_m: solveDepth(p.shape, p.capacity) });
}

// Runoff (m³) from a pasture catchment for one intense burst of rain.
export const burstRunoffM3 = (a, catchment_m2, burstMm, wetness) => (pastureBurstRunoffMm(burstMm, wetness, a) * catchment_m2) / 1000;

// Runoff (m³) for a sequence of daily rain totals on a given day of year.
export function eventRunoffM3(a, catchment_m2, rains, wetness, doy) {
  return rains.reduce((t, r) => t + (pastureRunoffMm(r, wetness, a, doy) * catchment_m2) / 1000, 0);
}

// Mean pan evaporation (mm/day) over a range of days of year, from the record.
export function meanPan(climate, doyFrom, doyTo) {
  let t = 0, n = 0;
  for (let i = 0; i < climate.n; i++) if (climate.doy[i] >= doyFrom && climate.doy[i] <= doyTo) { t += climate.pan[i]; n++; }
  return n ? t / n : 0;
}

// Seepage (mm/day over the wetted area) that empties the pond in `days`.
export function seepageForDays(a, geometry, panMmPerDay, days) {
  let lo = 0, hi = 500;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (drawdownDays({ ...a, seepage_mm_day: mid }, geometry, panMmPerDay) > days) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Days for a full pond to empty with no rain, from evaporation and seepage
// (plus any extra daily loss, e.g. stock drinking, in m³/day).
export function drawdownDays(a, geometry, panMmPerDay, extraM3PerDay = 0) {
  let v = geometry.capacity;
  for (let d = 1; d <= 2000; d++) {
    v -= (panMmPerDay * a.pan_coef / 1000) * geometry.surfaceAt(v) + (a.seepage_mm_day / 1000) * geometry.wettedAt(v) + extraM3PerDay;
    if (v <= 0.02 * geometry.capacity) return d;
  }
  return Infinity;
}

// Extra loss (m³/day) that would empty the pond in `days`.
export function extraLossForDays(a, geometry, panMmPerDay, days) {
  let lo = 0, hi = geometry.capacity;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (drawdownDays(a, geometry, panMmPerDay, mid) > days) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Yearly pasture runoff as a share of rain, from the daily model over the
// whole climate record: what the Stage 2 site-finder's yearly coefficient
// should be.
export function annualPastureRunoffShare(climate, a) {
  const paw = pawCapacityMm(a);
  let theta = 0.5 * paw, runoff = 0, rain = 0;
  for (let i = 0; i < climate.n; i++) {
    const r = climate.rain[i];
    const q = pastureRunoffMm(r, theta / paw, a, climate.doy[i]);
    theta = soilStep(theta, paw, r - q, climate.pan[i] * cropFactor(climate.doy[i], a), a.et_stress_point).theta;
    runoff += q;
    rain += r;
  }
  return runoff / rain;
}

// Everything the app shows under "Calibration".
export function calibrationReport(a, climate) {
  const big = ownerPondGeometry('big');
  const catchments = [10000, 12500, 15000];
  // autumn into winter: April to July
  const autumnPan = climate ? meanPan(climate, 90, 211) : 2.5;
  return {
    pond: OWNER_PONDS.big.label,
    capacity: big.capacity,
    fill: catchments.map((c) => ({
      catchment_ha: c / 1e4,
      burst: burstRunoffM3(a, c, 10, 0.9),               // 10 mm within a couple of hours, wet ground
      daySummer: eventRunoffM3(a, c, [10], 0.9, 15),     // 10 mm spread over a summer day
      dayWinter: eventRunoffM3(a, c, [10], 0.9, 196),    // 10 mm over a winter day
      dry: burstRunoffM3(a, c, 10, 0.3),                 // a 10 mm burst on dry ground
    })),
    drawdown: {
      autumnPan,
      days: drawdownDays(a, big, autumnPan),
      gullySeepage: seepageForDays(a, big, autumnPan, 30), // mm/day that empties it in ~30 days
    },
    annualPastureRunoff: climate ? annualPastureRunoffShare(climate, a) : null,
  };
}

export { STATE, pastureState };
