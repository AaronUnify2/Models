// Site-finder scoring (SPEC §6): pure functions, no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASSUMPTIONS, SITEFINDER_SETTINGS } from '../js/config/defaults.js';
import { assumptionValues } from '../js/state.js';
import {
  catchmentFit, catchmentMix, expectedML, factorScores, filterReason, fillsPerYear, pondRadiusM,
  runSiteFinder, scoreSite, suppress,
} from '../js/sitefinder.js';

// fixtures below are sized for a 1 ML reference pond (logic tests, not defaults)
const V = { ...assumptionValues(ASSUMPTIONS), sf_reference_pond_ML: 1, runoff_pasture: 0.08 };
const S = Object.fromEntries(Object.entries(SITEFINDER_SETTINGS).map(([k, x]) => [k, x.value]));
const site = (over = {}) => ({
  id: 1, catchment_m2: 30000, sealed_m2: 0, gravel_m2: 0, rail_m2: 0, dist_road_m: 20, dist_reserve_m: 60, dist_watercourse_m: 400,
  dist_drain_m: null, grazing: true, slope_pct: 2, parcel_id: 5, dem: 'lidar', ...over,
});
const feature = (p, lon = 151.8, lat = -28.16) => ({ type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: [lon, lat] } });

test('expected yield: rain × Σ(area × runoff coefficient), in ML', () => {
  const v = { ...V, median_annual_rain_mm: 600, runoff_pasture: 0.1, runoff_sealed: 0.8, runoff_gravel: 0.5, runoff_rail: 0.3 };
  // 1 ha pasture → 600 mm × 0.1 × 10 000 m² = 600 m³ = 0.6 ML
  assert.equal(Math.round(expectedML(site({ catchment_m2: 10000 }), v) * 1000) / 1000, 0.6);
  // swap 1 000 m² of pasture for sealed road: +600 mm × (0.8 − 0.1) × 1000 m² = +0.42 ML
  const withRoad = expectedML(site({ catchment_m2: 10000, sealed_m2: 1000 }), v);
  assert.equal(Math.round(withRoad * 1000) / 1000, 1.02);
});

test('catchment mix never goes negative', () => {
  const m = catchmentMix(site({ catchment_m2: 100, sealed_m2: 80, gravel_m2: 40 }));
  assert.equal(m.pasture, 0);
});

test('catchment fit: full marks for 1–3 fills, zero at ½ and 6, tapering between', () => {
  assert.equal(catchmentFit(1), 1);
  assert.equal(catchmentFit(3), 1);
  assert.equal(catchmentFit(0.5), 0);
  assert.equal(catchmentFit(6), 0);
  assert.equal(catchmentFit(0), 0);
  assert.ok(catchmentFit(0.75) > 0 && catchmentFit(0.75) < 1);
  assert.ok(catchmentFit(4.5) > 0 && catchmentFit(4.5) < 1);
});

test('pond clearance radius is half the footprint diagonal', () => {
  // 1 ML at 1.5 m average depth = 666.7 m²; square → side 25.8 m, half-diagonal 18.3 m
  assert.ok(Math.abs(pondRadiusM({ sf_reference_pond_ML: 1, sf_pond_avg_depth_m: 1.5, pond_aspect: 1 }) - 18.26) < 0.05);
  // 2:1 → 36.5 × 18.3 m, half-diagonal 20.4 m
  assert.ok(Math.abs(pondRadiusM({ sf_reference_pond_ML: 1, sf_pond_avg_depth_m: 1.5, pond_aspect: 2 }) - 20.41) < 0.05);
});

test('buffer filter includes the pond footprint, not just the centre point', () => {
  const v = { ...V, watercourse_buffer_m: 50 };
  const r = pondRadiusM(v);
  assert.equal(filterReason(site({ dist_watercourse_m: 50 + r - 1 }), v, S), 'buffer');
  assert.equal(filterReason(site({ dist_watercourse_m: 50 + r + 1, catchment_m2: 30000 }), v, S), null);
  // with no buffer, the footprint still can't overlap the watercourse
  assert.equal(filterReason(site({ dist_watercourse_m: r - 1 }), { ...v, watercourse_buffer_m: 0 }, S), 'buffer');
});

test('other filters: road distance, catchment range, slope, grazing, coarse, property', () => {
  assert.equal(filterReason(site({ dist_road_m: V.sf_max_road_dist_m + 1 }), V, S), 'road');
  assert.equal(filterReason(site({ catchment_m2: (V.sf_max_catchment_ha + 1) * 1e4 }), V, S), 'catchment_max');
  assert.equal(filterReason(site({ catchment_m2: 1000 }), V, S), 'catchment_min');
  assert.equal(filterReason(site({ slope_pct: V.sf_max_slope_pct + 1 }), V, S), 'slope');
  assert.equal(filterReason(site({ grazing: false }), V, S), 'landuse');
  assert.equal(filterReason(site({ grazing: false }), V, { ...S, grazing_only: false }), null);
  assert.equal(filterReason(site({ dem: 'coarse' }), V, { ...S, show_coarse: false }), 'coarse');
  assert.equal(filterReason(site({ parcel_id: 9 }), V, { ...S, within_property: true }, { selectedParcel: 5 }), 'property');
  assert.equal(filterReason(site({ parcel_id: 9 }), V, { ...S, within_property: true }, { selectedParcel: null }), null);
});

