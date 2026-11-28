// The pond designer in the right panel (SPEC §5, §5A.5): schematic, headline
// figures, results card, comparison charts and grouped inputs for one pond.

import { ASSUMPTIONS, SYSTEM_SETTINGS, assumptionGroups } from './config/defaults.js';
import { STATE_LABELS, STATE_TOKENS, drawStateStrip, legend, lineChart } from './charts.js';
import { renderSchematic } from './schematic.js';
import { sliderRow, syncInputs } from './ui.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => (Number.isFinite(v) ? `$${Math.round(v).toLocaleString('en-AU')}` : '–');
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString('en-AU');

function valueNote(v, s, basis) {
  if (s.value_basis !== 'growth') return `Extra green days valued as ${esc(basis.toLowerCase())} at ${f1(v.stocking_head_per_ha)} head/ha.`;
  const g = [v.growth_summer, v.growth_autumn, v.growth_winter, v.growth_spring].join('/');
  return `Extra green days valued as pasture grown (${g} kg DM/ha/day by season, ${Math.round(v.grazing_utilisation * 100)}% eaten), ` +
    `priced as hay at $${v.hay_price_normal}/t, or $${v.hay_price_drought}/t in dry spells.`;
}

// Which assumption groups appear as designer input sections, in order.
const INPUT_GROUPS = ['Pond', 'Tank and pumps', 'Power', 'Control', 'Soil and pasture', 'Runoff (daily model)', 'Value of a green day', 'Costs'];

