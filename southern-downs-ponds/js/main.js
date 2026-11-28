// App bootstrap: load the prepared data, build the map and panels, and
// keep them in step through one small state store.

import { ASSUMPTIONS, DISPLAY, SITEFINDER_NMS_RADIUS_M, SITEFINDER_SETTINGS, SYSTEM_SETTINGS } from './config/defaults.js';
import { runSiteFinder } from './sitefinder.js';
import { prepareClimate } from './sim/climate.js';
import { simulate, summarise } from './sim/engine.js';
import { pondGeometry } from './sim/pond.js';
import { capitalCost, valuePerHaDay } from './sim/cost.js';
import { calibrationReport } from './sim/calibration.js';
import { createDesigner } from './designer.js';
import { distanceToRoadReserve } from './geo.js';
import { assumptionValues, clampAssumption, createStore } from './state.js';
import { readTokens } from './tokens.js';
import { buildRegistry } from './layers.js';
import {
  addHatch, addRegistry, addTerrainSource, contourLayerFilter, createMap, framePadding, repaint, setContourMode,
  distanceToWatercourse, enableDrag, setEntryOpacity, setEntryVisible, setPondOnMap, setSelectedParcel, setSites, setTerrain3D,
  startPulse, updateBuffer, updatePondBadge, updateSky, wireInteraction,
} from './map.js';
import {
  $, renderAssumptions, renderHeadline, renderInspector, renderLanduseLegend, renderLayerList,
  renderRules, renderSiteCard, renderSiteFinderPanel, renderSources, syncInputs, updateRowState,
  updateSiteFinderSummary, updateSubs,
} from './ui.js';

const getJSON = async (path) => {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
};

