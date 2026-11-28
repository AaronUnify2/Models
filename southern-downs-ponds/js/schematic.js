// The live schematic (SPEC §5A.5): pond → pump → tank → pump → sprinklers,
// with the sun and battery above. Shows one simulated day: fill levels,
// flowing pipes when a pump ran, battery charge, a dimmer sun on cloudy days.

export function renderSchematic(container) {
  container.innerHTML = `
  <svg class="schematic" viewBox="0 0 320 132" role="img" aria-label="System schematic for the selected day">
    <defs>
      <clipPath id="sc-pond"><path d="M14 74 h70 l-10 30 h-50 z"/></clipPath>
      <clipPath id="sc-tank"><rect x="150" y="54" width="34" height="50" rx="4"/></clipPath>
      <clipPath id="sc-bat"><rect x="137" y="13" width="26" height="12" rx="2"/></clipPath>
    </defs>
    <!-- sun and battery -->
    <g class="sc-sun" data-sun><circle cx="60" cy="22" r="8"/>
      ${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<line x1="${60 + 11 * Math.cos(a * Math.PI / 180)}" y1="${22 + 11 * Math.sin(a * Math.PI / 180)}" x2="${60 + 15 * Math.cos(a * Math.PI / 180)}" y2="${22 + 15 * Math.sin(a * Math.PI / 180)}"/>`).join('')}
    </g>
    <path class="sc-wire" d="M76 22 H135"/>
    <rect class="sc-outline" x="137" y="13" width="26" height="12" rx="2"/><rect class="sc-outline" x="163" y="16.5" width="2.5" height="5"/>
    <rect class="sc-bat" data-bat x="137" y="13" width="26" height="12" clip-path="url(#sc-bat)"/>
    <text class="sc-label" x="150" y="38" text-anchor="middle" data-bat-label>Battery</text>
    <path class="sc-wire" d="M150 25 V44 M122 44 H232 M122 44 V62 M232 44 V62"/>
    <!-- pond -->
    <path class="sc-outline" d="M14 74 h70 l-10 30 h-50 z"/>
    <rect class="sc-water" data-pond x="0" y="104" width="100" height="0" clip-path="url(#sc-pond)"/>
    <text class="sc-label" x="49" y="120" text-anchor="middle" data-pond-label>Pond</text>
    <!-- pipes -->
    <path class="sc-pipe" data-pipe-t d="M74 96 H112 M132 96 H150"/>
    <path class="sc-pipe" data-pipe-p d="M184 96 H222 M242 96 H262 V80"/>
    <!-- pumps -->
    <circle class="sc-pump" data-pump-t cx="122" cy="96" r="9"/><path class="sc-pump-arrow" d="M118 96 h7 m-3 -3 l3 3 l-3 3"/>
    <circle class="sc-pump" data-pump-p cx="232" cy="96" r="9"/><path class="sc-pump-arrow" d="M228 96 h7 m-3 -3 l3 3 l-3 3"/>
    <!-- tank -->
    <rect class="sc-outline" x="150" y="54" width="34" height="50" rx="4"/>
    <rect class="sc-water" data-tank x="150" y="104" width="34" height="0" clip-path="url(#sc-tank)"/>
    <text class="sc-label" x="167" y="120" text-anchor="middle" data-tank-label>Tank</text>
    <!-- sprinkler and paddock -->
    <path class="sc-grass" data-grass d="M246 112 q4 -10 8 0 q4 -12 8 0 q4 -9 8 0 q4 -12 8 0 q4 -10 8 0 q4 -12 8 0 q4 -9 8 0"/>
    <g class="sc-spray" data-spray><path d="M262 78 q-14 -12 -26 4"/><path d="M262 78 q14 -12 26 4"/><path d="M262 78 q-6 -16 -14 -6"/><path d="M262 78 q6 -16 14 -6"/></g>
    <text class="sc-label" x="277" y="126" text-anchor="middle" data-grass-label>Paddock</text>
  </svg>`;
  const q = (s) => container.querySelector(s);
  return {
    update(d) {
      const set = (n, frac, y0, h) => { const hh = Math.max(0, Math.min(1, frac)) * h; n.setAttribute('y', y0 + h - hh); n.setAttribute('height', hh); };
      set(q('[data-pond]'), d.pondFrac, 74, 30);
      set(q('[data-tank]'), d.tankFrac, 54, 50);
      const bat = q('[data-bat]');
      bat.setAttribute('width', 26 * Math.max(0, Math.min(1, d.socFrac)));
      q('[data-sun]').style.opacity = String(0.25 + 0.75 * Math.min(1, d.radiation / 28));
      q('[data-pipe-t]').classList.toggle('is-flowing', d.transfer > 0);
      q('[data-pump-t]').classList.toggle('is-on', d.transfer > 0);
      q('[data-pipe-p]').classList.toggle('is-flowing', d.irrigation > 0);
      q('[data-pump-p]').classList.toggle('is-on', d.irrigation > 0);
      q('[data-spray]').classList.toggle('is-on', d.irrigation > 0);
      q('[data-grass]').setAttribute('data-state', d.state);
      q('[data-pond-label]').textContent = `Pond ${Math.round(d.pondFrac * 100)}%`;
      q('[data-tank-label]').textContent = `Tank ${Math.round(d.tankFrac * 100)}%`;
      q('[data-bat-label]').textContent = `Battery ${Math.round(d.socFrac * 100)}%`;
      q('[data-grass-label]').textContent = ['Green', 'Stressed', 'Dormant', 'Frost'][d.state];
    },
  };
}
