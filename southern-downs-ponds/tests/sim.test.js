// Simulation engine (SPEC §7, §10 Stage 3 tests): pure functions, no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASSUMPTIONS, SYSTEM_SETTINGS } from '../js/config/defaults.js';
import { prepareClimate } from '../js/sim/climate.js';
import { pondGeometry } from '../js/sim/pond.js';
import { pastureRunoffMm, surfaceRunoffMm, catchmentRunoffM3 } from '../js/sim/runoff.js';
import { battery, pumpKWhPerM3, pvKWh } from '../js/sim/energy.js';
import { STATE, soilStep, pawCapacityMm } from '../js/sim/soil.js';
import { simulate, summarise } from '../js/sim/engine.js';
import { capitalCost, payback, valuePerHaDay, valuePerHeadDay } from '../js/sim/cost.js';
import { annualPastureRunoffShare, burstRunoffM3, eventRunoffM3, ownerPondGeometry, seepageForDays } from '../js/sim/calibration.js';
import { burstFraction } from '../js/sim/runoff.js';

const A = Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, v]) => [k, v.value]));
const S = Object.fromEntries(Object.entries(SYSTEM_SETTINGS).map(([k, v]) => [k, v.value]));
const CLIMATE = prepareClimate(JSON.parse(readFileSync(new URL('../data/climate_silo.json', import.meta.url), 'utf8')));
const SITE = { mix: { pasture: 60000, sealed: 1500, gravel: 0, rail: 0 } };
const TOL = 0.02; // m³ (series are stored as 32-bit floats)

// A synthetic climate: n days with constant or per-day values.
function synth(n, { rain = 0, pan = 6, radiation = 20, tmin = 12 } = {}) {
  const val = (v, i) => (typeof v === 'function' ? v(i) : v);
  const mk = (v) => Float32Array.from({ length: n }, (_, i) => val(v, i));
  return { n, start: '2000-01-01', year: Int16Array.from({ length: n }, (_, i) => 2000 + Math.floor(i / 365)),
    doy: Int16Array.from({ length: n }, (_, i) => i % 365), rain: mk(rain), pan: mk(pan), radiation: mk(radiation), tmin: mk(tmin), tmax: mk(30) };
}

const RUN = simulate(CLIMATE, A, S, SITE);
const RUN_PATCH = simulate(CLIMATE, { ...A, tank_kL: 5 }, { ...S, tank_overflow: 'dry_patch', control: 'simple' }, SITE);

// ---------------------------------------------------------------- the four spec tests

test('mass balance closes every day for the pond (in − out − Δstorage = 0)', () => {
  for (const run of [RUN, RUN_PATCH]) {
    let prev = 0;
    for (let i = 0; i < run.n; i++) {
      const balance = run.inflow[i] - run.spill[i] - run.evap[i] - run.seep[i] - run.stock[i] - run.transfer[i] - (run.pondV[i] - prev);
      assert.ok(Math.abs(balance) < TOL, `day ${i}: pond imbalance ${balance}`);
      prev = run.pondV[i];
    }
  }
});

test('mass balance closes every day for the tank, and overflow never returns to the pond', () => {
  for (const run of [RUN, RUN_PATCH]) {
    let prev = 0;
    for (let i = 0; i < run.n; i++) {
      const balance = run.transfer[i] - run.overflow[i] - run.irrigation[i] - (run.tankV[i] - prev);
      assert.ok(Math.abs(balance) < TOL, `day ${i}: tank imbalance ${balance}`);
      prev = run.tankV[i];
    }
  }
  assert.ok(RUN_PATCH.overflow.some((x) => x > 0), 'dry-patch run should overflow sometimes');
  assert.ok(RUN.overflow.every((x) => x === 0), 'no overflow without the dry patch');
});

test('soil bucket balance: in − ET − drainage = Δ soil water', () => {
  let theta = 30;
  const paw = 75;
  for (let k = 0; k < 2000; k++) {
    const inMm = (k * 7919) % 23, pet = ((k * 104729) % 9) + 0.5;
    const r = soilStep(theta, paw, inMm, pet, 0.5);
    assert.ok(Math.abs(inMm - r.et - r.drainage - (r.theta - theta)) < 1e-9);
    assert.ok(r.theta >= -1e-9 && r.theta <= paw + 1e-9 && r.et >= 0 && r.drainage >= 0);
    theta = r.theta;
  }
  // the bucket can shrink at a season's end; any excess drains the next day
  for (let i = 0; i < RUN.n; i++) {
    const cap = Math.max(RUN.pawI[i], i ? RUN.pawI[i - 1] : RUN.pawI[i]);
    assert.ok(RUN.thetaI[i] >= -1e-6 && RUN.thetaI[i] <= cap + 1e-3, `day ${i}`);
  }
});

