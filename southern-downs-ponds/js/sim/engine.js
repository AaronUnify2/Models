// Daily simulation of one pond, its tank, pumps, battery and irrigated
// paddock, alongside an unirrigated baseline paddock on the same weather
// (SPEC §7.1–7.4, §7.6). Pure functions, no DOM.
//
// Order each day:
//   1. baseline paddock: runoff, soil water, pasture state (it also tells
//      us how wet the catchment is)
//   2. pond inflow: catchment runoff (by surface) + delayed seepage + rain on
//      the water surface; anything above capacity spills
//   3. pond losses: evaporation and seepage (from the start-of-day size),
//      stock drinking
//   4. transfer pump (runs first while there is sun), limited by energy, pump
//      capacity, water in the pond and space in the tank
//   5. sprinklers, limited by control logic, tank water, pump capacity and
//      the energy left
//   6. irrigated paddock: rain, irrigation, soil water, pasture state

import { pondGeometry } from './pond.js';
import { catchmentRunoffM3, pastureRunoffMm } from './runoff.js';
import { battery, pressureHeadM, pumpKWhPerM3, pvKWh } from './energy.js';
import { STATE, cropFactor, feedbackDay, infiltrationFactor, makeFeedback, pastureState, pawFromFeedback, soilStep } from './soil.js';

const SERIES = ['pondV', 'tankV', 'soc', 'thetaI', 'thetaB', 'pawI', 'pawB', 'somI', 'somB', 'rootI', 'rootB', 'inflow', 'runoff',
  'direct', 'subsurface', 'upstream', 'spill', 'evap', 'seep', 'stock', 'transfer', 'overflow', 'irrigation', 'irrigationMm', 'pv',
  'energyUsed', 'need'];

// Zone state: soil water, consecutive dry days, pasture state, and the soil
// feedback (organic matter, roots) that sets the bucket size (SPEC §7.5).
function makeZone(a, feedbackOn) {
  const fb = makeFeedback(a, feedbackOn);
  const paw = pawFromFeedback(fb, a);
  return { theta: 0.5 * paw, dryRun: 0, state: STATE.STRESSED, paw, fb };
}
function stepZone(z, inMm, pet, frosts, a, doy) {
  const r = soilStep(z.theta, z.paw, inMm, pet, a.et_stress_point);
  z.theta = r.theta;
  const frac = z.theta / z.paw;
  z.dryRun = frac < a.dormant_threshold ? z.dryRun + 1 : 0;
  z.state = pastureState(frac, z.dryRun, frosts, a);
  if (feedbackDay(z.fb, z.state, doy, a)) z.paw = pawFromFeedback(z.fb, a); // excess drains next day
  return r;
}

/**
 * @param climate  from prepareClimate()
 * @param a        assumption values (js/config/defaults.js)
 * @param s        system settings { control, tank_overflow }
 * @param site     { mix: { pasture, sealed, gravel, rail } } catchment areas, m²
 * @param opts     { pondStart: fraction full (default 0), noSystem: bool,
 *                  inflowExtra: Float32Array of extra daily inflow (m³), e.g. an upstream pond's spill }
 */
