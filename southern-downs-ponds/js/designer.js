// The right-panel pond designer (SPEC §5, §5A.5) with progressive disclosure:
// score first, then its three parts, then the variables behind each part.
// Novices see five essentials; "more" settings sit one level down and the
// rest appear in Advanced mode.

import { ASSUMPTIONS, SYSTEM_SETTINGS } from './config/defaults.js';
import { verdict } from './farm.js';
import { STATE_LABELS, STATE_TOKENS, drawStateStrip, legend, lineChart } from './charts.js';
import { renderSchematic } from './schematic.js';
import { sliderRow } from './ui.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => (Number.isFinite(v) ? `$${Math.round(v).toLocaleString('en-AU')}` : '–');
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString('en-AU');
const pct = (v) => `${Math.round(v * 100)}%`;

const ESSENTIALS = ['pond_size_ML', 'irrigated_area_ha', 'tank_kL', 'pv_W', 'battery_kWh'];
// Which variables sit under each part of the score
const PARTS = {
  water: { label: 'Water', keys: ['pond_depth_m', 'pond_batter', 'seepage_mm_day', 'stock_head', 'pond_aspect', 'stock_L_per_head_day', 'smart_reserve_frac'] },
  pasture: { label: 'Pasture', keys: ['smart_trigger', 'smart_target', 'smart_survival_trigger', 'smart_skip_rain_mm', 'smart_skip_days', 'irrigation_efficiency', 'awc_fraction'], settings: ['control'] },
  money: { label: 'Money', keys: ['transfer_flow_Lmin', 'pressure_flow_Lmin', 'transfer_head_m', 'transfer_eff', 'transfer_max_hours', 'pressure_kPa',
    'pressure_extra_head_m', 'pressure_eff', 'pressure_max_hours', 'battery_min_soc', 'performance_ratio', 'controller_eff', 'pipe_pond_tank_m', 'pipe_tank_field_m', 'dry_patch_m2'],
    settings: ['tank_overflow'] },
};

