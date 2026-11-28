// Panel rendering: layer rows, headline figures, the inspector, the
// assumptions drawer, rules and data sources.

import { ASSUMPTIONS, DISPLAY, assumptionGroups } from './config/defaults.js';
import { GROUP_ORDER, ROW_ORDER, landuseClasses } from './layers.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ------------------------------------------------------------------ headline figures

export function renderHeadline(el, stats) {
  const wimKm = stats?.wim_km?.watercourse ?? 0;
  const figs = [
    { value: stats?.grazing_pct ?? 0, unit: '%', label: 'Grazing land', cls: 'figure--live', decimals: 0 },
    { value: wimKm, unit: 'km', label: 'Rivers &amp; creeks', cls: 'figure--water', decimals: 0 },
    { value: stats?.lidar_pct ?? 0, unit: '%', label: 'LiDAR cover', cls: '', decimals: 0 },
  ];
  el.innerHTML = figs.map((f, i) => `
    <div class="figure ${f.cls}">
      <div class="figure__value"><span data-count="${f.value}" data-decimals="${f.decimals}" id="fig-${i}">0</span><span class="figure__unit">${f.unit}</span></div>
      <div class="figure__label">${f.label}</div>
    </div>`).join('');
  el.querySelectorAll('[data-count]').forEach((n) => countUp(n, Number(n.dataset.count), Number(n.dataset.decimals)));
}

export function countUp(node, target, decimals = 0, ms = 900) {
  if (reducedMotion()) { node.textContent = target.toFixed(decimals); return; }
  const start = performance.now();
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = (now) => {
    const t = Math.min(1, (now - start) / ms);
    node.textContent = (target * ease(t)).toFixed(decimals);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ------------------------------------------------------------------ layer list

const SWATCH_CLASS = { line: 'swatch--line', dash: 'swatch--dash', hatch: 'swatch--hatch', image: 'swatch--image', relief: 'swatch--relief', contour: 'swatch--contour', fill: '', dot: 'swatch--dot' };

export function renderLayerList(el, registry, state, handlers) {
  const byId = Object.fromEntries(registry.map((e) => [e.id, e]));
  const html = [];
  for (const group of GROUP_ORDER) {
    const rows = ROW_ORDER.map((id) => byId[id]).filter((e) => e && e.group === group);
    if (!rows.length) continue;
    html.push(`<div class="layer-group" role="group" aria-labelledby="g-${group}"><div class="layer-group__title label" id="g-${group}">${group}</div>`);
    for (const e of rows) html.push(rowHtml(e, state));
    html.push('</div>');
  }
  el.innerHTML = html.join('');

  el.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.matches('input[data-toggle]')) handlers.onToggle(t.dataset.toggle, t.checked);
  });
  el.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.matches('input[data-opacity]')) {
      const v = Number(t.value) / 100;
      setFill(t);
      t.closest('.opacity').querySelector('output').textContent = `${t.value}%`;
      handlers.onOpacity(t.dataset.opacity, v);
    }
  });
  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-seg]');
    if (!b) return;
    const [kind, value] = b.dataset.seg.split(':');
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    handlers.onSegment(kind, value);
  });
  el.querySelectorAll('input[type=range]').forEach(setFill);
}

