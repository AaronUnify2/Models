// A tiny observable store for app state. No DOM here.

export function createStore(initial) {
  let state = structuredClone(initial);
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      const prev = state;
      state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
      for (const fn of listeners) fn(state, prev);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

// Current values of every assumption, keyed by name.
export function assumptionValues(assumptions) {
  return Object.fromEntries(Object.entries(assumptions).map(([k, spec]) => [k, spec.value]));
}

// Clamp and snap a value to an assumption's range and step.
export function clampAssumption(spec, value) {
  const v = Math.min(spec.max, Math.max(spec.min, Number(value)));
  if (!spec.step) return v;
  const snapped = Math.round((v - spec.min) / spec.step) * spec.step + spec.min;
  return Number(snapped.toFixed(6));
}
