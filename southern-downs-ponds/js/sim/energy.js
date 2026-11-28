// Solar, battery and pump energy (SPEC §7.2). No DOM.

export const pvKWh = (radiationMJ, pvW, performanceRatio) => (pvW / 1000) * (radiationMJ / 3.6) * performanceRatio;

// Energy to lift 1 m³ through `head` metres at a wire-to-water efficiency.
export const pumpKWhPerM3 = (head, eff) => (9.81 * head) / (3600 * eff);

export const pressureHeadM = (kPa, extraHead) => kPa / 9.81 + extraHead;

// One day's energy: PV plus battery above its reserve. `use(kWhAvailable)`
// returns kWh actually used. Returns the new state of charge and the split.
export function battery(state, pv, capacity, minSoc) {
  const reserve = capacity * minSoc;
  return {
    available: pv + Math.max(0, state - reserve),
    settle(used) {
      const fromPv = Math.min(pv, used);
      const fromBattery = used - fromPv;
      const charged = Math.min(capacity - (state - fromBattery), pv - fromPv);
      const soc = state - fromBattery + Math.max(0, charged);
      return { soc: Math.max(0, Math.min(capacity, soc)), fromPv, fromBattery, curtailed: pv - fromPv - Math.max(0, charged) };
    },
  };
}