function rowHtml(e, state) {
  const on = state.visible[e.id];
  const tokenVar = e.swatchToken ? `var(--${e.swatchToken})` : 'var(--text-dim)';
  const swatchStyle = e.swatch === 'image'
    ? "--swatch-image: linear-gradient(135deg,#3d4a3a,#6b6a4b 40%,#4a5c48 70%,#2f3a33)"
    : `--swatch: ${e.swatchAlpha ? `color-mix(in srgb, ${tokenVar} ${e.swatchAlpha * 100}%, transparent)` : tokenVar}`;
  const extra = [];
  if (e.opacity !== undefined) {
    const pct = Math.round((state.opacity[e.id] ?? e.opacity) * 100);
    extra.push(`<label class="opacity"><span class="label">Opacity</span>
      <input type="range" min="0" max="100" step="5" value="${pct}" data-opacity="${e.id}" aria-label="${esc(e.label)} opacity">
      <output>${pct}%</output></label>`);
  }
  if (e.control === 'imagery') {
    extra.push(`<div class="seg" role="group" aria-label="Imagery source">${Object.entries(DISPLAY.imagery.sources).map(([k, s]) =>
      `<button type="button" data-seg="imagery:${k}" aria-pressed="${state.imagery === k}">${s.label}</button>`).join('')}</div>`);
  }
  if (e.control === 'contours') {
    extra.push(`<div class="seg" role="group" aria-label="Contour interval">
      <button type="button" data-seg="contours:5" aria-pressed="${state.contourMode === '5'}">5 m</button>
      <button type="button" data-seg="contours:1" aria-pressed="${state.contourMode === '1'}">1 m</button></div>
      <p class="hint" id="contour-hint">${state.contourMode === '1' ? '1 m lines appear from zoom 14, LiDAR areas only.' : 'Index lines every 25 m.'}</p>`);
  }
  if (e.control === 'landuse-legend') extra.push(`<ul class="legend" id="landuse-legend"></ul>`);

  return `<div class="layer ${on ? '' : 'is-off'} ${e.control === 'landuse-legend' ? 'is-pinned' : ''}" data-layer="${e.id}">
    <label class="layer__row">
      <span class="swatch ${SWATCH_CLASS[e.swatch] ?? ''}" style="${swatchStyle}" aria-hidden="true"></span>
      <span class="layer__name">${esc(e.label)}<span class="layer__sub" data-sub="${e.id}">${esc(e.sub?.() ?? '')}</span></span>
      <span class="switch"><input type="checkbox" data-toggle="${e.id}" ${on ? 'checked' : ''} aria-label="Show ${esc(e.label)}"><span class="switch__track"></span></span>
    </label>
    ${extra.length ? `<div class="layer__extra">${extra.join('')}</div>` : ''}
  </div>`;
}

function setFill(range) {
  const pct = ((range.value - range.min) / (range.max - range.min)) * 100;
  range.style.setProperty('--fill', `${pct}%`);
}

export function updateRowState(el, id, on) {
  el.querySelector(`[data-layer="${id}"]`)?.classList.toggle('is-off', !on);
}

export function updateSubs(el, registry) {
  for (const e of registry) {
    const n = el.querySelector(`[data-sub="${e.id}"]`);
    if (n && e.sub) n.textContent = e.sub();
  }
}

export function renderLanduseLegend(el, stats) {
  const ul = el.querySelector('#landuse-legend');
  if (!ul || !stats?.landuse) return;
  const classes = landuseClasses(stats.grazing_alum_prefixes);
  const totals = new Map(classes.map((c) => [c.key, 0]));
  for (const row of stats.landuse) {
    const cls = classes.find((c) => c.test(row.alum_code));
    totals.set(cls.key, totals.get(cls.key) + row.pct);
  }
  const colourVar = { grazing: 'var(--soil-mid)' };
  ul.innerHTML = classes.filter((c) => totals.get(c.key) > 0).map((c) => `
    <li><span class="swatch" style="--swatch:${colourVar[c.key] ?? c.color({})}"></span>${esc(c.label)}<span class="num">${totals.get(c.key).toFixed(0)}%</span></li>`).join('');
}

// ------------------------------------------------------------------ inspector

const EMPTY = `
  <div class="empty">
    <svg class="empty__icon" aria-hidden="true"><use href="#i-pond"/></svg>
    <h3>No ponds yet.</h3>
    <p>Site-finding arrives in Stage 2: glowing candidate sites to click, then a pond to design here.</p>
    <p>For now, click anything on the map (a creek, a road, a paddock) to see what it is.</p>
  </div>`;