test('energy never goes negative and the battery stays within its capacity', () => {
  for (const run of [RUN, RUN_PATCH]) {
    let prev = A.battery_kWh;
    for (let i = 0; i < run.n; i++) {
      assert.ok(run.soc[i] >= -1e-6 && run.soc[i] <= A.battery_kWh + 1e-6, `day ${i}: soc ${run.soc[i]}`);
      assert.ok(run.energyUsed[i] <= run.pv[i] + Math.max(0, prev - A.battery_kWh * A.battery_min_soc) + 1e-4, `day ${i}: used more than available`);
      prev = run.soc[i];
    }
  }
  const b = battery(1, 0, 5, 0.1).settle(0.5);
  assert.ok(Math.abs(b.soc - 0.5) < 1e-12);
});

test('the pond never exceeds capacity (or goes below empty)', () => {
  for (let i = 0; i < RUN.n; i++) {
    assert.ok(RUN.pondV[i] <= RUN.geometry.capacity + 1e-3 && RUN.pondV[i] >= 0);
    assert.ok(RUN.tankV[i] <= A.tank_kL + 1e-3 && RUN.tankV[i] >= 0);
  }
  assert.ok(RUN.spill.some((x) => x > 0), 'a big catchment should spill sometimes');
});

test('a pond with zero catchment never fills', () => {
  const run = simulate(CLIMATE, A, S, { mix: { pasture: 0, sealed: 0, gravel: 0, rail: 0 } });
  assert.ok(run.pondV.every((v) => v === 0), 'starting empty, there is no water surface for rain to land on');
  assert.ok(run.inflow.every((v) => v === 0));
});

// ---------------------------------------------------------------- modules

test('pond geometry: default holds about 2.5 ML; level and volume invert', () => {
  const g = pondGeometry({ surface_m2: A.pond_surface_area_m2, depth_m: A.pond_depth_m, batter: A.pond_batter, aspect: A.pond_aspect });
  assert.ok(Math.abs(g.capacity / 1000 - 2.5) < 0.1, `capacity ${g.capacity}`);
  assert.ok(Math.abs(g.surfaceAt(g.capacity) - A.pond_surface_area_m2) < 1);
  for (const h of [0.1, 0.7, 1.3, 2.2]) assert.ok(Math.abs(g.levelAt(g.volAt(h)) - h) < 0.01);
  assert.ok(g.surfaceAt(g.capacity / 4) < g.surfaceAt(g.capacity), 'surface shrinks as it drains');
  assert.ok(g.wettedAt(g.capacity) > g.surfaceAt(g.capacity), 'wetted area includes the batters');
  const steep = pondGeometry({ surface_m2: 100, depth_m: 5, batter: 3, aspect: 1 });
  assert.ok(steep.warnings.length === 1 && steep.depth < 5, 'batters meeting caps the depth');
});

test('runoff: nothing below the initial loss, then the continuing fraction', () => {
  assert.equal(surfaceRunoffMm(0.9, 1, 0.85), 0);
  assert.ok(Math.abs(surfaceRunoffMm(11, 1, 0.85) - 8.5) < 1e-12);
  assert.ok(pastureRunoffMm(30, 0.9, A, 15) > pastureRunoffMm(30, 0.3, A, 15), 'wet ground runs off more');
  assert.equal(pastureRunoffMm(5, 0.2, A, 15), 0, 'light rain on dry ground gives nothing');
  assert.ok(pastureRunoffMm(20, 0.9, A, 15) > pastureRunoffMm(20, 0.9, A, 196), 'the same daily total runs off more in summer (storm bursts)');
  assert.ok(Math.abs(burstFraction(15, A) - A.burst_frac_summer) < 1e-9 && Math.abs(burstFraction(197, A) - A.burst_frac_winter) < 1e-3);
  const road = catchmentRunoffM3(10, 0, { pasture: 0, sealed: 1000, gravel: 0, rail: 0 }, A, 196);
  assert.ok(Math.abs(road - (10 - A.il_sealed_mm) * A.cf_sealed) < 1e-9);
});

test('energy formulas match SPEC §7.2', () => {
  assert.ok(Math.abs(pvKWh(18, 1000, 0.75) - 3.75) < 1e-12);
  assert.ok(Math.abs(pumpKWhPerM3(10, 0.5) - (9.81 * 10) / 1800) < 1e-12);
});

test('smart control skips irrigating after more than 5 mm in the last 2 days', () => {
  // dry for 60 days, then 6 mm on day 60; full tank and pond from the start
  const c = synth(70, { rain: (i) => (i === 60 ? 6 : 0) });
  const run = simulate(c, { ...A, tank_kL: 200 }, S, SITE, { pondStart: 1 });
  assert.ok(run.irrigation.slice(0, 60).some((x) => x > 0), 'irrigates during the dry spell');
  assert.equal(run.irrigation[60], 0, 'skips on the rain day');
  assert.equal(run.irrigation[61], 0, 'and the day after');
});

