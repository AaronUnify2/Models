import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundsOf, regionSitesGeoJSON, regionSummaryText } from '../js/regionsites.js';

const DATA = {
  fields: ['lon', 'lat', 'score', 'expected_ML', 'catchment_m2', 'sealed_m2', 'gravel_m2', 'rail_m2',
    'dist_road_m', 'dist_watercourse_m', 'slope_pct', 'coarse', 'climate'],
  rows: [
    [152.0, -28.2, 91.5, 2.4, 60000, 1500, 0, 0, 40, 300, 2.1, 0, 1],
    [151.9, -28.6, 55.0, 0.9, 20000, 0, 800, 0, 120, null, 4.0, 1, 0],
  ],
  summary: { sites: 2, lidar_sites: 1, climate_points: [{ name: 'Warwick' }, { name: 'Stanthorpe' }] },
};

test('region rows become ranked point features with the climate town named', () => {
  const fc = regionSitesGeoJSON(DATA);
  assert.equal(fc.features.length, 2);
  assert.deepEqual(fc.features[0].geometry.coordinates, [152.0, -28.2]);
  assert.equal(fc.features[0].properties.rank, 1);
  assert.equal(fc.features[0].properties.town, 'Stanthorpe');
  assert.equal(fc.features[1].properties.coarse, 1);
});

test('summary text gives the site count and LiDAR share', () => {
  assert.equal(regionSummaryText(DATA.summary), '2 sites · 50% on LiDAR, the rest ≈');
  assert.equal(regionSummaryText(null), '');
});

test('bounds of a polygon collection', () => {
  const fc = { features: [{ geometry: { type: 'MultiPolygon', coordinates: [[[[151, -29], [152.5, -29], [152.5, -27.9], [151, -29]]]] } }] };
  assert.deepEqual(boundsOf(fc), [151, -29, 152.5, -27.9]);
});
