// The layer registry: one entry per row in the layers panel. Each entry
// says where its data comes from, how it is drawn (as functions of the CSS
// colour tokens, so it follows the theme), and what hovering or clicking
// shows. map.js and ui.js read this; nothing here touches the DOM.

import { DISPLAY } from './config/defaults.js';

const DATA = 'data/';
const empty = { type: 'FeatureCollection', features: [] };
// '#rrggbb' + opacity → rgba() (tokens are 6-digit hex)
const withAlpha = (hex, a) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

// Land use classes (ALUM). Only grazing gets a meaning colour (olive, the
// "recovering ground" token): everything else stays neutral (SPEC §5A.1).
export function landuseClasses(grazingPrefixes = ['2.1', '3.2', '4.2']) {
  return [
    { key: 'grazing', label: 'Grazing', test: (c) => grazingPrefixes.some((p) => c.startsWith(p)), color: (t) => t.soilMid, opacity: 0.3 },
    { key: 'cropping', label: 'Dryland cropping & horticulture', test: (c) => /^3\./.test(c), color: () => '#c2b59a', opacity: 0.2 },
    { key: 'irrigated', label: 'Irrigated cropping', test: (c) => /^4\./.test(c), color: () => '#93a9b3', opacity: 0.2 },
    { key: 'intensive', label: 'Residential, roads & other uses', test: (c) => /^5\./.test(c), color: () => '#d5d8d6', opacity: 0.24 },
    { key: 'natural', label: 'Conservation & natural', test: (c) => /^1\./.test(c), color: () => '#7f9488', opacity: 0.2 },
    { key: 'other', label: 'Other', test: () => true, color: () => '#9aa09d', opacity: 0.16 },
  ];
}

function landuseColorExpr(t, classes, prop) {
  // ALUM codes look like "2.1.0"; match on the first three characters.
  const prefixes = {};
  const codes = ['1.1', '1.2', '1.3', '2.1', '2.2', '2.3', '2.4', '2.5', '3.1', '3.2', '3.3', '3.4', '3.5', '3.6',
    '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9', '6.1', '6.2', '6.3', '6.4', '6.5', '6.6'];
  for (const code of codes) {
    const cls = classes.find((c) => c.test(code));
    prefixes[code] = prop === 'color' ? cls.color(t) : cls.opacity;
  }
  const fallback = prop === 'color' ? '#9aa09d' : 0.16;
  return ['match', ['slice', ['coalesce', ['get', 'alum_code'], ''], 0, 3],
    ...Object.entries(prefixes).flat(), fallback];
}

// Topographic watercourses and reservoirs beyond the Cunningham box: too many
// lines to ship (124,000), so drawn live by the QLD map service in the theme's
// water colour (the service allows this site to use its images).
const TOPO_SERVICE = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services/InlandWaters/WaterCoursesAndBodies/MapServer';
export function topoTilesUrl(t = {}) {
  const n = parseInt(String(t.water || '#4fd1e8').replace('#', ''), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const dyn = [
    { id: 28, source: { type: 'mapLayer', mapLayerId: 28 }, drawingInfo: { showLabels: false, renderer: { type: 'simple',
      symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [...rgb, 70], outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [...rgb, 150], width: 0.6 } } } } },
    { id: 33, source: { type: 'mapLayer', mapLayerId: 33 }, drawingInfo: { showLabels: false, renderer: { type: 'simple',
      symbol: { type: 'esriSLS', style: 'esriSLSSolid', color: [...rgb, 120], width: 0.8 } } } },
  ];
  return `${TOPO_SERVICE}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&f=image`
    + `&dynamicLayers=${encodeURIComponent(JSON.stringify(dyn))}`;
}

// Contours beyond the Cunningham box, drawn live by the QLD Contours service
// (layer 10: 10 m from SRTM everywhere; 20: 5 m and 30: 1 m where LiDAR exists).
const CONTOUR_SERVICE = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Elevation/Contours/MapServer';
const rgbaOf = (c) => {
  const m = String(c || '').match(/rgba?\(([^)]+)\)/);
  if (m) { const [r, g, b, a = 1] = m[1].split(',').map(Number); return [r, g, b, Math.round(a * 255)]; }
  const n = parseInt(String(c || '#cccccc').replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
};
export function contourTilesUrl(t = {}, layerId = 10) {
  const [r, g, b, a] = rgbaOf(t.contourIndex || 'rgba(220,230,225,0.4)');
  const dyn = [{ id: layerId, source: { type: 'mapLayer', mapLayerId: layerId }, drawingInfo: { showLabels: false, renderer: { type: 'simple',
    symbol: { type: 'esriSLS', style: 'esriSLSSolid', color: [r, g, b, Math.max(90, a)], width: 0.7 } } } }];
  return `${CONTOUR_SERVICE}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&f=image`
    + `&dynamicLayers=${encodeURIComponent(JSON.stringify(dyn))}`;
}
// Property boundaries beyond the Cunningham box, drawn live by the QLD cadastre
// service: outlines only, labels off, so no lot/plan numbers appear (and none
// are stored in this repo).
const CADASTRE_SERVICE = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/LandParcelPropertyFramework/MapServer';
export function cadastreTilesUrl(t = {}) {
  const [r, g, b, a] = rgbaOf(t.parcel || 'rgba(255,255,255,0.3)');
  const dyn = [{ id: 4, source: { type: 'mapLayer', mapLayerId: 4 }, drawingInfo: { showLabels: false, renderer: { type: 'simple',
    symbol: { type: 'esriSFS', style: 'esriSFSNull', outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [r, g, b, Math.max(110, a)], width: 0.75 } } } } }];
  return `${CADASTRE_SERVICE}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&f=image`
    + `&dynamicLayers=${encodeURIComponent(JSON.stringify(dyn))}`;
}

