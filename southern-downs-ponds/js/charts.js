// Small hand-built charts (SPEC §5A.7): recessive axes, direct labels plus a
// legend, one axis per chart, crosshair + tooltip on hover. Colours come from
// CSS tokens so they follow the theme. Identity never relies on colour alone:
// the baseline is dashed, and every series is labelled.

const NS = 'http://www.w3.org/2000/svg';
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

// Pasture state codes (js/sim/soil.js): 0 green, 1 stressed, 2 dormant, 3 frost
export const STATE_TOKENS = ['--state-green', '--state-stressed', '--state-dormant', '--state-frost'];
export const STATE_LABELS = ['Green', 'Stressed', 'Dormant (drought)', 'Frost dormant'];

// ---------------------------------------------------------------- whole-record strip

// Two rows of days (baseline above, system below) drawn one pixel per day on a
// canvas, then scaled down by the browser, which blends neighbouring days.
export function drawStateStrip(canvas, run, { onPickYear, selectedYear } = {}) {
  const n = run.n;
  canvas.width = n;
  canvas.height = 2;
  const ctx = canvas.getContext('2d');
  const colours = STATE_TOKENS.map((t) => hexToRgb(css(t)));
  const img = ctx.createImageData(n, 2);
  for (const [row, states] of [[0, run.stateB], [1, run.stateI]]) {
    for (let i = 0; i < n; i++) {
      const [r, g, b] = colours[states[i]];
      const o = (row * n + i) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // year ticks and the selected-year marker live in an overlay SVG
  const wrap = canvas.parentElement;
  wrap.querySelector('svg')?.remove();
  const svg = el('svg', { class: 'strip__overlay', viewBox: `0 0 ${n} 100`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, wrap);
  const years = run.climate.year;
  for (let i = 0; i < n; i++) {
    if (run.climate.doy[i] === 0) {
      el('line', { x1: i, x2: i, y1: 0, y2: 100, class: years[i] % 5 === 0 ? 'strip__tick strip__tick--major' : 'strip__tick', 'vector-effect': 'non-scaling-stroke' }, svg);
      if (years[i] === selectedYear) {
        el('rect', { x: i, y: 0, width: 365, height: 100, class: 'strip__sel', 'vector-effect': 'non-scaling-stroke' }, svg);
      }
    }
  }
  canvas.onclick = (e) => {
    const r = canvas.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
    onPickYear?.(years[i]);
  };
}

function hexToRgb(h) {
  const m = h.replace('#', '');
  return [0, 2, 4].map((k) => parseInt(m.slice(k, k + 2), 16));
}

// ---------------------------------------------------------------- year detail chart

/**
 * A line chart for one year. series: [{ key, label, values (Float32Array for the
 * whole record), colorToken, dashed, area }]. yMax fixes the scale; refs are
 * horizontal reference lines [{ value, label }]. Returns { setCursor(i) }.
 */
export function lineChart(container, { run, year, series, yMax, yFormat, refs = [], title, onCursor, height = 132 }) {
  container.innerHTML = '';
  const width = Math.max(260, container.clientWidth || 300);
  const m = { l: 34, r: 66, t: 18, b: 18 };
  const W = width - m.l - m.r, H = height - m.t - m.b;
  const { year: years, n } = run.climate;
  let i0 = -1, i1 = -1;
  for (let i = 0; i < n; i++) { if (years[i] === year) { if (i0 < 0) i0 = i; i1 = i; } }
  if (i0 < 0) return { setCursor() {} };
  const days = i1 - i0 + 1;
  const x = (d) => m.l + (d / (days - 1)) * W;
  const y = (v) => m.t + H - (Math.max(0, Math.min(yMax, v)) / yMax) * H;

  const svg = el('svg', { width, height, class: 'chart', role: 'img', 'aria-label': `${title}, ${year}` }, container);
  el('text', { x: 0, y: 11, class: 'chart__title' }, svg).textContent = title;
  // recessive grid: 0, half, max
  for (const v of [0, yMax / 2, yMax]) {
    el('line', { x1: m.l, x2: m.l + W, y1: y(v), y2: y(v), class: 'chart__grid' }, svg);
    el('text', { x: m.l - 6, y: y(v) + 3.5, class: 'chart__axis', 'text-anchor': 'end' }, svg).textContent = yFormat(v);
  }
  // month initials along the bottom
  for (let d = 0; d < days; d++) {
    const date = new Date(Date.UTC(year, 0, 1 + d));
    if (date.getUTCDate() === 15) {
      el('text', { x: x(d), y: height - 4, class: 'chart__axis', 'text-anchor': 'middle' }, svg).textContent = MONTHS[date.getUTCMonth()];
    }
  }
  for (const r of refs) {
    el('line', { x1: m.l, x2: m.l + W, y1: y(r.value), y2: y(r.value), class: 'chart__ref' }, svg);
    // reference labels sit inside the plot on the left, clear of the series labels
    el('text', { x: m.l + 4, y: y(r.value) - 3, class: 'chart__axis chart__axis--ref' }, svg).textContent = r.label;
  }
  // series (draw areas first, then lines)
  const labelYs = [];
  for (const s of series) {
    let d = '';
    for (let k = 0; k < days; k++) d += `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(s.values[i0 + k]).toFixed(1)}`;
    if (s.area) {
      el('path', { d: `${d}L${x(days - 1)},${y(0)}L${x(0)},${y(0)}Z`, class: 'chart__area', style: `fill:var(${s.colorToken})` }, svg);
    }
    el('path', { d, class: `chart__line${s.dashed ? ' chart__line--dashed' : ''}`, style: `stroke:var(${s.colorToken})` }, svg);
    // direct label at the end, nudged apart if two collide
    let ly = y(s.values[i1]) + 3;
    for (const o of labelYs) if (Math.abs(o - ly) < 11) ly = o + (ly >= o ? 11 : -11);
    labelYs.push(ly);
    el('text', { x: m.l + W + 4, y: ly, class: 'chart__label' }, svg).textContent = s.label;
  }
  // crosshair + tooltip
  const cross = el('line', { y1: m.t, y2: m.t + H, class: 'chart__cross', visibility: 'hidden' }, svg);
  const tip = document.createElement('div');
  tip.className = 'chart__tip';
  container.appendChild(tip);
  const hit = el('rect', { x: m.l, y: m.t, width: W, height: H, fill: 'transparent' }, svg);
  const setCursor = (i) => {
    if (i == null || i < i0 || i > i1) { cross.setAttribute('visibility', 'hidden'); tip.classList.remove('is-on'); return; }
    const k = i - i0;
    cross.setAttribute('x1', x(k)); cross.setAttribute('x2', x(k)); cross.setAttribute('visibility', 'visible');
    const date = new Date(Date.UTC(year, 0, 1 + k)).toISOString().slice(0, 10);
    tip.innerHTML = `<b>${date}</b>${series.map((s) => `<span><i class="chart__key${s.dashed ? ' chart__key--dashed' : ''}" style="--c:var(${s.colorToken})"></i>${s.label} ${yFormat(s.values[i])}</span>`).join('')}`;
    tip.style.left = `${Math.min(x(k) + 10, width - 150)}px`;
    tip.classList.add('is-on');
  };
  hit.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const k = Math.round(((e.clientX - r.left - m.l) / W) * (days - 1));
    const i = i0 + Math.max(0, Math.min(days - 1, k));
    setCursor(i);
    onCursor?.(i);
  });
  hit.addEventListener('mouseleave', () => setCursor(null));
  return { setCursor, range: [i0, i1] };
}

// Legend chips (always present for two or more series).
export function legend(items) {
  return `<div class="chart__legend">${items.map((it) => `<span><i class="chart__key${it.dashed ? ' chart__key--dashed' : ''}${it.block ? ' chart__key--block' : ''}" style="--c:var(${it.token})"></i>${it.label}</span>`).join('')}</div>`;
}
