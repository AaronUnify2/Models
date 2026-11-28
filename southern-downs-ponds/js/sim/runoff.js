// Daily runoff by surface (SPEC §7.1, §7.7): no runoff below an initial loss,
// then a continuing fraction. Pasture losses depend on soil wetness. No DOM.

export const surfaceRunoffMm = (rain, il, cf) => (rain > il ? (rain - il) * cf : 0);

// Pasture runoff (mm) for a day, given soil wetness w (0 dry … 1 at PAW).
export function pastureRunoffMm(rain, w, a) {
  const wet = Math.max(0, Math.min(1, w));
  const il = a.il_pasture_dry_mm + (a.il_pasture_wet_mm - a.il_pasture_dry_mm) * wet;
  let cf = a.cf_pasture_dry + (a.cf_pasture_wet - a.cf_pasture_dry) * wet;
  if (rain >= a.intense_day_mm) cf = Math.min(0.95, cf * a.intense_boost);
  return surfaceRunoffMm(rain, il, cf);
}

// Runoff volume (m³) from a mixed catchment for a day's rain.
export function catchmentRunoffM3(rain, w, mix, a) {
  return (pastureRunoffMm(rain, w, a) * mix.pasture
    + surfaceRunoffMm(rain, a.il_sealed_mm, a.cf_sealed) * mix.sealed
    + surfaceRunoffMm(rain, a.il_gravel_mm, a.cf_gravel) * mix.gravel
    + surfaceRunoffMm(rain, a.il_rail_mm, a.cf_rail) * mix.rail) / 1000;
}
