// Small planar geometry helpers for distances over a few kilometres
// (equirectangular approximation, accurate to well under 1% here). No DOM.

export const M_PER_DEG_LAT = 110540;
export const mPerDegLon = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

const linesOf = (g) => (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []);
const polysOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);

// Distance (m) from point to segment, both in lon/lat, scaled by kx, ky.
function segDist(lng, lat, a, b, kx, ky) {
  const ax = (a[0] - lng) * kx, ay = (a[1] - lat) * ky;
  const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky;
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// Nearest distance (m) from [lng, lat] to any line feature; `offset(f)` is
// subtracted per feature (e.g. half a road's width).
export function distanceToLines([lng, lat], features, offset = () => 0) {
  const kx = mPerDegLon(lat), ky = M_PER_DEG_LAT;
  let best = Infinity;
  for (const f of features) {
    const off = offset(f);
    for (const line of linesOf(f.geometry)) {
      for (let k = 1; k < line.length; k++) best = Math.min(best, segDist(lng, lat, line[k - 1], line[k], kx, ky) - off);
    }
  }
  return best;
}

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Distance (m) to the nearest polygon edge, or 0 if inside any polygon.
export function distanceToPolygons(pt, features) {
  const kx = mPerDegLon(pt[1]), ky = M_PER_DEG_LAT;
  let best = Infinity;
  for (const f of features) {
    for (const poly of polysOf(f.geometry)) {
      if (pointInRing(pt, poly[0]) && !poly.slice(1).some((hole) => pointInRing(pt, hole))) return 0;
      for (const ring of poly) {
        for (let k = 1; k < ring.length; k++) best = Math.min(best, segDist(pt[0], pt[1], ring[k - 1], ring[k], kx, ky));
      }
    }
  }
  return best;
}

// Distance (m) from a point to the road reserve, matching find_sites.py:
// road-type parcels, road surfaces (centreline less half the width) and the
// rail corridor (centreline less half the reserve width).
export function distanceToRoadReserve(pt, { parcels, roads, rail }, a) {
  const roadParcels = parcels.features.filter((f) => f.properties.parcel_typ === 'Road Type Parcel');
  const halfRoad = (f) => (f.properties.surface_type === 'Unsealed' ? a.road_width_unsealed_m
    : a.road_width_sealed_m + (f.properties.class === 'Highway' ? 1.5 : 0)) / 2;
  return Math.max(0, Math.min(
    distanceToPolygons(pt, roadParcels),
    distanceToLines(pt, roads.features, halfRoad),
    distanceToLines(pt, rail.features, () => a.rail_reserve_width_m / 2),
  ));
}
