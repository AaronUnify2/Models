// Region-wide pond sites (data/region/sites.json, from find_sites_region.py
// and score_region.mjs): compact rows → GeoJSON for the map, and the one-line
// summary for the layer row. Pure: no DOM.

// pick: optional rank of each site in the regional build order (best first)
export function regionSitesGeoJSON(data, pick = null) {
  const ix = Object.fromEntries(data.fields.map((f, i) => [f, i]));
  const towns = (data.summary?.climate_points || []).map((p) => p.name);
  return {
    type: 'FeatureCollection',
    features: data.rows.map((r, i) => ({
      type: 'Feature',
      id: i,
      properties: {
        rank: i + 1,
        pick: pick ? pick[i] : i,
        score: r[ix.score],
        expected_ML: r[ix.expected_ML],
        dist_road_m: r[ix.dist_road_m],
        coarse: r[ix.coarse],
        town: towns[r[ix.climate]] ?? null,
        lon: r[ix.lon],
        lat: r[ix.lat],
      },
      geometry: { type: 'Point', coordinates: [r[ix.lon], r[ix.lat]] },
    })),
  };
}

export function regionSummaryText(summary) {
  if (!summary) return '';
  const n = summary.sites.toLocaleString('en-AU');
  const pct = summary.sites ? Math.round((100 * summary.lidar_sites) / summary.sites) : 0;
  return `${n} sites · ${pct}% on LiDAR, the rest ≈`;
}

// [west, south, east, north] of a GeoJSON polygon feature collection
export function boundsOf(fc) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c) => {
    if (typeof c[0] === 'number') {
      w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]);
    } else c.forEach(walk);
  };
  fc.features.forEach((f) => walk(f.geometry.coordinates));
  return [w, s, e, n];
}
