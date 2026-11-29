// Panel rendering: layer rows, headline figures, the inspector, the
// assumptions drawer, rules and data sources.

import { ASSUMPTIONS, DISPLAY, SITEFINDER_SETTINGS, assumptionGroups } from './config/defaults.js';
import { FACTORS, FILTER_LABELS, catchmentMix } from './sitefinder.js';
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
    const rows = ROW_ORDER.map((id) => byId[id]).filter((e) => e && e.group === group && !e.more);
    if (!rows.length) continue;
    html.push(`<div class="layer-group" role="group" aria-labelledby="g-${group}"><div class="layer-group__title label" id="g-${group}">${group}</div>`);
    for (const e of rows) html.push(rowHtml(e, state));
    html.push('</div>');
  }
  // progressive disclosure: specialist layers one click down
  const more = ROW_ORDER.map((id) => byId[id]).filter((e) => e?.more);
  if (more.length) {
    html.push(`<details class="section more-layers"><summary>More layers</summary><div class="section__body">${more.map((e) => rowHtml(e, state)).join('')}</div></details>`);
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
  const box = el.querySelector(`input[data-toggle="${id}"]`);
  if (box && box.checked !== on) box.checked = on; // when the app changes it (e.g. zooming out shows the region)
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
    <p>Click a glowing site and choose <strong>Place pond here</strong>, or use the place-pond tool on the map and click anywhere.</p>
    <p>Numbered sites are the current top five. Click a creek, road or paddock to see what it is.</p>
  </div>`;

export function renderInspector(el, cards, onClear, onAction) {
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
      ${c.action ? `<p style="margin:12px 0 0"><button class="btn" type="button" data-action="${esc(c.action.id)}" data-value="${esc(c.action.value ?? '')}">${esc(c.action.label)}</button></p>` : ''}
    </article>`;
  }).join('');
  el.querySelector('[data-clear]')?.addEventListener('click', onClear);
  el.querySelectorAll('[data-action]').forEach((b) => b.addEventListener('click', () => onAction?.(b.dataset.action, b.dataset.value)));
}

// ------------------------------------------------------------------ assumptions drawer

const fmt = (v) => (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2))));

// One slider row for an assumption. Every input carries data-assumption, so
// syncInputs() can keep duplicates (left panel and drawer) in step.
export function sliderRow(key, spec, v, { compact = false, idPrefix = 'a' } = {}) {
  const disabled = spec.offline ? 'disabled' : '';
  return `<div class="assumption ${compact ? 'assumption--compact' : ''} level-${spec.level || 'advanced'}" data-key="${key}">
    <div class="assumption__top">
      <label for="${idPrefix}-${key}">${esc(spec.label)}</label>
      ${spec.placeholder ? '<span class="chip chip--warn">Placeholder</span>' : ''}
      ${spec.offline ? '<span class="chip">Re-run scripts</span>' : ''}
      <span class="assumption__value"><span data-val="${key}">${fmt(v)}</span><small>${esc(spec.unit)}</small></span>
    </div>
    <input type="range" id="${idPrefix}-${key}" min="${spec.min}" max="${spec.max}" step="${spec.step ?? 'any'}" value="${v}" data-assumption="${key}" ${disabled}>
    ${compact ? '' : `<div class="assumption__range"><span>${spec.min} ${esc(spec.unit)}</span><span>${spec.max} ${esc(spec.unit)}</span></div>
    <details><summary>Why this value?</summary><p>${esc(spec.note)}</p><p><strong>Source:</strong> ${esc(spec.source)}</p></details>`}
  </div>`;
}

