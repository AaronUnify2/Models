// The map: MapLibre setup, adding registry layers, visibility, opacity,
// theme repainting, the watercourse buffer, hover tooltips and clicks.

import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.16.0/dist/maplibre-gl.mjs';
import buffer from 'https://cdn.jsdelivr.net/npm/@turf/buffer@7.3.4/+esm';
import { DISPLAY } from './config/defaults.js';
import { DRAW_ORDER, describe } from './layers.js';

// Topmost first: what a click or hover picks when features overlap.
const PICK_PRIORITY = ['sites-badge-bg', 'sites-circle', 'drain-points', 'wim-line', 'wim-drainage', 'wim-unmapped', 'farm-dams', 'topo-water', 'rail', 'roads', 'roads-unsealed',
  'waterbodies-fill', 'wim-buffer-fill', 'parcels-fill', 'coarse-fill', 'landuse-fill'];

export function createMap({ container, aoi, onReady }) {
  const [minX, minY, maxX, maxY] = aoi.bbox;
  const map = new maplibregl.Map({
    container,
    style: {
      version: 8,
      glyphs: `${new URL('fonts/glyphs/', document.baseURI).href}{fontstack}/{range}.pbf`,
      sources: {},
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#0d1110' } }],
    },
    bounds: [[minX, minY], [maxX, maxY]],
    fitBoundsOptions: { padding: framePadding() },
    maxBounds: padBounds(aoi.bbox, 0.08),
    maxZoom: DISPLAY.maxZoom,
    minZoom: 11,
    attributionControl: { compact: true },
    dragRotate: true,
    pitchWithRotate: true,
    cooperativeGestures: false,
  });
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left');
  map.once('load', () => onReady?.(map));
  return map;
}

// Keep the area clear of the floating panels when framing it.
export function framePadding() {
  const w = window.innerWidth;
  if (w <= 720) return { top: 70, bottom: 90, left: 20, right: 20 };
  const cs = getComputedStyle(document.documentElement);
  const px = (v) => parseFloat(cs.getPropertyValue(v)) || 0;
  const left = document.body.classList.contains('left-collapsed') ? 80 : px('--left-w') + 40;
  const right = document.body.classList.contains('right-collapsed') ? 80 : px('--right-w') + 40;
  return { top: 40, bottom: 40, left, right };
}

function padBounds([a, b, c, d], f) {
  const dx = (c - a) * f, dy = (d - b) * f;
  return [[a - dx * 4, b - dy * 4], [c + dx * 4, d + dy * 4]];
}

// ------------------------------------------------------------------ layers

export function addRegistry(map, registry, tok) {
  const byId = Object.fromEntries(registry.map((e) => [e.id, e]));
  for (const id of DRAW_ORDER) {
    const entry = byId[id];
    for (const [sid, src] of Object.entries(entry.sources())) {
      if (!map.getSource(sid)) map.addSource(sid, src);
    }
    for (const layer of entry.layers(tok)) map.addLayer(layer);
  }
}

export function layerIds(entry, tok) {
  return entry.layers(tok).map((l) => l.id);
}

export function setEntryVisible(map, entry, tok, visible, extra = () => true) {
  for (const l of entry.layers(tok)) {
    const show = visible && extra(l.id) && (l.layout?.visibility ?? 'visible') !== 'none';
    map.setLayoutProperty(l.id, 'visibility', show ? 'visible' : 'none');
  }
}

export function setEntryOpacity(map, entry, tok, opacity) {
  for (const l of entry.layers(tok)) {
    const prop = entry.opacityProps?.[l.type];
    if (prop) map.setPaintProperty(l.id, prop, opacity);
  }
}

// Re-apply every paint property (theme change).
export function repaint(map, registry, tok) {
  for (const entry of registry) {
    for (const l of entry.layers(tok)) {
      if (!map.getLayer(l.id)) continue;
      for (const [k, v] of Object.entries(l.paint || {})) {
        if (k === 'raster-opacity') continue;
        map.setPaintProperty(l.id, k, v);
      }
    }
  }
  map.setPaintProperty('background', 'background-color', tok.bg);
  addHatch(map, tok.danger);
}

