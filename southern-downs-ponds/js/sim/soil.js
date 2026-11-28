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
