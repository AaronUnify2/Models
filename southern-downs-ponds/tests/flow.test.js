// Flow directions in the browser: catchments, downstream paths, ponds in series.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFlowGrid } from '../js/flow.js';
import { decodeGreyPng } from './helpers/png.js';

const root = new URL('../', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('data/terrain.json', root), 'utf8')).flowgrid;
const png = decodeGreyPng(readFileSync(new URL('data/flowgrid.png', root)));
const grid = createFlowGrid(png.bytes, meta);
const cands = JSON.parse(readFileSync(new URL('data/candidates.geojson', root), 'utf8')).features;

test('grid matches its metadata and lon/lat round-trips to the same cell', () => {
  assert.equal(png.width, meta.width); assert.equal(png.height, meta.height);
  for (const f of cands.slice(0, 50)) {
    const cell = grid.cellOf(...f.geometry.coordinates);
    assert.ok(cell >= 0);
    assert.equal(grid.cellOf(...grid.lngLatOf(cell)), cell);
  }
});

test('catchment traced upslope reproduces the site-finder at candidate spots', () => {
  const sample = cands.filter((_, i) => i % 97 === 0);
  for (const f of sample) {
    const c = grid.catchment([grid.cellOf(...f.geometry.coordinates)]);
    const p = f.properties;
    assert.ok(Math.abs(c.area_m2 - p.catchment_m2) <= 8, `id ${p.id}: ${c.area_m2} vs ${p.catchment_m2}`);
    assert.ok(Math.abs(c.mix.sealed - p.sealed_m2) <= 8 && Math.abs(c.mix.rail - p.rail_m2) <= 8, `id ${p.id}: surface mix`);
  }
});

test('downstream path only goes downhill-ward and grows the catchment', () => {
  // a spot well inside the grid, so the path doesn't run off its edge
  const inner = (f) => { const c = grid.cellOf(...f.geometry.coordinates); const r = Math.floor(c / grid.W), k = c % grid.W;
    return r > 600 && r < grid.H - 600 && k > 600 && k < grid.W - 600; };
  const f = cands.find((x) => x.properties.catchment_m2 > 20000 && x.properties.catchment_m2 < 60000 && inner(x));
  const start = grid.cellOf(...f.geometry.coordinates);
  const path = grid.downstream(start, 400);
  assert.ok(path.length > 50);
  const a0 = grid.catchment([path[0]]).area_m2, a1 = grid.catchment([path[path.length - 1]]).area_m2;
  assert.ok(a1 >= a0, 'catchment never shrinks going downstream');
});

test('a downstream pond stops at an upstream pond and reports it', () => {
  const f = cands.find((x) => x.properties.catchment_m2 > 30000 && x.properties.catchment_m2 < 80000);
  const up = grid.cellOf(...f.geometry.coordinates);
  const path = grid.downstream(up, 600);
  const down = path[path.length - 1];
  const whole = grid.catchment([down]);
  const blocked = new Map([[up, 'A']]);
  const own = grid.catchment([down], blocked);
  assert.deepEqual(own.upstream, ['A'], 'the upstream pond is found');
  const upCatch = grid.catchment([up]).area_m2;
  assert.ok(Math.abs(whole.area_m2 - own.area_m2 - upCatch) <= grid.cellM2 * 2, 'its catchment is excluded');
});