// Diagonal hatch for the no-go buffer, drawn in the danger colour.
export function addHatch(map, color) {
  const size = 24;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.strokeStyle = color;
  g.globalAlpha = 0.7;
  g.lineWidth = 2;
  for (let i = -size; i <= size * 2; i += 8) {
    g.beginPath(); g.moveTo(i, size); g.lineTo(i + size, 0); g.stroke();
  }
  const data = g.getImageData(0, 0, size, size);
  if (map.hasImage('hatch-danger')) map.updateImage('hatch-danger', data);
  else map.addImage('hatch-danger', data, { pixelRatio: 2 });
}

// ------------------------------------------------------------------ buffer

let wimCache = null;
export async function updateBuffer(map, metres) {
  if (!wimCache) wimCache = await (await fetch('data/watercourses_wim.geojson')).json();
  const lines = wimCache.features.filter((f) => f.properties.kind === 'watercourse');
  const coords = [];
  for (const f of lines) {
    if (f.geometry.type === 'LineString') coords.push(f.geometry.coordinates);
    else if (f.geometry.type === 'MultiLineString') coords.push(...f.geometry.coordinates);
  }
  let data = { type: 'FeatureCollection', features: [] };
  if (metres > 0 && coords.length) {
    // One multi-line buffered as a whole comes back already merged, so
    // overlapping bands don't double up in darkness.
    const merged = { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: coords } };
    const b = buffer(merged, metres, { units: 'meters', steps: 6 });
    if (b) data = { type: 'FeatureCollection', features: [b] };
  }
  map.getSource('wim-buffer')?.setData(data);
}

// ------------------------------------------------------------------ contours

let oneMetreLoaded = false;
export function setContourMode(map, mode) {
  const z = DISPLAY.contours.oneMetreMinZoom;
  if (mode === '1') {
    if (!oneMetreLoaded) {
      map.getSource('contours-1m').setData('data/contours_1m.geojson');
      oneMetreLoaded = true;
    }
    map.setLayerZoomRange('contours-5m', 0, z);
    map.setLayerZoomRange('contours-5m-label', DISPLAY.contours.labelMinZoom, z);
    map.setLayerZoomRange('contours-1m', z, 24);
    map.setLayerZoomRange('contours-1m-label', Math.max(z, DISPLAY.contours.labelMinZoom), 24);
  } else {
    map.setLayerZoomRange('contours-5m', 0, 24);
    map.setLayerZoomRange('contours-5m-label', DISPLAY.contours.labelMinZoom, 24);
  }
}
export const contourLayerFilter = (mode) => (id) => (mode === '1' ? true : !id.startsWith('contours-1m'));

// ------------------------------------------------------------------ 3D terrain

// Terrain-RGB tiles built offline from the same LiDAR DEM (make_terrain_tiles.py).
export function addTerrainSource(map, terrain) {
  const t = terrain.terrain_tiles;
  if (!t || map.getSource('dem')) return false;
  const base = new URL('.', document.baseURI).href;
  map.addSource('dem', {
    type: 'raster-dem', tiles: [base + t.path], tileSize: t.tileSize, encoding: t.encoding,
    minzoom: t.minzoom, maxzoom: t.maxzoom, bounds: t.bounds,
  });
  return true;
}

