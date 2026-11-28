// Capital and running costs (SPEC §8) and the value of a green hectare-day
// (SPEC §8.1). All prices come from js/config/defaults.js and are
// unconfirmed placeholders until checked. No DOM.

export function capitalCost(a, geometry) {
  const heads = Math.max(1, Math.ceil((a.irrigated_area_ha * 1e4) / (a.sprinkler_spacing_m ** 2)));
  // poly tanks: price per kL at the 22.5 kL reference, scaled so bigger tanks cost less per kL
  const tank = a.tank_kL > 0 ? a.cost_tank_kL * 22.5 * Math.pow(a.tank_kL / 22.5, a.cost_tank_scale) : 0;
  const items = [
    ['Excavation', geometry.excavation_m3 * a.cost_excavation_m3],
    ['Mobilisation', a.cost_mobilisation],
    ['Poly tank', tank],
    ['Tank pad', a.tank_kL > 0 ? a.cost_tank_pad : 0],
    ['Solar panels', a.pv_W * a.cost_pv_W],
    ['Battery', a.battery_kWh * a.cost_battery_kWh],
    ['Transfer pump', a.cost_transfer_pump],
    ['Pressure pump', a.cost_pressure_pump],
    ['Inverter (240 V pump)', a.cost_inverter],
    ['Controller and sensors', a.cost_controls],
    ['Pipe and fittings', (a.pipe_pond_tank_m + a.pipe_tank_field_m) * a.cost_pipe_m],
    [`Sprinklers (${heads})`, heads * a.cost_sprinkler_head],
  ];
  const total = items.reduce((t, [, v]) => t + v, 0);
  return { items, total, maintenancePerYr: (total * a.maintenance_pct) / 100, heads };
}

// $ per head per day of feed or agistment, in a normal or drought period.
export function valuePerHeadDay(a, basis, drought) {
  const hay = drought ? a.hay_price_drought : a.hay_price_normal; // $/t
  const feed = a.intake_kg_day * (1 + a.hay_wastage) * (hay / 1000);
  const agist = a.agistment_head_week / 7;
  if (basis === 'feed') return feed;
  if (basis === 'agistment') return agist;
  return Math.min(feed, agist);
}

// Pasture growth on a green irrigated day (kg DM/ha/day) by season
// (SPEC §10 Stage 5): Dec–Feb summer, Mar–May autumn, Jun–Aug winter, Sep–Nov spring.
export function growthKgDM(doy, a) {
  const month = new Date(Date.UTC(2001, 0, 1 + doy)).getUTCMonth(); // 0 = Jan
  if (month === 11 || month <= 1) return a.growth_summer;
  if (month <= 4) return a.growth_autumn;
  if (month <= 7) return a.growth_winter;
  return a.growth_spring;
}

// $ per hectare per extra green day.
//   growth (default, as in SPEC Stage 5): pasture grown × utilisation, valued
//     as the hay it replaces (allowing for hay's dry-matter content and
//     feeding wastage), at drought prices during dry spells
//   lower / feed / agistment: SPEC §8.1, at the dryland stocking rate
export function valuePerHaDay(a, basis, drought, doy = 15) {
  if (basis === 'growth') {
    const eatenKgDM = growthKgDM(doy, a) * a.grazing_utilisation;
    const hayTonnes = eatenKgDM / a.hay_dm_fraction / (1 - a.hay_wastage) / 1000;
    return hayTonnes * (drought ? a.hay_price_drought : a.hay_price_normal);
  }
  return valuePerHeadDay(a, basis, drought) * a.stocking_head_per_ha;
}

export function payback(capital, valuePerYr, maintenancePerYr) {
  const net = valuePerYr - maintenancePerYr;
  return net > 0 ? capital / net : Infinity;
}