export function renderAssumptions(el, values, onChange, onReset) {
  const html = [];
  html.push('<p class="hint">Pond, tank, pump, power and control settings here are the defaults for new ponds; each pond\'s own sliders override them. Switch on <strong>Advanced</strong> to see every setting.</p>');
  for (const [group, items] of assumptionGroups()) {
    const shown = items.filter(([, spec]) => !spec.derived);
    if (!shown.length) continue;
    const level = shown.some(([, spec]) => spec.level !== 'advanced') ? '' : 'level-advanced';
    html.push(`<h3 class="label ${level}" style="margin:12px 0 2px">${esc(group)}</h3>`);
    for (const [key, spec] of shown) html.push(sliderRow(key, spec, values[key]));
  }
  html.push('<div style="margin-top:10px"><button class="btn" type="button" data-reset>Reset to defaults</button></div>');
  el.innerHTML = html.join('');
  el.querySelectorAll('input[type=range]').forEach(setFill);
  bindSliders(el, onChange);
  el.querySelector('[data-reset]').addEventListener('click', onReset);
}

function bindSliders(el, onChange) {
  el.addEventListener('input', (ev) => {
    const t = ev.target;
    if (!t.matches('[data-assumption]')) return;
    onChange(t.dataset.assumption, Number(t.value));
  });
}

// Bring every assumption input and readout on the page in line with values.
export function syncInputs(values) {
  document.querySelectorAll('input[data-assumption]').forEach((input) => {
    const v = values[input.dataset.assumption];
    if (v === undefined) return;
    if (Number(input.value) !== v) input.value = v;
    setFill(input);
  });
  document.querySelectorAll('[data-val]').forEach((n) => {
    const v = values[n.dataset.val];
    if (v !== undefined) n.textContent = fmt(v);
  });
}

// ------------------------------------------------------------------ site-finder panel

const SF_KEYS = ['watercourse_buffer_m', 'sf_max_road_dist_m'];
const SF_FINE = ['sf_min_fills_per_yr', 'sf_max_catchment_ha', 'sf_max_slope_pct', 'sf_reference_pond_ML', 'sf_road_setback_m'];

export function renderSiteFinderPanel(el, values, settings, { onValue, onSetting }) {
  const toggle = ([k, spec]) => `
    <label class="layer__row sf-toggle" title="${esc(spec.note)}">
      <span></span><span class="layer__name">${esc(spec.label)}</span>
      <span class="switch"><input type="checkbox" data-setting="${k}" ${settings[k] ? 'checked' : ''}><span class="switch__track"></span></span>
    </label>`;
  const entries = Object.entries(SITEFINDER_SETTINGS);
  const toggles = entries.filter(([k]) => k === 'grazing_only').map(toggle).join('');
  const fineToggles = entries.filter(([k]) => k !== 'grazing_only').map(toggle).join('');
  const weights = FACTORS.map((f) => sliderRow(f.weight, ASSUMPTIONS[f.weight], values[f.weight], { compact: true, idPrefix: 'sf' })).join('');
  el.innerHTML = `
    <div class="layer-group__title label">Site-finder settings</div>
    <p class="hint sf-summary" id="sf-summary" aria-live="polite">Scoring…</p>
    <div class="sf-toggles">${toggles}</div>
    <div class="sf-sliders">${SF_KEYS.map((k) => sliderRow(k, ASSUMPTIONS[k], values[k], { compact: true, idPrefix: 'sf' })).join('')}</div>
    <details class="section sf-weights"><summary>Fine-tune</summary>
      <div class="section__body">${fineToggles}
        ${SF_FINE.map((k) => sliderRow(k, ASSUMPTIONS[k], values[k], { compact: true, idPrefix: 'sf' })).join('')}
        <h3 class="label" style="margin:12px 0 2px">Score weights</h3>${weights}
        <p class="hint">Weights are relative: the score is the weighted share of full marks, 0–100.</p></div>
    </details>`;
  el.querySelectorAll('input[type=range]').forEach(setFill);
  bindSliders(el, onValue);
  el.addEventListener('change', (ev) => {
    if (ev.target.matches('[data-setting]')) onSetting(ev.target.dataset.setting, ev.target.checked);
  });
}

