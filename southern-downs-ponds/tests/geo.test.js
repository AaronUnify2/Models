// Planar geometry helpers used for the pond's road-reserve and watercourse warnings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceToLines, distanceToPolygons, distanceToRoadReserve, mPerDegLon, M_PER_DEG_LAT, pointInRing } from '../js/geo.js';

const LAT = -28.16, LNG = 151.8;
const east = (m) => LNG + m / mPerDegLon(LAT);
const north = (m) => LAT + m / M_PER_DEG_LAT;
const line = (coords, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
const square = (x0, y0, x1, y1, props = {}) => ({ type: 'Feature', properties: props,
  geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });

test('distance to a line, in metres', () => {
  const ns = line([[east(100), north(-500)], [east(100), north(500)]]);
  assert.ok(Math.abs(distanceToLines([LNG, LAT], [ns]) - 100) < 0.5);
  assert.ok(Math.abs(distanceToLines([LNG, LAT], [ns], () => 10) - 90) < 0.5, 'offset subtracts half-widths');
});

test('point in polygon and distance to polygon edges', () => {
  const sq = square(east(-10), north(-10), east(10), north(10));
  assert.ok(pointInRing([LNG, LAT], sq.geometry.coordinates[0]));
  assert.equal(distanceToPolygons([LNG, LAT], [sq]), 0);
  assert.ok(Math.abs(distanceToPolygons([east(40), LAT], [sq]) - 30) < 0.5);
});

test('road reserve distance takes the nearest of parcels, road surfaces and rail corridor', () => {
  const a = { road_width_sealed_m: 7, road_width_unsealed_m: 5, rail_reserve_width_m: 30 };
  const data = {
    parcels: { features: [square(east(200), north(-5), east(220), north(5), { parcel_typ: 'Road Type Parcel' }),
      square(east(-30), north(-5), east(-20), north(5), { parcel_typ: 'Lot Type Parcel' })] },
    roads: { features: [line([[east(60), north(-500)], [east(60), north(500)]], { class: 'Local', surface_type: 'Sealed' })] },
    rail: { features: [line([[east(-500), north(100)], [east(500), north(100)]])] },
  };
  // road surface edge at 60 − 3.5 = 56.5 m; rail reserve edge at 100 − 15 = 85 m; road parcel at 200 m; lot parcels ignored
  assert.ok(Math.abs(distanceToRoadReserve([LNG, LAT], data, a) - 56.5) < 0.5);
  assert.equal(distanceToRoadReserve([east(205), LAT], data, a), 0, 'inside a road parcel');
});
