import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assumptionValues, clampAssumption, createStore } from '../js/state.js';
import { ASSUMPTIONS } from '../js/config/defaults.js';

test('clampAssumption keeps values inside the range and on the step', () => {
  const spec = { min: 0, max: 500, step: 10 };
  assert.equal(clampAssumption(spec, -20), 0);
  assert.equal(clampAssumption(spec, 999), 500);
  assert.equal(clampAssumption(spec, 47), 50);
  assert.equal(clampAssumption({ min: 0.5, max: 20, step: 0.5 }, 5.2), 5);
});

test('assumptionValues returns the defaults keyed by name', () => {
  const v = assumptionValues(ASSUMPTIONS);
  assert.equal(v.watercourse_buffer_m, 50);
  assert.equal(Object.keys(v).length, Object.keys(ASSUMPTIONS).length);
});

test('store notifies subscribers with new and previous state', () => {
  const s = createStore({ a: 1, b: { c: 2 } });
  const calls = [];
  s.subscribe((next, prev) => calls.push([next.a, prev.a]));
  s.set({ a: 2 });
  s.set((st) => ({ a: st.a + 1 }));
  assert.deepEqual(calls, [[2, 1], [3, 2]]);
  assert.equal(s.get().b.c, 2);
});

test('store does not share the initial object', () => {
  const init = { visible: { x: true } };
  const s = createStore(init);
  init.visible.x = false;
  assert.equal(s.get().visible.x, true);
});
