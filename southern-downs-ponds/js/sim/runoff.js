// Daily runoff by surface (SPEC §7.1, §7.7): no runoff below an initial loss,
// then a continuing fraction. Pasture losses depend on soil wetness. No DOM.
//
// Rain intensity: SILO is daily only, but pasture runs off only when rain
// comes hard (the owner: ~10 mm within a couple of hours on wet ground fills
// the gully ponds; 10 mm spread over a day doesn't). So pasture runoff is
// worked out on the day's heaviest burst, a seasonal share of the daily total
// (summer storms are convective, winter rain is drawn out). Roads and rail
// shed rain whatever its intensity, so they use the whole day's rain.

export const surfaceRunoffMm = (rain, il, cf) => (rain > il ? (rain - il) * cf : 0);

// Share of a day's rain falling in its heaviest ~2-hour burst, by day of year
// (0-based), peaking mid-January.
export function burstFraction(doy, a) {
  const mid = (a.burst_frac_summer + a.burst_frac_winter) / 2;
  const amp = (a.burst_frac_summer - a.burst_frac_winter) / 2;
  return mid + amp * Math.cos((2 * Math.PI * (doy - 15)) / 365);
}

// Pasture runoff (mm) from a burst of rain on soil of wetness w (0 dry … 1 at PAW).
export function pastureBurstRunoffMm(burst, w, a, factor = 1) {
  const wet = Math.max(0, Math.min(1, w));
  const il = a.il_pasture_dry_mm + (a.il_pasture_wet_mm - a.il_pasture_dry_mm) * wet;
  let cf = a.cf_pasture_dry + (a.cf_pasture_wet - a.cf_pasture_dry) * wet;
  if (burst >= a.intense_day_mm) cf = Math.min(0.95, cf * a.intense_boost);
  return surfaceRunoffMm(burst, il, cf * factor);
}

// Pasture runoff (mm) for a day's rain.
export const pastureRunoffMm = (rain, w, a, doy, factor = 1) => pastureBurstRunoffMm(rain * burstFraction(doy, a), w, a, factor);

// Runoff volume (m³) from a mixed catchment for a day's rain.
export function catchmentRunoffM3(rain, w, mix, a, doy, factor = 1) {
  return (pastureRunoffMm(rain, w, a, doy, factor) * mix.pasture
    + surfaceRunoffMm(rain, a.il_sealed_mm, a.cf_sealed) * mix.sealed
    + surfaceRunoffMm(rain, a.il_gravel_mm, a.cf_gravel) * mix.gravel
    + surfaceRunoffMm(rain, a.il_rail_mm, a.cf_rail) * mix.rail) / 1000;
}
