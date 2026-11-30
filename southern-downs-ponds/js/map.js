// The map: MapLibre setup, adding registry layers, visibility, opacity,
// theme repainting, the watercourse buffer, hover tooltips and clicks.

import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.16.0/dist/maplibre-gl.mjs';
import buffer from 'https://cdn.jsdelivr.net/npm/@turf/buffer@7.3.4/+esm';
import { DISPLAY } from './config/defaults.js';
import { DRAW_ORDER, TERRARIUM, describe } from './layers.js';
import { distanceToLines } from './geo.js';

// Topmost first: what a click or hover picks when features overlap.
const PICK_PRIORITY = ['sites-badge-bg', 'sites-circle', 'region-sites-circle', 'drain-points', 'wim-line', 'wim-drainage', 'wim-unmapped', 'farm-dams', 'topo-water', 'rail', 'roads', 'roads-unsealed',
  'waterbodies-fill', 'wim-buffer-fill', 'parcels-fill', 'region-dams-fill', 'coarse-fill', 'landuse-fill'];

export function createMap({ container, aoi, regionBbox = null, startBbox = null, onReady }) {
  const [minX, minY, maxX, maxY] = startBbox || aoi.bbox;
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
    // free to roam the whole council area (or just the Cunningham box if the regional data is missing)
    maxBounds: padBounds(regionBbox || aoi.bbox, regionBbox ? 0.15 : 0.08),
    maxZoom: DISPLAY.maxZoom,
    minZoom: regionBbox ? REGION_MIN_ZOOM : AREA_MIN_ZOOM,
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

// Detailed Cunningham layers below this zoom give way to the region-wide view.
export const AREA_MIN_ZOOM = 11;
export const REGION_MIN_ZOOM = 7.5;
export const REGION_SWITCH_ZOOM = 10.5;

export function padBounds([a, b, c, d], f) {
  const dx = (c - a) * f, dy = (d - b) * f;
  return [[a - dx * 4, b - dy * 4], [c + dx * 4, d + dy * 4]];
}

// ------------------------------------------------------------------ layers

export function addRegistry(map, registry, tok) {
  const byId = Object.fromEntries(registry.map((e) => [e.id, e]));
  for (const id of DRAW_ORDER) {
    const entry = byId[id];
    for (const [sid, src] of Object.entries(entry.sources(tok))) {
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
// Region-wide regulatory watercourses (data/region/watercourses_wim.geojson),
// added to the same 'wim' source so they draw exactly like the Cunningham ones.
let wimRegion = [];
export async function addRegionWim(map, fc, metres) {
  if (!wimCache) wimCache = await (await fetch('data/watercourses_wim.geojson')).json();
  wimRegion = fc.features;
  map.getSource('wim')?.setData({ type: 'FeatureCollection', features: [...wimCache.features, ...wimRegion] });
  await updateBuffer(map, metres);
}

export async function updateBuffer(map, metres) {
  if (!wimCache) wimCache = await (await fetch('data/watercourses_wim.geojson')).json();
  const lines = [...wimCache.features, ...wimRegion].filter((f) => f.properties.kind === 'watercourse');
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
export const contourLayerFilter = (mode) => (id) => (mode === '1' ? true : !id.startsWith('contours-1m') && id !== 'contours-live-1m');

// ------------------------------------------------------------------ 3D terrain

// Terrain-RGB tiles built offline from the same LiDAR DEM (make_terrain_tiles.py).
export function addTerrainSource(map, terrain) {
  // global terrain for 3D anywhere in the region; the LiDAR tiles take over in Cunningham
  if (!map.getSource('dem-region')) map.addSource('dem-region', { ...TERRARIUM });
  const t = terrain.terrain_tiles;
  if (!t || map.getSource('dem')) return true;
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

export function setTerrain3D(map, on, tok, source = 'dem') {
  if (on) {
    map.setTerrain({ source: map.getSource(source) ? source : 'dem-region', exaggeration: DISPLAY.terrainExaggeration });
    updateSky(map, tok);
    map.easeTo({ pitch: 58, bearing: map.getBearing() || -20, duration: 1200 });
  } else {
    map.setTerrain(null);
    map.easeTo({ pitch: 0, duration: 800 });
  }
}

// ------------------------------------------------------------------ hover + click

export function wireInteraction(map, { tooltip, getCtx, onPick, onSite, getPlaceHandler, onPond }) {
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
    const pondHit = map.getLayer('pond-fill') ? map.queryRenderedFeatures(e.point, { layers: ['pond-fill', 'irrigated-fill'] })[0] : null;
    if (pondHit && onPond) { onPond(pondHit.properties.id); return; }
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

// ------------------------------------------------------------------ ponds, paddocks, catchments (Stage 4)

const M_PER_DEG_LAT = 110540;
const mPerDegLon = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
export function offsetLngLat([lng, lat], dx, dy) {
  return [lng + dx / mPerDegLon(lat), lat + dy / M_PER_DEG_LAT];
}
export function circleRing(centre, r, steps = 64) {
  return Array.from({ length: steps + 1 }, (_, k) => {
    const t = (2 * Math.PI * k) / steps;
    return offsetLngLat(centre, r * Math.cos(t), r * Math.sin(t));
  });
}
// Shrink a ring towards its centre (the water surface at a lower level).
export function scaleRing(ring, centre, k) {
  return ring.map(([x, y]) => [centre[0] + (x - centre[0]) * k, centre[1] + (y - centre[1]) * k]);
}

const FC = (features) => ({ type: 'FeatureCollection', features });
const poly = (ring, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring] } });
const line = (coords, props) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });

/**
 * items: [{ id, selected, ring, waterRing, irrRing, pipe, overflow, connected }]
 */
export function setPondsOnMap(map, items) {
  map.getSource('pond')?.setData(FC(items.map((p) => poly(p.ring, { id: p.id, selected: p.selected }))));
  map.getSource('pond-water')?.setData(FC(items.filter((p) => p.waterRing).map((p) => poly(p.waterRing, { id: p.id, selected: p.selected }))));
  map.getSource('irrigated')?.setData(FC(items.filter((p) => p.irrRing).map((p) => poly(p.irrRing, { id: p.id, selected: p.selected }))));
  map.getSource('pond-pipe')?.setData(FC(items.filter((p) => p.pipe).map((p) => line(p.pipe, { id: p.id }))));
  map.getSource('overflow')?.setData(FC(items.filter((p) => p.overflow?.length > 1).map((p) => line(p.overflow, { id: p.id, connected: !!p.connected }))));
}

// Only the water surfaces change during playback.
export function setPondWater(map, items) {
  map.getSource('pond-water')?.setData(FC(items.filter((p) => p.waterRing).map((p) => poly(p.waterRing, { id: p.id, selected: p.selected }))));
}

// A canvas drawn on the map between four lon/lat corners (catchments, heat maps).
export function setCanvasLayer(map, id, canvas, corners, beforeId, opacity = 1) {
  const src = map.getSource(id);
  if (src) { src.setCoordinates(corners); src.play?.(); return; }
  map.addSource(id, { type: 'canvas', canvas, coordinates: corners, animate: true });
  map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } },
    map.getLayer(beforeId) ? beforeId : undefined);
}
export function removeCanvasLayer(map, id) {
  if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(id)) map.removeSource(id);
}