test('frost days never count as drought-kill days', () => {
  const c = synth(400, { rain: 0, tmin: -3 });
  const run = simulate(c, A, S, { mix: { pasture: 0, sealed: 0, gravel: 0, rail: 0 } });
  assert.ok([...run.stateI].every((x) => x === STATE.FROST || x === STATE.STRESSED));
  assert.equal(summarise(run, A).killDays, 0);
  const warm = simulate(synth(400, { rain: 0 }), A, S, { mix: { pasture: 0, sealed: 0, gravel: 0, rail: 0 } });
  assert.ok(summarise(warm, A).killDays > 300, 'the same drought without frost does kill');
});

test('with no system the irrigated paddock behaves like the baseline', () => {
  const run = simulate(CLIMATE, A, S, SITE, { noSystem: true });
  assert.ok(run.irrigation.every((x) => x === 0));
  assert.deepEqual([...run.stateI], [...run.stateB]);
  assert.equal(summarise(run, A).extraGreenPerYr, 0);
});

test('the system adds green days on the real climate record', () => {
  const sum = summarise(RUN, A, (d) => valuePerHaDay(A, 'feed', d));
  assert.ok(sum.extraGreenPerYr > 10, `extra green days ${sum.extraGreenPerYr}`);
  assert.ok(sum.greenIPerYr > sum.greenBPerYr);
  assert.ok(sum.valuePerYr > 0);
  assert.equal(sum.fullYears >= 35, true);
});

test('simulation is deterministic', () => {
  const again = simulate(CLIMATE, A, S, SITE);
  assert.deepEqual([...again.pondV.slice(0, 2000)], [...RUN.pondV.slice(0, 2000)]);
});

// ---------------------------------------------------------------- value and cost

test('value of a green day matches the SPEC §8.1 rough check', () => {
  const a = { ...A, hay_price_normal: 350, hay_price_drought: 750, intake_kg_day: 13, hay_wastage: 0.15, stocking_head_per_ha: 0.49 };
  assert.ok(Math.abs(valuePerHeadDay(a, 'feed', false) - 5.23) < 0.01);
  assert.ok(Math.abs(valuePerHaDay(a, 'feed', false) - 2.5) < 0.1, 'about $2.50/ha/day normal');
  assert.ok(Math.abs(valuePerHaDay(a, 'feed', true) - 5.5) < 0.1, 'about $5.50/ha/day in drought');
  const lower = valuePerHeadDay(a, 'lower', false);
  assert.equal(lower, Math.min(valuePerHeadDay(a, 'feed', false), valuePerHeadDay(a, 'agistment', false)));
});

test('capital cost adds up its items and payback follows the formula', () => {
  const cap = capitalCost(A, RUN.geometry);
  assert.ok(Math.abs(cap.total - cap.items.reduce((t, [, v]) => t + v, 0)) < 1e-9);
  assert.ok(cap.heads >= 1);
  assert.equal(payback(10000, 2500, 500), 5);
  assert.equal(payback(10000, 400, 500), Infinity);
});

// ---------------------------------------------------------------- calibration (SPEC §7.7)

test('calibration: 10 mm within a couple of hours on wet ground roughly fills the 30 kL gully pond from 1–1.5 ha', () => {
  const g = ownerPondGeometry('big');
  assert.ok(Math.abs(g.capacity - 30) < 0.1);
  for (const c of [12500, 15000]) {
    const q = burstRunoffM3(A, c, 10, 0.9);
    assert.ok(q >= 0.6 * g.capacity && q <= 1.4 * g.capacity, `${c / 1e4} ha gives ${q.toFixed(1)} m³`);
  }
  const burst = burstRunoffM3(A, 12500, 10, 0.9);
  assert.ok(eventRunoffM3(A, 12500, [10], 0.9, 15) < 0.5 * burst, '10 mm spread over a summer day does not fill it');
  assert.ok(eventRunoffM3(A, 12500, [10], 0.9, 196) < 0.1 * burst, 'nor over a winter day');
  assert.ok(eventRunoffM3(A, 12500, [3.4, 3.3, 3.3], 0.9, 15) < 0.1 * burst, 'drizzle does not');
  assert.ok(burstRunoffM3(A, 12500, 10, 0.3) < 1, 'dry ground does not');
});