export function simulate(climate, a, s, site, opts = {}) {
  const n = climate.n;
  const geo = pondGeometry({ surface_m2: a.pond_surface_area_m2, depth_m: a.pond_depth_m, batter: a.pond_batter, aspect: a.pond_aspect });
  const feedbackOn = s.soil_feedback !== 'off';
  const areaM2 = a.irrigated_area_ha * 1e4;
  const tankCap = a.tank_kL;
  const mix = site.mix;
  const out = Object.fromEntries(SERIES.map((k) => [k, new Float32Array(n)]));
  const stateI = new Uint8Array(n), stateB = new Uint8Array(n), drought = new Uint8Array(n), systemDry = new Uint8Array(n);

  const kwhT = pumpKWhPerM3(a.transfer_head_m, a.transfer_eff);
  const kwhP = pumpKWhPerM3(pressureHeadM(a.pressure_kPa, a.pressure_extra_head_m), a.pressure_eff);
  const capT = (a.transfer_flow_Lmin * 60 * a.transfer_max_hours) / 1000; // m³/day
  const capP = (a.pressure_flow_Lmin * 60 * a.pressure_max_hours) / 1000;

  const base = makeZone(a, feedbackOn);
  const irr = makeZone(a, feedbackOn);
  const patch = makeZone(a, feedbackOn);
  const catchmentImproves = s.catchment_improves === 'on';
  let V = geo.capacity * (opts.pondStart ?? 0);
  let T = 0;
  let soc = a.battery_kWh;
  const frostRing = new Uint8Array(7);
  let frosts = 0;
  const subQueue = new Float64Array(16);
  const rainRing = new Float64Array(8);

  for (let i = 0; i < n; i++) {
    const rain = climate.rain[i], pan = climate.pan[i];
    // frost: count of frost days in the last 7 (including today)
    const fr = climate.tmin[i] < a.frost_temp_c ? 1 : 0;
    frosts += fr - frostRing[i % 7];
    frostRing[i % 7] = fr;
    rainRing[i % 8] = rain;
    const doy = climate.doy[i];
    const pet = pan * cropFactor(doy, a);

    // 1. baseline paddock (also the catchment's wetness)
    const wCatch = base.theta / base.paw;
    const runoffB = pastureRunoffMm(rain, wCatch, a, doy, infiltrationFactor(base.fb, a));
    const baseFlow = stepZone(base, rain - runoffB, pet, frosts, a, doy);
    stateB[i] = base.state;
    out.thetaB[i] = base.theta;
    drought[i] = base.dryRun > a.drought_trigger_days ? 1 : 0;

    // 2. pond inflow
    const area0 = geo.surfaceAt(V);
    const wetted0 = geo.wettedAt(V);
    // the catchment's pasture runs off as it always has, unless the owner
    // chooses to assume it improves along with the irrigated paddock
    const runoff = catchmentRunoffM3(rain, wCatch, mix, a, doy, catchmentImproves ? infiltrationFactor(irr.fb, a) : 1);
    const upstream = opts.inflowExtra ? opts.inflowExtra[i] : 0;
    const direct = (rain / 1000) * area0;
    // delayed seepage: part of the catchment's deep drainage (water the soil
    // can't hold, so only after wet spells) reaches the gully over a few days
    const drained = (baseFlow.drainage / 1000) * mix.pasture; // m³
    const subToday = subQueue[i % 16];
    subQueue[i % 16] = 0;
    if (a.subsurface_fraction > 0 && drained > 0) {
      const share = (drained * a.subsurface_fraction) / a.subsurface_days;
      for (let k = 1; k <= a.subsurface_days; k++) subQueue[(i + k) % 16] += share;
    }
    const inflow = runoff + direct + subToday + upstream;
    V += inflow;
    const spill = Math.max(0, V - geo.capacity);
    V -= spill;

    // 3. losses (sized from the start of the day), never more than is there
    let evap = (pan * a.pan_coef / 1000) * area0;
    let seep = (a.seepage_mm_day / 1000) * wetted0;
    let stock = (a.stock_head * a.stock_L_per_head_day) / 1000;
    const want = evap + seep + stock;
    if (want > V && want > 0) { const k = Math.max(0, V) / want; evap *= k; seep *= k; stock *= k; }
    V = Math.max(0, V - evap - seep - stock); // clamp float round-off at empty

    // 4–5. pumps and energy
    let transfer = 0, toTank = 0, overflow = 0, irrigation = 0, need = 0, used = 0;
    const pv = pvKWh(climate.radiation[i], a.pv_W, a.performance_ratio);
    const bat = battery(soc, pv, a.battery_kWh, a.battery_min_soc);
    if (!opts.noSystem) {
      // Energy order (SPEC §7.2 says the transfer pump runs first, "to fill the
      // tank while there's sun"). Taken literally, a bigger tank can starve the
      // sprinklers of energy on the days that matter, so: (1) lift just enough
      // to cover today's watering, (2) water, (3) top the tank up with what's left.
      let motorKWh = bat.available * a.controller_eff;
      const allowOverflow = s.tank_overflow === 'dry_patch';
      const frac = irr.theta / irr.paw;
      if (s.control === 'simple') {
        need = Infinity;
      } else {
        let recent = 0;
        for (let k = 0; k < Math.min(a.smart_skip_days, 8); k++) recent += i - k >= 0 ? rainRing[(i - k + 8) % 8] : 0;
        // drought reserve: when stored water runs low, water only enough to keep
        // the grass just above dormancy (the aim is survival, SPEC §8)
        const low = V + T < a.smart_reserve_frac * (geo.capacity + tankCap);
        const trigger = low ? a.smart_survival_trigger : a.smart_trigger;
        const target = low ? a.smart_survival_trigger + 0.1 : a.smart_target;
        if (frac < trigger && recent <= a.smart_skip_rain_mm) {
          need = ((target * irr.paw - irr.theta) / 1000) * areaM2 / a.irrigation_efficiency;
        }
      }
      const wantToday = Math.min(need, capP);
      const lift = (m3) => {
        const t = Math.max(0, Math.min(m3, capT - transfer, V, motorKWh / kwhT));
        motorKWh -= t * kwhT;
        V = Math.max(0, V - t);
        transfer += t;
        return t;
      };
      // 1. enough for today's watering (energy reserved for spraying it)
      const shortfall = Math.max(0, Math.min(wantToday, tankCap) - T);
      if (shortfall > 0) {
        const perM3 = kwhT + kwhP;
        const t = lift(Math.min(shortfall, motorKWh / perM3));
        toTank += t;
        T += t;
      }
      // 2. water
      const tankBefore = T;
      irrigation = Math.max(0, Math.min(wantToday, T, motorKWh / kwhP));
      motorKWh -= irrigation * kwhP;
      T = Math.max(0, T - irrigation);
      // 3. top up the tank (and the dry patch beyond it) with the energy left
      const space = tankCap - T;
      const t3 = lift(allowOverflow ? Infinity : space);
      const into = Math.min(t3, space);
      toTank += into;
      T += into;
      overflow = t3 - into;
      used = (transfer * kwhT + irrigation * kwhP) / a.controller_eff;
      // ran dry: water was wanted but the tank couldn't supply even half of
      // what the pump could have delivered (pump-capacity limits don't count)
      if (frac < a.smart_trigger && tankBefore < 0.5 * wantToday && V < 1) systemDry[i] = 1;
    }
    soc = bat.settle(used).soc;

    // 6. irrigated paddock (and the dry patch, if used)
    const irrMm = (irrigation * a.irrigation_efficiency / areaM2) * 1000;
    const runoffI = pastureRunoffMm(rain, irr.theta / irr.paw, a, doy, infiltrationFactor(irr.fb, a));
    stepZone(irr, rain - runoffI + irrMm, pet, frosts, a, doy);
    stateI[i] = irr.state;
    if (s.tank_overflow === 'dry_patch') {
      const pMm = (overflow / a.dry_patch_m2) * 1000;
      stepZone(patch, rain - pastureRunoffMm(rain, patch.theta / patch.paw, a, doy, infiltrationFactor(patch.fb, a)) + pMm, pet, frosts, a, doy);
    }

    out.pondV[i] = V; out.tankV[i] = T; out.soc[i] = soc; out.thetaI[i] = irr.theta;
    out.pawI[i] = irr.paw; out.pawB[i] = base.paw; out.somI[i] = irr.fb.som; out.somB[i] = base.fb.som;
    out.rootI[i] = irr.fb.root; out.rootB[i] = base.fb.root; out.upstream[i] = upstream;
    out.inflow[i] = inflow; out.runoff[i] = runoff; out.direct[i] = direct; out.subsurface[i] = subToday;
    out.spill[i] = spill; out.evap[i] = evap; out.seep[i] = seep; out.stock[i] = stock;
    out.transfer[i] = transfer; out.overflow[i] = overflow; out.irrigation[i] = irrigation; out.irrigationMm[i] = irrMm;
    out.pv[i] = pv; out.energyUsed[i] = used; out.need[i] = need === Infinity ? -1 : need;
  }
  return { ...out, stateI, stateB, drought, systemDry, geometry: geo, paw: out.pawI[0], n, climate };
}