test('factor scores: road and slope ramp to zero at the limits; drain bonus only in its window', () => {
  const f0 = factorScores(site({ dist_road_m: 0, slope_pct: 0 }), V);
  assert.equal(f0.road, 1); assert.equal(f0.slope, 1);
  const f1 = factorScores(site({ dist_road_m: V.sf_max_road_dist_m, slope_pct: V.sf_max_slope_pct }), V);
  assert.equal(f1.road, 0); assert.equal(f1.slope, 0);
  assert.equal(factorScores(site({ dist_drain_m: 50 }), V).drain, 1);
  assert.equal(factorScores(site({ dist_drain_m: 5 }), V).drain, 0);
  assert.equal(factorScores(site({ dist_drain_m: null }), V).drain, 0);
});

test('score is 0–100; property weight only counts once a property is selected', () => {
  const perfect = site({ dist_road_m: 0, slope_pct: 0, dist_drain_m: 50, catchment_m2: 30000 });
  assert.ok(fillsPerYear(perfect, V) >= 1 && fillsPerYear(perfect, V) <= 3, 'fixture should be a 1–3 fill site');
  assert.equal(Math.round(scoreSite(perfect, V).score), 100);
  const outside = scoreSite(perfect, V, { selectedParcel: 99 });
  assert.ok(outside.score < 100);
  assert.equal(Math.round(scoreSite(perfect, V, { selectedParcel: 5 }).score), 100);
  const zero = Object.fromEntries(Object.keys(V).filter((k) => k.startsWith('w_')).map((k) => [k, 0]));
  assert.equal(scoreSite(perfect, { ...V, ...zero }).score, 0);
});

test('contributions add up to the score', () => {
  const r = scoreSite(site({ dist_drain_m: 40 }), V);
  const sum = Object.values(r.contributions).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - r.score) < 1e-9);
});

test('suppression keeps the best site within the radius', () => {
  const a = { id: 1, coord: [151.8, -28.16] };
  const b = { id: 2, coord: [151.8003, -28.16] }; // ~30 m east
  const c = { id: 3, coord: [151.801, -28.16] };  // ~100 m east
  assert.deepEqual(suppress([a, b, c], 50).map((x) => x.id), [1, 3]);
  assert.deepEqual(suppress([a, b, c], 20).map((x) => x.id), [1, 2, 3]);
});

test('runSiteFinder: ranks best first, deterministic, and never returns a site inside the buffer', () => {
  const feats = [
    feature(site({ id: 1, dist_road_m: 100 }), 151.80, -28.16),
    feature(site({ id: 2, dist_road_m: 5, dist_drain_m: 40 }), 151.81, -28.16),
    feature(site({ id: 3, dist_watercourse_m: 20 }), 151.82, -28.16),
  ];
  const r1 = runSiteFinder(feats, V, S, {}, 50);
  const r2 = runSiteFinder(feats, V, S, {}, 50);
  assert.deepEqual(r1.sites.map((x) => x.id), [2, 1]);
  assert.deepEqual(r1.sites.map((x) => x.id), r2.sites.map((x) => x.id));
  assert.deepEqual(r1.sites.map((x) => x.rank), [1, 2]);
  assert.equal(r1.excluded.buffer, 1);
});

test('on the real candidates, no result sits within the buffer plus footprint (any buffer)', () => {
  const fc = JSON.parse(readFileSync(new URL('../data/candidates.geojson', import.meta.url), 'utf8'));
  for (const buffer of [0, 50, 200]) {
    const v = { ...V, watercourse_buffer_m: buffer };
    const { sites } = runSiteFinder(fc.features, v, S, {}, 50);
    assert.ok(sites.length > 0, `no sites at ${buffer} m`);
    for (const x of sites) {
      const d = x.props.dist_watercourse_m ?? Infinity;
      assert.ok(d - pondRadiusM(v) >= buffer, `site ${x.id} is ${d} m from a watercourse with a ${buffer} m buffer`);
    }
  }
});

test('pre-filter in data prep is wider than the live sliders allow', () => {
  assert.ok(ASSUMPTIONS.candidate_max_catchment_ha.value >= ASSUMPTIONS.sf_max_catchment_ha.max);
});

test('the pond footprint plus setback must clear the road reserve', () => {
  const v = { ...V, sf_road_setback_m: 5 };
  const r = pondRadiusM(v);
  assert.equal(filterReason(site({ dist_reserve_m: r + 4 }), v, S), 'reserve');
  assert.equal(filterReason(site({ dist_reserve_m: r + 6 }), v, S), null);
  assert.equal(filterReason(site({ dist_reserve_m: null }), v, S), null, 'older data without the field is not filtered');
});

test('on the real candidates, no result reaches into the road reserve', () => {
  const fc = JSON.parse(readFileSync(new URL('../data/candidates.geojson', import.meta.url), 'utf8'));
  const v = assumptionValues(ASSUMPTIONS);
  const { sites } = runSiteFinder(fc.features, v, S, {}, 50);
  assert.ok(sites.length > 0);
  for (const x of sites) assert.ok(x.props.dist_reserve_m - pondRadiusM(v) >= v.sf_road_setback_m, `site ${x.id}`);
});
