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

export const valuePerHaDay = (a, basis, drought) => valuePerHeadDay(a, basis, drought) * a.stocking_head_per_ha;

export function payback(capital, valuePerYr, maintenancePerYr) {
  const net = valuePerYr - maintenancePerYr;
  return net > 0 ? capital / net : Infinity;
}
