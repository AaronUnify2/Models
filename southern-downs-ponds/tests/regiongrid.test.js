import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mosaicGrid, tileName, tileOf, windowFor } from '../js/flow.js';
import { analyseFarm } from '../js/farm.js';
import { ASSUMPTIONS } from '../js/config/defaults.js';
import { toMGA56 } from '../js/mga.js';

// A small index: 1 km tiles of 10 × 10 cells (100 m), shaped like the real 5 km tiles of 500 × 500
const INDEX = { res_m: 100, tile_m: 1000, cells: 10, tiles: {} };
const X0 = 385000, Y0 = 6883000; // MGA, near Cunningham
for (const dx of [0, 1000, 2000]) for (const dy of [0, 1000, 2000]) INDEX.tiles[tileName(X0 + dx, Y0 + dy)] = [X0 + dx, Y0 + dy];
// every cell flows east (direction 3); the last column of the middle row flows nowhere
function eastTile() { return new Uint8Array(100).fill(3); }

test('the window around a point covers its tile and the neighbours', () => {
  const lng = 151.8299, lat = -28.17;
  const [x, y] = toMGA56(lng, lat);
  const { tx, ty } = tileOf(INDEX, lng, lat);
  assert.ok(x >= tx && x < tx + 1000 && y >= ty && y < ty + 1000);
  assert.deepEqual(windowFor(INDEX, [[lng, lat]]), [tx - 1000, ty - 1000, tx + 1000, ty + 1000]);
});

test('stitched tiles: rows run north to south and catchments cross tile edges', () => {
  const tiles = new Map(Object.keys(INDEX.tiles).map((n) => [n, eastTile()]));
  const g = mosaicGrid(INDEX, [X0, Y0, X0 + 2000, Y0 + 2000], tiles);
  assert.equal(g.W, 30); assert.equal(g.H, 30);
  // a cell in the east column of the middle row: everything west of it in that row drains to it
  const sink = 15 * 30 + 29;
  const c = g.catchment([sink]);
  assert.equal(c.cells.length, 30, 'the whole row, across three tiles');
  assert.equal(c.area_m2, 30 * 100 * 100);
  // lon/lat ↔ cell round trip through MGA
  const [lng, lat] = g.lngLatOf(sink);
  assert.equal(g.cellOf(lng, lat), sink);
  // the north-west tile sits in the top-left of the mosaic
  const [x, y] = toMGA56(...g.lngLatOf(0));
  assert.ok(Math.abs(x - (X0 + 50)) < 0.01 && Math.abs(y - (Y0 + 3000 - 50)) < 0.01);
});

test('a missing tile (outside the council area) has no flow', () => {
  const tiles = new Map([[tileName(X0, Y0), eastTile()]]);
  const g = mosaicGrid(INDEX, [X0, Y0, X0 + 1000, Y0 + 1000], tiles);
  assert.equal(g.dirOf(0), 0); // north-west tile not loaded
  assert.equal(g.dirOf((g.H - 1) * g.W), 3); // south-west tile loaded
});

test('ponds on different grids are analysed separately', () => {
  const values = Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, a]) => [k, a.value]));
  const tiles = new Map(Object.keys(INDEX.tiles).map((n) => [n, eastTile()]));
  const gA = mosaicGrid(INDEX, [X0, Y0, X0 + 2000, Y0 + 2000], tiles);
  const gB = mosaicGrid(INDEX, [X0, Y0, X0 + 2000, Y0 + 2000], tiles);
  const [lng, lat] = gA.lngLatOf(15 * 30 + 20);
  const ponds = [{ id: 'a', lng, lat, params: {} }, { id: 'b', lng: lng + 0.0025, lat, params: {} }];
  const same = analyseFarm(ponds, values, () => gA);
  assert.ok(same.info.get('b').upstream.includes('a') || same.info.get('a').upstream.includes('b'), 'same grid: one drains into the other');
  const apart = analyseFarm(ponds, values, (p) => (p.id === 'a' ? gA : gB));
  assert.deepEqual(apart.info.get('a').upstream, []);
  assert.deepEqual(apart.info.get('b').upstream, []);
  assert.equal(apart.info.get('a').grid, gA);
});