// Free global terrain tiles (AWS Open Data, Mapzen "terrarium" encoding),
// for 3D and hillshade beyond the Cunningham LiDAR tiles.
export const TERRARIUM = { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: 'Terrain: Mapzen terrain tiles on AWS Open Data' };

const KIND_LABEL = { watercourse: 'Mapped watercourse', drainage_feature: 'Drainage feature', unmapped: 'Unassessed drainage' };

export function buildRegistry(ctx) {
  const { terrain, stats } = ctx; // ctx.values changes: always read it live
  const classes = landuseClasses(stats?.grazing_alum_prefixes);
  const lineCap = { 'line-cap': 'round', 'line-join': 'round' };

  return [
    // ------------------------------------------------------------------ site-finder
    {
      id: 'sites', group: 'Site-finder', label: 'Candidate sites', defaultOn: true, swatch: 'dot', swatchToken: 'water',
      sub: () => ctx.siteSummary || 'Scoring…',
      sources: () => ({ sites: { type: 'geojson', data: empty }, 'site-selected': { type: 'geojson', data: empty } }),
      layers: (t) => {
        // size and brightness rise steeply with score, so strong sites glow and weak ones recede
        const size = ['interpolate', ['linear'], ['get', 'score'], 30, 1.6, 60, 2.6, 80, 4.5, 100, 8];
        const coarse = ['==', ['get', 'dem'], 'coarse'];
        return [
          { id: 'sites-pulse', type: 'circle', source: 'sites', minzoom: 10.5, filter: ['<=', ['get', 'rank'], 10],
            paint: { 'circle-radius': 10, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': t.water,
              'circle-stroke-width': 1.5, 'circle-stroke-opacity': 0.5, 'circle-pitch-alignment': 'map' } },
          { id: 'sites-circle', type: 'circle', source: 'sites', minzoom: 10.5,
            layout: { 'circle-sort-key': ['get', 'score'] },
            paint: {
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, ['*', size, 0.8], 16, ['*', size, 1.6]],
              'circle-color': t.water,
              'circle-opacity': ['*', ['case', coarse, 0.45, 1], ['interpolate', ['linear'], ['get', 'score'], 30, 0.25, 65, 0.5, 85, 0.85, 100, 1]],
              'circle-stroke-color': ['case', coarse, t.textDim, t.bg],
              'circle-stroke-width': ['interpolate', ['linear'], ['get', 'score'], 60, 0, 75, 1],
              'circle-stroke-opacity': ['case', coarse, 0.8, 0.9],
              'circle-blur': ['case', coarse, 0.15, 0],
            } },
          { id: 'sites-badge-bg', type: 'circle', source: 'sites', minzoom: 10.5, filter: ['<=', ['get', 'rank'], 5],
            paint: { 'circle-radius': 10, 'circle-color': t.panelSolid, 'circle-stroke-color': ['case', coarse, t.textDim, t.water],
              'circle-stroke-width': 2, 'circle-translate': [0, -16], 'circle-translate-anchor': 'viewport' } },
          { id: 'sites-badge', type: 'symbol', source: 'sites', minzoom: 10.5, filter: ['<=', ['get', 'rank'], 5],
            layout: { 'text-field': ['case', coarse, ['concat', '≈', ['to-string', ['get', 'rank']]], ['to-string', ['get', 'rank']]],
              'text-font': ['Noto Sans Medium'], 'text-size': 11, 'text-offset': [0, -1.45], 'text-allow-overlap': true, 'text-ignore-placement': true },
            paint: { 'text-color': ['case', coarse, t.textDim, t.water] } },
          { id: 'site-selected', type: 'circle', source: 'site-selected',
            paint: { 'circle-radius': 15, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': t.text, 'circle-stroke-width': 2 } },
        ];
      },
      interactive: ['sites-circle', 'sites-badge-bg'],
    },
    {
      id: 'drain-points', group: 'Site-finder', label: 'Road drainage points', defaultOn: true, swatch: 'dot', swatchToken: 'water',
      sub: () => 'Approximate culverts and drain outlets',
      sources: () => ({ 'drain-points': { type: 'geojson', data: `${DATA}drain_points.geojson` } }),
      layers: (t) => [{
        id: 'drain-points', type: 'circle', source: 'drain-points', minzoom: 10.5,
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 1.8, 16, 4], 'circle-color': t.water,
          'circle-opacity': 0.9, 'circle-stroke-color': t.bg, 'circle-stroke-width': 1 },
      }],
      interactive: ['drain-points'],
    },
    {
      id: 'flowacc', group: 'Site-finder', more: true, label: 'Flow accumulation', defaultOn: false, swatch: 'line', swatchToken: 'water', opacity: 0.85,
      sub: () => 'Where water gathers (fainter without LiDAR)',
      sources: () => (terrain.flowacc_corners ? { flowacc: { type: 'image', url: `${DATA}flowacc.png`, coordinates: terrain.flowacc_corners } } : {}),
      layers: () => (terrain.flowacc_corners ? [{ id: 'flowacc', type: 'raster', source: 'flowacc', paint: { 'raster-fade-duration': 0 } }] : []),
      opacityProps: { raster: 'raster-opacity' },
    },

    // ------------------------------------------------------------------ your design
    {
      id: 'design', group: 'Site-finder', label: 'Ponds and paddocks', defaultOn: true, swatch: 'line', swatchToken: 'soil-live',
      sub: () => (ctx.hasPond ? 'Drag a pond or its green paddock to move it' : 'Place a pond to see it here'),
      sources: () => ({ pond: { type: 'geojson', data: empty }, 'pond-water': { type: 'geojson', data: empty }, irrigated: { type: 'geojson', data: empty },
        'pond-pipe': { type: 'geojson', data: empty }, overflow: { type: 'geojson', data: empty } }),
      layers: (t) => [
        { id: 'irrigated-fill', type: 'fill', source: 'irrigated', paint: { 'fill-color': t.soilLive, 'fill-opacity': 0.08 } },
        { id: 'irrigated-line', type: 'line', source: 'irrigated',
          paint: { 'line-color': t.soilLive, 'line-width': ['case', ['get', 'selected'], 2.4, 1.4], 'line-opacity': 0.9 } },
        { id: 'overflow-line', type: 'line', source: 'overflow', layout: { 'line-cap': 'round' },
          paint: { 'line-color': ['case', ['get', 'connected'], t.danger, t.water], 'line-width': ['case', ['get', 'connected'], 2.2, 1.2],
            'line-opacity': ['case', ['get', 'connected'], 0.95, 0.5], 'line-dasharray': [1, 2] } },
        { id: 'pond-pipe', type: 'line', source: 'pond-pipe', paint: { 'line-color': t.water, 'line-width': 1.5, 'line-dasharray': [1.5, 1.5], 'line-opacity': 0.8 } },
        { id: 'pond-fill', type: 'fill', source: 'pond', paint: { 'fill-color': t.soilDry, 'fill-opacity': 0.25 } },
        { id: 'pond-water-fill', type: 'fill', source: 'pond-water', paint: { 'fill-color': t.water, 'fill-opacity': 0.75 } },
        { id: 'pond-line', type: 'line', source: 'pond',
          paint: { 'line-color': t.water, 'line-width': ['case', ['get', 'selected'], 2.6, 1.6] } },
      ],
    },

    // ------------------------------------------------------------------ terrain
    {
      id: 'imagery', group: 'Terrain', label: 'Satellite imagery', defaultOn: true,
      swatch: 'image', control: 'imagery', opacity: 1,
      sub: () => DISPLAY.imagery.sources[ctx.imagery || DISPLAY.imagery.default].name,
      sources: () => Object.fromEntries(Object.entries(DISPLAY.imagery.sources).map(([k, s]) => [
        `imagery-${k}`, { type: 'raster', tiles: s.tiles, tileSize: 256, maxzoom: s.maxzoom, attribution: s.attribution },
      ])),
      layers: (t) => Object.keys(DISPLAY.imagery.sources).map((k) => {
        const p = DISPLAY.imagery[t.theme === 'light' ? 'light' : 'dark'];
        return {
          id: `imagery-${k}`, type: 'raster', source: `imagery-${k}`,
          layout: { visibility: k === (ctx.imagery || DISPLAY.imagery.default) ? 'visible' : 'none' },
          paint: { 'raster-saturation': p.saturation, 'raster-brightness-min': p.brightnessMin, 'raster-brightness-max': p.brightnessMax, 'raster-contrast': p.contrast, 'raster-fade-duration': 250 },
        };
      }),
      opacityProps: { raster: 'raster-opacity' },
    },
    {
      id: 'hillshade', group: 'Terrain', more: true, label: 'Hillshade', defaultOn: true, swatch: 'relief', opacity: 0.85,
      sub: () => 'LiDAR in Cunningham, ~30 m terrain elsewhere',
      sources: () => ({
        'dem-shade': { ...TERRARIUM },
        hillshade: { type: 'image', url: `${DATA}dem_hillshade.png`, coordinates: terrain.hillshade_corners },
      }),
      layers: (t = {}) => [
        // region-wide relief from the global terrain tiles (hidden while you're looking at Cunningham up close)
        { id: 'hillshade-region', type: 'hillshade', source: 'dem-shade',
          paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': t.theme === 'light' ? '#3d4a44' : '#000000',
            'hillshade-highlight-color': t.theme === 'light' ? '#ffffff' : '#c9d4cf', 'hillshade-accent-color': t.theme === 'light' ? '#5d6a64' : '#0d1110' } },
        { id: 'hillshade', type: 'raster', source: 'hillshade', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } },
      ],
      opacityProps: { raster: 'raster-opacity' },
    },
    {
      id: 'landuse', group: 'Land', label: 'Land use', defaultOn: false, swatch: 'fill', swatchToken: 'soil-mid',
      sub: () => `Grazing highlighted · mapped ${stats?.landuse_year?.join(', ') ?? ''}`,
      control: 'landuse-legend',
      sources: () => ({ landuse: { type: 'geojson', data: `${DATA}landuse.geojson` } }),
      layers: (t) => [
        { id: 'landuse-fill', type: 'fill', source: 'landuse',
          paint: { 'fill-color': landuseColorExpr(t, classes, 'color'), 'fill-opacity': landuseColorExpr(t, classes, 'opacity') } },
        { id: 'landuse-line', type: 'line', source: 'landuse',
          paint: { 'line-color': landuseColorExpr(t, classes, 'color'), 'line-opacity': 0.45, 'line-width': 0.8 } },
      ],
      interactive: ['landuse-fill'],
    },
    {
      id: 'coarse', group: 'Terrain', more: true, label: 'Coarse elevation', defaultOn: true, swatch: 'dash', swatchToken: 'text-dim',
      sub: () => `No LiDAR here (LiDAR covers ${stats?.lidar_pct ?? '–'}%)`,
      sources: () => ({ coarse: { type: 'geojson', data: `${DATA}elevation_coarse.geojson` } }),
      layers: (t) => [
        { id: 'coarse-fill', type: 'fill', source: 'coarse', paint: { 'fill-color': t.textDim, 'fill-opacity': 0.05 } },
        { id: 'coarse-line', type: 'line', source: 'coarse', layout: lineCap,
          paint: { 'line-color': t.textDim, 'line-opacity': 0.7, 'line-width': 1.1, 'line-dasharray': [2, 3] } },
      ],
      interactive: ['coarse-fill'],
    },
    {
      id: 'contours', group: 'Terrain', label: 'Contours', defaultOn: true, swatch: 'contour', control: 'contours',
      sub: () => (ctx.contourMode === '1' ? '1 m where LiDAR exists, zoom in' : '5 m (LiDAR) · 10 m elsewhere'),
      sources: (t = {}) => ({
        'contours-live-srtm': { type: 'raster', tiles: [contourTilesUrl(t, 10)], tileSize: 512, attribution: 'Contours © State of Queensland' },
        'contours-live-5m': { type: 'raster', tiles: [contourTilesUrl(t, 20)], tileSize: 512 },
        'contours-live-1m': { type: 'raster', tiles: [contourTilesUrl(t, 30)], tileSize: 512 },
        'contours-5m': { type: 'geojson', data: `${DATA}contours_5m.geojson` },
        'contours-1m': { type: 'geojson', data: empty }, // loaded on demand (3 MB)
      }),
      layers: (t) => {
        const line = (src, id) => ({
          id, type: 'line', source: src, layout: lineCap,
          paint: {
            'line-color': ['case', ['get', 'index'], t.contourIndex, t.contour],
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, ['case', ['get', 'index'], 0.8, 0.5], 17, ['case', ['get', 'index'], 1.6, 0.9]],
          },
        });
        const label = (src, id) => ({
          id, type: 'symbol', source: src, minzoom: DISPLAY.contours.labelMinZoom, filter: ['get', 'index'],
          layout: {
            'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': ['concat', ['to-string', ['get', 'elev']], ' m'],
            'text-font': ['Noto Sans Medium'], 'text-size': 10, 'text-max-angle': 30, 'text-padding': 8,
          },
          paint: { 'text-color': t.contourIndex, 'text-halo-color': t.labelHalo, 'text-halo-width': 1.4 },
        });
        const live = (id, minzoom, maxzoom) => ({ id, type: 'raster', source: id, minzoom, maxzoom, paint: { 'raster-opacity': 0.9, 'raster-fade-duration': 150 } });
        return [live('contours-live-srtm', 0, 12.5), live('contours-live-5m', 11, 24), live('contours-live-1m', DISPLAY.contours.oneMetreMinZoom, 24),
          line('contours-5m', 'contours-5m'), line('contours-1m', 'contours-1m'),
          label('contours-5m', 'contours-5m-label'), label('contours-1m', 'contours-1m-label')];
      },
    },

    // ------------------------------------------------------------------ water
    {
      id: 'topo-water', group: 'Water', label: 'Watercourses & water bodies', defaultOn: true, swatch: 'line', swatchToken: 'water', swatchAlpha: 0.5,
      sub: () => 'Topographic, for context · whole region',
      sources: (t = {}) => ({
        'topo-live': { type: 'raster', tiles: [topoTilesUrl(t)], tileSize: 512, maxzoom: 17,
          attribution: 'Watercourses © State of Queensland' },
        'topo-water': { type: 'geojson', data: `${DATA}watercourses_topo.geojson` },
        waterbodies: { type: 'geojson', data: `${DATA}waterbodies.geojson` },
      }),
      layers: (t) => [
        { id: 'topo-live', type: 'raster', source: 'topo-live', paint: { 'raster-opacity': 0.9, 'raster-fade-duration': 150 } },
        { id: 'waterbodies-fill', type: 'fill', source: 'waterbodies', filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'fill-color': t.water, 'fill-opacity': 0.22 } },
        { id: 'waterbodies-line', type: 'line', source: 'waterbodies', filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'line-color': t.water, 'line-opacity': 0.6, 'line-width': 0.8 } },
        { id: 'topo-water', type: 'line', source: 'topo-water', layout: lineCap,
          paint: {
            'line-color': t.water, 'line-opacity': ['case', ['==', ['get', 'hierarchy'], 'Major'], 0.55, 0.32],
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, ['case', ['==', ['get', 'hierarchy'], 'Major'], 1.4, 0.6], 17, ['case', ['==', ['get', 'hierarchy'], 'Major'], 3, 1.4]],
          } },
        { id: 'farm-dams', type: 'circle', source: 'waterbodies', filter: ['==', ['geometry-type'], 'Point'],
          paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 17, 6], 'circle-color': t.water, 'circle-opacity': 0.35,
            'circle-stroke-color': t.water, 'circle-stroke-width': 1.2 } },
      ],
      interactive: ['farm-dams', 'waterbodies-fill', 'topo-water'],
    },
    {
      id: 'wim-unmapped', group: 'Water', more: true, label: 'Unassessed drainage', defaultOn: false, swatch: 'dash', swatchToken: 'text-dim',
      sub: () => 'WIM "unmapped": not yet assessed',
      sources: () => ({ wim: { type: 'geojson', data: `${DATA}watercourses_wim.geojson` } }),
      layers: (t) => [{
        id: 'wim-unmapped', type: 'line', source: 'wim', filter: ['==', ['get', 'kind'], 'unmapped'], layout: lineCap,
        paint: { 'line-color': t.text, 'line-opacity': 0.45, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 17, 1.4], 'line-dasharray': [1, 2.5] },
      }],
      interactive: ['wim-unmapped'],
    },
    {
      id: 'wim-drainage', group: 'Water', label: 'Drainage features', defaultOn: true, swatch: 'line', swatchToken: 'warn',
      sub: () => 'WIM: not a watercourse, caution only',
      sources: () => ({}),
      layers: (t) => [{
        id: 'wim-drainage', type: 'line', source: 'wim', filter: ['==', ['get', 'kind'], 'drainage_feature'], layout: lineCap,
        // faint when zoomed out over the whole region (thousands of lines), full strength close up
        paint: { 'line-color': t.warn, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.18, 11, 0.45, 12.5, 0.85],
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 12, 1, 17, 2.4] },
      }],
      interactive: ['wim-drainage'],
    },
    {
      id: 'wim', group: 'Water', label: 'Mapped watercourses', defaultOn: true, swatch: 'hatch', swatchToken: 'danger',
      sub: () => `Regulatory (WIM) + ${ctx.values.watercourse_buffer_m} m no-go buffer`,
      sources: () => ({ 'wim-buffer': { type: 'geojson', data: empty } }),
      layers: (t) => [
        { id: 'wim-buffer-fill', type: 'fill', source: 'wim-buffer', paint: { 'fill-pattern': 'hatch-danger', 'fill-opacity': 0.75 } },
        { id: 'wim-buffer-line', type: 'line', source: 'wim-buffer', layout: lineCap,
          paint: { 'line-color': t.danger, 'line-opacity': 0.55, 'line-width': 1, 'line-dasharray': [3, 2] } },
        { id: 'wim-glow', type: 'line', source: 'wim', filter: ['==', ['get', 'kind'], 'watercourse'], layout: lineCap,
          paint: { 'line-color': t.water, 'line-opacity': t.theme === 'light' ? 0 : 0.35, 'line-blur': 6,
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 6, 17, 14] } },
        { id: 'wim-line', type: 'line', source: 'wim', filter: ['==', ['get', 'kind'], 'watercourse'], layout: lineCap,
          paint: { 'line-color': t.water, 'line-opacity': 0.95, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.6, 17, 3.4] } },
      ],
      interactive: ['wim-line', 'wim-buffer-fill'],
    },

    // ------------------------------------------------------------------ region
    {
      id: 'region', group: 'Region', label: 'Region-wide sites', defaultOn: false, swatch: 'dot', swatchToken: 'water',
      sub: () => ctx.regionSummary || 'Whole Southern Downs, 5 m grid · loads when switched on',
      sources: () => ({ 'region-sites': { type: 'geojson', data: empty }, 'region-lga': { type: 'geojson', data: empty }, 'region-dams': { type: 'geojson', data: empty } }),
      layers: (t) => {
        const coarse = ['==', ['get', 'coarse'], 1];
        return [
          { id: 'region-dams-fill', type: 'fill', source: 'region-dams', paint: { 'fill-color': t.water, 'fill-opacity': 0.06 } },
          { id: 'region-dams-line', type: 'line', source: 'region-dams', layout: lineCap,
            paint: { 'line-color': t.water, 'line-width': 1.2, 'line-opacity': 0.7, 'line-dasharray': [3, 2] } },
          { id: 'region-lga-line', type: 'line', source: 'region-lga', layout: lineCap,
            paint: { 'line-color': t.outline, 'line-width': 1.6, 'line-dasharray': [5, 2.5, 1, 2.5], 'line-opacity': 0.9 } },
          // a soft glow where sites cluster, fading out as you zoom in to the dots
          { id: 'region-heat', type: 'heatmap', source: 'region-sites', maxzoom: 13,
            paint: { 'heatmap-weight': ['interpolate', ['linear'], ['get', 'score'], 40, 0.2, 100, 1],
              'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 8, 6, 12, 16],
              'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 12, 1.2],
              'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(0,0,0,0)', 0.2, withAlpha(t.water, 0.2), 0.6, withAlpha(t.water, 0.6), 1, t.water],
              'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 10.5, 0.85, 13, 0] } },
          { id: 'region-sites-circle', type: 'circle', source: 'region-sites', minzoom: 10.5,
            layout: { 'circle-sort-key': ['get', 'score'] },
            paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10.5, 1.5, 15, ['interpolate', ['linear'], ['get', 'score'], 40, 2.5, 100, 6]],
              'circle-color': t.water, 'circle-opacity': ['case', coarse, 0.45, 0.95],
              'circle-stroke-color': t.water, 'circle-stroke-width': ['case', coarse, 0.8, 0], 'circle-stroke-opacity': 0.8 } },
          // the ponds the regional view has built (best first); filter set by the pond-count slider
          { id: 'region-chosen', type: 'circle', source: 'region-sites', filter: ['<', ['get', 'pick'], 0],
            paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 1.6, 12, 3.2, 15, 5],
              'circle-color': t.water, 'circle-stroke-color': t.theme === 'light' ? '#ffffff' : '#0d1110', 'circle-stroke-width': 0.6 } },
        ];
      },
      interactive: ['region-sites-circle', 'region-dams-fill'],
    },

    // ------------------------------------------------------------------ land
    {
      id: 'soils', group: 'Land', label: 'Soils', defaultOn: false, more: true, swatch: 'fill', swatchToken: 'soil-dry',
      sub: () => 'Soil order (QLD best available mapping)',
      sources: () => ({ soils: { type: 'geojson', data: `${DATA}soils.geojson` } }),
      layers: (t) => [
        { id: 'soils-fill', type: 'fill', source: 'soils',
          paint: { 'fill-color': ['match', ['get', 'order'], 'Vertosol', '#5d5348', 'Dermosol', '#7a6a55', 'Chromosol', '#9b8566', 'Sodosol', '#b09a78', 'Kandosol', '#c4ae8a', '#8a8070'],
            'fill-opacity': 0.35 } },
        { id: 'soils-line', type: 'line', source: 'soils', paint: { 'line-color': t.soilDry, 'line-opacity': 0.6, 'line-width': 0.8 } },
      ],
      interactive: ['soils-fill'],
    },
    {
      id: 'parcels', group: 'Land', label: 'Property boundaries', defaultOn: true, swatch: 'line', swatchToken: 'parcel',
      sub: () => 'Boundaries only, no lot/plan numbers · whole region from zoom 12',
      sources: (t = {}) => ({
        'parcels-live': { type: 'raster', tiles: [cadastreTilesUrl(t)], tileSize: 512, attribution: 'Cadastre © State of Queensland' },
        parcels: { type: 'geojson', data: `${DATA}parcels.geojson`, generateId: true },
      }),
      layers: (t) => [
        // outside Cunningham (and zoomed in far enough for outlines to mean something): live, not clickable
        { id: 'parcels-live', type: 'raster', source: 'parcels-live', minzoom: 12, paint: { 'raster-opacity': 1, 'raster-fade-duration': 150 } },
        { id: 'parcels-fill', type: 'fill', source: 'parcels',
          paint: { 'fill-color': ['case', ['boolean', ['feature-state', 'selected'], false], t.water, t.text],
            'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.1,
              ['boolean', ['feature-state', 'hover'], false], 0.07, 0] } },
        { id: 'parcels-line', type: 'line', source: 'parcels',
          paint: { 'line-color': t.parcel, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 17, 1.2] } },
        { id: 'parcels-selected', type: 'line', source: 'parcels',
          paint: { 'line-color': t.water, 'line-width': 2.4,
            'line-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 1, 0] } },
      ],
      interactive: ['parcels-fill'],
    },
    {
      id: 'roads', group: 'Land', label: 'Roads', defaultOn: true, swatch: 'line', swatchToken: 'road',
      sub: () => `${Object.values(stats?.road_km ?? {}).reduce((a, b) => a + b, 0).toFixed(0)} km in view area`,
      sources: () => ({ roads: { type: 'geojson', data: `${DATA}roads.geojson` } }),
      layers: (t) => {
        const w = ['match', ['get', 'class'], 'Highway', 2.4, 'Secondary', 1.8, 'Connector', 1.5, 1.1];
        const width = ['interpolate', ['linear'], ['zoom'], 12, ['*', w, 0.7], 17, ['*', w, 2.2]];
        return [
          { id: 'roads', type: 'line', source: 'roads', layout: lineCap, filter: ['!=', ['get', 'surface_type'], 'Unsealed'],
            paint: { 'line-color': t.road, 'line-width': width } },
          { id: 'roads-unsealed', type: 'line', source: 'roads', layout: lineCap, filter: ['==', ['get', 'surface_type'], 'Unsealed'],
            paint: { 'line-color': t.road, 'line-width': width, 'line-dasharray': [2, 1.6], 'line-opacity': 0.85 } },
        ];
      },
      interactive: ['roads', 'roads-unsealed'],
    },
    {
      id: 'rail', group: 'Land', label: 'Rail', defaultOn: true, swatch: 'dash', swatchToken: 'rail',
      sub: () => `${stats?.rail_km?.toFixed(1) ?? '–'} km · Toowoomba–Thallon line`,
      sources: () => ({ rail: { type: 'geojson', data: `${DATA}rail.geojson` } }),
      layers: (t) => [{
        id: 'rail', type: 'line', source: 'rail',
        paint: { 'line-color': t.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.6, 17, 3.2], 'line-dasharray': [2.2, 1.4] },
      }],
      interactive: ['rail'],
    },
    {
      id: 'aoi', group: 'Land', more: true, label: 'Cunningham locality', defaultOn: true, swatch: 'line', swatchToken: 'outline',
      sub: () => (stats?.locality_ha ? `${Math.round(stats.locality_ha).toLocaleString('en-AU')} ha` : ''),
      sources: () => ({ aoi: { type: 'geojson', data: `${DATA}aoi.geojson` } }),
      layers: (t) => [
        // a soft wide halo so the locality reads apart from parcel lines
        { id: 'aoi-halo', type: 'line', source: 'aoi', layout: lineCap,
          paint: { 'line-color': t.outline, 'line-opacity': 0.14, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 7, 17, 16], 'line-blur': 3 } },
        { id: 'aoi-line', type: 'line', source: 'aoi', layout: lineCap,
          paint: { 'line-color': t.outline, 'line-width': 1.6, 'line-dasharray': [5, 2.5, 1, 2.5] } },
      ],
    },
  ];
}