export function updateSiteFinderSummary(result, settings, selectedParcel) {
  const el = document.getElementById('sf-summary');
  if (!el) return;
  const n = result.sites.length;
  const coarse = result.sites.filter((x) => x.props.dem === 'coarse').length;
  let html = n
    ? `<strong>${n} sites</strong> (best within 50 m)${coarse ? `, ${coarse} approximate` : ''}. ${result.passed} of ${result.total} sampled spots pass the filters.`
    : `<strong>No sites match.</strong> Try a smaller buffer, a longer road distance, a bigger max catchment or fewer fills per year.`;
  const top = Object.entries(result.excluded).sort((a, b) => b[1] - a[1]).slice(0, 2);
  if (top.length) html += ` Most left out: ${top.map(([k, c]) => `${esc(FILTER_LABELS[k])} (${c})`).join('; ')}.`;
  if (settings.within_property && selectedParcel == null) html += ' <em>Select a property on the map to use "within selected property".</em>';
  el.innerHTML = html;
}

// ------------------------------------------------------------------ site breakdown card

export function renderSiteCard(el, site, v, { onClear, onPlace }) {
  const p = site.props;
  const mix = catchmentMix(p);
  const ha = (m2) => (m2 / 1e4).toFixed(m2 < 1e4 ? 2 : 1);
  const roadHa = (mix.sealed + mix.gravel + mix.rail) / 1e4;
  const warnings = [];
  if (p.dem === 'coarse') warnings.push(['≈ Approximate: no LiDAR here', 'warn']);
  if (p.dist_drainage_feature_m != null && p.dist_drainage_feature_m <= 10) warnings.push(['On a drainage feature', 'warn']);
  if (p.dist_unassessed_m != null && p.dist_unassessed_m <= 10) warnings.push(['On unassessed drainage', 'warn']);
  const bars = FACTORS.filter((f) => site.contributions[f.key] !== undefined).map((f) => `
    <div class="factor">
      <span class="factor__label">${esc(f.label)}</span>
      <span class="factor__bar"><span style="width:${Math.round(site.factors[f.key] * 100)}%"></span></span>
      <span class="factor__pts num">+${site.contributions[f.key].toFixed(0)}</span>
    </div>`).join('');
  const rows = [
    ['Expected yield', `${site.expectedML.toFixed(2)} ML in a median year (${site.fills.toFixed(1)} fills of ${fmt(v.sf_reference_pond_ML)} ML)`],
    ['Catchment', `${ha(p.catchment_m2)} ha${roadHa > 0 ? ` (road/rail ${roadHa.toFixed(2)} ha)` : ''}`],
    ['To road or rail', `${p.dist_road_m} m (reserve ${p.dist_reserve_m ?? '–'} m)`],
    ['Below a drain point', p.dist_drain_m == null ? 'no' : `${p.dist_drain_m} m along the flow path`],
    ['To mapped watercourse', p.dist_watercourse_m == null ? '> area' : `${p.dist_watercourse_m} m`],
    ['Ground slope', `${p.slope_pct}%`],
    ['Land use', p.landuse || '–'],
    ['Elevation', `${p.elev_m} m (${p.dem === 'coarse' ? '30 m data' : 'LiDAR'})`],
  ];
  el.innerHTML = `<article class="card site-card">
    <div class="card__head">
      <div style="flex:1"><div class="eyebrow">Candidate site · #${site.rank}</div>
        <div class="site-score"><span class="num">${Math.round(site.score)}</span><small>/ 100</small></div></div>
      <button class="icon-btn" data-clear aria-label="Clear selection" title="Clear"><svg aria-hidden="true"><use href="#i-close"/></svg></button>
    </div>
    ${warnings.map(([t, tone]) => `<span class="chip chip--${tone}">${esc(t)}</span>`).join(' ')}
    <div class="factors">${bars}</div>
    <dl>${rows.map(([k, val]) => `<dt>${esc(k)}</dt><dd class="num">${esc(val)}</dd>`).join('')}</dl>
    <p style="margin:14px 0 0"><button class="btn btn--primary" type="button" data-place aria-describedby="place-note">Place pond here</button></p>
    <p class="note" id="place-note">Yields here are yearly screening estimates. Placing a pond simulates every day of the climate record.</p>
  </article>`;
  el.querySelector('[data-clear]').addEventListener('click', onClear);
  el.querySelector('[data-place]').addEventListener('click', () => onPlace?.(site));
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
