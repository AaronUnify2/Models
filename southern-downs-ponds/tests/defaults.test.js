// Every assumption must be visible, adjustable and sourced (SPEC §9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASSUMPTIONS, DISPLAY, SOIL_AWC_BY_ORDER, awcForOrder, assumptionGroups } from '../js/config/defaults.js';
import { readFileSync } from 'node:fs';

test('every assumption has value, unit, range, label, group, note and source', () => {
  for (const [key, a] of Object.entries(ASSUMPTIONS)) {
    for (const field of ['value', 'unit', 'min', 'max', 'label', 'group', 'note', 'source']) {
      assert.ok(a[field] !== undefined && a[field] !== '', `${key} is missing ${field}`);
    }
    assert.equal(typeof a.value, 'number', `${key}.value should be a number`);
    assert.ok(a.min < a.max, `${key}: min must be below max`);
    assert.ok(a.value >= a.min && a.value <= a.max, `${key}: default ${a.value} outside ${a.min}–${a.max}`);
    if (a.step) {
      const steps = (a.value - a.min) / a.step;
      assert.ok(Math.abs(steps - Math.round(steps)) < 1e-9, `${key}: default not on a step`);
    }
  }
});

test('water rules are flagged as unconfirmed placeholders', () => {
  for (const key of ['watercourse_buffer_m', 'max_pond_capacity_ML']) {
    assert.equal(ASSUMPTIONS[key].placeholder, true, `${key} must be marked placeholder`);
  }
});

test('spec defaults: 50 m buffer (0–500 m) and 5 ML per pond', () => {
  assert.equal(ASSUMPTIONS.watercourse_buffer_m.value, 50);
  assert.equal(ASSUMPTIONS.watercourse_buffer_m.min, 0);
  assert.equal(ASSUMPTIONS.watercourse_buffer_m.max, 500);
  assert.equal(ASSUMPTIONS.max_pond_capacity_ML.value, 5);
});

test('assumptionGroups lists every assumption exactly once', () => {
  const listed = [...assumptionGroups().values()].flat().map(([k]) => k);
  assert.deepEqual(listed.sort(), Object.keys(ASSUMPTIONS).sort());
});

test('imagery default exists and tile URLs are https', () => {
  assert.ok(DISPLAY.imagery.sources[DISPLAY.imagery.default]);
  for (const s of Object.values(DISPLAY.imagery.sources)) {
    for (const t of s.tiles) assert.match(t, /^https:\/\/.+\{z\}.+\{y\}.+\{x\}/);
    assert.ok(s.attribution, 'imagery needs attribution');
  }
});

test('every soil order in the area has a plant-available water value within the assumption range', () => {
  const soils = JSON.parse(readFileSync(new URL('../data/soils.geojson', import.meta.url), 'utf8')).features;
  const r = ASSUMPTIONS.awc_fraction;
  for (const f of soils) {
    const v = awcForOrder(f.properties.order, null);
    assert.ok(v !== null, `no value for ${f.properties.order}`);
    assert.ok(v >= r.min && v <= r.max, `${f.properties.order}: ${v}`);
  }
  assert.equal(awcForOrder('Unknown', 0.15), 0.15);
  assert.ok(SOIL_AWC_BY_ORDER.source);
});
