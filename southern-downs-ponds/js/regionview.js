// The Region view (SPEC Stage 5): the economic case across the Southern Downs.
// Progressive disclosure: the headline, the pond-count slider and the herd
// gauge first; money flow, ponds needed, what it would take and the water
// check one click down; groups and sources for advanced users.
// The model runs in its own Web Worker (js/worker.js → js/region.js).

import { ASSUMPTIONS } from './config/defaults.js';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const int = (x) => Math.round(x).toLocaleString('en-AU');
const pct = (x, d = 1) => {
  const v = 100 * x;
  if (v > 0 && v < 0.05) return '<0.1%';
  return `${v.toFixed(v < 10 ? d : 0)}%`;
};
export function money(x) {
  const a = Math.abs(x), sign = x < 0 ? '−' : '';
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}b`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e8 ? 0 : 1)}m`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(0)}k`;
  return `${sign}$${a.toFixed(0)}`;
}
const ml = (x) => (x >= 1000 ? `${(x / 1000).toFixed(x >= 1e4 ? 0 : 1)} GL` : `${int(x)} ML`);

export function createRegionView({ root, store, getSites, getDams, getStats, getSilos, onPicks, onCount }) {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  let seq = 0, ready = null, last = null, N = 1000, total = 0, timer = 0;
  const open = new Set();

  function init() {
    if (ready) return ready;
    ready = Promise.all([getSites(), getDams(), getStats(), getSilos()]).then(([data, dams, stats, silos]) => new Promise((resolve) => {
      total = data.rows.length;
      N = Math.min(N, total);
      const my = ++seq;
      worker.onmessage = (e) => { if (e.data.type === 'region-ready' && e.data.seq === my) resolve({ data, dams, stats }); };
      worker.postMessage({ type: 'region-init', seq: my, data, silos, dams: dams.features, stats });
    }));
    return ready;
  }

  async function compute() {
    await init();
    const s = store.get();
    const my = ++seq;
    root.querySelector('.region')?.classList.add('is-busy');
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.seq !== my) return;
      if (m.type === 'error') { console.error(m.message); return; }
      if (m.type !== 'region') return;
      if (m.siteRank) {
        const pick = new Int32Array(m.siteRank.length);
        m.siteRank.forEach((site, k) => { pick[site] = k; });
        onPicks?.(pick);
      }
      last = m;
      render();
    };
    worker.postMessage({ type: 'region', seq: my, values: s.values, system: s.system, N });
  }
  const schedule = (ms = 120) => { clearTimeout(timer); timer = setTimeout(compute, ms); };

  // ---------------------------------------------------------------- render
  function det(key, title, body, hint = '') {
    return `<details class="section rv-sec" data-open="${key}"${open.has(key) ? ' open' : ''}><summary>${title}${hint ? `<span class="rv-hint">${hint}</span>` : ''}</summary><div class="section__body">${body}</div></details>`;
  }

  function render() {
    const s = store.get();
    const v = s.values;
    if (!last) { root.innerHTML = '<section class="region is-busy"><p class="hint">Running every pond group through the daily model…</p></section>'; return; }
    const { result: r, other, needed, takes, water, worst } = last;
    const destock = s.system.region_destock === 'on';
    const share = r.droughtShare;
    const worstShare = r.worst?.share ?? 0;
    const herdHint = destock ? 'with destocking' : 'herd held steady';
    const slider = `<div class="rv-count">
        <label for="rv-n"><span>Ponds built</span><output class="num" data-n>${int(N)}</output><small>of ${int(total)} sites</small></label>
        <input type="range" id="rv-n" min="0" max="${total}" step="1" value="${N}" style="--fill:${(100 * N) / Math.max(1, total)}%">
        <p class="hint">Best sites first: the ones whose pond adds the most feed in droughts.</p>
      </div>`;
    const hero = `<div class="rv-hero">
        <div class="rv-hero__num num">${pct(share, 2)}</div>
        <div class="rv-hero__txt">of the herd's feed on drought days would come from pond-watered grass
          <span class="rv-hero__sub">${herdHint} · ${int(last.droughtDays)} drought days since 1990</span></div>
      </div>
      ${gauge(share)}
      <ul class="rv-facts">
        <li><b class="num">${pct(worstShare, 2)}</b><span>in the worst drought${worst ? ` (${worst.days} days from ${esc(worst.start)})` : ''}</span></li>
        <li><b class="num">${int(r.hayAvoidedT)} t</b><span>hay not bought, 1990–now (${money(r.hayAvoidedValue)} at drought prices)</span></li>
        <li><b class="num">${money(r.capital)}</b><span>to build ${int(N)} ponds (${money(r.capital / Math.max(1, N))} each)</span></li>
        <li><b class="num ${r.net < 0 ? 'is-neg' : ''}">${money(r.net)}</b><span>net for the region over the record, after building and upkeep</span></li>
      </ul>
      <p class="rv-other hint">${destock ? 'Without' : 'With'} destocking: ${pct(other.droughtShare, 2)} of drought feed, ${pct(other.worstShare, 2)} in the worst drought.
        <button type="button" class="link-btn" data-destock>${destock ? 'Hold the herd steady' : 'Show with destocking'}</button></p>`;

    const needRows = needed.map((x) => `<tr><td>${pct(x.target, 0)} of the herd</td><td class="num">${x.ponds == null ? '<span class="rv-no">not reachable</span>' : int(x.ponds)}</td></tr>`).join('');
    const neededHtml = `<table class="rv-table"><thead><tr><th>Carry through the worst drought</th><th>Ponds needed</th></tr></thead><tbody>${needRows}</tbody></table>
      <p class="hint">${needed.every((x) => x.ponds == null) ? `Not reachable with any number of the ${int(total)} sites: in the longest drought the ponds have run dry, so the paddocks are kept alive but grow next to nothing.` : 'Using the best sites first.'}</p>`;

    const takesHtml = takes ? `<p>To carry part of the herd through the ${takes.spellDays}-day drought, this many hectares would have to stay green the whole time, with this much water in store when it starts:</p>
      <table class="rv-table"><thead><tr><th>Share of herd</th><th>Green hectares</th><th>Water stored</th></tr></thead><tbody>
      ${takes.rows.map((x) => `<tr><td>${pct(x.target, 0)}</td><td class="num">${int(x.ha)} ha</td><td class="num">${ml(x.storedML)}</td></tr>`).join('')}</tbody></table>
      <ul class="rv-compare">
        <li><b class="num">${ml(takes.allSitesStorageML)}</b><span>what all ${int(total)} ponds hold when full (${v.pond_size_ML} ML each)</span></li>
        <li><b class="num">${ml(takes.allSitesCaptureMLPerYr)}/yr</b><span>what they would catch in an average year</span></li>
        <li><b class="num">${int(takes.mlPerHa * 100) / 100} ML/ha</b><span>to keep a hectare green through that drought (${int(takes.waterMm)} mm of pasture water use beyond rain, sprinkler losses included)</span></li>
      </ul>
      <p class="hint">Storage, not catchment, is the limit: road-side ponds catch plenty in wet years but can't hold enough to carry it into a long drought.</p>` : '<p class="hint">No regional drought in the record.</p>';

    const warnAt = v.region_water_warn_pct;
    const wRows = water.low.dams.map((d, k) => {
      const hi = water.high.dams[k];
      const lo = Math.min(d.pctLow ?? 0, hi.pctLow ?? 0), up = Math.max(d.pctHigh ?? 0, hi.pctHigh ?? 0);
      const flag = up >= warnAt ? ' rv-warn' : '';
      return `<tr class="${flag}"><td>${esc(d.name)}${d.estimated ? ' <span class="rv-est" title="No usable gauge: estimated">≈</span>' : ''}</td><td class="num">${ml(d.capturedML)}</td><td class="num">${ml(d.inflowLow)}–${ml(d.inflowHigh)}</td><td class="num">${lo.toFixed(1)}–${up.toFixed(1)}%</td></tr>`;
    }).join('');
    const regionPct = [water.low.regionPct, water.high.regionPct].filter((x) => x != null);
    const waterWarn = water.low.dams.some((d, k) => Math.max(d.pctHigh ?? 0, water.high.dams[k].pctHigh ?? 0) >= warnAt) || regionPct.some((x) => x >= warnAt);
    const waterHtml = `${waterWarn ? `<p class="rv-alert"><svg aria-hidden="true"><use href="#i-alert"/></svg>Ponds would catch more than ${warnAt}% of the water heading downstream somewhere. That is the most likely objection to building at this scale.</p>` : ''}
      <table class="rv-table"><thead><tr><th>Into</th><th>Ponds catch /yr</th><th>Inflow /yr</th><th>Share</th></tr></thead><tbody>${wRows}
      <tr><td>Whole council area</td><td class="num">${ml(water.low.totalML)}</td><td class="num">${water.high.regionRunoffML ? `${ml(water.high.regionRunoffML)}–${ml(water.low.regionRunoffML)}` : '–'}</td><td class="num">${regionPct.length ? `${Math.min(...regionPct).toFixed(1)}–${Math.max(...regionPct).toFixed(1)}%` : '–'}</td></tr></tbody></table>
      <p class="hint">Inflows come from old or short gauge records scaled to each catchment (Connolly has no usable gauge, so it is estimated). The BoM water storage site is blocked here, so the QLD water-monitoring service is used instead. A guide to the order of magnitude.</p>`;

    const moneyHtml = `<div class="rv-chart" data-chart="bars"></div>
      <div class="rv-chart" data-chart="net"></div>
      <details class="rv-tablev"><summary>Show as a table</summary>${yearTable(r.yearly)}</details>
      <p class="hint">Drought hay is priced at ${money(v.hay_price_drought)}/t (placeholder). If the region bought less hay, drought prices might rise less: a second-order effect, noted but not modelled.</p>`;

    const advHtml = `<p>${last.groups} groups of similar sites (climate point × catchment yield × road share), one representative pond each, run day by day from 1990 with the default kit
      (${v.pond_size_ML} ML pond, ${v.irrigated_area_ha} ha, ${v.tank_kL} kL tank, ${v.pv_W} W solar, ${v.battery_kWh} kWh battery). A drought day is one where at least half the climate points have been dry for over ${v.drought_trigger_days} days.</p>
      <p>Herd: ${int(v.region_herd_head)} head (${esc(ASSUMPTIONS.region_herd_head.source)}). Feed counted: growth on days the watered paddock is green and the unwatered one isn't, × ${v.grazing_utilisation} utilisation.</p>`;

    root.innerHTML = `<section class="region" aria-label="Regional view">
      ${slider}${hero}
      ${det('money', 'Money flow by drought year', moneyHtml)}
      ${det('needed', 'Ponds needed to carry the herd', neededHtml)}
      ${det('takes', 'What would it take?', takesHtml)}
      ${det('water', 'Water taken from downstream', waterHtml, waterWarn ? '<svg aria-hidden="true"><use href="#i-alert"/></svg>' : '')}
      ${s.advanced ? det('adv', 'How the regional model works', advHtml) : ''}
    </section>`;
    wire();
    if (open.has('money')) drawCharts(r.yearly);
  }

  function wire() {
    const range = root.querySelector('#rv-n');
    range?.addEventListener('input', () => {
      N = Number(range.value);
      root.querySelector('[data-n]').textContent = int(N);
      range.style.setProperty('--fill', `${(100 * N) / Math.max(1, total)}%`);
      onCount?.(N);
      schedule(150);
    });
    root.querySelector('[data-destock]')?.addEventListener('click', () => {
      store.set((s) => ({ system: { ...s.system, region_destock: s.system.region_destock === 'on' ? 'off' : 'on' } }));
    });
    root.querySelectorAll('details[data-open]').forEach((d) => d.addEventListener('toggle', () => {
      if (d.open) open.add(d.dataset.open); else open.delete(d.dataset.open);
      if (d.dataset.open === 'money' && d.open && last) drawCharts(last.result.yearly);
    }));
  }

  // ---------------------------------------------------------------- herd gauge: grass from ponds vs bought hay
  function gauge(share) {
    const p = Math.max(0, Math.min(1, share));
    const w = p > 0 ? Math.max(0.6, 100 * p) : 0;
    return `<div class="rv-gauge" role="img" aria-label="Drought feed: ${pct(p, 2)} grass from ponds, ${pct(1 - p, 2)} bought-in hay">
      <div class="rv-gauge__bar">${w ? `<span class="rv-gauge__ponds" style="width:${w}%"></span>` : ''}<span class="rv-gauge__hay" style="flex:1"></span></div>
      <div class="chart__legend"><span><i class="chart__key chart__key--block" style="--c:var(--series-ponds)"></i>Grass from ponds ${pct(p, 2)}</span>
        <span><i class="chart__key chart__key--block" style="--c:var(--series-hay)"></i>Bought-in hay ${pct(1 - p, 2)}</span></div>
    </div>`;
  }

  // ---------------------------------------------------------------- charts
  function drawCharts(yearly) {
    const bars = root.querySelector('[data-chart="bars"]');
    const net = root.querySelector('[data-chart="net"]');
    if (bars) barChart(bars, yearly.filter((y) => y.droughtDays > 0));
    if (net) netChart(net, yearly);
  }

  function yearTable(yearly) {
    const rows = yearly.filter((y) => y.droughtDays > 0).map((y) => `<tr><td>${y.year}</td><td class="num">${y.droughtDays}</td><td class="num">${money(y.hayCost)}</td><td class="num">${money(y.avoided$)}</td><td class="num">${money(y.net)}</td></tr>`).join('');
    return `<table class="rv-table"><thead><tr><th>Year</th><th>Drought days</th><th>Hay bill, no ponds</th><th>Kept by ponds</th><th>Running net</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  return {
    show() { render(); schedule(0); },
    refresh: () => schedule(),
    render,
    count: () => N,
  };
}

// Hay bill per drought year (stacked: what still leaves the region, and the slice ponds keep).
function barChart(container, years) {
  container.innerHTML = '';
  if (!years.length) return;
  const width = Math.max(260, container.clientWidth || 300), height = 150;
  const m = { l: 44, r: 8, t: 18, b: 20 };
  const W = width - m.l - m.r, H = height - m.t - m.b;
  const max = Math.max(...years.map((y) => y.hayCost)) || 1;
  const y = (v) => m.t + H - (v / max) * H;
  const svg = svgEl('svg', { width, height, class: 'chart', role: 'img', 'aria-label': 'Hay bill in each drought year, and the part ponds would keep in the region' }, container);
  svgEl('text', { x: 0, y: 11, class: 'chart__title' }, svg).textContent = 'Hay bill in drought years';
  for (const v of [0, max / 2, max]) {
    svgEl('line', { x1: m.l, x2: m.l + W, y1: y(v), y2: y(v), class: 'chart__grid' }, svg);
    svgEl('text', { x: m.l - 6, y: y(v) + 3.5, class: 'chart__axis', 'text-anchor': 'end' }, svg).textContent = money(v);
  }
  const slot = W / years.length;
  const bw = Math.max(3, Math.min(18, slot - 2));
  const tip = document.createElement('div');
  tip.className = 'chart__tip';
  container.appendChild(tip);
  // a bar with a 4px rounded top, square at the baseline
  const bar = (x, top, bottom, cls, round) => {
    const h = bottom - top;
    if (h <= 0.2) return;
    const r = round ? Math.min(4, h, bw / 2) : 0;
    svgEl('path', { d: `M${x},${bottom}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${bottom}Z`, class: cls }, svg);
  };
  years.forEach((yr, k) => {
    const x = m.l + k * slot + (slot - bw) / 2;
    const kept = yr.avoided$;
    const leaving = yr.hayCost - kept;
    const yLeave = y(leaving);
    bar(x, yLeave, y(0), 'rv-bar rv-bar--hay', kept / max * H < 1);
    if (kept > 0) bar(x, y(yr.hayCost), yLeave - 2 > y(yr.hayCost) ? yLeave - 2 : yLeave, 'rv-bar rv-bar--ponds', true); // 2px surface gap between segments
    if (years.length <= 14 || k % Math.ceil(years.length / 10) === 0) {
      svgEl('text', { x: x + bw / 2, y: height - 5, class: 'chart__axis', 'text-anchor': 'middle' }, svg).textContent = `'${String(yr.year).slice(2)}`;
    }
    const hit = svgEl('rect', { x: m.l + k * slot, y: m.t, width: slot, height: H, fill: 'transparent' }, svg);
    hit.addEventListener('mousemove', () => {
      tip.innerHTML = `<b>${yr.year} · ${yr.droughtDays} drought days</b><span><i class="chart__key chart__key--block" style="--c:var(--series-hay)"></i>Still bought in ${money(leaving)}</span><span><i class="chart__key chart__key--block" style="--c:var(--series-ponds)"></i>Kept by ponds ${money(kept)}</span>`;
      tip.style.left = `${Math.min(x + bw + 6, width - 170)}px`;
      tip.classList.add('is-on');
    });
    hit.addEventListener('mouseleave', () => tip.classList.remove('is-on'));
  });
  const lg = document.createElement('div');
  lg.innerHTML = `<div class="chart__legend"><span><i class="chart__key chart__key--block" style="--c:var(--series-hay)"></i>Hay still bought in (money leaving the region)</span><span><i class="chart__key chart__key--block" style="--c:var(--series-ponds)"></i>Kept in the region by ponds</span></div>`;
  container.appendChild(lg.firstChild);
}