test('calibration: emptying the gully pond in ~30 days of autumn needs far more than 1 mm/day seepage', () => {
  const s30 = seepageForDays(A, ownerPondGeometry('big'), 2.7, 30);
  assert.ok(s30 > 10 && s30 < 60, `gully seepage ${s30.toFixed(1)} mm/day`);
});

test('calibration: the site-finder\'s yearly pasture runoff matches the daily model', () => {
  const share = annualPastureRunoffShare(CLIMATE, A);
  assert.ok(Math.abs(share - A.runoff_pasture) < 0.01, `daily model ${share.toFixed(3)} vs site-finder ${A.runoff_pasture}`);
});

test('every Stage 3 assumption is in defaults.js with a source (no stray numbers)', () => {
  for (const k of ['pond_surface_area_m2', 'seepage_mm_day', 'tank_kL', 'pv_W', 'battery_kWh', 'irrigated_area_ha',
    'smart_trigger', 'root_depth_mm', 'hay_price_drought', 'cost_excavation_m3', 'maintenance_pct']) {
    assert.ok(ASSUMPTIONS[k]?.source, `${k} missing`);
  }
  assert.equal(pawCapacityMm(A), A.root_depth_mm * A.awc_fraction);
});

test('growth valuation (SPEC Stage 5 method): growth × utilisation, priced as the hay it replaces', () => {
  const a = { ...A, growth_summer: 30, grazing_utilisation: 0.5, hay_dm_fraction: 0.88, hay_wastage: 0.15, hay_price_normal: 300, hay_price_drought: 650 };
  const expected = (30 * 0.5) / 0.88 / 0.85 / 1000 * 300;
  assert.ok(Math.abs(valuePerHaDay(a, 'growth', false, 15) - expected) < 1e-9);
  assert.ok(valuePerHaDay(a, 'growth', true, 15) > valuePerHaDay(a, 'growth', false, 15), 'drought hay is dearer');
  assert.ok(valuePerHaDay(a, 'growth', false, 196) < valuePerHaDay(a, 'growth', false, 15), 'winter grows less');
  assert.equal(S.value_basis, 'growth', 'growth is the default basis');
});

// ---------------------------------------------------------------- soil feedback (SPEC §7.5)
test('soil feedback: organic matter builds with green years, within its floor and ceiling', () => {
  const wet = synth(365 * 12, { rain: 6, pan: 3 }); // green every day
  const run = simulate(wet, A, S, { mix: { pasture: 0, sealed: 0, gravel: 0, rail: 0 } });
  const gainPerYr = (run.somI[run.n - 1] - A.som_start_pct) / 12;
  assert.ok(Math.abs(gainPerYr - A.som_gain_rate) < 0.02, `gain ${gainPerYr.toFixed(3)} %/yr`);
  assert.ok(run.rootI[run.n - 1] === A.root_max_mm, 'roots reach their maximum after many green seasons');
  assert.ok(run.pawI[run.n - 1] > run.pawI[0], 'the bucket grows');
  const dry = simulate(synth(365 * 8, { rain: 0 }), A, S, { mix: { pasture: 0, sealed: 0, gravel: 0, rail: 0 } });
  assert.ok(dry.somB[dry.n - 1] < A.som_start_pct, 'mostly dormant years lose organic matter');
  assert.ok(dry.somB[dry.n - 1] >= A.som_min_pct && dry.rootB[dry.n - 1] >= A.root_start_mm);
});

test('soil feedback off reproduces a fixed bucket', () => {
  const run = simulate(CLIMATE, A, { ...S, soil_feedback: 'off' }, SITE);
  assert.ok(run.somI.every((x) => x === A.som_start_pct));
  assert.ok(run.pawI.every((x) => Math.abs(x - A.root_depth_mm * A.awc_fraction) < 1e-6));
});

test('irrigated paddock builds more organic matter than the baseline on the real record', () => {
  const sum = summarise(RUN, A);
  assert.ok(sum.somEndI > sum.somEndB, `irrigated ${sum.somEndI.toFixed(2)} vs baseline ${sum.somEndB.toFixed(2)}`);
});

test('catchment improvement trades pond inflow for soaking in', () => {
  const off = summarise(simulate(CLIMATE, A, S, SITE), A);
  const on = summarise(simulate(CLIMATE, A, { ...S, catchment_improves: 'on' }, SITE), A);
  assert.ok(on.capturedMLPerYr <= off.capturedMLPerYr, 'an improving catchment sends less water to the pond');
});

test('upstream inflow (a pond in series) adds to this pond\'s inflow', () => {
  const extra = new Float32Array(CLIMATE.n).fill(1);
  const run = simulate(CLIMATE, A, S, SITE, { inflowExtra: extra });
  assert.ok(Math.abs(run.inflow[100] - (run.runoff[100] + run.direct[100] + run.subsurface[100] + 1)) < 1e-4);
});