// Map draw order, bottom to top. The wim-unmapped entry owns the shared
// 'wim' source, so it must come before the other WIM entries.
export const DRAW_ORDER = ['imagery', 'hillshade', 'flowacc', 'landuse', 'coarse', 'contours', 'parcels', 'topo-water',
  'soils', 'wim-unmapped', 'wim-drainage', 'wim', 'roads', 'rail', 'aoi', 'region', 'drain-points', 'sites', 'design'];

// Order rows appear in the panel.
export const GROUP_ORDER = ['Site-finder', 'Region', 'Terrain', 'Water', 'Land'];
export const ROW_ORDER = ['design', 'sites', 'drain-points', 'flowacc', 'region', 'soils', 'imagery', 'hillshade', 'contours', 'coarse', 'wim', 'wim-drainage', 'wim-unmapped', 'topo-water',
  'parcels', 'landuse', 'roads', 'rail', 'aoi'];

// What hovering shows (short) and clicking shows (a card), per map layer.
export function describe(layerId, props, ctx) {
  const p = props || {};
  const dash = (v) => (v === null || v === undefined || v === '' ? '–' : v);
  switch (layerId) {
    case 'parcels-fill':
      return {
        tip: `<b>Property boundary</b> <span>${String(dash(p.tenure)).toLowerCase()}</span>`,
        card: { title: 'Property boundary', chip: ['Cadastre'],
          rows: [['Parcel type', dash(p.parcel_typ)], ['Tenure', dash(p.tenure)]],
          action: p._fid != null && p.parcel_typ === 'Lot Type Parcel'
            ? (ctx.selectedParcel === p._fid ? { id: 'clear-parcel', label: 'Clear property selection' }
              : { id: 'select-parcel', label: 'Select this property', value: p._fid })
            : null,
          note: ctx.selectedParcel === p._fid ? 'Selected. Sites inside it score the "Inside selected property" points; you can also show only these.' : null },
      };
    case 'landuse-fill': {
      const grazing = (ctx.stats?.grazing_alum_prefixes ?? []).some((g) => String(p.alum_code).startsWith(g));
      return {
        tip: `<b>${dash(p.tertiary)}</b>`,
        card: { title: dash(p.tertiary), chip: grazing ? ['Grazing', 'live'] : ['Land use'],
          rows: [['Class', dash(p.secondary)], ['ALUM code', dash(p.alum_code)], ['Mapped', dash(p.year)]],
          note: 'Queensland Land Use Mapping Program (QLUMP). Paddocks may have changed since mapping.' },
      };
    }
    case 'wim-line':
      return {
        tip: `<b>${dash(p.name)}</b> <span>mapped watercourse</span>`,
        card: { title: dash(p.name), chip: ['Mapped watercourse', 'danger'],
          rows: [['Reference', dash(p.reference)], ['Determined', dash(p.determined)]],
          link: p.url ? [p.url, 'Determination document'] : null,
          note: `No ponds on a mapped watercourse: that needs a licence at any size. The ${ctx.values.watercourse_buffer_m} m buffer is an unconfirmed placeholder.` },
      };
    case 'wim-buffer-fill':
      return {
        tip: `<b>No-go buffer</b> <span>${ctx.values.watercourse_buffer_m} m (placeholder)</span>`,
        card: { title: 'Watercourse buffer', chip: ['Unconfirmed', 'warn'],
          rows: [['Width', `${ctx.values.watercourse_buffer_m} m each side`]],
          note: 'No official setback distance was found. Adjust it under Assumptions.' },
      };
    case 'wim-drainage':
      return {
        tip: `<b>${dash(p.name)}</b> <span>drainage feature</span>`,
        card: { title: dash(p.name), chip: ['Drainage feature', 'warn'],
          rows: [['Reference', dash(p.reference)], ['Determined', dash(p.determined)]],
          link: p.url ? [p.url, 'Determination document'] : null,
          note: 'Under the Water Act 2000 a drainage feature is not a watercourse. Shown as a caution; no buffer by default.' },
      };
    case 'wim-unmapped':
      return {
        tip: '<b>Unassessed drainage</b>',
        card: { title: 'Unassessed drainage line', chip: ['Not assessed'],
          rows: [],
          note: 'A topographic drainage line that has not been assessed under the Water Act. It could turn out to be a watercourse, so treat it with caution.' },
      };
    case 'topo-water':
      return {
        tip: `<b>${dash(p.name) === '–' ? 'Unnamed watercourse' : p.name}</b> <span>${(p.perenniality || '').toLowerCase()}</span>`,
        card: { title: p.name || 'Unnamed watercourse', chip: ['Topographic', 'water'],
          rows: [['Flow', dash(p.perenniality)], ['Hierarchy', dash(p.hierarchy)], ['Stream order', dash(p.stream_order)]],
          note: 'Topographic mapping for context. The regulatory layer is "Mapped watercourses".' },
      };
    case 'waterbodies-fill':
    case 'farm-dams': {
      const label = p.kind === 'farm_dam' ? 'Farm dam' : 'Reservoir';
      return { tip: `<b>${p.name || label}</b>`, card: { title: p.name || label, chip: ['Water body', 'water'], rows: [['Type', label]] } };
    }
    case 'roads':
    case 'roads-unsealed':
      return {
        tip: `<b>${dash(p.name)}</b> <span>${(p.class || '').toLowerCase()}</span>`,
        card: { title: dash(p.name), chip: ['Road'], rows: [['Class', dash(p.class)], ['Surface', dash(p.surface_type)]] },
      };
    case 'rail':
      return {
        tip: `<b>${dash(p.route_name)}</b>`,
        card: { title: dash(p.route_name), chip: ['Railway'], rows: [['Section', dash(p.section_name)], ['Status', dash(p.operational_status)]] },
      };
    case 'sites-circle':
    case 'sites-badge-bg': {
      const site = ctx.sitesById?.get(p.id);
      if (!site) return null;
      const approx = site.props.dem === 'coarse' ? ' <span>≈ approximate</span>' : '';
      return { tip: `<b>#${site.rank} · ${Math.round(site.score)}</b>${approx} <span>${site.fills.toFixed(1)} fills/yr · ${site.props.dist_road_m} m to road</span>` };
    }
    case 'region-sites-circle': {
      const approx = p.coarse === 1 ? ' <span>≈ approximate (no LiDAR)</span>' : '';
      const ml = Number(p.expected_ML ?? 0).toFixed(1);
      return {
        tip: `<b>Site · ${Math.round(p.score ?? 0)}</b>${approx} <span>${ml} ML/yr · ${dash(p.dist_road_m)} m to road · ${dash(p.town)} climate</span>`,
        card: { title: `Region-wide site #${dash(p.rank)}`, chip: p.coarse === 1 ? ['Approximate', 'warn'] : ['LiDAR'],
          rows: [['Score (default weights)', Math.round(p.score ?? 0)], ['Runoff in a median year', `${ml} ML`],
            ['To road or rail', `${dash(p.dist_road_m)} m`], ['Climate from', dash(p.town)],
            ['Elevation', p.coarse === 1 ? '30 m (no LiDAR)' : '1 m LiDAR, analysed at 5 m']],
          action: p.lon != null ? { id: 'place-pond', label: 'Place pond here', value: `${p.lon},${p.lat}` } : null,
          note: 'From the region-wide site-finder on a 5 m grid with default settings. Coarser than the Cunningham view, so check on the ground.' },
      };
    }
    case 'region-dams-fill': {
      const range = `${Number(p.inflow_ML_median ?? 0).toLocaleString('en-AU')}–${Number(p.inflow_ML_mean ?? 0).toLocaleString('en-AU')} ML/yr`;
      return {
        tip: `<b>${dash(p.name)} catchment</b> <span>${dash(p.catchment_km2)} km² · inflow ≈ ${range}</span>`,
        card: { title: `${dash(p.name)} catchment`, chip: p.estimated ? ['Estimated', 'warn'] : ['Gauged'],
          rows: [['Catchment (traced)', `${dash(p.catchment_km2)} km²`], ['Published', p.published_km2 ? `${p.published_km2} km²` : '–'], ['Inflow (median–mean year)', range]],
          note: dash(p.basis) },
      };
    }
    case 'drain-points':
      return {
        tip: `<b>Drainage point</b> <span>${dash(p.catchment_ha)} ha · ${dash(p.kind)}</span>`,
        card: { title: 'Road drainage point', chip: ['Approximate', 'water'],
          rows: [['Crossing', dash(p.kind)], ['Catchment above it', `${dash(p.catchment_ha)} ha`]],
          note: 'Where a flow line crosses a road or rail surface: roughly where a culvert or table-drain outlet should be. Elevation-based flow paths miss real culverts, so check on the ground.' },
      };
    case 'soils-fill':
      return {
        tip: `<b>${dash(p.order)}</b> <span>${dash(p.group) === 'Not Applicable' ? '' : dash(p.group)}</span>`,
        card: { title: dash(p.dominant), chip: [dash(p.order)], rows: [['Unit', dash(p.unit)], ['Soil group', dash(p.group)]],
          note: 'Queensland best-available soil mapping. Plant-available water for ponds placed here is looked up from the soil order (approximate).' },
      };
    case 'coarse-fill':
      return {
        tip: '<b>Coarse elevation</b> <span>no LiDAR</span>',
        card: { title: 'Coarse elevation', chip: ['30 m data', 'warn'], rows: [],
          note: 'No LiDAR covers this part of the area, so elevation comes from 30 m satellite data (smoothed). Contours and flow paths here are approximate.' },
      };
    default:
      return null;
  }
}

export { KIND_LABEL };