export function createDesigner(root, handlers) {
  let schematic = null;
  let charts = {};
  let ctx = null; // { run, sum, cost, values, settings, pond }
  let year = null;
  let cursor = null;

  function renderShell(pond, values, settings) {
    const groups = assumptionGroups();
    const section = (g) => {
      const items = groups.get(g) || [];
      const extra = g === 'Control' ? settingsHtml(settings, ['control', 'tank_overflow'])
        : g === 'Value of a green day' ? settingsHtml(settings, ['value_basis']) : '';
      const costs = g === 'Costs' ? '<div class="cost-breakdown" data-costs></div>' : '';
      return `<details class="section"><summary>${esc(g)}</summary><div class="section__body">${extra}${costs}
        ${items.map(([k, spec]) => sliderRow(k, spec, values[k], { compact: true, idPrefix: 'd' })).join('')}</div></details>`;
    };
    root.innerHTML = `
      <section class="designer" aria-label="Pond designer">
        <div class="designer__head">
          <div style="flex:1;min-width:0">
            <div class="eyebrow">Pond 1</div>
            <h3 class="designer__title" data-title>Pond</h3>
            <p class="hint" data-where></p>
          </div>
          <button class="icon-btn" data-remove aria-label="Remove pond" title="Remove pond"><svg aria-hidden="true"><use href="#i-close"/></svg></button>
        </div>
        <div class="designer__warn" data-warn hidden></div>
        <div data-schematic></div>
        <p class="hint schematic__day" data-day></p>
        <div class="headline headline--designer" data-headline></div>
        <div data-results></div>
        <div class="designer__charts">
          <div class="chart-head"><span class="label">Every day since 1990</span>
            ${legend([0, 1, 2, 3].map((k) => ({ token: STATE_TOKENS[k], label: STATE_LABELS[k], block: true })))}</div>
          <div class="strip"><span class="strip__row-label">No system</span><span class="strip__row-label strip__row-label--b">With pond</span>
            <div class="strip__canvas"><canvas data-strip aria-label="Pasture state every day: no system (top) and with pond (bottom). Click to pick a year."></canvas></div></div>
          <div class="year-nav">
            <button class="icon-btn" data-year="-1" aria-label="Previous year"><svg aria-hidden="true"><use href="#i-left"/></svg></button>
            <strong class="num" data-year-label></strong>
            <button class="icon-btn" data-year="1" aria-label="Next year"><svg aria-hidden="true"><use href="#i-right"/></svg></button>
            <button class="btn btn--small" data-worst>Worst year</button>
          </div>
          <div data-chart-soil class="chart-box"></div>
          ${legend([{ token: '--state-green', label: 'With pond' }, { token: '--soil-dry', label: 'No system', dashed: true }])}
          <div data-chart-store class="chart-box"></div>
          ${legend([{ token: '--water', label: 'Pond' }, { token: '--text-dim', label: 'Tank', dashed: true }])}
        </div>
        <details class="section"><summary>Catchment</summary><div class="section__body" data-catchment></div></details>
        ${INPUT_GROUPS.map(section).join('')}
        <details class="section"><summary>Calibration against the real ponds</summary><div class="section__body" data-calibration></div></details>
      </section>`;
    syncInputs(values);
    schematic = renderSchematic(root.querySelector('[data-schematic]'));
    renderCatchment(pond);

    root.querySelector('[data-remove]').onclick = () => handlers.onRemove();
    root.addEventListener('input', (e) => {
      const t = e.target;
      if (t.matches('[data-assumption]')) handlers.onValue(t.dataset.assumption, Number(t.value));
      if (t.matches('[data-mix]')) handlers.onMix(t.dataset.mix, Number(t.value));
    });
    root.addEventListener('change', (e) => {
      if (e.target.matches('[data-system]')) handlers.onSetting(e.target.dataset.system, e.target.value);
    });
    root.querySelectorAll('[data-year]').forEach((b) => (b.onclick = () => setYear(year + Number(b.dataset.year))));
    root.querySelector('[data-worst]').onclick = () => setYear(worstYear());
  }

  function settingsHtml(settings, keys) {
    return keys.map((k) => {
      const spec = SYSTEM_SETTINGS[k];
      return `<label class="select-row"><span>${esc(spec.label)}</span>
        <select data-system="${k}">${Object.entries(spec.options).map(([v, label]) => `<option value="${v}" ${settings[k] === v ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
        <p class="hint">${esc(spec.note)}</p>`;
    }).join('');
  }

  function renderCatchment(pond) {
    const m = pond.mix;
    const row = (key, label, unit, value, step) => `<label class="num-row"><span>${label}</span>
      <input type="number" min="0" step="${step}" value="${value}" data-mix="${key}"><small>${unit}</small></label>`;
    root.querySelector('[data-catchment]').innerHTML = `
      <p class="hint">${esc(pond.source)}</p>
      ${row('pasture', 'Pasture', 'ha', f1(m.pasture / 1e4), 0.1)}
      ${row('sealed', 'Sealed road', 'm²', Math.round(m.sealed), 10)}
      ${row('gravel', 'Gravel road', 'm²', Math.round(m.gravel), 10)}
      ${row('rail', 'Rail corridor', 'm²', Math.round(m.rail), 10)}`;
  }

  function worstYear() {
    const full = ctx.sum.years.filter((r) => r.days >= 365);
    return full.reduce((w, r) => (r.killB > w.killB ? r : w), full[0]).year;
  }

  function setYear(y) {
    const years = ctx.sum.years.map((r) => r.year);
    year = Math.max(years[0], Math.min(years[years.length - 1], y));
    drawCharts();
    const [i0, i1] = charts.soil.range || [0, 0];
    showDay(Math.round((i0 + i1) / 2));
  }

  function drawCharts() {
    const { run, values } = ctx;
    root.querySelector('[data-year-label]').textContent = year;
    drawStateStrip(root.querySelector('[data-strip]'), run, { selectedYear: year, onPickYear: setYear });
    const pct = (arr, cap) => Float32Array.from(arr, (v) => (100 * v) / cap);
    // soil water as a share of each day's bucket (it grows with organic matter and roots)
    const share = (theta, paw) => Float32Array.from(theta, (v, i) => (100 * v) / paw[i]);
    const soilI = share(run.thetaI, run.pawI), soilB = share(run.thetaB, run.pawB);
    const onCursor = (i) => { charts.store?.setCursor(i); charts.soil?.setCursor(i); showDay(i); };
    charts.soil = lineChart(root.querySelector('[data-chart-soil]'), {
      run, year, title: 'Soil water, % of plant-available water', yMax: 100, yFormat: (v) => `${Math.round(v)}%`,
      refs: [{ value: values.green_threshold * 100, label: 'green' }, { value: values.dormant_threshold * 100, label: 'dormant' }],
      series: [{ label: 'With pond', values: soilI, colorToken: '--state-green' }, { label: 'No system', values: soilB, colorToken: '--soil-dry', dashed: true }],
      onCursor,
    });
    charts.store = lineChart(root.querySelector('[data-chart-store]'), {
      run, year, title: 'Water stored, % full', yMax: 100, yFormat: (v) => `${Math.round(v)}%`,
      series: [{ label: 'Pond', values: pct(run.pondV, run.geometry.capacity), colorToken: '--water', area: true },
        { label: 'Tank', values: pct(run.tankV, values.tank_kL), colorToken: '--text-dim', dashed: true }],
      onCursor,
    });
  }

  function showDay(i) {
    if (!ctx || i == null) return;
    cursor = i;
    const { run, values } = ctx;
    const d = {
      pondFrac: run.pondV[i] / run.geometry.capacity, tankFrac: values.tank_kL ? run.tankV[i] / values.tank_kL : 0,
      socFrac: values.battery_kWh ? run.soc[i] / values.battery_kWh : 0, radiation: run.climate.radiation[i],
      transfer: run.transfer[i], irrigation: run.irrigation[i], state: run.stateI[i],
    };
    schematic?.update(d);
    const date = new Date(Date.parse(`${run.climate.start}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
    root.querySelector('[data-day]').innerHTML = `<strong class="num">${date}</strong> · rain ${f1(run.climate.rain[i])} mm · ` +
      `${run.transfer[i] > 0 ? `pumped ${f1(run.transfer[i])} m³ to the tank` : 'transfer pump idle'} · ` +
      `${run.irrigation[i] > 0 ? `sprinklers ${f1(run.irrigation[i])} m³` : 'sprinklers off'}`;
    handlers.onDay?.(d, i);
  }

  function renderResults() {
    const { sum, cost, values, settings, run } = ctx;
    const meets = sum.meetsTarget;
    root.querySelector('[data-title]').textContent = `${f1(run.geometry.capacity / 1000)} ML pond`;
    root.querySelector('[data-headline]').innerHTML = `
      <div class="figure figure--water"><div class="figure__value num">${f1(run.geometry.capacity / 1000)}<span class="figure__unit">ML</span></div><div class="figure__label">ML held</div></div>
      <div class="figure ${meets ? 'figure--live' : 'figure--dry'}"><div class="figure__value num">${f1(values.irrigated_area_ha)}<span class="figure__unit">ha</span></div><div class="figure__label">${meets ? 'Kept green' : 'Irrigated'}</div></div>
      <div class="figure figure--live"><div class="figure__value num">${Math.round(sum.extraGreenPerYr)}</div><div class="figure__label">Extra green days / yr</div></div>`;
    const pb = cost.total / Math.max(1e-9, sum.valuePerYr - cost.maintenancePerYr);
    const pays = sum.valuePerYr > cost.maintenancePerYr;
    const basis = SYSTEM_SETTINGS.value_basis.options[settings.value_basis];
    root.querySelector('[data-results]').innerHTML = `
      <article class="card results">
        <div class="badge ${meets ? 'badge--pass' : 'badge--fail'}">
          <svg aria-hidden="true"><use href="${meets ? '#i-check' : '#i-alert'}"/></svg>
          <div><strong>${meets ? 'Survives every dry spell since 1990' : 'Grass dies back in some droughts'}</strong>
          <span>${meets ? 'No drought-kill days in the whole record.' : `Drought-kill days in ${sum.failedYears.length} of ${sum.fullYears} years${sum.failedYears.includes(2019) ? ', including 2019' : ''}.`}
            Reliability <b class="num">${Math.round(sum.reliabilityPct)}%</b> of years.</span></div>
        </div>
        <dl>
          <dt>Feed or agistment saved</dt><dd class="num">${money(sum.valuePerYr)} / yr <small>(worst year ${money(sum.worstValue)})</small></dd>
          <dt>Payback</dt><dd class="num">${pays ? `${f1(pb)} years` : 'Doesn\'t pay back at these values'}</dd>
          <dt>Capital cost</dt><dd class="num">${money(cost.total)} <small>+ ${money(cost.maintenancePerYr)}/yr upkeep</small></dd>
          <dt>Water delivered</dt><dd class="num">${Math.round(sum.litresPerDay).toLocaleString('en-AU')} L/day <small>(${Math.round(sum.litresPerDayDry).toLocaleString('en-AU')} in dry spells)</small></dd>
          <dt>Green days / yr</dt><dd class="num">${Math.round(sum.greenIPerYr)} with pond, ${Math.round(sum.greenBPerYr)} without</dd>
          <dt>System ran dry</dt><dd class="num">${Math.round(sum.systemDryPerYr)} days / yr</dd>
          <dt>Captured</dt><dd class="num">${f1(sum.capturedMLPerYr)} ML / yr</dd>
          <dt>Lost to evaporation</dt><dd class="num">${f1(sum.evapMLPerYr)} ML / yr <small>(+ ${f1(sum.seepMLPerYr)} seepage)</small></dd>
          <dt>Applied to pasture</dt><dd class="num">${f1(sum.appliedMLPerYr)} ML / yr</dd>
        </dl>
        ${ctx.leaky ? `<p class="note sensitivity"><strong>If it leaked like the gully ponds</strong> (${Math.round(ctx.gullySeepage)} mm/day instead of ${f1(values.seepage_mm_day)}):
          ${Math.round(ctx.leaky.extraGreenPerYr)} extra green days / yr, reliability ${Math.round(ctx.leaky.reliabilityPct)}%, ${f1(ctx.leaky.seepMLPerYr)} ML / yr lost to seepage.
          A well-compacted clay floor and batters matter.</p>` : ''}
        <p class="note">${valueNote(values, settings, basis)}
          Prices and growth rates are unconfirmed (see Value and Costs). Soil organic matter is fixed until Stage 4.</p>
      </article>`;
    const costs = root.querySelector('[data-costs]');
    if (costs) {
      costs.innerHTML = `<ul class="cost-list">${cost.items.map(([k, v]) => `<li><span>${esc(k)}</span><span class="num">${money(v)}</span></li>`).join('')}
        <li class="cost-list__total"><span>Total</span><span class="num">${money(cost.total)}</span></li></ul>`;
    }
    const warn = root.querySelector('[data-warn]');
    const msgs = [...(ctx.pond.warnings || []), ...run.geometry.warnings];
    if (values.pond_surface_area_m2 && run.geometry.capacity / 1000 > values.max_pond_capacity_ML) {
      msgs.unshift(`Holds ${f1(run.geometry.capacity / 1000)} ML: above the ${values.max_pond_capacity_ML} ML limit (unconfirmed).`);
    }
    warn.hidden = !msgs.length;
    warn.innerHTML = msgs.map((m) => `<p>${esc(m)}</p>`).join('');
  }

  function renderCalibration(report) {
    if (!report) return;
    const d = report.drawdown;
    root.querySelector('[data-calibration]').innerHTML = `
      <p><strong>Fill.</strong> Into the ${esc(report.pond)} (${f1(report.capacity)} m³), on wet ground:</p>
      <ul>${report.fill.map((x) => `<li>${f1(x.catchment_ha)} ha: 10 mm within a couple of hours → <strong>${f1(x.burst)} m³</strong>;
        10 mm spread over a summer day → ${f1(x.daySummer)} m³, a winter day → ${f1(x.dayWinter)} m³; a burst on dry ground → ${f1(x.dry)} m³</li>`).join('')}</ul>
      <p>So an intense 10 mm fills it from about 1.25–1.5 ha, while the same rain spread over a day, drizzle or dry ground doesn't, as observed.
        Daily rain records can't show intensity, so the model assumes a seasonal share of each day's rain falls in its heaviest burst (see Runoff).</p>
      <p><strong>Drawdown.</strong> With autumn–winter evaporation here (${f1(d.autumnPan)} mm/day pan) and ${f1(ctx.values.seepage_mm_day)} mm/day seepage, it would take
        about <strong>${d.days} days</strong> to empty, not the month observed (no stock drinking). Emptying in ~30 days needs seepage of about
        <strong>${Math.round(d.gullySeepage)} mm/day</strong> through the gully floor and walls, likely because the eroded gully cuts into leakier subsoil.
        The results show what your designed pond would do with that much leakage.</p>
      <p><strong>Yearly pasture runoff</strong> from this daily model: <strong>${f1(report.annualPastureRunoff * 100)}%</strong> of rain (the site-finder uses ${f1(ctx.values.runoff_pasture * 100)}%).</p>`;
  }

  return {
    open(pond, values, settings) { renderShell(pond, values, settings); },
    update(next) {
      ctx = next;
      renderResults();
      if (year == null) year = worstYear();
      setYear(year);
      if (cursor != null && charts.soil?.range && cursor >= charts.soil.range[0] && cursor <= charts.soil.range[1]) showDay(cursor);
    },
    calibration: renderCalibration,
    refreshCatchment: (pond) => renderCatchment(pond),
    redraw() { if (ctx) drawCharts(); },
    close() { root.innerHTML = ''; ctx = null; year = null; cursor = null; },
  };
}