export function renderInspector(el, cards, onClear) {
  if (!cards || !cards.length) { el.innerHTML = EMPTY; return; }
  el.innerHTML = cards.map((c, i) => {
    const [chipText, tone] = c.chip || [];
    return `<article class="card">
      <div class="card__head"><h3>${esc(c.title)}</h3>
        ${i === 0 ? '<button class="icon-btn" data-clear aria-label="Clear selection" title="Clear"><svg aria-hidden="true"><use href="#i-close"/></svg></button>' : ''}</div>
      ${chipText ? `<span class="chip ${tone ? `chip--${tone}` : ''}">${esc(chipText)}</span>` : ''}
      ${c.rows?.length ? `<dl>${c.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd class="num">${esc(v)}</dd>`).join('')}</dl>` : ''}
      ${c.link && /^https?:\/\//.test(c.link[0]) ? `<p class="note"><a href="${esc(c.link[0])}" target="_blank" rel="noopener">${esc(c.link[1])} ↗</a></p>` : ''}
      ${c.note ? `<p class="note">${esc(c.note)}</p>` : ''}
    </article>`;
  }).join('');
  el.querySelector('[data-clear]')?.addEventListener('click', onClear);
}

// ------------------------------------------------------------------ assumptions drawer

export function renderAssumptions(el, values, onChange, onReset) {
  const html = [];
  for (const [group, items] of assumptionGroups()) {
    html.push(`<h3 class="label" style="margin:4px 0 2px">${esc(group)}</h3>`);
    for (const [key, spec] of items) {
      const v = values[key];
      html.push(`<div class="assumption" data-key="${key}">
        <div class="assumption__top">
          <label for="a-${key}">${esc(spec.label)}</label>
          ${spec.placeholder ? '<span class="chip chip--warn">Placeholder</span>' : ''}
          <span class="assumption__value"><span data-val="${key}">${v}</span><small>${esc(spec.unit)}</small></span>
        </div>
        <input type="range" id="a-${key}" min="${spec.min}" max="${spec.max}" step="${spec.step ?? 'any'}" value="${v}" data-assumption="${key}">
        <div class="assumption__range"><span>${spec.min} ${esc(spec.unit)}</span><span>${spec.max} ${esc(spec.unit)}</span></div>
        <details><summary>Why this value?</summary><p>${esc(spec.note)}</p><p><strong>Source:</strong> ${esc(spec.source)}</p></details>
      </div>`);
    }
  }
  html.push('<div style="margin-top:10px"><button class="btn" type="button" data-reset>Reset to defaults</button></div>');
  el.innerHTML = html.join('');
  el.querySelectorAll('input[type=range]').forEach(setFill);
  el.addEventListener('input', (ev) => {
    const t = ev.target;
    if (!t.matches('[data-assumption]')) return;
    setFill(t);
    el.querySelector(`[data-val="${t.dataset.assumption}"]`).textContent = t.value;
    onChange(t.dataset.assumption, Number(t.value));
  });
  el.querySelector('[data-reset]').addEventListener('click', () => {
    for (const [key, spec] of Object.entries(ASSUMPTIONS)) {
      const input = el.querySelector(`[data-assumption="${key}"]`);
      input.value = spec.value;
      setFill(input);
      el.querySelector(`[data-val="${key}"]`).textContent = spec.value;
    }
    onReset();
  });
}

// ------------------------------------------------------------------ rules + sources

export function renderRules(el, values) {
  el.innerHTML = `
    <p>These rules come from earlier research and are <strong>unconfirmed placeholders</strong>, not legal advice. Every number is adjustable under Assumptions.</p>
    <ul>
      <li><strong>Up to ${values.max_pond_capacity_ML} ML per pond</strong> for limited-capacity overland flow works (accepted development) in the Condamine–Balonne and Border Rivers plan areas. To be checked against the current Water Regulation 2016 Schedule 9 and WSS/2022/6191.</li>
      <li><strong>Ponds must not be connected</strong> to any other storage by pipe, pump or overflow path.</li>
      <li><strong>No ponds on a mapped watercourse</strong>: that needs a licence at any size.</li>
      <li><strong>${values.watercourse_buffer_m} m buffer</strong> from mapped watercourses. No official setback was found, so this is a placeholder.</li>
      <li><strong>Notify the department</strong> within 60 days of completing the works.</li>
      <li><strong>Check with council</strong>: the Southern Downs planning scheme may need Operational Works approval for excavation.</li>
    </ul>
    <p style="margin-top:8px">Sources:
      <a href="https://www.business.qld.gov.au/industries/mining-energy-water/water/authorisations/overland-flow" target="_blank" rel="noopener">Business Queensland, Overland flow</a> ·
      <a href="https://www.rdmw.qld.gov.au/__data/assets/pdf_file/0013/145003/w2f082-notif-sa-works-olf.pdf" target="_blank" rel="noopener">Notification form</a> ·
      Water Regulation 2016, Schedule 9 (AustLII)</p>`;
}

export function renderSources(el, manifest) {
  const files = Object.entries(manifest?.files ?? {});
  el.innerHTML = files.map(([name, m]) => `
    <li><span class="src-title">${esc(m.title)}</span>
      <span class="src-meta">${esc(m.source)}${m.notes ? `. ${esc(m.notes)}` : ''}</span>
      <span class="src-meta">${esc(m.licence)} · fetched ${esc(m.fetched)} · <a href="${esc(m.url)}" target="_blank" rel="noopener">service</a></span></li>`).join('')
    + `<li><span class="src-title">Basemap imagery</span><span class="src-meta">${Object.values(DISPLAY.imagery.sources).map((s) => esc(s.attribution)).join(' · ')}</span></li>
       <li><span class="src-title">Map library and fonts</span><span class="src-meta">MapLibre GL JS (BSD-3), Turf.js (MIT), Inter and Space Grotesk (OFL), Noto Sans (OFL)</span></li>`;
}

export { $ };
