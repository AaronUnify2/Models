// Timeline (SPEC §5A.6): play/pause, speed, a scrubber over the whole record
// with a rainfall sparkline and green-days band, rain streaks, and the
// before/after split. Every simulation is precomputed; playback only reads.

const SPEEDS = { day: 1, week: 7, month: 30 };
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createTimeline({ root, map, climate, farm }) {
  const n = climate.n;
  let day = n - 1, playing = false, speed = 'week', last = 0, results = new Map(), ponds = [];
  root.innerHTML = `
    <div class="tl" role="group" aria-label="Timeline">
      <button class="icon-btn tl__play" data-play aria-label="Play" title="Play / pause (Space)"><svg aria-hidden="true"><use href="#i-play"/></svg></button>
      <div class="seg tl__speed" role="group" aria-label="Speed">
        ${Object.keys(SPEEDS).map((k) => `<button type="button" data-speed="${k}" aria-pressed="${k === speed}">${k === 'day' ? 'Day' : k === 'week' ? 'Week' : 'Month'}</button>`).join('')}
      </div>
      <div class="tl__track">
        <canvas class="tl__spark" data-spark aria-hidden="true"></canvas>
        <input type="range" class="tl__range" min="0" max="${n - 1}" step="1" value="${day}" aria-label="Date" data-range>
      </div>
      <div class="tl__date"><strong class="num" data-date></strong><span class="num" data-rain></span></div>
      <button class="icon-btn" data-split aria-pressed="false" aria-label="Before and after split view" title="Before / after"><svg aria-hidden="true"><use href="#i-split"/></svg></button>
    </div>`;
  const q = (s) => root.querySelector(s);
  const rainCanvas = document.createElement('canvas');
  rainCanvas.className = 'rain-overlay';
  document.getElementById('map').appendChild(rainCanvas);

  function dateOf(i) { return new Date(Date.parse(`${climate.start}T00:00:00Z`) + i * 86400000); }
  function label() {
    const d = dateOf(day);
    q('[data-date]').textContent = d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const r = climate.rain[day];
    q('[data-rain]').textContent = r > 0.2 ? `${r.toFixed(1)} mm rain` : 'dry';
    q('[data-range]').value = day;
  }

  // Sparkline: weekly rain (cyan bars) over a green-days band (ochre → green).
  function drawSpark() {
    const c = q('[data-spark]');
    const w = c.clientWidth || 600, h = c.clientHeight || 34;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    const weeks = Math.ceil(n / 7);
    const bandH = 6;
    const states = [...results.values()].map((r) => r.run.stateI);
    const stateCol = ['--state-green', '--state-stressed', '--state-dormant', '--state-frost'].map(css);
    let maxRain = 1;
    const rain = new Float32Array(weeks);
    for (let i = 0; i < n; i++) rain[Math.floor(i / 7)] += climate.rain[i];
    for (const r of rain) maxRain = Math.max(maxRain, r);
    const bw = w / weeks;
    ctx.fillStyle = css('--water');
    ctx.globalAlpha = 0.7;
    for (let k = 0; k < weeks; k++) {
      const bh = Math.sqrt(rain[k] / maxRain) * (h - bandH - 3);
      ctx.fillRect(k * bw, h - bandH - 2 - bh, Math.max(1, bw - 0.3), bh);
    }
    ctx.globalAlpha = 1;
    for (let k = 0; k < weeks; k++) {
      const i = Math.min(n - 1, k * 7 + 3);
      let s = 2;
      if (states.length) { const counts = [0, 0, 0, 0]; for (const st of states) counts[st[i]]++; s = counts.indexOf(Math.max(...counts)); }
      ctx.fillStyle = stateCol[s];
      ctx.fillRect(k * bw, h - bandH, Math.ceil(bw), bandH);
    }
  }

  function setDay(i, fromFarm) {
    day = Math.max(0, Math.min(n - 1, Math.round(i)));
    label();
    if (!fromFarm) farm.setDay(day);
    if (playing && climate.rain[day] > 2 && !reduced()) rainBurst(climate.rain[day]);
  }

  function frame(t) {
    if (!playing) return;
    if (t - last > 85) {
      last = t;
      if (day >= n - 1) { pause(); return; }
      setDay(day + SPEEDS[speed]);
    }
    requestAnimationFrame(frame);
  }
  function play() {
    if (day >= n - 1) setDay(0);
    playing = true;
    q('[data-play] use').setAttribute('href', '#i-pause');
    q('[data-play]').setAttribute('aria-label', 'Pause');
    requestAnimationFrame(frame);
  }
  function pause() {
    playing = false;
    q('[data-play] use').setAttribute('href', '#i-play');
    q('[data-play]').setAttribute('aria-label', 'Play');
  }

  // A brief, subtle rain-streak overlay on rain days.
  let rainUntil = 0;
  function rainBurst(mm) {
    const start = performance.now();
    rainUntil = start + 500;
    const ctx = rainCanvas.getContext('2d');
    const w = rainCanvas.width = rainCanvas.clientWidth, h = rainCanvas.height = rainCanvas.clientHeight;
    const drops = Math.min(220, 30 + mm * 6);
    const step = (now) => {
      ctx.clearRect(0, 0, w, h);
      if (now > rainUntil) return;
      const a = 1 - (now - start) / 500;
      ctx.strokeStyle = css('--water');
      ctx.globalAlpha = 0.35 * a;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 0; k < drops; k++) {
        const x = ((k * 7919 + now * 0.9) % (w + 40)) - 20, y = ((k * 104729 + now * 1.6) % (h + 60)) - 30;
        ctx.moveTo(x, y); ctx.lineTo(x - 4, y + 14);
      }
      ctx.stroke();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- before / after split
  let split = null;
  const splitEl = document.createElement('div');
  splitEl.className = 'split';
  splitEl.innerHTML = '<div class="split__line"></div><button class="split__handle" aria-label="Drag to compare">⇆</button><span class="split__l">No ponds</span><span class="split__r">With ponds</span>';
  splitEl.hidden = true;
  document.getElementById('map').appendChild(splitEl);
  function placeSplit(x) {
    const w = map.getContainer().clientWidth;
    split = Math.max(40, Math.min(w - 40, x));
    splitEl.style.setProperty('--x', `${split}px`);
    farm.setSplit(map.unproject([split, map.getContainer().clientHeight / 2]).lng);
  }
  function toggleSplit(on) {
    q('[data-split]').setAttribute('aria-pressed', String(on));
    splitEl.hidden = !on;
    if (on) {
      map.easeTo({ bearing: 0, pitch: 0, duration: 300 });
      map.dragRotate.disable(); map.touchZoomRotate.disableRotation();
      setTimeout(() => placeSplit(map.getContainer().clientWidth / 2), 320);
    } else {
      map.dragRotate.enable(); map.touchZoomRotate.enableRotation();
      farm.setSplit(null);
    }
  }
  let dragging = false;
  splitEl.querySelector('.split__handle').addEventListener('pointerdown', (e) => { dragging = true; e.target.setPointerCapture(e.pointerId); });
  splitEl.addEventListener('pointermove', (e) => { if (dragging) placeSplit(e.clientX - map.getContainer().getBoundingClientRect().left); });
  splitEl.addEventListener('pointerup', () => { dragging = false; });
  map.on('move', () => { if (split != null && !splitEl.hidden) placeSplit(split); });

  // ---------------------------------------------------------------- wiring
  q('[data-play]').onclick = () => (playing ? pause() : play());
  q('[data-range]').addEventListener('input', (e) => setDay(Number(e.target.value)));
  q('[data-split]').onclick = () => toggleSplit(q('[data-split]').getAttribute('aria-pressed') !== 'true');
  root.querySelectorAll('[data-speed]').forEach((b) => (b.onclick = () => {
    speed = b.dataset.speed;
    root.querySelectorAll('[data-speed]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea, button')) return;
    if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); }
    if (e.key === 'ArrowRight') setDay(day + SPEEDS[speed]);
    if (e.key === 'ArrowLeft') setDay(day - SPEEDS[speed]);
  });
  // redraw at the new width whenever the bar changes size (window resize, or a
  // side panel collapsing), so the sparkline is never stretched
  let sparkFrame = 0;
  const redrawSpark = () => { cancelAnimationFrame(sparkFrame); sparkFrame = requestAnimationFrame(drawSpark); };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(redrawSpark).observe(q('[data-spark]'));
  else window.addEventListener('resize', redrawSpark);
  label();
  drawSpark();

  return {
    setData(res, ps) { results = res; ponds = ps; root.classList.toggle('has-ponds', res.size > 0); drawSpark(); },
    setDay: (i) => setDay(i, true),
    play, pause, getDay: () => day, isPlaying: () => playing, toggleSplit,
    redraw: drawSpark,
  };
}
