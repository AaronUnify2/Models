import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASSUMPTIONS, SYSTEM_SETTINGS } from '../js/config/defaults.js';
import { prepareClimate } from '../js/sim/climate.js';
import {
  buildRegion, countsFor, damOfSites, herdSeries, pointInPolygon, pondsNeeded, regionResult, regionalDrought,
  siteGroups, spells, waterCheck, whatItTakes,
} from '../js/region.js';

const V = Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, a]) => [k, a.value]));
const S = Object.fromEntries(Object.entries(SYSTEM_SETTINGS).map(([k, a]) => [k, a.value]));
const FIELDS = ['lon', 'lat', 'score', 'expected_ML', 'catchment_m2', 'sealed_m2', 'gravel_m2', 'rail_m2',
  'dist_road_m', 'dist_watercourse_m', 'slope_pct', 'coarse', 'climate'];
// 40 synthetic sites over two climate points
const DATA = {
  fields: FIELDS,
  rows: Array.from({ length: 40 }, (_, i) => [151.8 + i * 0.001, -28.2, 50 + i, 0.5 + i * 0.1, 20000 + i * 3000, i % 2 ? 2000 : 200, 0, 0, 50, 300, 2, 0, i % 2]),
};
const CLIMATE = prepareClimate(JSON.parse(readFileSync(new URL('../data/climate_silo.json', import.meta.url), 'utf8')));

test('sites are grouped by climate, yield band and road share; every site gets one group', () => {
  const { groups, groupOf } = siteGroups(DATA, 4);
  assert.ok(groups.length >= 4 && groups.length <= 16);
  assert.equal(groups.reduce((a, g) => a + g.count, 0), 40);
  assert.ok([...groupOf].every((g) => g >= 0));
  for (const g of groups) {
    assert.ok(g.sites.every((i) => DATA.rows[i][12] === g.climate), 'one climate per group');
    const m = g.mix;
    assert.ok(Math.abs(m.pasture + m.sealed + m.gravel + m.rail - g.catchment_m2) < 1e-6, 'mix adds up to the catchment');
  }
});

test('spells and regional drought days', () => {
  assert.deepEqual(spells(Uint8Array.from([0, 1, 1, 0, 1, 1, 1, 0])), [[4, 6], [1, 2]]);
  const runs = [{ climate: 0, drought: Uint8Array.from([1, 1, 0]) }, { climate: 1, drought: Uint8Array.from([0, 1, 0]) }];
  assert.deepEqual([...regionalDrought(runs, 2, 3)], [1, 1, 0]);
});

test('destocking lowers the herd through a drought and rebuilds it after', () => {
  const dr = new Uint8Array(1000); dr.fill(1, 100, 400);
  const v = { ...V, region_herd_head: 1000, region_destock_frac: 0.3, region_destock_months: 3, region_restock_months: 6 };
  const h = herdSeries(dr, v, true);
  assert.equal(h[50], 1000);
  assert.ok(Math.abs(h[399] - 700) < 1);
  assert.ok(h[450] > 700 && h[450] < 1000);
  assert.equal(herdSeries(dr, v, false)[399], 1000);
});

test('the first N sites fill the best groups first', () => {
  const groups = [{ count: 3 }, { count: 5 }, { count: 2 }];
  assert.deepEqual([...countsFor(6, groups, [1, 0, 2])], [1, 5, 0]);
  assert.deepEqual([...countsFor(99, groups, [1, 0, 2])], [3, 5, 2]);
});

test('point in polygon handles holes', () => {
  const g = { type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]] };
  assert.ok(pointInPolygon(3, 3, g));
  assert.ok(!pointInPolygon(1.5, 1.5, g));
  assert.ok(!pointInPolygon(5, 5, g));
});

test('the regional result: hay avoided never exceeds the drought gap; more ponds never do worse', () => {
  const ctx = buildRegion([CLIMATE, CLIMATE], DATA, V, S);
  const r10 = regionResult(ctx, 10), r40 = regionResult(ctx, 40), r0 = regionResult(ctx, 0);
  assert.equal(r0.hayAvoidedT, 0);
  assert.equal(r0.capital, 0);
  assert.ok(r40.hayAvoidedT >= r10.hayAvoidedT);
  assert.ok(r40.capital > r10.capital);
  for (const y of r40.yearly) assert.ok(y.avoidedKg <= y.gapKg + 1e-6);
  assert.ok(r40.droughtShare >= 0 && r40.droughtShare <= 1);
  assert.ok(Math.abs(r40.storageML - 40 * 2.5) < 0.3, 'default kit is a 2.5 ML pond');
  // money: running total ends at the sum of the yearly flows
  const sum = r40.yearly.reduce((a, y) => a + y.flow, 0);
  assert.ok(Math.abs(sum - r40.net) < 1e-6 * Math.max(1, Math.abs(sum)));
});

test('ponds needed and what it takes', () => {
  const ctx = buildRegion([CLIMATE, CLIMATE], DATA, V, S);
  const need = pondsNeeded(ctx, [0.25, 1]);
  assert.equal(need.length, 2);
  for (const x of need) assert.ok(x.ponds === null || (x.ponds > 0 && x.ponds <= 40));
  const w = whatItTakes(ctx, [0.25, 0.5]);
  assert.ok(w.rows[1].ha > w.rows[0].ha && Math.abs(w.rows[1].ha - 2 * w.rows[0].ha) < 1e-6 * w.rows[1].ha);
  assert.ok(w.mlPerHa > 0 && w.rows[0].storedML > 0);
});

test('water check splits captured water by dam catchment', () => {
  const ctx = buildRegion([CLIMATE, CLIMATE], DATA, V, S);
  const dams = [{ properties: { name: 'Test Dam', inflow_ML_median: 1000, inflow_ML_mean: 2000 },
    geometry: { type: 'Polygon', coordinates: [[[151.79, -28.3], [151.815, -28.3], [151.815, -28.1], [151.79, -28.1], [151.79, -28.3]]] } }];
  const idx = damOfSites(DATA, dams);
  assert.equal(idx.filter((k) => k === 0).length, 15); // lon 151.800 … 151.814
  const w = waterCheck(ctx, 40, idx, dams, 50000);
  assert.ok(w.totalML > 0 && w.dams[0].capturedML > 0 && w.dams[0].capturedML < w.totalML);
  assert.ok(w.dams[0].pctHigh >= w.dams[0].pctLow);
});
