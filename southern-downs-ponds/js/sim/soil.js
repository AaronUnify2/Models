// Soil-water bucket and pasture state (SPEC §7.4). No DOM.

export const STATE = { GREEN: 0, STRESSED: 1, DORMANT: 2, FROST: 3 };

export const pawCapacityMm = (a, somBonusMm = 0) => a.root_depth_mm * a.awc_fraction + somBonusMm;

// Pasture water use relative to pan: smooth seasonal curve, peak mid-January.
export function cropFactor(doy, a) {
  const mid = (a.crop_factor_summer + a.crop_factor_winter) / 2;
  const amp = (a.crop_factor_summer - a.crop_factor_winter) / 2;
  return mid + amp * Math.cos((2 * Math.PI * (doy - 15)) / 365);
}

// One day of the bucket. Returns new soil water and the flows (mm).
export function soilStep(theta, paw, inMm, petMm, stressPoint) {
  const stress = Math.min(1, theta / Math.max(1e-9, stressPoint * paw));
  const et = Math.min(theta + inMm, petMm * stress);
  let next = theta + inMm - et;
  const drainage = Math.max(0, next - paw);
  next -= drainage;
  return { theta: next, et, drainage };
}

// Classify the day. `dryRun` = consecutive days below the dormant line
// (including today); `frosts` = frost days in the last 7.
export function pastureState(frac, dryRun, frosts, a) {
  if (frosts >= a.frost_days) return STATE.FROST;
  if (frac >= a.green_threshold) return STATE.GREEN;
  if (frac < a.dormant_threshold && dryRun > a.kill_days) return STATE.DORMANT;
  return STATE.STRESSED;
}

// ---------------------------------------------------------------- soil feedback (SPEC §7.5)
// Deliberately simple and transparent: every rate is an adjustable,
// illustrative assumption, not a calibrated one.

export function makeFeedback(a, on) {
  return {
    on,
    som: a.som_start_pct,
    root: on ? a.root_start_mm : a.root_depth_mm,
    yearGreen: 0, yearDormant: 0, yearDays: 0,
    seasonGreen: 0, seasonDormant: 0, seasonDays: 0,
  };
}

// Plant-available water capacity (mm) for the current roots and organic matter.
export const pawFromFeedback = (f, a) => Math.max(5, f.root * a.awc_fraction + (f.som - a.som_start_pct) * a.mm_per_pct_som);

// Runoff multiplier: more organic matter and cover means more rain soaks in.
export const infiltrationFactor = (f, a) => Math.max(0.3, 1 - a.infil_per_pct_som * (f.som - a.som_start_pct));

// Count today's pasture state; at season and year boundaries update roots
// and organic matter. Returns true when the bucket size changed.
export function feedbackDay(f, state, doy, a) {
  if (!f.on) return false;
  const green = state === STATE.GREEN ? 1 : 0;
  const dormant = state === STATE.DORMANT ? 1 : 0;
  f.yearGreen += green; f.yearDormant += dormant; f.yearDays++;
  f.seasonGreen += green; f.seasonDormant += dormant; f.seasonDays++;
  let changed = false;
  if (f.seasonDays >= 91) {
    const g = f.seasonGreen / f.seasonDays, d = f.seasonDormant / f.seasonDays;
    if (g >= a.root_green_share) f.root = Math.min(a.root_max_mm, f.root + a.root_grow_mm);
    else if (d >= 0.5) f.root = Math.max(a.root_start_mm, f.root - a.root_shrink_mm);
    f.seasonGreen = f.seasonDormant = f.seasonDays = 0;
    changed = true;
  }
  if (doy === 364 || f.yearDays >= 366) {
    const g = f.yearGreen / Math.max(1, f.yearDays), d = f.yearDormant / Math.max(1, f.yearDays);
    f.som += a.som_gain_rate * g - (d > 0.5 ? a.som_decay_rate * d : 0);
    f.som = Math.max(a.som_min_pct, Math.min(a.som_max_pct, f.som));
    f.yearGreen = f.yearDormant = f.yearDays = 0;
    changed = true;
  }
  return changed;
}
