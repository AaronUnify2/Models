// The layer registry must match the data on disk and the design tokens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildRegistry, describe, DRAW_ORDER, ROW_ORDER, GROUP_ORDER, landuseClasses } from '../js/layers.js';
import { ASSUMPTIONS } from '../js/config/defaults.js';
import { assumptionValues } from '../js/state.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const ctx = {
  terrain: json('data/terrain.json'),
  stats: json('data/stats.json'),
  values: assumptionValues(ASSUMPTIONS),
  imagery: 'qld',
  contourMode: '5',
};
const tok = new Proxy({ theme: 'dark' }, { get: (t, k) => (k in t ? t[k] : '#123456') });
const registry = buildRegistry(ctx);
const css = readFileSync(join(root, 'css/app.css'), 'utf8');

test('draw order and panel order name every entry exactly once', () => {
  const ids = registry.map((e) => e.id).sort();
  assert.deepEqual([...DRAW_ORDER].sort(), ids);
  assert.deepEqual([...ROW_ORDER].sort(), ids);
  for (const e of registry) assert.ok(GROUP_ORDER.includes(e.group), `${e.id}: unknown group ${e.group}`);
});

test('map layer ids are unique', () => {
  const all = registry.flatMap((e) => e.layers(tok).map((l) => l.id));
  assert.equal(new Set(all).size, all.length);
});

test('every local data file a layer loads exists', () => {
  for (const e of registry) {
    for (const [sid, src] of Object.entries(e.sources())) {
      const url = typeof src.data === 'string' ? src.data : src.url;
      if (url && !/^https?:/.test(url)) assert.ok(existsSync(join(root, url)), `${e.id}/${sid}: missing ${url}`);
    }
  }
  assert.ok(existsSync(join(root, 'data/contours_1m.geojson')), 'on-demand 1 m contours missing');
});

test('every layer references a source some entry defines', () => {
  const sources = new Set(registry.flatMap((e) => Object.keys(e.sources())));
  for (const e of registry) for (const l of e.layers(tok)) assert.ok(sources.has(l.source), `${l.id}: no source ${l.source}`);
});

test('swatch colours are real design tokens', () => {
  for (const e of registry) {
    if (e.swatchToken) assert.match(css, new RegExp(`--${e.swatchToken}:`), `${e.id}: --${e.swatchToken} not in app.css`);
  }
});

test('every clickable layer has a tooltip and a card', () => {
  // site markers get their own breakdown card (ui.js), so only need a tooltip
  const site = { id: 7, rank: 1, score: 88, fills: 1.5, props: { dem: 'lidar', dist_road_m: 12 } };
  const sctx = { ...ctx, sitesById: new Map([[7, site]]) };
  for (const e of registry) {
    for (const id of e.interactive ?? []) {
      const d = describe(id, { id: 7 }, sctx);
      if (id.startsWith('sites-')) assert.match(d?.tip ?? '', /#1/, `${id}: missing tooltip`);
      else assert.ok(d?.tip && d?.card?.title, `${id}: missing description`);
    }
  }
});

test('watercourse card mentions the current buffer value', () => {
  const d = describe('wim-line', { name: 'Test Creek' }, { ...ctx, values: { ...ctx.values, watercourse_buffer_m: 120 } });
  assert.match(d.card.note, /120 m/);
});

test('land use classes: grazing codes highlighted, everything else classified', () => {
  const cls = landuseClasses(['2.1', '3.2', '4.2']);
  const key = (code) => cls.find((c) => c.test(code)).key;
  assert.equal(key('2.1.0'), 'grazing');
  assert.equal(key('3.2.0'), 'grazing');
  assert.equal(key('4.2.0'), 'grazing');
  assert.equal(key('3.3.0'), 'cropping');
  assert.equal(key('4.3.0'), 'irrigated');
  assert.equal(key('5.4.3'), 'intensive');
  assert.equal(key('9.9.9'), 'other');
});

test('hillshade has four corner coordinates inside Queensland', () => {
  const c = ctx.terrain.hillshade_corners;
  assert.equal(c.length, 4);
  for (const [x, y] of c) { assert.ok(x > 137 && x < 154); assert.ok(y > -29.5 && y < -9); }
});

test('layer labels follow live assumption changes (regression)', () => {
  const live = { ...ctx, values: { ...ctx.values } };
  const reg = buildRegistry(live);
  const wim = reg.find((e) => e.id === 'wim');
  assert.match(wim.sub(), /50 m/);
  live.values = { ...live.values, watercourse_buffer_m: 200 };
  assert.match(wim.sub(), /200 m/);
});

test('3D terrain tiles exist for every zoom the source declares', () => {
  const t = ctx.terrain.terrain_tiles;
  assert.ok(t, 'terrain.json has no terrain_tiles');
  for (let z = t.minzoom; z <= t.maxzoom; z++) {
    assert.ok(existsSync(join(root, 'data/terrain-rgb', String(z))), `no tiles at zoom ${z}`);
  }
});

test('public parcel data carries no lot/plan numbers (privacy)', () => {
  const parcels = json('data/parcels.geojson');
  for (const f of parcels.features) {
    for (const k of ['lotplan', 'lot', 'plan', 'lot_area']) assert.ok(!(k in f.properties), `parcel has ${k}`);
  }
  const d = describe('parcels-fill', { lotplan: '1RP000001', tenure: 'Freehold' }, ctx);
  assert.doesNotMatch(JSON.stringify(d), /1RP000001/, 'parcel tooltip/card must not show lot/plan');
});