// The horizon fades into the app background so the land floats in the dark.
export function updateSky(map, tok) {
  if (typeof map.setSky !== 'function') return;
  map.setSky({ 'sky-color': tok.bg, 'horizon-color': tok.bg, 'fog-color': tok.bg,
    'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85 });
}

export function setTerrain3D(map, on, tok) {
  if (on) {
    map.setTerrain({ source: 'dem', exaggeration: DISPLAY.terrainExaggeration });
    updateSky(map, tok);
    map.easeTo({ pitch: 58, bearing: map.getBearing() || -20, duration: 1200 });
  } else {
    map.setTerrain(null);
    map.easeTo({ pitch: 0, duration: 800 });
  }
}

// ------------------------------------------------------------------ hover + click

export function wireInteraction(map, { tooltip, getCtx, onPick, onSite, getPlaceHandler }) {
  let hovered = null; // { source, id }
  const pickable = () => PICK_PRIORITY.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');

  const pick = (point, radius = 4) => {
    const layers = pickable();
    if (!layers.length) return [];
    const box = [[point.x - radius, point.y - radius], [point.x + radius, point.y + radius]];
    const feats = map.queryRenderedFeatures(box, { layers });
    feats.sort((a, b) => PICK_PRIORITY.indexOf(a.layer.id) - PICK_PRIORITY.indexOf(b.layer.id));
    return feats;
  };

  const setHover = (f) => {
    if (hovered) map.setFeatureState(hovered, { hover: false });
    hovered = null;
    if (f && f.layer.id === 'parcels-fill' && f.id !== undefined) {
      hovered = { source: 'parcels', id: f.id };
      map.setFeatureState(hovered, { hover: true });
    }
  };

  map.on('mousemove', (e) => {
    const feats = pick(e.point);
    const top = feats[0];
    const parcel = feats.find((f) => f.layer.id === 'parcels-fill');
    setHover(parcel);
    const show = top && !(top.layer.id === 'parcels-fill' && map.getZoom() < DISPLAY.parcelLabelMinZoom);
    const d = show ? describe(top.layer.id, { ...top.properties, _fid: top.id }, getCtx()) : null;
    if (d?.tip) {
      tooltip.innerHTML = d.tip;
      tooltip.style.left = `${e.point.x}px`;
      tooltip.style.top = `${e.point.y}px`;
      tooltip.classList.add('is-on');
    } else {
      tooltip.classList.remove('is-on');
    }
    map.getCanvas().style.cursor = getPlaceHandler?.() ? 'crosshair' : (top ? 'pointer' : '');
  });
  map.on('mouseout', () => { tooltip.classList.remove('is-on'); setHover(null); });

  map.on('click', (e) => {
    const place = getPlaceHandler?.();
    if (place) { place(e.lngLat); return; }
    const feats = pick(e.point, 6);
    const site = feats.find((f) => f.layer.id.startsWith('sites-'));
    if (site && onSite) { onSite(site.properties.id); return; }
    // one card per kind of thing under the click, topmost first, at most 3
    const seen = new Set();
    const cards = [];
    for (const f of feats) {
      const kind = f.layer.id.replace(/-(fill|line|unsealed)$/, '');
      if (seen.has(kind)) continue;
      seen.add(kind);
      const d = describe(f.layer.id, { ...f.properties, _fid: f.id }, getCtx());
      if (d?.card) cards.push(d.card);
      if (cards.length === 3) break;
    }
    onPick(cards, e.lngLat);
  });
}

// ------------------------------------------------------------------ site-finder layers

// Push the live results to the map: ranked sites and the selected ring.
export function setSites(map, sites, selectedId) {
  const feats = sites.map((x) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: x.coord },
    properties: { id: x.id, rank: x.rank, score: Math.round(x.score), dem: x.props.dem },
  }));
  map.getSource('sites')?.setData({ type: 'FeatureCollection', features: feats });
  const sel = sites.find((x) => x.id === selectedId);
  map.getSource('site-selected')?.setData({ type: 'FeatureCollection',
    features: sel ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: sel.coord }, properties: {} }] : [] });
}

