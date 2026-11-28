// Region-wide sites from the tiled site-finder (find_sites_region.py).
// Applies the default filters and scores with the browser's own code
// (js/sitefinder.js), keeps the best site within 50 m across the whole region,
// tags each site with its nearest climate point, and writes:
//   data/region/sites.json  {fields, rows, summary}: compact, sorted best first
// It also compares the 5 m regional result with the 2 m Stage 2 result inside
// the Cunningham box, to show what the coarser grid misses.
//   node scripts/score_region.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { ASSUMPTIONS, SITEFINDER_SETTINGS, SITEFINDER_NMS_RADIUS_M } from '../js/config/defaults.js';
import { expectedML, filterReason, runSiteFinder, scoreSite, suppress } from '../js/sitefinder.js';

const root = new URL('../', import.meta.url);
const v = Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, a]) => [k, a.value]));
const s = Object.fromEntries(Object.entries(SITEFINDER_SETTINGS).map(([k, a]) => [k, a.value]));
const stats = JSON.parse(readFileSync(new URL('data/region/region_stats.json', root), 'utf8'));
const points = Object.entries(stats.climate_points).map(([key, p]) => ({ key, ...p }));

const tileDir = new URL('data-raw/region/tiles/', root);
const excluded = {};
const passed = [];
let total = 0, lidarTiles = 0, tiles = 0, drainPoints = 0;
for (const name of readdirSync(tileDir).filter((n) => n.endsWith('.json'))) {
  const t = JSON.parse(readFileSync(new URL(name, tileDir), 'utf8'));
  tiles++;
  drainPoints += t.summary.drain_points;
  if (t.summary.lidar_pct > 50) lidarTiles++;
  for (const p of t.candidates) {
    total++;
    const reason = filterReason(p, v, s, {});
    if (reason) { excluded[reason] = (excluded[reason] || 0) + 1; continue; }
    passed.push({ p, coord: [p.lon, p.lat], score: scoreSite(p, v, {}).score });
  }
}
passed.sort((a, b) => b.score - a.score || a.coord[0] - b.coord[0] || a.coord[1] - b.coord[1]);
const sites = suppress(passed, SITEFINDER_NMS_RADIUS_M);

const kmTo = (lon, lat, q) => Math.hypot((lon - q.lon) * 98.2, (lat - q.lat) * 110.9);
const nearest = (lon, lat) => points.reduce((best, q, i) => (kmTo(lon, lat, q) < kmTo(lon, lat, points[best]) ? i : best), 0);

const fields = ['lon', 'lat', 'score', 'expected_ML', 'catchment_m2', 'sealed_m2', 'gravel_m2', 'rail_m2',
  'dist_road_m', 'dist_watercourse_m', 'slope_pct', 'coarse', 'climate'];
const rows = sites.map(({ p, score }) => [
  p.lon, p.lat, Math.round(score * 10) / 10, Math.round(expectedML(p, v) * 100) / 100,
  p.catchment_m2, p.sealed_m2, p.gravel_m2, p.rail_m2, p.dist_road_m, p.dist_watercourse_m, p.slope_pct,
  p.dem === 'coarse' ? 1 : 0, nearest(p.lon, p.lat),
]);

// what the 5 m grid finds inside the Stage 2 box, against the 2 m result there
const aoi = JSON.parse(readFileSync(new URL('data/aoi.json', root), 'utf8'));
const [w, so, e, n] = aoi.bbox;
const inBox = (lon, lat) => lon >= w && lon <= e && lat >= so && lat <= n;
const stage2 = runSiteFinder(JSON.parse(readFileSync(new URL('data/candidates.geojson', root), 'utf8')).features, v, s, {}, SITEFINDER_NMS_RADIUS_M).sites;
const regionInBox = rows.filter((r) => inBox(r[0], r[1]));
const metres = (a, b) => 1000 * Math.hypot((a[0] - b[0]) * 98.2, (a[1] - b[1]) * 110.9);
const matched = (radius) => stage2.filter((st) => regionInBox.some((r) => metres(st.coord, r) <= radius)).length;
const top10 = stage2.slice(0, 10);

const coarse = rows.filter((r) => r[11] === 1).length;
const byClimate = Object.fromEntries(points.map((q, i) => [q.key, rows.filter((r) => r[12] === i).length]));
const summary = {
  resolution_m: 5, tiles, lidar_majority_tiles: lidarTiles, raw_candidates: total, passed_filters: passed.length,
  sites: rows.length, coarse_sites: coarse, lidar_sites: rows.length - coarse, drain_points: drainPoints,
  excluded, by_climate: byClimate, climate_points: points.map(({ key, name, lat, lon, file, median_annual_rain_mm }) => ({ key, name, lat, lon, file, median_annual_rain_mm })),
  expected_ML_total: Math.round(rows.reduce((a, r) => a + r[3], 0)),
  cunningham_check: {
    stage2_sites_2m: stage2.length, region_sites_5m: regionInBox.length,
    stage2_matched_within_50m: matched(50), stage2_matched_within_100m: matched(100),
    top10_matched_within_100m: top10.filter((st) => regionInBox.some((r) => metres(st.coord, r) <= 100)).length,
  },
  settings: 'site-finder defaults (js/config/defaults.js)',
};
writeFileSync(new URL('data/region/sites.json', root), JSON.stringify({ fields, rows, summary }));
console.log(`  region: ${total.toLocaleString()} raw candidates → ${passed.length.toLocaleString()} pass → ${rows.length.toLocaleString()} sites (${coarse.toLocaleString()} coarse)`);
console.log(`  Cunningham check: 2 m finds ${stage2.length}, 5 m finds ${regionInBox.length}; ${matched(100)} of the 2 m sites have a 5 m site within 100 m`);