export function createDesigner(root, h) {
  let model = null; // { ponds, selectedId, results, totals, calibration, advanced }
  let schematic = null;
  let charts = {};
  let year = null;
  let open = new Set(); // which <details> are open, so re-renders keep them

  const levelOk = (spec) => spec.level === 'basic' || spec.level === 'more' || model.advanced;
  const row = (pond, k, v) => {
    const spec = ASSUMPTIONS[k];
    if (!spec || spec.derived || (!model.advanced && spec.level === 'advanced')) return '';
    return sliderRow(k, spec, v[k], { compact: true, idPrefix: `pp-${pond.id}` }).replace('data-assumption=', 'data-pp=');
  };
  const settingRow = (pond, k, s) => {
    const spec = SYSTEM_SETTINGS[k];
    return `<label class="select-row"><span>${esc(spec.label)}</span><select data-ps="${k}">
      ${Object.entries(spec.options).map(([val, lab]) => `<option value="${val}" ${s[k] === val ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select></label>`;
  };
  const det = (key, summary, body, cls = '') => `<details class="section ${cls}" data-open="${key}" ${open.has(key) ? 'open' : ''}><summary>${summary}</summary><div class="section__body">${body}</div></details>`;

  function chips() {
    const { ponds, selectedId } = model;
    return `<div class="pond-chips" role="tablist" aria-label="Ponds">
      ${ponds.map((p) => {
        const r = model.results.get(p.id);
        const sc = r ? Math.round(r.score.score) : '…';
        const bad = r?.score.broken;
        return `<button role="tab" class="pond-chip ${p.id === selectedId ? 'is-on' : ''} ${bad ? 'is-bad' : ''}" data-select="${p.id}" aria-selected="${p.id === selectedId}">
          ${esc(p.name)} <span class="num">${sc}</span></button>`;
      }).join('')}
      <button class="pond-chip pond-chip--add" data-add title="Place another pond">+ Pond</button>
    </div>`;
  }

  function farmCard() {
    const t = model.totals;
    if (!t || model.ponds.length < 2) return '';
    return `<article class="card farm-card"><div class="eyebrow">Farm · ${t.ponds} ponds</div>
      <div class="farm-figs">
        <div><b class="num">${f1(t.ML)}</b><span>ML held</span></div>
        <div><b class="num">${f1(t.haGreen)}</b><span>ha survive every drought</span></div>
        <div><b class="num">${Math.round(t.extraGreenHaDays)}</b><span>extra green ha-days / yr</span></div>
      </div>
      <p class="note">${money(t.capital)} capital · ${money(t.valuePerYr)} / yr value · area-weighted score ${Math.round(t.score)}</p></article>`;
  }

  function scoreBlock(r) {
    const s = r.score;
    const band = s.broken ? 'bad' : s.score >= 80 ? 'great' : s.score >= 60 ? 'good' : s.score >= 40 ? 'fair' : 'poor';
    const unconfirmed = Object.values(ASSUMPTIONS).filter((a) => a.placeholder).length;
    const rules = r.rules.map((x) => `<li class="${x.ok ? 'ok' : x.severity}"><svg aria-hidden="true"><use href="${x.ok ? '#i-check' : '#i-alert'}"/></svg>${esc(x.text)}</li>`).join('');
    return `<div class="score score--${band}">
        <div class="score__num num" aria-label="Pond score ${Math.round(s.score)} out of 100">${Math.round(s.score)}<small>/100</small></div>
        <div class="score__text"><div class="eyebrow">Pond score</div><p>${esc(verdict(s))}</p>
          <span class="chip chip--warn" title="Rules, prices and rates that are unconfirmed placeholders (see Assumptions)">${unconfirmed} unconfirmed</span></div>
      </div>
      <ul class="rules">${rules}</ul>`;
  }

  function partRow(key, label, value, weight, detail) {
    return det(`part-${key}`, `<span class="part__label">${label}</span><span class="part__bar"><span style="width:${Math.round(value * 100)}%"></span></span>
      <span class="part__pts num">${Math.round(value * weight)}<small>/${weight}</small></span>`, detail, 'part');
  }

  function render() {
    if (!model || !model.ponds.length) { root.innerHTML = ''; schematic = null; return; }
    const pond = model.ponds.find((p) => p.id === model.selectedId) || model.ponds[0];
    const r = model.results.get(pond.id);
    const v = r?.v || model.globalsFor(pond);
    const s = r?.s || model.settingsFor(pond);
    const w = { water: v.score_w_water, pasture: v.score_w_pasture, money: v.score_w_money };
    const sum = r?.sum;
    const body = !r ? '<p class="hint">Simulating 36 years…</p>' : `
      ${scoreBlock(r)}
      <div class="essentials">${ESSENTIALS.map((k) => row(pond, k, v)).join('')}</div>
      <div class="parts">
        ${partRow('water', 'Water', r.score.parts.water, w.water, `
          <dl><dt>Survives drought</dt><dd class="num">${Math.round(sum.reliabilityPct)}% of years${sum.failedYears.length ? ` <small>(fails ${sum.failedYears.slice(0, 6).join(', ')}${sum.failedYears.length > 6 ? '…' : ''})</small>` : ''}</dd>
          <dt>Catchment</dt><dd class="num">${f1(r.area_m2 / 1e4)} ha <small>(road ${f1((r.mix.sealed + r.mix.gravel) / 1e4)} ha, rail ${f1(r.mix.rail / 1e4)} ha)</small></dd>
          <dt>Climate</dt><dd>${esc((r.climate || 'cunningham').replace(/^./, (ch) => ch.toUpperCase()))} <small>(SILO, nearest town)</small></dd>
          <dt>Captured</dt><dd class="num">${f1(sum.capturedMLPerYr)} ML / yr</dd>
          <dt>Lost</dt><dd class="num">${f1(sum.evapMLPerYr)} ML evaporation, ${f1(sum.seepMLPerYr)} seepage</dd>
          <dt>Ran dry</dt><dd class="num">${Math.round(sum.systemDryPerYr)} days / yr</dd></dl>
          ${r.leaky ? `<p class="note">If it leaked like the gully ponds (${Math.round(model.calibration?.drawdown.gullySeepage ?? 28)} mm/day): ${Math.round(r.leaky.reliabilityPct)}% of years.</p>` : ''}
          ${PARTS.water.keys.map((k) => row(pond, k, v)).join('')}`)}
        ${partRow('pasture', 'Pasture', r.score.parts.pasture, w.pasture, `
          <dl><dt>Green days / yr</dt><dd class="num">${Math.round(sum.greenIPerYr)} with pond, ${Math.round(sum.greenBPerYr)} without</dd>
          <dt>Extra green days</dt><dd class="num">${Math.round(sum.extraGreenPerYr)} / yr</dd>
          <dt>Organic matter</dt><dd class="num">${f1(sum.somStart)}% → ${f1(sum.somEndI)}% <small>(no system ${f1(sum.somEndB)}%)</small></dd>
          <dt>Roots</dt><dd class="num">${Math.round(sum.rootEndI)} mm <small>(no system ${Math.round(sum.rootEndB)} mm)</small></dd>
          ${pond.soil ? `<dt>Soil</dt><dd>${esc(pond.soil.order)} <small>(${esc(pond.soil.dominant || pond.soil.unit || '')})</small></dd>` : ''}</dl>
          ${PARTS.pasture.settings.map((k) => settingRow(pond, k, s)).join('')}
          ${PARTS.pasture.keys.map((k) => row(pond, k, v)).join('')}`)}
        ${partRow('money', 'Money', r.score.parts.money, w.money, `
          <dl><dt>Value</dt><dd class="num">${money(sum.valuePerYr)} / yr <small>(worst year ${money(sum.worstValue)})</small></dd>
          <dt>Capital</dt><dd class="num">${money(r.cost.total)} + ${money(r.cost.maintenancePerYr)}/yr upkeep</dd>
          <dt>Value ÷ yearly cost</dt><dd class="num">${f1(r.score.bcr)} <small>(capital over ${v.asset_life_yrs} years + upkeep)</small></dd></dl>
          <ul class="cost-list">${r.cost.items.map(([k, x]) => `<li><span>${esc(k)}</span><span class="num">${money(x)}</span></li>`).join('')}</ul>
          ${model.advanced ? PARTS.money.settings.map((k) => settingRow(pond, k, s)).join('') : ''}
          ${PARTS.money.keys.map((k) => row(pond, k, v)).join('')}
          <p class="note">Prices are unconfirmed, with sources under Assumptions → Costs.</p>`)}
      </div>
      ${det('optimise', 'Optimise', `
        <p class="hint">Search designs on the whole 1990–2026 record.</p>
        <div class="opt-row"><button class="btn" data-opt="area">How much land can this keep alive?</button></div>
        <div class="opt-row"><label class="num-row"><span>Area to keep alive</span><input type="number" min="0.05" step="0.05" value="${f1(v.irrigated_area_ha)}" data-opt-area><small>ha</small></label>
          <button class="btn" data-opt="cheapest">What does it take?</button></div>
        <div class="opt-progress" data-opt-progress hidden><span></span></div>
        <div data-opt-result></div>`)}
      <div class="schematic-box" data-schematic></div>
      <p class="hint schematic__day" data-day></p>
      ${det('years', 'Through the years', `
        <div class="chart-head"><span class="label">Every day since 1990</span>
          ${legend([0, 1, 2, 3].map((k) => ({ token: STATE_TOKENS[k], label: STATE_LABELS[k], block: true })))}</div>
        <div class="strip"><span class="strip__row-label">No system</span><span class="strip__row-label strip__row-label--b">With pond</span>
          <div class="strip__canvas"><canvas data-strip aria-label="Pasture state every day. Click to pick a year."></canvas></div></div>
        <div class="year-nav"><button class="icon-btn" data-year="-1" aria-label="Previous year"><svg aria-hidden="true"><use href="#i-left"/></svg></button>
          <strong class="num" data-year-label></strong>
          <button class="icon-btn" data-year="1" aria-label="Next year"><svg aria-hidden="true"><use href="#i-right"/></svg></button>
          <button class="btn btn--small" data-worst>Worst year</button></div>
        <div data-chart-soil class="chart-box"></div>
        ${legend([{ token: '--state-green', label: 'With pond' }, { token: '--soil-dry', label: 'No system', dashed: true }])}
        <div data-chart-store class="chart-box"></div>
        ${legend([{ token: '--water', label: 'Pond' }, { token: '--text-dim', label: 'Tank', dashed: true }])}`)}
      ${model.advanced && model.calibration ? det('calibration', 'Calibration against the real ponds', calibrationHtml(model.calibration, v)) : ''}`;

    root.innerHTML = `<section class="designer" aria-label="Pond designer">
      ${chips()}${farmCard()}
      <div class="designer__head">
        <div style="flex:1;min-width:0"><div class="eyebrow">${esc(pond.name)}</div>
          <h3 class="designer__title">${r ? `${f1(r.run.geometry.capacity / 1000)} ML pond` : 'Pond'}</h3></div>
        <button class="remove-btn" data-remove="${pond.id}" aria-label="Remove ${esc(pond.name)}" title="Remove this pond (Delete key)"><svg aria-hidden="true"><use href="#i-trash"/></svg>Remove pond</button>
      </div>
      ${body}</section>`;
    root.querySelectorAll('input[type=range]').forEach((x) => x.style.setProperty('--fill', `${((x.value - x.min) / (x.max - x.min)) * 100}%`));
    if (r) {
      schematic = renderSchematic(root.querySelector('[data-schematic]'));
      if (open.has('years')) drawCharts(r);
    }
    wire(pond, r);
  }

  function calibrationHtml(c, v) {
    const d = c.drawdown;
    return `<p>A 10 mm burst on wet ground into the ${esc(c.pond)}: ${c.fill.map((x) => `${f1(x.catchment_ha)} ha → <strong>${f1(x.burst)} m³</strong>`).join(', ')}
      (10 mm spread over a winter day: ${f1(c.fill[1].dayWinter)} m³).</p>
      <p>Emptying in ~30 days of autumn needs ~<strong>${Math.round(d.gullySeepage)} mm/day</strong> seepage; at ${f1(v.seepage_mm_day)} mm/day it would take ${d.days} days.</p>
      <p>Yearly pasture runoff from the daily model: <strong>${f1(c.annualPastureRunoff * 100)}%</strong> (site-finder ${f1(v.runoff_pasture * 100)}%).</p>`;
  }

  function wire(pond, r) {
    root.querySelectorAll('[data-select]').forEach((b) => (b.onclick = () => h.onSelect(b.dataset.select)));
    root.querySelector('[data-add]')?.addEventListener('click', () => h.onAdd());
    root.querySelector('[data-remove]')?.addEventListener('click', () => h.onRemove(pond.id));
    root.querySelectorAll('details[data-open]').forEach((d) => d.addEventListener('toggle', () => {
      if (d.open) open.add(d.dataset.open); else open.delete(d.dataset.open);
      if (d.dataset.open === 'years' && d.open && r) drawCharts(r);
    }));
    root.querySelectorAll('[data-opt]').forEach((b) => (b.onclick = () => {
      const area = Number(root.querySelector('[data-opt-area]').value);
      h.onOptimise(b.dataset.opt, area);
    }));
    root.querySelectorAll('[data-year]').forEach((b) => (b.onclick = () => setYear(year + Number(b.dataset.year), r)));
    root.querySelector('[data-worst]')?.addEventListener('click', () => {
      const full = r.sum.years.filter((y) => y.days >= 365);
      setYear(full.reduce((a, y) => (y.killB > a.killB ? y : a), full[0]).year, r);
    });
  }

  function setYear(y, r) {
    const ys = r.sum.years.map((x) => x.year);
    year = Math.max(ys[0], Math.min(ys[ys.length - 1], y));
    drawCharts(r);
  }

  function drawCharts(r) {
    const run = { ...r.run, climate: model.climate };
    if (year == null) year = model.climate.year[model.day ?? 0] || 2019;
    const lab = root.querySelector('[data-year-label]');
    if (!lab) return;
    lab.textContent = year;
    drawStateStrip(root.querySelector('[data-strip]'), run, { selectedYear: year, onPickYear: (y) => setYear(y, r) });
    const share = (theta, paw) => Float32Array.from(theta, (x, i) => (100 * x) / paw[i]);
    const pctOf = (arr, cap) => Float32Array.from(arr, (x) => (100 * x) / cap);
    const onCursor = (i) => { charts.store?.setCursor(i); charts.soil?.setCursor(i); h.onDayPick?.(i); };
    charts.soil = lineChart(root.querySelector('[data-chart-soil]'), {
      run, year, title: 'Soil water, % of plant-available water', yMax: 100, yFormat: (x) => `${Math.round(x)}%`,
      refs: [{ value: r.v.green_threshold * 100, label: 'green' }, { value: r.v.dormant_threshold * 100, label: 'dormant' }],
      series: [{ label: 'With pond', values: share(run.thetaI, run.pawI), colorToken: '--state-green' }, { label: 'No system', values: share(run.thetaB, run.pawB), colorToken: '--soil-dry', dashed: true }],
      onCursor,
    });
    charts.store = lineChart(root.querySelector('[data-chart-store]'), {
      run, year, title: 'Water stored, % full', yMax: 100, yFormat: (x) => `${Math.round(x)}%`,
      series: [{ label: 'Pond', values: pctOf(run.pondV, run.geometry.capacity), colorToken: '--water', area: true },
        { label: 'Tank', values: pctOf(run.tankV, r.v.tank_kL || 1), colorToken: '--text-dim', dashed: true }],
      onCursor,
    });
  }

  function showDay(i) {
    if (!model) return;
    model.day = i;
    const pond = model.ponds.find((p) => p.id === model.selectedId);
    const r = pond && model.results.get(pond.id);
    if (!r || !schematic) return;
    const run = r.run;
    schematic.update({ pondFrac: run.pondV[i] / run.geometry.capacity, tankFrac: r.v.tank_kL ? run.tankV[i] / r.v.tank_kL : 0,
      socFrac: r.v.battery_kWh ? run.soc[i] / r.v.battery_kWh : 0, radiation: model.climate.radiation[i],
      transfer: run.transfer[i], irrigation: run.irrigation[i], state: run.stateI[i] });
    const date = new Date(Date.parse(`${model.climate.start}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
    const el = root.querySelector('[data-day]');
    if (el) el.innerHTML = `<strong class="num">${date}</strong> · rain ${f1(model.climate.rain[i])} mm · organic matter ${f1(run.somI[i])}%`;
    charts.soil?.setCursor(i); charts.store?.setCursor(i);
  }

  function optimiserProgress(p) {
    const el = root.querySelector('[data-opt-progress]');
    if (!el) return;
    el.hidden = p >= 1;
    el.querySelector('span').style.width = `${Math.round(p * 100)}%`;
  }

  function optimiserResult(res) {
    optimiserProgress(1);
    const el = root.querySelector('[data-opt-result]');
    if (!el) return;
    if (res.mode === 'area') {
      el.innerHTML = res.area > 0
        ? `<p class="opt-head">Keeps <strong class="num">${f1(res.area)} ha</strong> alive year-round, every year since 1990.</p>
           <button class="btn btn--primary" data-apply-area="${res.area.toFixed(2)}">Use ${f1(res.area)} ha</button>`
        : `<p class="opt-head">No area survives every drought with this kit. Best: ${Math.round(res.bestReliability)}% of years; it fails in ${res.failedYears.slice(0, 8).join(', ')}.</p>`;
      el.querySelector('[data-apply-area]')?.addEventListener('click', (e) => h.onApplyArea(Number(e.target.dataset.applyArea)));
      return;
    }
    const pts = res.points || [];
    const chart = scatter(pts, res.best);
    if (res.best) {
      const k = res.best.params;
      el.innerHTML = `<p class="opt-head">Cheapest design that keeps ${f1(res.area)} ha alive every year: <strong>${money(res.best.cost)}</strong></p>
        <p class="hint">${k.pond_size_ML} ML pond, ${k.tank_kL} kL tank, ${k.pv_W} W solar, ${k.battery_kWh} kWh battery.</p>${chart}
        <button class="btn btn--primary" data-apply>Use this design</button>`;
      el.querySelector('[data-apply]').onclick = () => h.onApplyKit(res.best.params);
    } else if (res.plan) {
      el.innerHTML = `<p class="opt-head">One pond can't keep ${f1(res.area)} ha alive. With ${res.plan.length} unconnected ponds nearby it can:</p>
        <ul class="cost-list">${res.plan.map((x) => `<li><span>${x.site === 'this' ? 'This pond' : esc(x.label)}: ${f1(x.area)} ha</span><span class="num">${money(x.kit?.cost)}</span></li>`).join('')}</ul>
        ${chart}<button class="btn btn--primary" data-apply-plan>Add these ponds</button>`;
      el.querySelector('[data-apply-plan]').onclick = () => h.onApplyPlan(res.plan);
    } else {
      el.innerHTML = `<p class="opt-head">No design under the rules keeps ${f1(res.area)} ha alive every year.</p>
        <p class="hint">${res.note || ''} Best reached: ${Math.round(res.bestFail?.reliability ?? 0)}% of years${res.bestFail?.failedYears?.length ? `; droughts that break it: ${res.bestFail.failedYears.slice(0, 8).join(', ')}` : ''}.</p>${chart}`;
    }
  }

  // Cost against reliability for every design tried; the cheapest at 100% highlighted.
  function scatter(points, best) {
    if (!points.length) return '';
    const W = 300, H = 150, m = { l: 40, r: 10, t: 10, b: 26 };
    const maxC = Math.max(...points.map((p) => p.cost)), minC = Math.min(...points.map((p) => p.cost));
    const x = (c) => m.l + ((c - minC) / Math.max(1, maxC - minC)) * (W - m.l - m.r);
    const y = (r) => m.t + (1 - r / 100) * (H - m.t - m.b);
    const dots = points.map((p) => `<circle cx="${x(p.cost).toFixed(1)}" cy="${y(p.reliability).toFixed(1)}" r="3" class="sc-dot ${p.meets ? 'sc-dot--ok' : ''}"><title>${money(p.cost)} · ${Math.round(p.reliability)}%</title></circle>`).join('');
    const b = best ? `<circle cx="${x(best.cost)}" cy="${y(best.reliability)}" r="7" class="sc-best"/><text x="${x(best.cost) + 9}" y="${y(best.reliability) + 4}" class="chart__label">cheapest at 100%</text>` : '';
    return `<svg class="chart scatter" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cost against reliability for each design tried">
      <line x1="${m.l}" x2="${W - m.r}" y1="${y(100)}" y2="${y(100)}" class="chart__ref"/>
      <text x="${m.l - 4}" y="${y(100) + 3}" class="chart__axis" text-anchor="end">100%</text>
      <text x="${m.l - 4}" y="${y(50) + 3}" class="chart__axis" text-anchor="end">50%</text>
      <text x="${m.l}" y="${H - 6}" class="chart__axis">${money(minC)}</text>
      <text x="${W - m.r}" y="${H - 6}" class="chart__axis" text-anchor="end">${money(maxC)}</text>
      ${dots}${b}</svg><p class="hint">Each dot is a design tried: capital cost across, share of years surviving up.</p>`;
  }

  // Listeners attached once: labels follow the slider while dragging; the
  // pond re-simulates when it's released (so re-renders never steal a drag).
  const currentId = () => model?.selectedId;
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (!t.matches('[data-pp]')) return;
    t.style.setProperty('--fill', `${((t.value - t.min) / (t.max - t.min)) * 100}%`);
    const lab = t.closest('.assumption')?.querySelector(`[data-val="${t.dataset.pp}"]`);
    if (lab) lab.textContent = t.value;
  });
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-pp]')) h.onParam(currentId(), t.dataset.pp, Number(t.value));
    if (t.matches('[data-ps]')) h.onSetting(currentId(), t.dataset.ps, t.value);
  });

  return {
    update(next) { model = next; render(); if (model?.day != null) showDay(model.day); },
    showDay, optimiserProgress, optimiserResult,
    redraw() { render(); },
  };
}
