// Optimiser and heat map (SPEC §8, §7.5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASSUMPTIONS, SYSTEM_SETTINGS } from '../js/config/defaults.js';
import { prepareClimate } from '../js/sim/climate.js';
import { simulate, summarise } from '../js/sim/engine.js';
import { pondValues } from '../js/farm.js';
import { maxArea, cheapestKit } from '../js/optimiser.js';
import { heatMapYears, waterFactor } from '../js/heatmap.js';

const A = Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, v]) => [k, v.value]));
const S = Object.fromEntries(Object.entries(SYSTEM_SETTINGS).map(([k, v]) => [k, v.value]));
const climate = prepareClimate(JSON.parse(readFileSync(new URL('../data/climate_silo.json', import.meta.url), 'utf8')));
const MIX = { pasture: 60000, sealed: 6000, gravel: 0, rail: 0 }; // a road-fed catchment
const pond = { id: 'p', params: {} };
const meets = (ha) => summarise(simulate(climate, pondValues(A, { params: { irrigated_area_ha: ha } }), S, { mix: MIX }), A).meetsTarget;

test('max area: the answer survives the record, a little more does not', () => {
  const r = maxArea(climate, A, S, pond, MIX);
  if (r.area === 0) { assert.ok(!meets(0.02)); return; }
  assert.ok(meets(r.area), `${r.area} ha should survive`);
  assert.ok(!meets(r.area * 1.03), 'and 3% more should not');
});

test('the drought reserve makes a bigger tank more reliable, not less', () => {
  const rel = (tank, reserve) => summarise(simulate(climate, pondValues(A, { params: { tank_kL: tank, irrigated_area_ha: 0.3, smart_reserve_frac: reserve } }), S, { mix: MIX }), A).reliabilityPct;
  assert.ok(rel(90, 0.5) >= rel(10, 0.5), 'with the reserve, 90 kL beats 10 kL');
  assert.ok(rel(90, 0.5) >= rel(90, 0), 'and the reserve helps survival');
});

test('cheapest kit for a small area meets the target and is the cheapest that did', () => {
  const r = cheapestKit(climate, A, S, pond, MIX, 0.05);
  assert.ok(r.points.length > 10);
  if (r.best) {
    assert.ok(r.best.meets);
    for (const p of r.points) if (p.meets) assert.ok(p.cost >= r.best.cost - 1e-6);
  }
});

test('heat map: cells near sprinklers vary ±15%, ring gets little, irrigated cells build more organic matter', () => {
  assert.ok(Math.abs(waterFactor(0, 0, 40, 18) - 1.15) < 1e-9);
  assert.equal(waterFactor(48, 0, 40, 18), 0);
  const v = pondValues(A, { params: { irrigated_area_ha: 0.1 } });
  const run = simulate(climate, v, S, { mix: MIX });
  const h = heatMapYears(climate, run, v, pond);
  const last = h.years.length - 1;
  const centre = h.som[last * h.n * h.n + Math.floor(h.n / 2) * h.n + Math.floor(h.n / 2)];
  assert.ok(Number.isFinite(centre));
  assert.ok(centre >= h.baseSom[last] - 1e-6, `irrigated cell ${centre} vs baseline ${h.baseSom[last]}`);
  assert.equal(h.years[0], 1990);
});