async function boot() {
  const [aoi, terrain, stats, manifest, candidates, silo, parcelsFC, roadsFC, railFC] = await Promise.all(
    ['data/aoi.json', 'data/terrain.json', 'data/stats.json', 'data/manifest.json', 'data/candidates.geojson', 'data/climate_silo.json',
      'data/parcels.geojson', 'data/roads.geojson', 'data/rail.geojson'].map(getJSON),
  );
  const reserveData = { parcels: parcelsFC, roads: roadsFC, rail: railFC };
  const climate = prepareClimate(silo);

  // ctx is read by the registry's label and style functions
  const ctx = { aoi, terrain, stats, values: assumptionValues(ASSUMPTIONS), imagery: DISPLAY.imagery.default, contourMode: '5',
    sitesById: new Map(), siteSummary: '', selectedParcel: null, hasPond: false };
  const registry = buildRegistry(ctx);
  const byId = Object.fromEntries(registry.map((e) => [e.id, e]));

  const store = createStore({
    visible: Object.fromEntries(registry.map((e) => [e.id, e.defaultOn])),
    opacity: Object.fromEntries(registry.filter((e) => e.opacity !== undefined).map((e) => [e.id, e.opacity])),
    imagery: ctx.imagery,
    contourMode: ctx.contourMode,
    values: ctx.values,
    settings: Object.fromEntries(Object.entries(SITEFINDER_SETTINGS).map(([k, x]) => [k, x.value])),
    selectedParcel: null,
    selectedSite: null,
    pond: null,
    system: Object.fromEntries(Object.entries(SYSTEM_SETTINGS).map(([k, x]) => [k, x.value])),
    theme: document.documentElement.dataset.theme || 'dark',
  });
  const setValue = (key, v) => store.set((s) => ({ values: { ...s.values, [key]: clampAssumption(ASSUMPTIONS[key], v) } }));

  // ---------------------------------------------------------------- panels
  $('#area-label').textContent = `${aoi.label} area · Southern Downs`;
  renderHeadline($('#headline-left'), stats);
  const list = $('#layer-list');
  renderLayerList(list, registry, store.get(), {
    onToggle: (id, on) => store.set((s) => ({ visible: { ...s.visible, [id]: on } })),
    onOpacity: (id, v) => store.set((s) => ({ opacity: { ...s.opacity, [id]: v } })),
    onSegment: (kind, value) => store.set(kind === 'imagery' ? { imagery: value } : { contourMode: value }),
  });
  renderLanduseLegend(list, stats);
  renderInspector($('#inspector'), [], null);
  renderSiteFinderPanel($('#sitefinder-panel'), store.get().values, store.get().settings, {
    onValue: setValue,
    onSetting: (k, on) => store.set((s) => ({ settings: { ...s.settings, [k]: on } })),
  });
  renderRules($('#rules-body'), store.get().values);
  renderSources($('#sources-list'), manifest);
  $('#lu-year').textContent = stats.landuse_year?.join(', ') ?? '–';
  $('#lidar-pct').textContent = `${stats.lidar_pct}%`;
  renderAssumptions($('#assumptions-body'), store.get().values, setValue,
    () => store.set({ values: assumptionValues(ASSUMPTIONS) }));
  setupPanels();
  setupTheme(store);

  // ---------------------------------------------------------------- map
  const tok = () => readTokens();
  const map = createMap({
    container: 'map',
    aoi,
    onReady: async (m) => {
      addHatch(m, tok().danger);
      addRegistry(m, registry, tok());
      if (!addTerrainSource(m, terrain)) $('#terrain-3d').hidden = true;
      repaint(m, registry, tok());
      applyAll(m);
      runSF();
      startPulse(m);
      await updateBuffer(m, store.get().values.watercourse_buffer_m);
      document.body.classList.add('map-ready');
    },
  });
  window.__map = map; // handy for debugging in the console

  function visibleExtra(id) {
    return id === 'contours' ? contourLayerFilter(store.get().contourMode) : () => true;
  }
  function applyVisibility(m, id) {
    setEntryVisible(m, byId[id], tok(), store.get().visible[id], visibleExtra(id));
  }
  function applyAll(m) {
    const s = store.get();
    for (const e of registry) {
      applyVisibility(m, e.id);
      if (s.opacity[e.id] !== undefined) setEntryOpacity(m, e, tok(), s.opacity[e.id]);
    }
    setContourMode(m, s.contourMode);
  }

  // ---------------------------------------------------------------- site-finder
  let lastResult = null;
  function runSF() {
    const s = store.get();
    lastResult = runSiteFinder(candidates.features, s.values, s.settings, { selectedParcel: s.selectedParcel }, SITEFINDER_NMS_RADIUS_M);
    ctx.sitesById = new Map(lastResult.sites.map((x) => [x.id, x]));
    const n = lastResult.sites.length;
    ctx.siteSummary = n ? `${n} sites · top 5 numbered` : 'No sites match the settings';
    if (map.getSource('sites')) setSites(map, lastResult.sites, s.selectedSite);
    updateSiteFinderSummary(lastResult, s.settings, s.selectedParcel);
    updateSubs(list, registry);
    if (s.selectedSite != null) showSite(s.selectedSite);
  }
  let sfFrame = 0;
  const scheduleSF = () => { cancelAnimationFrame(sfFrame); sfFrame = requestAnimationFrame(runSF); };

  const inspector = $('#inspector');
  const clearInspector = () => { store.set({ selectedSite: null }); renderInspector(inspector, [], null); };
  function showSite(id) {
    const site = ctx.sitesById.get(id);
    if (site) renderSiteCard(inspector, site, store.get().values, { onClear: clearInspector, onPlace: (x) => placePond(x.coord[0], x.coord[1], x) });
    else inspector.innerHTML = '<div class="empty"><h3>That site is filtered out now.</h3><p>The current settings leave it out, or a better site within 50 m replaced it.</p></div>';
  }
  // ---------------------------------------------------------------- pond designer (Stage 3)
  const designer = createDesigner($('#designer'), {
    onValue: setValue,
    onSetting: (k, v) => store.set((st) => ({ system: { ...st.system, [k]: v } })),
    onMix: (k, v) => store.set((st) => ({ pond: { ...st.pond, mix: { ...st.pond.mix, [k]: k === 'pasture' ? v * 1e4 : v } } })),
    onRemove: () => store.set({ pond: null }),
    onDay: (d) => updatePondBadge(map, store.get().pond, d),
  });

  // Catchment for a point: the nearest sampled flow-line spot within 60 m.
  function nearestCandidate(lng, lat) {
    const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
    let best = null, bd = Infinity;
    for (const f of candidates.features) {
      const [x, y] = f.geometry.coordinates;
      const d = Math.hypot((x - lng) * kx, (y - lat) * ky);
      if (d < bd) { bd = d; best = f; }
    }
    return { feature: best, distance: bd };
  }
  const mixOf = (p) => ({ pasture: Math.max(0, p.catchment_m2 - p.sealed_m2 - p.gravel_m2 - p.rail_m2), sealed: p.sealed_m2, gravel: p.gravel_m2, rail: p.rail_m2 });

  async function placePond(lng, lat, site) {
    let mix, source;
    if (site) {
      mix = mixOf(site.props);
      source = `Catchment from candidate site #${site.rank} (${(site.props.catchment_m2 / 1e4).toFixed(1)} ha). Edit if you know better.`;
    } else {
      const { feature, distance } = nearestCandidate(lng, lat);
      if (feature && distance <= 60) {
        mix = mixOf(feature.properties);
        source = `Catchment from the nearest sampled flow-line spot, ${Math.round(distance)} m away (${(feature.properties.catchment_m2 / 1e4).toFixed(1)} ha)` +
          `${distance > 10 ? '; a short diversion drain would feed the pond from it' : ''}. Edit if you know better.`;
      } else {
        mix = { pasture: 50000, sealed: 0, gravel: 0, rail: 0 };
        source = 'No sampled flow line within 60 m, so the catchment is set to 5 ha of pasture. Enter your own below.';
      }
    }
    const warnings = await pondWarnings(lng, lat);
    const irr = defaultPaddock(lng, lat);
    store.set({ pond: { lng, lat, mix, source, origin: [lng, lat], warnings, irr }, selectedSite: null });
    renderInspector(inspector, [], null);
    expandPanel('right');
    map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 16.2), padding: framePadding(), duration: 1400 });
  }

  // Default spot for the irrigated paddock: of eight directions around the
  // pond, the one furthest from road reserves (the owner can drag it anyway).
  function defaultPaddock(lng, lat) {
    const v = store.get().values;
    const g = pondGeometry({ surface_m2: v.pond_surface_area_m2, depth_m: v.pond_depth_m, batter: v.pond_batter, aspect: v.pond_aspect });
    const r = Math.sqrt((v.irrigated_area_ha * 1e4) / Math.PI);
    const reach = Math.hypot(g.L, g.W) / 2 + r + 15;
    const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
    let best = null, bestD = -Infinity;
    for (let k = 0; k < 8; k++) {
      const t = (k * Math.PI) / 4;
      const c = [lng + (reach * Math.cos(t)) / kx, lat + (reach * Math.sin(t)) / ky];
      const d = distanceToRoadReserve(c, reserveData, v) - r;
      if (d > bestD + 0.5) { bestD = d; best = c; }
    }
    return best;
  }

  // Rules the pond's footprint should respect (warnings, not blocks).
  async function pondWarnings(lng, lat) {
    const v = store.get().values;
    // half the footprint's diagonal: clear whichever way the pond is turned
    const g = pondGeometry({ surface_m2: v.pond_surface_area_m2, depth_m: v.pond_depth_m, batter: v.pond_batter, aspect: v.pond_aspect });
    const radius = Math.hypot(g.L, g.W) / 2;
    const warnings = [];
    const dw = await distanceToWatercourse([lng, lat]);
    if (dw < radius + 10) warnings.push('On or touching a mapped watercourse: a pond here needs a licence at any size.');
    else if (dw - radius < v.watercourse_buffer_m) warnings.push(`Inside the ${v.watercourse_buffer_m} m watercourse buffer (an unconfirmed placeholder).`);
    const dr = distanceToRoadReserve([lng, lat], reserveData, v);
    if (dr - radius < v.sf_road_setback_m) {
      warnings.push(`The pond's footprint reaches within ${Math.max(0, Math.round(dr - radius))} m of the road reserve or rail corridor ` +
        `(setback ${v.sf_road_setback_m} m, unconfirmed). Drag the pond onto private land beside the drain outlet.`);
    }
    return warnings;
  }

  let simTimer = 0;
  function runSim() {
    const st = store.get();
    if (!st.pond) return;
    const run = simulate(climate, st.values, st.system, { mix: st.pond.mix });
    const value = (dr, doy) => valuePerHaDay(st.values, st.system.value_basis, dr, doy);
    const sum = summarise(run, st.values, value);
    const cost = capitalCost(st.values, run.geometry);
    const irr = setPondOnMap(map, st.pond, run.geometry, st.values.irrigated_area_ha);
    if (!st.pond.irr) st.pond.irr = irr;
    // sensitivity: the same pond if it leaked like the owner's gully ponds
    const cal = calibrationReport(st.values, climate);
    const leakyValues = { ...st.values, seepage_mm_day: cal.drawdown.gullySeepage };
    const leaky = summarise(simulate(climate, leakyValues, st.system, { mix: st.pond.mix }), leakyValues, value);
    designer.update({ run, sum, cost, values: st.values, settings: st.system, pond: st.pond, leaky, gullySeepage: cal.drawdown.gullySeepage });
    designer.calibration(cal);
  }
  const scheduleSim = () => { clearTimeout(simTimer); simTimer = setTimeout(runSim, 60); };

  let placeHandler = null;
  function setPlaceMode(on) {
    placeHandler = on ? (lngLat) => { setPlaceMode(false); placePond(lngLat.lng, lngLat.lat); } : null;
    $('#place-pond').setAttribute('aria-pressed', String(on));
    document.body.classList.toggle('place-mode', on);
  }
  $('#place-pond').onclick = () => setPlaceMode(!placeHandler);

  function onAction(action, value) {
    if (action === 'select-parcel') store.set({ selectedParcel: Number(value) });
    if (action === 'clear-parcel') store.set({ selectedParcel: null });
    renderInspector(inspector, [], null);
  }

  wireInteraction(map, {
    tooltip: $('#tooltip'),
    getCtx: () => ctx,
    onPick: (cards) => {
      store.set({ selectedSite: null });
      renderInspector(inspector, cards, clearInspector, onAction);
      if (cards.length) expandPanel('right');
    },
    onSite: (id) => { store.set({ selectedSite: id }); showSite(id); expandPanel('right'); },
    getPlaceHandler: () => placeHandler,
  });
  enableDrag(map, 'pond-fill', {
    onDrag: (ll) => { const st = store.get(); if (!st.pond) return; st.pond.lng = ll[0]; st.pond.lat = ll[1]; scheduleMove(); },
    onDrop: async (ll) => {
      const st = store.get();
      if (!st.pond) return;
      const [ox, oy] = st.pond.origin;
      const moved = Math.hypot((ll[0] - ox) * 111320 * Math.cos((oy * Math.PI) / 180), (ll[1] - oy) * 110540);
      const base = st.pond.source.replace(/ Moved \d+ m .*$/, '');
      const source = moved > 5 ? `${base} Moved ${Math.round(moved)} m from the flow line: assumes a short diversion drain feeds it.` : base;
      const warnings = await pondWarnings(ll[0], ll[1]);
      store.set({ pond: { ...st.pond, lng: ll[0], lat: ll[1], source, warnings } });
    },
  });
  enableDrag(map, 'irrigated-fill', {
    onDrag: (ll) => { const st = store.get(); if (!st.pond) return; st.pond.irr = ll; scheduleMove(); },
    onDrop: (ll) => { const st = store.get(); if (st.pond) { st.pond.irr = ll; scheduleMove(); } },
  });
  let moveFrame = 0;
  function scheduleMove() {
    cancelAnimationFrame(moveFrame);
    moveFrame = requestAnimationFrame(() => {
      const st = store.get();
      if (!st.pond) return;
      setPondOnMap(map, st.pond, simulateGeometry(st.values), st.values.irrigated_area_ha);
      updatePondBadge(map, st.pond);
    });
  }
  const simulateGeometry = (v) => pondGeometry({ surface_m2: v.pond_surface_area_m2, depth_m: v.pond_depth_m, batter: v.pond_batter, aspect: v.pond_aspect });

  // ---------------------------------------------------------------- react to state
  store.subscribe((s, prev) => {
    Object.assign(ctx, { values: s.values, imagery: s.imagery, contourMode: s.contourMode });
    const ready = map.loaded() || document.body.classList.contains('map-ready');
    for (const id of Object.keys(s.visible)) {
      if (s.visible[id] !== prev.visible[id]) {
        updateRowState(list, id, s.visible[id]);
        if (ready) applyVisibility(map, id);
      }
    }
    for (const id of Object.keys(s.opacity)) {
      if (s.opacity[id] !== prev.opacity[id] && ready) setEntryOpacity(map, byId[id], tok(), s.opacity[id]);
    }
    if (s.imagery !== prev.imagery && ready) applyVisibility(map, 'imagery');
    if (s.contourMode !== prev.contourMode && ready) {
      setContourMode(map, s.contourMode);
      applyVisibility(map, 'contours');
      const hint = $('#contour-hint');
      if (hint) hint.textContent = s.contourMode === '1' ? '1 m lines appear from zoom 14, LiDAR areas only.' : 'Index lines every 25 m.';
    }
    if (s.values !== prev.values || s.settings !== prev.settings || s.selectedParcel !== prev.selectedParcel) scheduleSF();
    if (s.pond !== prev.pond) {
      ctx.hasPond = !!s.pond;
      if (!s.pond) { designer.close(); setPondOnMap(map, null); updatePondBadge(map, null); }
      else if (!prev.pond) designer.open(s.pond, s.values, s.system);
      else if (s.pond.source !== prev.pond.source) designer.refreshCatchment(s.pond);
    }
    if (s.pond && (s.pond !== prev.pond || s.values !== prev.values || s.system !== prev.system)) scheduleSim();
    if (s.selectedParcel !== prev.selectedParcel) {
      ctx.selectedParcel = s.selectedParcel;
      if (ready) setSelectedParcel(map, s.selectedParcel, prev.selectedParcel);
    }
    if (s.selectedSite !== prev.selectedSite && ready && lastResult) setSites(map, lastResult.sites, s.selectedSite);
    if (s.values !== prev.values) {
      syncInputs(s.values);
      renderRules($('#rules-body'), s.values);
      if (s.values.watercourse_buffer_m !== prev.values.watercourse_buffer_m && ready) {
        scheduleBuffer(map, s.values.watercourse_buffer_m);
      }
    }
    if (s.theme !== prev.theme && ready) {
      repaint(map, registry, tok());
      applyAll(map);
      if (map.getTerrain?.()) updateSky(map, tok());
      designer.redraw();
    }
    updateSubs(list, registry);
  });

  // ---------------------------------------------------------------- map tools
  $('#zoom-in').onclick = () => map.zoomIn();
  $('#zoom-out').onclick = () => map.zoomOut();
  $('#reset-view').onclick = () => map.fitBounds(aoi.bbox, { padding: framePadding(), bearing: 0, pitch: 0, duration: 900 });
  $('#reset-north').onclick = () => map.easeTo({ bearing: 0, pitch: 0, duration: 500 });
  $('#terrain-3d').onclick = (e) => {
    const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
    e.currentTarget.setAttribute('aria-pressed', String(on));
    setTerrain3D(map, on, tok());
  };
  map.on('rotate', () => { $('#compass-icon').style.transform = `rotate(${-map.getBearing()}deg)`; });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { clearInspector(); setPlaceMode(false); }
  });
}

