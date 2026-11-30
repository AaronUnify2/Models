import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromMGA56, toMGA56 } from '../js/mga.js';

// reference values from pyproj (EPSG:4326 → EPSG:7856)
const REF = [
  [[151.83, -28.17], [385139.233, 6883411.934]],
  [[152.295, -28.335], [430897.208, 6865485.267]],
  [[151.4, -29.05], [344224.387, 6785418.477]],
  [[152.49, -27.95], [449832.012, 6908231.713]],
  [[150.9, -28.6], [294652.574, 6834527.715]],
];

test('lon/lat → MGA zone 56 matches pyproj to a centimetre', () => {
  for (const [ll, xy] of REF) {
    const [x, y] = toMGA56(...ll);
    assert.ok(Math.abs(x - xy[0]) < 0.01 && Math.abs(y - xy[1]) < 0.01, `${ll}: ${x}, ${y}`);
  }
});

test('MGA zone 56 → lon/lat round-trips', () => {
  for (const [ll, xy] of REF) {
    const [lng, lat] = fromMGA56(...xy);
    assert.ok(Math.abs(lng - ll[0]) < 1e-8 && Math.abs(lat - ll[1]) < 1e-8, `${xy}: ${lng}, ${lat}`);
  }
});