// Running net money for the region (one series; dashed zero line).
function netChart(container, yearly) {
  container.innerHTML = '';
  const width = Math.max(260, container.clientWidth || 300), height = 130;
  const m = { l: 44, r: 8, t: 18, b: 20 };
  const W = width - m.l - m.r, H = height - m.t - m.b;
  const vals = yearly.map((y) => y.net);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const span = hi - lo || 1;
  const x = (k) => m.l + (k / Math.max(1, yearly.length - 1)) * W;
  const y = (v) => m.t + H - ((v - lo) / span) * H;
  const svg = svgEl('svg', { width, height, class: 'chart', role: 'img', 'aria-label': 'Running net money for the region' }, container);
  svgEl('text', { x: 0, y: 11, class: 'chart__title' }, svg).textContent = 'Running total for the region';
  for (const v of [lo, hi]) {
    svgEl('line', { x1: m.l, x2: m.l + W, y1: y(v), y2: y(v), class: 'chart__grid' }, svg);
    svgEl('text', { x: m.l - 6, y: y(v) + 3.5, class: 'chart__axis', 'text-anchor': 'end' }, svg).textContent = money(v);
  }
  svgEl('line', { x1: m.l, x2: m.l + W, y1: y(0), y2: y(0), class: 'chart__ref' }, svg);
  // label above the line, or below it when the line sits at the top of the plot
  svgEl('text', { x: m.l + 4, y: y(0) - m.t < 12 ? y(0) + 12 : y(0) - 3, class: 'chart__axis chart__axis--ref' }, svg).textContent = 'break even';
  let d = '';
  yearly.forEach((yr, k) => { d += `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(yr.net).toFixed(1)}`; });
  svgEl('path', { d, class: 'chart__line', style: 'stroke:var(--series-ponds)' }, svg);
  for (const k of [0, yearly.length - 1]) {
    svgEl('text', { x: x(k), y: height - 5, class: 'chart__axis', 'text-anchor': k ? 'end' : 'start' }, svg).textContent = yearly[k].year;
  }
  const cross = svgEl('line', { y1: m.t, y2: m.t + H, class: 'chart__cross', visibility: 'hidden' }, svg);
  const dot = svgEl('circle', { r: 4, class: 'rv-dot', visibility: 'hidden' }, svg);
  const tip = document.createElement('div');
  tip.className = 'chart__tip';
  container.appendChild(tip);
  const hit = svgEl('rect', { x: m.l, y: m.t, width: W, height: H, fill: 'transparent' }, svg);
  hit.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const k = Math.max(0, Math.min(yearly.length - 1, Math.round(((e.clientX - r.left - m.l) / W) * (yearly.length - 1))));
    const yr = yearly[k];
    cross.setAttribute('x1', x(k)); cross.setAttribute('x2', x(k)); cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x(k)); dot.setAttribute('cy', y(yr.net)); dot.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${yr.year}</b><span>Running total ${money(yr.net)}</span>${yr.capital ? `<span>Built or replaced: ${money(yr.capital)}</span>` : ''}<span>Hay kept that year ${money(yr.avoided$)}</span>`;
    tip.style.left = `${Math.min(x(k) + 10, width - 170)}px`;
    tip.classList.add('is-on');
  });
  hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.classList.remove('is-on'); });
}