// Debounce buffer rebuilds while a slider is dragged.
let bufferTimer = null;
function scheduleBuffer(map, metres) {
  clearTimeout(bufferTimer);
  bufferTimer = setTimeout(() => updateBuffer(map, metres), 60);
}

// ------------------------------------------------------------------ collapsible panels

function collapsePanel(side) {
  $(`#panel-${side}`).classList.add('is-collapsed');
  $(`#rail-${side}`).hidden = false;
  document.body.classList.add(`${side}-collapsed`);
}
function expandPanel(side) {
  $(`#panel-${side}`).classList.remove('is-collapsed');
  $(`#rail-${side}`).hidden = true;
  document.body.classList.remove(`${side}-collapsed`);
  if (window.innerWidth <= 720 && side === 'left') collapsePanel('right');
}

function setupPanels() {
  document.querySelectorAll('[data-collapse]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    collapsePanel(b.dataset.collapse);
  }));
  document.querySelectorAll('[data-expand]').forEach((b) => b.addEventListener('click', () => expandPanel(b.dataset.expand)));
  // phones: tap the sheet header to open or close it
  $('#right-head').addEventListener('click', (e) => {
    if (window.innerWidth > 720 || e.target.closest('button')) return;
    $('#panel-right').classList.contains('is-collapsed') ? expandPanel('right') : collapsePanel('right');
  });
  const w = window.innerWidth;
  if (w <= 720) { collapsePanel('left'); collapsePanel('right'); }
  else if (w <= 1100) collapsePanel('right');
}

// ------------------------------------------------------------------ theme

function setupTheme(store) {
  const btn = $('#theme-toggle');
  const sync = () => {
    const t = document.documentElement.dataset.theme;
    btn.querySelector('use').setAttribute('href', t === 'light' ? '#i-moon' : '#i-sun');
    btn.setAttribute('aria-label', t === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
    document.querySelector('meta[name=theme-color]').content = t === 'light' ? '#e9ede9' : '#0d1110';
  };
  btn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('sdp-theme', next); } catch (e) { /* private mode */ }
    sync();
    store.set({ theme: next });
  });
  sync();
}

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend',
    `<div class="card" style="position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);z-index:30;max-width:360px">
       <h3>Couldn't load the map data</h3><p class="note">${String(err.message).replace(/</g, '&lt;')}</p></div>`);
});
