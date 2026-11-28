// Several ponds: per-pond settings, series detection and routing, the score.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASSUMPTIONS, SYSTEM_SETTINGS } from '../js/config/defaults.js';
import { prepareClimate } from '../js/sim/climate.js';
import { createFlowGrid } from '../js/flow.js';
import { analyseFarm, farmTotals, pondScore, pondValues, runFarm, surfaceForSize, pondGeometryFor } from '../js/farm.js';
import { decodeGreyPng } from './helpers/png.js';

const root = new URL('../', import.meta.url);
const A = Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, v]) => [k, v.value]));
const S = Object.fromEntries(Object.entries(SYSTEM_SETTINGS).map(([k, v]) => [k, v.value]));
const meta = JSON.parse(readFileSync(new URL('data/terrain.json', root), 'utf8')).flowgrid;
const grid = createFlowGrid(decodeGreyPng(readFileSync(new URL('data/flowgrid.png', root))).bytes, meta);
const climate = prepareClimate(JSON.parse(readFileSync(new URL('data/climate_silo.json', root), 'utf8')));
const cands = JSON.parse(readFileSync(new URL('data/candidates.geojson', root), 'utf8')).features;

test('pond size in ML sets the surface area', () => {
  const v = pondValues(A, { params: { pond_size_ML: 2.5 } });
  assert.ok(Math.abs(pondGeometryFor(v).capacity - 2500) < 5);
  assert.ok(surfaceForSize(1, 2.5, 3, 2) < surfaceForSize(2, 2.5, 3, 2));
});

test('per-pond settings override shared ones without changing them', () => {
  const v = pondValues(A, { params: { tank_kL: 90 } });
  assert.equal(v.tank_kL, 90);
  assert.equal(A.tank_kL, ASSUMPTIONS.tank_kL.value);
  assert.equal(v.hay_price_normal, A.hay_price_normal);
});

// two ponds on one flow line, ~600 m apart
const inner = (f) => { const c = grid.cellOf(...f.geometry.coordinates); const r = Math.floor(c / grid.W), k = c % grid.W;
  return r > 600 && r < grid.H - 600 && k > 600 && k < grid.W - 600; };
const upF = cands.find((x) => x.properties.catchment_m2 > 40000 && x.properties.catchment_m2 < 120000 && inner(x));
const path = grid.downstream(grid.cellOf(...upF.geometry.coordinates), 700);
const [dlng, dlat] = grid.lngLatOf(path[path.length - 1]);
const SMALL = { pond_size_ML: 0.5 }; // small footprints so the two don't overlap
const series = [
  { id: 'a', name: 'Pond 1', lng: upF.geometry.coordinates[0], lat: upF.geometry.coordinates[1], params: SMALL },
  { id: 'b', name: 'Pond 2', lng: dlng, lat: dlat, params: SMALL },
];

test('ponds on the same flow line are found to be in series, upstream first', () => {
  const an = analyseFarm(series, A, grid);
  assert.deepEqual(an.info.get('b').upstream, ['a']);
  assert.deepEqual(an.order, ['a', 'b']);
  assert.ok(an.info.get('a').overflowInto.includes('b'));
});

test("the downstream pond gets the upstream pond's spill, not its catchment, and both break the rule", () => {
  const an = analyseFarm(series, A, grid);
  const res = runFarm(climate, series, A, S, an);
  const a = res.get('a'), b = res.get('b');
  const spillA = a.run.spill.reduce((t, x) => t + x, 0);
  const upB = b.run.upstream.reduce((t, x) => t + x, 0);
  assert.ok(Math.abs(spillA - upB) < 1, 'upstream spill arrives downstream');
  const alone = analyseFarm([series[1]], A, grid).info.get('b').area_m2;
  assert.ok(an.info.get('b').area_m2 < alone, "its own catchment excludes the upstream pond's");
  for (const r of [a, b]) {
    assert.equal(r.rules.find((x) => x.key === 'connected').ok, false);
    assert.ok(r.score.score <= 40 && r.score.broken, 'a broken rule caps the score at 40');
  }
});

test('separate ponds are not connected, and farm totals add up', () => {
  const other = cands.find((x) => inner(x) && Math.abs(x.geometry.coordinates[0] - series[0].lng) > 0.01);
  const ponds = [series[0], { id: 'c', name: 'Pond 3', lng: other.geometry.coordinates[0], lat: other.geometry.coordinates[1], params: SMALL }];
  const an = analyseFarm(ponds, A, grid);
  assert.equal(an.info.get('c').upstream.length, 0);
  const res = runFarm(climate, ponds, A, S, an);
  assert.equal(res.get('c').rules.find((x) => x.key === 'connected').ok, true);
  const t = farmTotals(res);
  assert.equal(t.ponds, 2);
  assert.ok(Math.abs(t.capital - (res.get('a').cost.total + res.get('c').cost.total)) < 1e-6);
});

test('pond score: weights 50/30/20, each part 0–1', () => {
  const sum = { reliabilityPct: 100, extraGreenPerYr: 150, somStart: 2, somEndI: 3, valuePerYr: 2000 };
  const cost = { total: 20000, maintenancePerYr: 1000 };
  const s = pondScore(sum, cost, A, []);
  assert.ok(Math.abs(s.score - 100) < 1e-9);
  const half = pondScore({ ...sum, reliabilityPct: 50 }, cost, A, []);
  assert.ok(Math.abs(half.score - 75) < 1e-9, 'half the water part costs 25 points');
});