// Drag a pond or paddock (SPEC §5). onStart(feature) returns false to cancel.
export function enableDrag(map, layerId, { onStart, onDrag, onDrop }) {
  let dragging = null;
  map.on('mousedown', layerId, (e) => {
    const f = e.features?.[0];
    if (onStart && onStart(f) === false) return;
    e.preventDefault();
    dragging = f?.properties?.id ?? true;
    map.dragPan.disable();
    map.getCanvas().style.cursor = 'grabbing';
  });
  map.on('mousemove', (e) => { if (dragging !== null) onDrag(dragging, [e.lngLat.lng, e.lngLat.lat]); });
  map.on('mouseup', (e) => {
    if (dragging === null) return;
    const id = dragging;
    dragging = null;
    map.dragPan.enable();
    map.getCanvas().style.cursor = '';
    onDrop(id, [e.lngLat.lng, e.lngLat.lat]);
  });
}

// Distance (m) from a point to the nearest mapped (WIM) watercourse line.
export async function distanceToWatercourse(pt) {
  if (!wimCache) wimCache = await (await fetch('data/watercourses_wim.geojson')).json();
  // Cunningham's detailed lines plus the region-wide ones (once loaded)
  return distanceToLines(pt, [...wimCache.features, ...wimRegion].filter((f) => f.properties.kind === 'watercourse'));
}

// Status badges on each pond for the current day (SPEC §5).
const badges = new Map();
export function updateBadges(map, items) {
  const keep = new Set(items.map((p) => p.id));
  for (const [id, m] of badges) if (!keep.has(id)) { m.remove(); badges.delete(id); }
  for (const p of items) {
    let m = badges.get(p.id);
    if (!m) {
      const el = document.createElement('div');
      el.className = 'pond-badge';
      m = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -26] }).setLngLat([p.lng, p.lat]).addTo(map);
      badges.set(p.id, m);
    }
    m.setLngLat([p.lng, p.lat]);
    const el = m.getElement();
    el.classList.toggle('is-selected', !!p.selected);
    if (!p.d) { el.innerHTML = `<span>${p.name}</span>`; continue; }
    const state = ['green', 'stressed', 'dormant', 'frost'][p.d.state];
    el.innerHTML = `<span class="pond-badge__n">${p.name}</span><span class="pond-badge__w">${Math.round(p.d.pondFrac * 100)}%</span>` +
      `<span>tank ${Math.round(p.d.tankFrac * 100)}%</span><span class="pond-badge__s" data-s="${state}">${state}</span>`;
  }
}

export { maplibregl };
