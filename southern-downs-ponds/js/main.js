// App bootstrap: load the prepared data, build the map and panels, and
// keep them in step through one small state store.

import { ASSUMPTIONS, DISPLAY } from './config/defaults.js';
import { assumptionValues, clampAssumption, createStore } from './state.js';
import { readTokens } from './tokens.js';
import { buildRegistry } from './layers.js';
import {
  addHatch, addRegistry, addTerrainSource, contourLayerFilter, createMap, framePadding, repaint, setContourMode,
  setEntryOpacity, setEntryVisible, setTerrain3D, updateBuffer, updateSky, wireInteraction,
} from './map.js';
import {
  $, renderAssumptions, renderHeadline, renderInspector, renderLanduseLegend, renderLayerList,
  renderRules, renderSources, updateRowState, updateSubs,
} from './ui.js';

const getJSON = async (path) => {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
};

async function boot() {
  const [aoi, terrain, stats, manifest] = await Promise.all(
    ['data/aoi.json', 'data/terrain.json', 'data/stats.json', 'data/manifest.json'].map(getJSON),
  );

  // ctx is read by the registry's label and style functions
  const ctx = { aoi, terrain, stats, values: assumptionValues(ASSUMPTIONS), imagery: DISPLAY.imagery.default, contourMode: '5' };
  const registry = buildRegistry(ctx);
  const byId = Object.fromEntries(registry.map((e) => [e.id, e]));

  const store = createStore({
    visible: Object.fromEntries(registry.map((e) => [e.id, e.defaultOn])),
    opacity: Object.fromEntries(registry.filter((e) => e.opacity !== undefined).map((e) => [e.id, e.opacity])),
    imagery: ctx.imagery,
    contourMode: ctx.contourMode,
    values: ctx.values,
    theme: document.documentElement.dataset.theme || 'dark',
  });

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
  renderRules($('#rules-body'), store.get().values);
  renderSources($('#sources-list'), manifest);
  $('#lu-year').textContent = stats.landuse_year?.join(', ') ?? '–';
  $('#lidar-pct').textContent = `${stats.lidar_pct}%`;
  renderAssumptions($('#assumptions-body'), store.get().values,
    (key, v) => store.set((s) => ({ values: { ...s.values, [key]: clampAssumption(ASSUMPTIONS[key], v) } })),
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

  wireInteraction(map, {
    tooltip: $('#tooltip'),
    getCtx: () => ctx,
    onPick: (cards) => {
      renderInspector($('#inspector'), cards, () => renderInspector($('#inspector'), [], null));
      if (cards.length) expandPanel('right');
    },
  });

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
    if (s.values !== prev.values) {
      renderRules($('#rules-body'), s.values);
      if (s.values.watercourse_buffer_m !== prev.values.watercourse_buffer_m && ready) {
        scheduleBuffer(map, s.values.watercourse_buffer_m);
      }
    }
    if (s.theme !== prev.theme && ready) {
      repaint(map, registry, tok());
      applyAll(map);
      if (map.getTerrain?.()) updateSky(map, tok());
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
    if (e.key === 'Escape') renderInspector($('#inspector'), [], null);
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