// Pulsing rings on the best sites (SPEC §5A.4). Off for reduced motion.
export function startPulse(map) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const period = 1800;
  const frame = (now) => {
    if (map.getLayer('sites-pulse') && map.getLayoutProperty('sites-pulse', 'visibility') !== 'none') {
      const t = (now % period) / period;
      const ease = 1 - Math.pow(1 - t, 2);
      map.setPaintProperty('sites-pulse', 'circle-radius', ['+', ['interpolate', ['linear'], ['get', 'score'], 0, 5, 100, 11], 3 + 16 * ease]);
      map.setPaintProperty('sites-pulse', 'circle-stroke-opacity', ['*', 0.8 * (1 - t), ['case', ['==', ['get', 'dem'], 'coarse'], 0.4, 1]]);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Highlight the selected property (feature-state on the parcels source).
export function setSelectedParcel(map, id, prev) {
  if (prev != null) map.setFeatureState({ source: 'parcels', id: prev }, { selected: false });
  if (id != null) map.setFeatureState({ source: 'parcels', id }, { selected: true });
}

// ------------------------------------------------------------------ pond and irrigated area

const M_PER_DEG_LAT = 110540;
const mPerDegLon = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
export function offsetLngLat([lng, lat], dx, dy) {
  return [lng + dx / mPerDegLon(lat), lat + dy / M_PER_DEG_LAT];
}

export function pondFeatures(pond, geometry, areaHa) {
  const c = [pond.lng, pond.lat];
  const hl = geometry.L / 2, hw = geometry.W / 2;
  const rect = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw], [-hl, -hw]].map(([dx, dy]) => offsetLngLat(c, dx, dy));
  const r = Math.sqrt((areaHa * 1e4) / Math.PI);
  const ic = pond.irr || offsetLngLat(c, hl + r + 15, 0);
  const ring = Array.from({ length: 65 }, (_, k) => {
    const t = (2 * Math.PI * k) / 64;
    return offsetLngLat(ic, r * Math.cos(t), r * Math.sin(t));
  });
  return {
    pond: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [rect] } }] },
    irrigated: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }] },
    pipe: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [c, ic] } }] },
    irrCentre: ic,
  };
}

const EMPTY_FC = { type: 'FeatureCollection', features: [] };
export function setPondOnMap(map, pond, geometry, areaHa) {
  if (!pond) {
    for (const id of ['pond', 'irrigated', 'pond-pipe']) map.getSource(id)?.setData(EMPTY_FC);
    return null;
  }
  const f = pondFeatures(pond, geometry, areaHa);
  map.getSource('pond')?.setData(f.pond);
  map.getSource('irrigated')?.setData(f.irrigated);
  map.getSource('pond-pipe')?.setData(f.pipe);
  return f.irrCentre;
}

// Drag the irrigated circle (SPEC §5: "can be dragged").
export function enableIrrigatedDrag(map, { onDrag, onDrop }) {
  let dragging = false;
  map.on('mousedown', 'irrigated-fill', (e) => {
    e.preventDefault();
    dragging = true;
    map.dragPan.disable();
    map.getCanvas().style.cursor = 'grabbing';
  });
  map.on('mousemove', (e) => { if (dragging) onDrag([e.lngLat.lng, e.lngLat.lat]); });
  map.on('mouseup', (e) => {
    if (!dragging) return;
    dragging = false;
    map.dragPan.enable();
    map.getCanvas().style.cursor = '';
    onDrop([e.lngLat.lng, e.lngLat.lat]);
  });
}

// Distance (m) from a point to the nearest mapped (WIM) watercourse line.
export async function distanceToWatercourse([lng, lat]) {
  if (!wimCache) wimCache = await (await fetch('data/watercourses_wim.geojson')).json();
  const kx = mPerDegLon(lat), ky = M_PER_DEG_LAT;
  let best = Infinity;
  for (const f of wimCache.features) {
    if (f.properties.kind !== 'watercourse') continue;
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const line of lines) {
      for (let k = 1; k < line.length; k++) {
        const ax = (line[k - 1][0] - lng) * kx, ay = (line[k - 1][1] - lat) * ky;
        const bx = (line[k][0] - lng) * kx, by = (line[k][1] - lat) * ky;
        const dx = bx - ax, dy = by - ay;
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
      }
    }
  }
  return best;
}

// Small status badge on the pond for the selected day (SPEC §5).
let badge = null;
export function updatePondBadge(map, pond, d) {
  if (!pond) { badge?.remove(); badge = null; return; }
  if (!badge) {
    const el = document.createElement('div');
    el.className = 'pond-badge';
    badge = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -26] }).setLngLat([pond.lng, pond.lat]).addTo(map);
  }
  badge.setLngLat([pond.lng, pond.lat]);
  if (!d) return;
  const state = ['green', 'stressed', 'dormant', 'frost'][d.state];
  badge.getElement().innerHTML = `<span class="pond-badge__w">Pond ${Math.round(d.pondFrac * 100)}%</span><span>Tank ${Math.round(d.tankFrac * 100)}%</span><span class="pond-badge__s" data-s="${state}">${state}</span>`;
}

export { maplibregl };