// Yearly and whole-record summaries (SPEC §7.6, §8 target). `valuePerHaDay(drought, doy)` from cost.js.
export function summarise(run, a, valuePerHaDay) {
  const { climate, n } = run;
  const years = new Map();
  let killI = 0, extraGreenAll = 0;
  let deliveredAll = 0, deliveredDry = 0, dryDays = 0;
  for (let i = 0; i < n; i++) {
    const y = climate.year[i];
    if (!years.has(y)) {
      years.set(y, { year: y, days: 0, rainMm: 0, capturedML: 0, evapML: 0, seepML: 0, spillML: 0, pumpedML: 0, appliedML: 0,
        greenI: 0, greenB: 0, extraGreen: 0, killI: 0, killB: 0, frost: 0, systemDry: 0, droughtDays: 0, value: 0 });
    }
    const r = years.get(y);
    r.days++;
    r.rainMm += climate.rain[i];
    r.capturedML += run.inflow[i] / 1000;
    r.evapML += run.evap[i] / 1000;
    r.seepML += run.seep[i] / 1000;
    r.spillML += run.spill[i] / 1000;
    r.pumpedML += run.transfer[i] / 1000;
    r.appliedML += run.irrigation[i] / 1000;
    const gI = run.stateI[i] === STATE.GREEN, gB = run.stateB[i] === STATE.GREEN;
    if (gI) r.greenI++;
    if (gB) r.greenB++;
    if (run.stateI[i] === STATE.FROST) r.frost++;
    if (run.stateI[i] === STATE.DORMANT) { r.killI++; killI++; }
    if (run.stateB[i] === STATE.DORMANT) r.killB++;
    if (run.systemDry[i]) r.systemDry++;
    if (run.drought[i]) r.droughtDays++;
    if (gI && !gB && run.stateB[i] !== STATE.FROST) {
      r.extraGreen++;
      extraGreenAll++;
      if (valuePerHaDay) r.value += valuePerHaDay(run.drought[i] === 1, climate.doy[i]) * a.irrigated_area_ha;
    }
    deliveredAll += run.irrigation[i];
    if (run.drought[i]) { deliveredDry += run.irrigation[i]; dryDays++; }
  }
  const all = [...years.values()];
  const full = all.filter((r) => r.days >= 365);
  const mean = (k) => full.reduce((t, r) => t + r[k], 0) / Math.max(1, full.length);
  const worst = full.reduce((w, r) => (r.value < w.value ? r : w), full[0] || { value: 0, year: null });
  return {
    years: all,
    fullYears: full.length,
    meetsTarget: killI === 0,
    killDays: killI,
    reliabilityPct: full.length ? (100 * full.filter((r) => r.killI === 0).length) / full.length : 0,
    failedYears: full.filter((r) => r.killI > 0).map((r) => r.year),
    extraGreenPerYr: mean('extraGreen'),
    greenIPerYr: mean('greenI'),
    greenBPerYr: mean('greenB'),
    systemDryPerYr: mean('systemDry'),
    capturedMLPerYr: mean('capturedML'),
    evapMLPerYr: mean('evapML'),
    seepMLPerYr: mean('seepML'),
    appliedMLPerYr: mean('appliedML'),
    valuePerYr: mean('value'),
    worstValueYear: worst?.year ?? null,
    worstValue: worst?.value ?? 0,
    litresPerDay: (deliveredAll * 1000) / n,
    litresPerDayDry: dryDays ? (deliveredDry * 1000) / dryDays : 0,
    extraGreenTotal: extraGreenAll,
    somStart: run.somI[0], somEndI: run.somI[n - 1], somEndB: run.somB[n - 1],
    rootEndI: run.rootI[n - 1], rootEndB: run.rootB[n - 1],
  };
}
