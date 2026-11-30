// App bootstrap: load the prepared data, build the map and panels, and
// keep them in step through one small state store.

import { ASSUMPTIONS, DISPLAY, SITEFINDER_NMS_RADIUS_M, SITEFINDER_SETTINGS, SYSTEM_SETTINGS } from './config/defaults.js';
import { runSiteFinder } from './sitefinder.js';
import { prepareClimate } from './sim/climate.js';
import { createDesigner } from './designer.js';
import { createFarm } from './farmctl.js';
import { pondSettings, pondValues } from './farm.js';
import { createTimeline } from './timeline.js';
import { createExtras } from './extras.js';
import { assumptionValues, clampAssumption, createStore } from './state.js';
import { readTokens } from './tokens.js';
import { buildRegistry, cadastreTilesUrl, contourTilesUrl, topoTilesUrl } from './layers.js';
import { boundsOf, regionSitesGeoJSON, regionSummaryText } from './regionsites.js';
import { createRegionView } from './regionview.js';
import {
  addHatch, addRegistry, addTerrainSource, contourLayerFilter, createMap, framePadding, repaint, setContourMode, REGION_SWITCH_ZOOM, addRegionWim,
  enableDrag, setEntryOpacity, setEntryVisible, setSelectedParcel, setSites, setTerrain3D,
  startPulse, updateBuffer, updateSky, wireInteraction,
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
  const [aoi, terrain, stats, manifest, candidates, silo, parcelsFC, roadsFC, railFC, soils] = await Promise.all(
    ['data/aoi.json', 'data/terrain.json', 'data/stats.json', 'data/manifest.json', 'data/candidates.geojson', 'data/climate_silo.json',
      'data/parcels.geojson', 'data/roads.geojson', 'data/rail.geojson', 'data/soils.geojson'].map(getJSON),
  );
  const reserveData = { parcels: parcelsFC, roads: roadsFC, rail: railFC };
  // the council boundary sets how far the map can roam (optional: Stage 5 data)
  const lgaFC = await getJSON('data/region/lga.geojson').catch(() => null);
  const regionBbox = lgaFC ? boundsOf(lgaFC) : null;
  // the app opens in the Region view the first time, then in whichever view was used last
  const savedMode = (() => { try { return localStorage.getItem('sdp-mode'); } catch (e) { return null; } })();
  const startMode = regionBbox && (savedMode ?? 'region') === 'region' ? 'region' : 'farm';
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
    ponds: [],
    selectedPond: null,
    mode: 'farm',
    advanced: (() => { try { return localStorage.getItem('sdp-advanced') === '1'; } catch (e) { return false; } })(),
    system: Object.fromEntries(Object.entries(SYSTEM_SETTINGS).map(([k, x]) => [k, x.value])),
    theme: document.documentElement.dataset.theme || 'dark',
  });
  const setValue = (key, v) => store.set((s) => ({ values: { ...s.values, [key]: clampAssumption(ASSUMPTIONS[key], v) } }));

  // ---------------------------------------------------------------- panels
  $('#area-label').textContent = `${aoi.label} area · Southern Downs`;
  renderHeadline($('#headline-left'), stats);
  const list = $('#layer-list');
  renderLayerList(list, registry, store.get(), {
    onToggle: (id, on) => { if (id === 'region') regionAuto = false; store.set((s) => ({ visible: { ...s.visible, [id]: on } })); },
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
    regionBbox,
    startBbox: startMode === 'region' ? regionBbox : null,
    onReady: async (m) => {
      addHatch(m, tok().danger);
      addRegistry(m, registry, tok());
      if (!addTerrainSource(m, terrain)) $('#terrain-3d').hidden = true;
      repaint(m, registry, tok());
      applyAll(m);
      runSF();
      startPulse(m);
      timeline = createTimeline({ root: $('#timeline'), map, climate, farm, store });
      createExtras({ map, store, farm, climate, timeline, expandPanel, collapsePanel, toast, aoi });
      if (farm.restore() && startMode === 'farm') toast('Restored your last design (saved in this browser).');
      await updateBuffer(m, store.get().values.watercourse_buffer_m);
      // region-wide regulatory watercourses, loaded once the map is up (≈1 MB sent)
      getJSON('data/region/watercourses_wim.geojson')
        .then((fc) => addRegionWim(m, fc, store.get().values.watercourse_buffer_m))
        .catch(() => { /* Stage 5 data missing: Cunningham only */ });
      document.body.classList.add('map-ready');
      // open in the Region view only once the map counts as ready, so its layers apply
      if (startMode === 'region') store.set({ mode: 'region' });
    },
  });
  window.__map = map; // handy for debugging in the console

  // "In Cunningham": zoomed in with the middle of the view inside the box that has LiDAR-built data
  const inCunningham = () => {
    const z = map.getZoom(), c = map.getCenter(), [w, so, e, n] = aoi.bbox;
    return z >= 12 && c.lng >= w && c.lng <= e && c.lat >= so && c.lat <= n;
  };
  let detail = true;

  function visibleExtra(id) {
    // up close in Cunningham the LiDAR-built layers show; elsewhere the live and global ones
    if (id === 'contours') {
      const byMode = contourLayerFilter(store.get().contourMode);
      return (l) => byMode(l) && (l.startsWith('contours-live') ? !detail : true);
    }
    if (id === 'hillshade') return (l) => (l === 'hillshade-region' ? !detail : true);
    if (id === 'parcels') return (l) => (l === 'parcels-live' ? !detail : true);
    return () => true;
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
    if (site) renderSiteCard(inspector, site, store.get().values, { onClear: clearInspector, onPlace: (x) => placePond(x.coord[0], x.coord[1]) });
    else inspector.innerHTML = '<div class="empty"><h3>That site is filtered out now.</h3><p>The current settings leave it out, or a better site within 50 m replaced it.</p></div>';
  }
  // ---------------------------------------------------------------- ponds (Stage 4)
  let timeline = null;
  const setPondParams = (id, patch) => store.set((st) => ({
    ponds: st.ponds.map((p) => (p.id === id ? { ...p, params: { ...p.params, ...patch } } : p)) }));
  const designer = createDesigner($('#designer'), {
    onSelect: (id) => store.set({ selectedPond: id }),
    onAdd: () => setPlaceMode(true),
    onRemove: (id) => removeWithUndo(id),
    onParam: (id, k, v) => setPondParams(id, { [k]: clampAssumption(ASSUMPTIONS[k], v) }),
    onSetting: (id, k, v) => store.set((st) => ({ ponds: st.ponds.map((p) => (p.id === id ? { ...p, system: { ...p.system, [k]: v } } : p)) })),
    onOptimise: (mode, area) => farm.optimise(mode, area, { progress: (x) => designer.optimiserProgress(x), done: (r) => designer.optimiserResult(r) }),
    onApplyArea: (ha) => setPondParams(store.get().selectedPond, { irrigated_area_ha: ha }),
    onApplyKit: (k) => setPondParams(store.get().selectedPond, k),
    onApplyPlan: (plan) => {
      for (const x of plan) {
        if (!x.kit) continue;
        if (x.site === 'this') setPondParams(store.get().selectedPond, x.kit.params);
        else farm.addPond(x.lng, x.lat, { params: x.kit.params });
      }
    },
    onDayPick: (i) => { farm.setDay(i); timeline?.setDay(i); },
  });
  let farmView = { results: new Map(), totals: null, calibration: null };
  const farm = createFarm({
    map, store, silo, terrain, soils, reserveData: { parcels: parcelsFC, roads: roadsFC, rail: railFC }, designer,
    onChange: (view) => { farmView = view; renderDesigner(); timeline?.setData(view.results, store.get().ponds); },
  });
  farm.setCandidates(() => lastResult?.sites ?? []);
  function renderDesigner() {
    const st = store.get();
    designer.update({ ponds: st.ponds, selectedId: st.selectedPond, results: farmView.results, totals: farmView.totals,
      calibration: farmView.calibration, advanced: st.advanced, climate, day: farm.getDay(),
      globalsFor: (p) => pondValues(st.values, p), settingsFor: (p) => pondSettings(st.system, p) });
  }
  function placePond(lng, lat) {
    farm.addPond(lng, lat);
    renderInspector(inspector, [], null);
    expandPanel('right');
    // centre it in the gap between the panels with an offset: passing `padding`
    // here would stay on the map and make every later fitBounds fail
    const pad = framePadding();
    map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 15.6), offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2], duration: 1400 });
  }

  // Remove a pond, with a few seconds to undo.
  function removeWithUndo(id) {
    const before = store.get();
    const pond = before.ponds.find((p) => p.id === id);
    if (!pond) return;
    farm.removePond(id);
    toast(`Removed ${pond.name}.`, { label: 'Undo', run: () => store.set({ ponds: before.ponds, selectedPond: id }) });
  }

  let placeHandler = null;
  function setPlaceMode(on) {
    placeHandler = on ? (lngLat) => { setPlaceMode(false); placePond(lngLat.lng, lngLat.lat); } : null;
    if (on) { toast('Click the map to place a pond. Esc to cancel.'); farm.prefetchRegion(); }
    $('#place-pond').setAttribute('aria-pressed', String(on));
    document.body.classList.toggle('place-mode', on);
  }
  $('#place-pond').onclick = () => setPlaceMode(!placeHandler);

  function onAction(action, value) {
    if (action === 'select-parcel') store.set({ selectedParcel: Number(value) });
    if (action === 'clear-parcel') store.set({ selectedParcel: null });
    if (action === 'place-pond') {
      const [lng, lat] = String(value).split(',').map(Number);
      if (store.get().mode === 'region') store.set({ mode: 'farm' }); // ponds are designed in the Farm view
      placePond(lng, lat);
    }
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
    onPond: (id) => { store.set({ selectedPond: id }); expandPanel('right'); },
  });
  enableDrag(map, 'pond-fill', { onStart: (f) => !!f, onDrag: (id, ll) => farm.dragPond(id, ll, false), onDrop: (id, ll) => farm.dragPond(id, ll, true) });
  enableDrag(map, 'irrigated-fill', { onStart: (f) => !!f, onDrag: (id, ll) => farm.dragPaddock(id, ll, false), onDrop: (id, ll) => farm.dragPaddock(id, ll, true) });

  // ---------------------------------------------------------------- region-wide sites (loaded on demand)
  // Shown by the layer toggle (which also zooms out to the council area) or
  // automatically when you zoom out past the Cunningham detail.
  let regionLoaded = null;
  let regionPick = null;     // build order of the region-wide sites (from the regional model)
  let regionByZoom = false; // the next show came from zooming out: don't move the map
  let regionAuto = false;   // shown by zooming out, so zooming back in hides it again
  function loadRegion() {
    if (!regionLoaded) {
      regionLoaded = getJSON('data/region/sites.json').then((sites) => {
        map.getSource('region-sites')?.setData(regionSitesGeoJSON(sites, regionPick));
        if (lgaFC) map.getSource('region-lga')?.setData(lgaFC);
        ctx.regionSummary = regionSummaryText(sites.summary);
        updateSubs(list, registry);
        return sites;
      }).catch((err) => { regionLoaded = null; toast('Could not load the region-wide sites.'); throw err; });
    }
    return regionLoaded;
  }
  async function showRegion() {
    await loadRegion();
    if (regionByZoom) { regionByZoom = false; return; } // already zoomed out: don't move the map
    if (regionBbox && store.get().visible.region) map.fitBounds(regionBbox, { padding: framePadding(), bearing: 0, pitch: 0, duration: 1200 });
  }
  function hideRegion() {
    if (map.getZoom() < REGION_SWITCH_ZOOM) map.fitBounds(aoi.bbox, { padding: framePadding(), bearing: 0, pitch: 0, duration: 900 });
  }
  map.on('zoomend', () => {
    if (!regionBbox || store.get().mode === 'region') return;
    const z = map.getZoom(), on = store.get().visible.region;
    if (!on && z < REGION_SWITCH_ZOOM) {
      regionByZoom = true; regionAuto = true;
      store.set((s) => ({ visible: { ...s.visible, region: true } }));
      toast('Showing pond sites across the whole Southern Downs. Zoom in for Cunningham detail.');
    } else if (on && regionAuto && z >= REGION_SWITCH_ZOOM + 1) {
      regionAuto = false;
      store.set((s) => ({ visible: { ...s.visible, region: false } }));
    }
  });

  // ---------------------------------------------------------------- the Region view (Stage 5)
  const once = (fn) => { let p = null; return () => (p ||= fn()); };
  const getDams = once(() => getJSON('data/region/dams.geojson'));
  const getStats = once(() => getJSON('data/region/region_stats.json'));
  const getSilos = once(async () => {
    const st = await getStats();
    return Promise.all(Object.values(st.climate_points).map((c) => getJSON(`data/region/${c.file}`)));
  });
  const regionView = createRegionView({
    root: $('#region-view'), store, getSites: loadRegion, getDams, getStats, getSilos,
    onPicks: async (pick) => {
      regionPick = pick;
      const sites = await loadRegion();
      map.getSource('region-sites')?.setData(regionSitesGeoJSON(sites, pick));
      setChosen(regionView.count());
    },
    onCount: (n) => setChosen(n),
  });
  function setChosen(n) {
    if (map.getLayer('region-chosen')) map.setFilter('region-chosen', ['<', ['get', 'pick'], store.get().mode === 'region' ? n : -1]);
  }
  async function setMode(mode) {
    if (store.get().mode === mode) return;
    store.set({ mode });
  }
  document.querySelectorAll('.mode-switch [data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  async function applyMode(mode) {
    const region = mode === 'region';
    document.body.classList.toggle('mode-region', region);
    document.querySelectorAll('.mode-switch [data-mode]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
    $('#region-view').hidden = !region;
    $('#right-title').textContent = region ? 'Regional view' : 'Pond designer';
    if (region) {
      expandPanel('right');
      regionAuto = false;
      if (!store.get().visible.region) store.set((s) => ({ visible: { ...s.visible, region: true } }));
      else showRegion();
      getDams().then((d) => map.getSource('region-dams')?.setData(d)).catch(() => {});
      farm.prefetchRegion();
      regionView.show();
      setChosen(regionView.count());
    } else {
      setChosen(-1);
      map.getSource('region-dams')?.setData({ type: 'FeatureCollection', features: [] });
      if (store.get().visible.region) store.set((s) => ({ visible: { ...s.visible, region: false } }));
    }
  }

  // ---------------------------------------------------------------- react to state
  store.subscribe((s, prev) => {
    Object.assign(ctx, { values: s.values, imagery: s.imagery, contourMode: s.contourMode });
    const ready = map.loaded() || document.body.classList.contains('map-ready');
    for (const id of Object.keys(s.visible)) {
      if (s.visible[id] !== prev.visible[id]) {
        updateRowState(list, id, s.visible[id]);
        if (ready) applyVisibility(map, id);
        if (id === 'region' && ready) (s.visible[id] ? showRegion() : hideRegion());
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
    if (s.ponds !== prev.ponds || s.values !== prev.values || s.system !== prev.system) {
      ctx.hasPond = s.ponds.length > 0;
      farm.schedule();
      farm.autosave();
      if (s.ponds.length !== prev.ponds.length) renderDesigner();
    }
    if (s.selectedPond !== prev.selectedPond) { farm.refresh(); renderDesigner(); }
    if (s.mode !== prev.mode) {
      applyMode(s.mode);
      try { localStorage.setItem('sdp-mode', s.mode); } catch (e) { /* storage blocked */ }
    }
    if (s.mode === 'region' && (s.values !== prev.values || s.system !== prev.system)) regionView.refresh();
    if (s.mode === 'region' && s.advanced !== prev.advanced) regionView.render();
    if (s.advanced !== prev.advanced) {
      try { localStorage.setItem('sdp-advanced', s.advanced ? '1' : '0'); } catch (e) { /* storage blocked */ }
      document.body.classList.toggle('advanced', s.advanced);
      renderDesigner();
    }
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
      map.getSource('topo-live')?.setTiles([topoTilesUrl(tok())]); // live layers are drawn in the theme's colours
      for (const [sid, lid] of [['contours-live-srtm', 10], ['contours-live-5m', 20], ['contours-live-1m', 30]]) map.getSource(sid)?.setTiles([contourTilesUrl(tok(), lid)]);
      map.getSource('parcels-live')?.setTiles([cadastreTilesUrl(tok())]);
      applyAll(map);
      if (map.getTerrain?.()) updateSky(map, tok());
      designer.redraw();
      farm.refresh();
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
    setTerrain3D(map, on, tok(), detail ? 'dem' : 'dem-region');
  };
  // Cross between "Cunningham up close" (LiDAR terrain, our contours and
  // hillshade) and anywhere else (global terrain, live contours, region hillshade).
  map.on('moveend', () => {
    const d = inCunningham();
    if (d === detail) return;
    detail = d;
    applyVisibility(map, 'contours');
    applyVisibility(map, 'hillshade');
    applyVisibility(map, 'parcels');
    if ($('#terrain-3d').getAttribute('aria-pressed') === 'true') {
      map.setTerrain({ source: d && map.getSource('dem') ? 'dem' : 'dem-region', exaggeration: DISPLAY.terrainExaggeration });
    }
  });
  map.on('rotate', () => { $('#compass-icon').style.transform = `rotate(${-map.getBearing()}deg)`; });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { clearInspector(); setPlaceMode(false); }
    // Delete removes the selected pond (not while typing in a field)
    const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
    if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && store.get().selectedPond) {
      e.preventDefault();
      removeWithUndo(store.get().selectedPond);
    }
  });
}

// Small transient message at the bottom of the map.
let toastTimer = 0;
export function toast(text, action = null) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = text;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast__action'; b.textContent = action.label;
    b.onclick = () => { el.classList.remove('is-on'); action.run(); };
    el.appendChild(b);
  }
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), action ? 6000 : 3200);
}

// Debounce buffer rebuilds while a slider is dragged.
let bufferTimer = null;
function scheduleBuffer(map, metres) {
  clearTimeout(bufferTimer);
  bufferTimer = setTimeout(() => updateBuffer(map, metres), 250); // region-wide buffering takes ~1 s: wait for the slider to settle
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
