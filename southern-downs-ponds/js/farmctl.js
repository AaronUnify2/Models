// Farm controller: owns the ponds, runs the catchment analysis (flow grid),
// sends simulations to the worker, draws ponds, paddocks, catchments and heat
// maps on the map, and drives the selected day for the timeline.

import { ASSUMPTIONS, SYSTEM_SETTINGS, awcForOrder } from './config/defaults.js';
import { analyseFarm, farmTotals, footprintRing, pondGeometryFor, pondValues, PER_POND_KEYS, PER_POND_SETTINGS } from './farm.js';
import { loadFlowGrid, loadRegionWindow, windowFor } from './flow.js';
import { distanceToRoadReserve, pointInRing } from './geo.js';
import {
  circleRing, distanceToWatercourse, offsetLngLat, removeCanvasLayer, scaleRing, setCanvasLayer, setPondWater, setPondsOnMap, updateBadges,
} from './map.js';

const SAVE_KEY = 'sdp-scenario-v1';
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

export function createFarm({ map, store, silo, terrain, reserveData, soils, designer, onChange }) {
  let grid = null;
  let analysis = null;
  let results = new Map();
  let calibration = null;
  let day = null;
  let seq = 0;
  let compare = false; // whole view shows the baseline (unused by default)
  let split = null;    // before/after: longitude of the divider (west = no ponds)
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const ready = new Promise((res) => { worker.onmessage = (e) => { if (e.data.type === 'ready') res(); }; });
  worker.postMessage({ type: 'climate', silo });
  const gridReady = loadFlowGrid('data/flowgrid.png', terrain.flowgrid).then((g) => { grid = g; });
  let optimiseCb = null;

  // ---------------------------------------------------------------- ponds outside Cunningham
  // Catchments come from the regional 10 m flow tiles, climate from the nearest
  // town, and the reserve check from the region's roads, rail and road parcels.
  const getJSON = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
  const lazy = (fn) => { let p = null; return () => (p ||= fn().catch((e) => { p = null; throw e; })); };
  const regionIndex = lazy(() => getJSON('data/region/flowgrid.json'));
  const regionStats = lazy(() => getJSON('data/region/region_stats.json'));
  let regionReserveData = null; // kept once loaded, for the (synchronous) paddock placement
  const regionReserve = lazy(async () => {
    const [roads, rail, parcels] = await Promise.all(['roads', 'rail', 'road_parcels'].map((n) => getJSON(`data/region/${n}.geojson`)));
    regionReserveData = { roads, rail, parcels };
    return regionReserveData;
  });
  // start loading what a pond outside Cunningham needs (placing a pond, opening the Region view)
  function prefetchRegion() { regionReserve().catch(() => {}); regionIndex().catch(() => {}); }
  const regionClimates = lazy(async () => {
    const st = await regionStats();
    const entries = Object.entries(st.climate_points).filter(([k]) => k !== 'cunningham');
    const silos = Object.fromEntries(await Promise.all(entries.map(async ([k, c]) => [k, await getJSON(`data/region/${c.file}`)])));
    const my = `climates-${Date.now()}`;
    await new Promise((res, rej) => {
      const on = (e) => {
        if (e.data.type === 'climates-ready' && e.data.seq === my) { worker.removeEventListener('message', on); res(); }
        if (e.data.type === 'error' && e.data.seq === my) { worker.removeEventListener('message', on); rej(new Error(e.data.message)); }
      };
      worker.addEventListener('message', on);
      worker.postMessage({ type: 'climates', seq: my, silos });
    });
    return st.climate_points;
  });
  // in Cunningham: on the 2 m grid, at least 100 m in from its edge
  function inCunningham(p) {
    const c = grid?.cellOf(p.lng, p.lat) ?? -1;
    if (c < 0) return false;
    const m = Math.ceil(100 / grid.meta.res_m), r = Math.floor(c / grid.W), col = c % grid.W;
    return r >= m && col >= m && r < grid.H - m && col < grid.W - m;
  }
  // the nearest climate point (null = Cunningham's, the base climate)
  function climateKey(p, points) {
    if (inCunningham(p) || !points) return null;
    let best = null, bestD = Infinity;
    for (const [k, c] of Object.entries(points)) {
      const d = Math.hypot((p.lng - c.lon) * 98.2, (p.lat - c.lat) * 110.9);
      if (d < bestD) { bestD = d; best = k; }
    }
    return best === 'cunningham' ? null : best;
  }
  // one grid per group of nearby ponds outside Cunningham: the tiles around them
  const windows = new Map(); // key → grid
  let gridOf = new Map();    // pond id → grid
  async function prepareGrids(ps) {
    gridOf = new Map();
    const outside = ps.filter((p) => !inCunningham(p));
    for (const p of ps) if (!outside.includes(p)) gridOf.set(p.id, grid);
    if (!outside.length) return;
    const index = await regionIndex();
    // merge ponds whose tile windows overlap, so ponds that could be connected share a grid
    let groups = outside.map((p) => ({ ponds: [p], win: windowFor(index, [[p.lng, p.lat]]) }));
    const overlap = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < groups.length && !merged; i++) {
        for (let j = i + 1; j < groups.length && !merged; j++) {
          if (overlap(groups[i].win, groups[j].win)) {
            const ps2 = [...groups[i].ponds, ...groups[j].ponds];
            groups = [...groups.filter((_, k) => k !== i && k !== j), { ponds: ps2, win: windowFor(index, ps2.map((q) => [q.lng, q.lat])) }];
            merged = true;
          }
        }
      }
    }
    for (const g of groups) {
      const key = g.win.join(',');
      if (!windows.has(key)) windows.set(key, await loadRegionWindow(index, g.win));
      for (const p of g.ponds) gridOf.set(p.id, windows.get(key));
    }
  }
  const gridFor = (p) => gridOf.get(p.id) || (p.id === 'cand' ? null : grid);
  async function reserveFor(p) { return inCunningham(p) ? reserveData : regionReserve(); }

  const ponds = () => store.get().ponds;
  const selected = () => ponds().find((p) => p.id === store.get().selectedPond) || null;
  const globals = () => store.get().values;
  const system = () => store.get().system;

  // ---------------------------------------------------------------- placing and checking
  function soilAt(lng, lat) {
    const f = soils.features.find((x) => (x.geometry.type === 'Polygon' ? [x.geometry.coordinates] : x.geometry.coordinates)
      .some((poly) => pointInRing([lng, lat], poly[0])));
    if (!f) return null;
    return { order: f.properties.order, unit: f.properties.unit, dominant: f.properties.dominant, awc: awcForOrder(f.properties.order, globals().awc_fraction) };
  }

  function defaultPaddock(pond) {
    const v = pondValues(globals(), pond);
    const g = pondGeometryFor(v);
    const r = Math.sqrt((v.irrigated_area_ha * 1e4) / Math.PI);
    const reach = Math.hypot(g.L, g.W) / 2 + r + 15;
    let best = null, bestD = -Infinity;
    for (let k = 0; k < 8; k++) {
      const t = (k * Math.PI) / 4;
      const c = offsetLngLat([pond.lng, pond.lat], reach * Math.cos(t), reach * Math.sin(t));
      const d = distanceToRoadReserve(c, inCunningham(pond) ? reserveData : (regionReserveData || reserveData), v) - r;
      const clash = ponds().some((o) => o.id !== pond.id && Math.hypot((o.lng - c[0]) * 1e5, (o.lat - c[1]) * 1e5) < 6);
      if (!clash && d > bestD + 0.5) { bestD = d; best = c; }
    }
    return best || offsetLngLat([pond.lng, pond.lat], reach, 0);
  }

  async function geometryWarnings(pond) {
    const v = pondValues(globals(), pond);
    const g = pondGeometryFor(v);
    const radius = Math.hypot(g.L, g.W) / 2;
    const out = [];
    const dw = await distanceToWatercourse([pond.lng, pond.lat]);
    out.push(dw < radius + 10
      ? { key: 'watercourse', ok: false, severity: 'danger', text: 'On or touching a mapped watercourse: needs a licence at any size' }
      : dw - radius < v.watercourse_buffer_m
        ? { key: 'watercourse', ok: false, severity: 'warn', text: `Inside the ${v.watercourse_buffer_m} m watercourse buffer (unconfirmed)` }
        : { key: 'watercourse', ok: true, severity: 'danger', text: `Clear of mapped watercourses and the ${v.watercourse_buffer_m} m buffer` });
    const dr = distanceToRoadReserve([pond.lng, pond.lat], await reserveFor(pond), v);
    out.push(dr - radius < v.sf_road_setback_m
      ? { key: 'reserve', ok: false, severity: 'warn', text: `Footprint reaches within ${Math.max(0, Math.round(dr - radius))} m of the road reserve (setback ${v.sf_road_setback_m} m, unconfirmed)` }
      : { key: 'reserve', ok: true, severity: 'warn', text: 'On private land, clear of the road reserve' });
    return out;
  }

  let nextId = 1;
  function addPond(lng, lat, extra = {}) {
    const existing = ponds();
    nextId = Math.max(nextId, ...existing.map((p) => Number(String(p.id).replace('p', '')) + 1 || 1));
    const id = `p${nextId++}`;
    const soil = soilAt(lng, lat);
    const pond = { id, name: `Pond ${existing.length + 1}`, lng, lat, irr: null, params: { ...(extra.params || {}) }, system: {}, soil };
    if (soil) pond.params.awc_fraction = soil.awc;
    pond.irr = extra.irr || defaultPaddock(pond);
    store.set({ ponds: [...existing, pond], selectedPond: id });
    return pond;
  }

  function updatePond(id, patch) {
    store.set((s) => ({ ponds: s.ponds.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  }
  function removePond(id) {
    store.set((s) => {
      const left = s.ponds.filter((p) => p.id !== id).map((p, i) => ({ ...p, name: `Pond ${i + 1}` }));
      return { ponds: left, selectedPond: left.length ? left[left.length - 1].id : null };
    });
  }

  // ---------------------------------------------------------------- analysis + simulation
  let timer = 0;
  function schedule(delay = 80) { clearTimeout(timer); timer = setTimeout(recompute, delay); }

  async function recompute() {
    await gridReady;
    await ready;
    const ps = ponds();
    if (!ps.length) {
      results = new Map(); analysis = null;
      drawShapes(); drawCatchment(); clearHeat();
      onChange?.({ results, totals: null });
      return;
    }
    await prepareGrids(ps);
    const points = ps.some((p) => !inCunningham(p)) ? await regionClimates() : null;
    analysis = analyseFarm(ps, globals(), gridFor);
    const extra = {};
    for (const p of ps) extra[p.id] = await geometryWarnings(p);
    drawShapes();
    drawCatchment();
    const info = [...analysis.info].map(([id, x]) => [id, { mix: x.mix, area_m2: x.area_m2, upstream: x.upstream, overflowInto: x.overflowInto, paddockInto: x.paddockInto }]);
    const my = ++seq;
    worker.onmessage = (e) => handle(e.data, my);
    const sent = ps.map((p) => ({ ...p, climate: climateKey(p, points) }));
    worker.postMessage({ type: 'farm', seq: my, ponds: sent, globals: globals(), system: system(), info, order: analysis.order, cycles: analysis.cycles, extra });
  }

  function handle(msg, my) {
    if (msg.type === 'error') { console.error(msg.message); return; }
    if (msg.type === 'progress') { optimiseCb?.progress?.(msg.progress); return; }
    if (msg.type === 'optimise') { optimiseCb?.done?.(msg.result); return; }
    if (msg.type !== 'farm' || msg.seq !== my) return;
    results = new Map(msg.results.map((r) => [r.id, r]));
    calibration = msg.calibration;
    const totals = farmTotals(new Map([...results].map(([k, r]) => [k, { ...r, run: { geometry: r.run.geometry } }])));
    buildHeat();
    onChange?.({ results, totals, calibration });
    setDay(day ?? defaultDay());
  }

  function defaultDay() {
    const r = results.values().next().value;
    return r ? r.run.pondV.length - 1 : 0;
  }

  // ---------------------------------------------------------------- drawing
  function shapeItems(withWater) {
    const selId = store.get().selectedPond;
    return ponds().map((p) => {
      const v = pondValues(globals(), p);
      const g = pondGeometryFor(v);
      const ring = footprintRing(p, g);
      const r = Math.sqrt((v.irrigated_area_ha * 1e4) / Math.PI);
      const res = results.get(p.id);
      let waterRing = ring;
      if (withWater && res && day != null) {
        const vol = compare ? 0 : res.run.pondV[Math.min(day, res.run.pondV.length - 1)];
        const frac = vol > 0 ? Math.sqrt(g.surfaceAt(vol) / g.surfaceAt(g.capacity)) : 0;
        waterRing = frac > 0.02 ? scaleRing(ring, [p.lng, p.lat], frac) : null;
        if (waterRing && split != null) waterRing = clipEast(waterRing, split);
      }
      const info = analysis?.info.get(p.id);
      const overflow = info?.overflow?.filter((_, k) => k % 3 === 0).map((c) => info.grid.lngLatOf(c));
      return { id: p.id, selected: p.id === selId, ring, waterRing, irrRing: p.irr ? circleRing(p.irr, r) : null,
        pipe: p.irr ? [[p.lng, p.lat], p.irr] : null, overflow, connected: !!(info && (info.overflowInto.length || info.upstream.length)) };
    });
  }
  function drawShapes() { setPondsOnMap(map, shapeItems(true)); }

  // The selected pond's catchment as a soft overlay.
  const catchCanvas = document.createElement('canvas');
  function drawCatchment() {
    const sel = selected();
    const info = sel && analysis?.info.get(sel.id);
    const grid = info?.grid; // the pond's own grid: Cunningham 2 m, or regional 10 m tiles
    if (!info || !info.cells?.length || !grid) { removeCanvasLayer(map, 'catchment'); return; }
    let c0 = Infinity, c1 = -1, r0 = Infinity, r1 = -1;
    for (const cell of info.cells) {
      const r = Math.floor(cell / grid.W), c = cell % grid.W;
      if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r;
    }
    const w = c1 - c0 + 1, h = r1 - r0 + 1;
    catchCanvas.width = w; catchCanvas.height = h;
    const ctx = catchCanvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const [R, G, B] = hex(css('--water'));
    for (const cell of info.cells) {
      const o = ((Math.floor(cell / grid.W) - r0) * w + (cell % grid.W) - c0) * 4;
      img.data[o] = R; img.data[o + 1] = G; img.data[o + 2] = B; img.data[o + 3] = 46;
    }
    ctx.putImageData(img, 0, 0);
    const corners = [grid.lngLatAt(c0, r0), grid.lngLatAt(c1 + 1, r0), grid.lngLatAt(c1 + 1, r1 + 1), grid.lngLatAt(c0, r1 + 1)];
    setCanvasLayer(map, 'catchment', catchCanvas, corners, 'irrigated-fill');
  }

  // ---------------------------------------------------------------- heat maps (SPEC §7.5)
  const heat = new Map(); // id → { canvas, data }
  function clearHeat() { for (const id of heat.keys()) removeCanvasLayer(map, `heat-${id}`); heat.clear(); }
  function buildHeat() {
    const keep = new Set(results.keys());
    for (const id of [...heat.keys()]) if (!keep.has(id)) { removeCanvasLayer(map, `heat-${id}`); heat.delete(id); }
    for (const r of results.values()) {
      const p = ponds().find((x) => x.id === r.id);
      if (!p?.irr || !r.heat) continue;
      const h = r.heat;
      const entry = heat.get(r.id) || { canvas: document.createElement('canvas'), id: r.id };
      entry.data = h;
      entry.canvas.width = h.n * 12; entry.canvas.height = h.n * 12;
      const half = (h.n * h.cellM) / 2;
      const corners = [offsetLngLat(p.irr, -half, half), offsetLngLat(p.irr, half, half), offsetLngLat(p.irr, half, -half), offsetLngLat(p.irr, -half, -half)];
      heat.set(r.id, entry);
      setCanvasLayer(map, `heat-${r.id}`, entry.canvas, corners, 'irrigated-line', 0.9);
    }
  }
  // Keep the part of a ring east of a longitude (the "with ponds" side).
  function clipEast(ring, lng) {
    const out = [];
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i], b = ring[i + 1];
      const ina = a[0] >= lng, inb = b[0] >= lng;
      if (ina) out.push(a);
      if (ina !== inb) { const t = (lng - a[0]) / (b[0] - a[0]); out.push([lng, a[1] + t * (b[1] - a[1])]); }
    }
    if (out.length < 3) return null;
    out.push(out[0]);
    return out;
  }
  // Grass colour for a day: the pasture's state that day (green, stressed,
  // dormant, frost), made deeper and richer as soil organic matter builds.
  const STATE_TOKENS = ['--state-green', '--state-stressed', '--state-dormant', '--state-frost'];
  function grassColour(stateRGB, state, som, start) {
    const base = stateRGB[state] || stateRGB[1];
    const t = Math.max(0, Math.min(1, (som - (start - 0.3)) / 1.3));
    const k = 0.72 + 0.45 * t; // poorer soil reads paler and flatter
    return base.map((x) => Math.max(0, Math.min(255, Math.round(x * k))));
  }
  function paintHeat() {
    for (const [, e] of heat) {
      const h = e.data;
      // paint one pixel per cell, then scale up smoothly so the map shows a soft field
      const small = e.small || (e.small = document.createElement('canvas'));
      small.width = h.n; small.height = h.n;
      const sctx = small.getContext('2d');
      const img = sctx.createImageData(h.n, h.n);
      // year position for the current day (cross-fade between year ends)
      let yf = 0;
      if (day != null) {
        const k = h.yearEnd.findIndex((end) => end >= day);
        const y = k < 0 ? h.years.length - 1 : k;
        const prevEnd = y > 0 ? h.yearEnd[y - 1] : 0;
        yf = y - 1 + (day - prevEnd) / Math.max(1, h.yearEnd[y] - prevEnd);
      }
      const y0 = Math.max(0, Math.floor(yf)), y1 = Math.min(h.years.length - 1, y0 + 1), f = Math.max(0, Math.min(1, yf - y0));
      const p = ponds().find((x) => x.id === e.id);
      const kx = p ? 111320 * Math.cos((p.irr[1] * Math.PI) / 180) : 1;
      const run = results.get(e.id)?.run;
      const d = run ? Math.min(day ?? run.stateI.length - 1, run.stateI.length - 1) : 0;
      const stI = run ? run.stateI[d] : 0, stB = run ? run.stateB[d] : 0;
      const stateRGB = STATE_TOKENS.map((t) => hex(css(t))); // read each paint: follows the theme
      for (let r = 0; r < h.n; r++) {
        for (let c = 0; c < h.n; c++) {
          const a = h.som[y0 * h.n * h.n + r * h.n + c];
          if (!Number.isFinite(a)) continue;
          const b = h.som[y1 * h.n * h.n + r * h.n + c];
          const base = h.baseSom[y0] + (h.baseSom[y1] - h.baseSom[y0]) * f;
          const cellLng = p ? p.irr[0] + ((c + 0.5) * h.cellM - (h.n * h.cellM) / 2) / kx : 0;
          const baseline = compare || (split != null && cellLng < split);
          const val = baseline ? base : a + (b - a) * f;
          // inside the watered paddock the grass follows the system; outside it, the unwatered baseline
          const st = !baseline && h.inside?.[r * h.n + c] ? stI : stB;
          const [R, G, B] = grassColour(stateRGB, st, val, h.somStart);
          const o = (r * h.n + c) * 4;
          img.data[o] = R; img.data[o + 1] = G; img.data[o + 2] = B; img.data[o + 3] = 205;
        }
      }
      sctx.putImageData(img, 0, 0);
      const ctx = e.canvas.getContext('2d');
      ctx.clearRect(0, 0, e.canvas.width, e.canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(small, 0, 0, e.canvas.width, e.canvas.height);
    }
  }

  // ---------------------------------------------------------------- the selected day
  function setDay(i) {
    if (!results.size) return;
    const n = results.values().next().value.run.pondV.length;
    day = Math.max(0, Math.min(n - 1, i));
    setPondWater(map, shapeItems(true));
    paintHeat();
    const selId = store.get().selectedPond;
    updateBadges(map, ponds().map((p) => {
      const r = results.get(p.id);
      if (!r) return { id: p.id, name: p.name, lng: p.lng, lat: p.lat, selected: p.id === selId };
      const run = r.run;
      return { id: p.id, name: p.name, lng: p.lng, lat: p.lat, selected: p.id === selId,
        d: compare ? { pondFrac: 0, tankFrac: 0, state: run.stateB[day] }
          : { pondFrac: run.pondV[day] / run.geometry.capacity, tankFrac: r.v.tank_kL ? run.tankV[day] / r.v.tank_kL : 0, state: run.stateI[day] } };
    }));
    designer.showDay?.(day);
  }

  // ---------------------------------------------------------------- dragging
  function dragPond(id, ll, done) {
    const p = ponds().find((x) => x.id === id);
    if (!p) return;
    p.lng = ll[0]; p.lat = ll[1];
    drawShapes();
    if (done) { updatePond(id, { lng: ll[0], lat: ll[1], soil: soilAt(ll[0], ll[1]) || p.soil }); }
  }
  function dragPaddock(id, ll, done) {
    const p = ponds().find((x) => x.id === id);
    if (!p) return;
    p.irr = ll;
    drawShapes();
    if (done) updatePond(id, { irr: ll });
  }

  // ---------------------------------------------------------------- saving and loading
  function scenario() {
    const v = globals();
    const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => ASSUMPTIONS[k] && ASSUMPTIONS[k].value !== x && !PER_POND_KEYS.includes(k)));
    return { app: 'southern-downs-ponds', version: 1, saved: new Date().toISOString(), ponds: ponds(), values: changed, system: system() };
  }
  function applyScenario(sc) {
    if (!sc || sc.app !== 'southern-downs-ponds' || !Array.isArray(sc.ponds)) throw new Error('Not a Southern Downs Ponds scenario file');
    const values = { ...Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, a]) => [k, a.value])) };
    for (const [k, x] of Object.entries(sc.values || {})) if (ASSUMPTIONS[k] && typeof x === 'number') values[k] = x;
    const clean = (p, i) => ({
      id: String(p.id || `p${i + 1}`), name: `Pond ${i + 1}`, lng: Number(p.lng), lat: Number(p.lat),
      irr: Array.isArray(p.irr) ? p.irr.map(Number) : null,
      params: Object.fromEntries(Object.entries(p.params || {}).filter(([k, x]) => PER_POND_KEYS.includes(k) && typeof x === 'number')),
      system: Object.fromEntries(Object.entries(p.system || {}).filter(([k, x]) => PER_POND_SETTINGS.includes(k) && typeof x === 'string')),
      soil: p.soil || null,
    });
    const ps = sc.ponds.filter((p) => Number.isFinite(Number(p.lng)) && Number.isFinite(Number(p.lat))).map(clean);
    const sys = { ...Object.fromEntries(Object.entries(SYSTEM_SETTINGS).map(([k, x]) => [k, x.value])), ...(sc.system || {}) };
    store.set({ values, system: sys, ponds: ps, selectedPond: ps[0]?.id ?? null });
  }
  function autosave() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(scenario())); } catch (e) { /* storage blocked */ } }
  function restore() {
    try { const t = localStorage.getItem(SAVE_KEY); if (t) { applyScenario(JSON.parse(t)); return true; } } catch (e) { /* ignore */ }
    return false;
  }

  // ---------------------------------------------------------------- optimiser
  async function optimise(mode, area, cb) {
    await gridReady; await ready;
    const p = selected();
    if (!p || !analysis) return;
    optimiseCb = cb;
    const mix = analysis.info.get(p.id).mix;
    let extraSites = [];
    if (mode === 'cheapest') extraSites = candidateSites(p);
    const my = ++seq;
    worker.onmessage = (e) => handle(e.data, my);
    const points = inCunningham(p) ? null : await regionClimates();
    worker.postMessage({ type: 'optimise', seq: my, mode, area, pond: p, mix, globals: globals(), system: system(), extraSites, climateKey: climateKey(p, points) });
  }
  // nearby candidate sites not in series with any pond (best first)
  let candidateList = () => [];
  function setCandidates(getter) { candidateList = getter; }
  function candidateSites(p) {
    const v = globals();
    const kx = 111320 * Math.cos((p.lat * Math.PI) / 180), ky = 110540;
    const near = candidateList().filter((x) => Math.hypot((x.coord[0] - p.irr[0]) * kx, (x.coord[1] - p.irr[1]) * ky) <= v.optimiser_radius_m);
    const out = [];
    for (const x of near) {
      const trial = [...ponds(), { id: 'cand', lng: x.coord[0], lat: x.coord[1], params: {}, irr: null }];
      const an = analyseFarm(trial, v, (q) => gridFor(q.id === 'cand' ? p : q));
      const me = an.info.get('cand');
      if (me.upstream.length || me.overflowInto.length || ponds().some((o) => an.info.get(o.id).upstream.includes('cand'))) continue;
      out.push({ id: `site-${x.id}`, lng: x.coord[0], lat: x.coord[1], mix: me.mix, label: `site #${x.rank}` });
      if (out.length >= 4) break;
    }
    return out;
  }

  return {
    addPond, updatePond, removePond, schedule, recompute, prefetchRegion, setDay, getDay: () => day, dragPond, dragPaddock,
    scenario, applyScenario, autosave, restore, optimise, setCandidates, results: () => results, analysis: () => analysis,
    setCompare(on) { compare = on; setDay(day ?? 0); }, drawCatchment, redrawHeat: paintHeat,
    setSplit(lng) { split = lng; if (results.size) { setPondWater(map, shapeItems(true)); paintHeat(); } },
    refresh() { drawShapes(); drawCatchment(); if (results.size) setDay(day ?? defaultDay()); },
    geometryWarnings, soilAt, sites: () => candidateList(),
  };
}
