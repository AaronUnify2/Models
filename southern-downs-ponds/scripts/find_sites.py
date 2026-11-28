"""Site-finder: where does the land funnel water, close to road and rail drainage?

SPEC §6. Reads the fused 2 m DEM (fetch_dem.py) and the vector layers in
data/, and writes:

  data/candidates.geojson    candidate pond sites with their raw factors
                             (the browser filters and scores them live)
  data/drain_points.geojson  approximate road/rail drainage points
  data/flowacc.png           "where water gathers" overlay (+ corners in terrain.json)

Steps
  1. Burn mapped drainage lines through road and rail embankments (only
     near the crossings), so flow passes where culverts are likely instead of
     ponding behind every embankment.
  2. Fill depressions, resolve flats, D8 flow direction and accumulation
     (pysheds). Accumulation × cell area = upstream catchment (m²).
  3. Accumulate road, gravel and rail surface too, so each cell knows what
     its catchment is made of. The browser turns that into an expected
     yield with the (adjustable) runoff coefficients.
  4. Drainage points: where a flow line with a big enough catchment
     crosses a road or rail surface. Trace each one 100 m downslope.
  5. Candidates: flow-line cells sampled about every 24 m, plus cells on the
     traced paths. Left out outright: on a mapped watercourse, in a road
     reserve or watercourse parcel, on road/rail surfaces, in reservoirs and
     farm dams, outside the area box. Everything else is kept with its raw
     factors; the live settings (buffer, distances, weights) do the rest.

Assumptions (road widths, thresholds) are read from js/config/defaults.js.
"""

from __future__ import annotations

import json
import subprocess

import numpy as np
import rasterio
from affine import Affine
from PIL import Image
from pyproj import Transformer
from pysheds.grid import Grid
from pysheds.sview import Raster, ViewFinder
from rasterio import features as rio_features
from scipy import ndimage
from shapely.geometry import Point, mapping, shape
from shapely.ops import transform as shp_transform

import common as c

# Implementation constants (geometry tolerances, not model assumptions)
BURN_DEPTH_M = 3.0         # how deep mapped lines are cut through embankments
BURN_NEAR_SURFACE_M = 40   # only within this distance of a road/rail surface
ON_WATERCOURSE_M = 6       # closer than this to a WIM watercourse = on it (excluded)
ON_LINE_FLAG_M = 10        # closer than this to a drainage feature/unassessed line = flagged
TRACE_M = 100              # trace drainage points this far downslope
TRACE_STEP_M = 25          # sample candidates along traces at this spacing
SLOPE_SIGMA_M = 6          # gaussian σ for slope (≈ 20 m pond footprint)
FARM_DAM_RADIUS_M = 20     # farm dams are points; treat as this radius
LIVE_MAX_ROAD_M = 500      # top of the live max-distance slider
LIVE_MAX_SLOPE_PCT = 15    # top of the live max-slope slider
FLOWACC_MIN_M2 = 3000      # overlay starts at this catchment (0.3 ha)
FLOWACC_COARSE_ALPHA = 0.45  # coarse-elevation areas drawn fainter: less trustworthy
FLOWACC_MAX_M2 = 2_000_000

# pysheds D8 direction codes → (row, col) step
DIRMAP = (64, 128, 1, 2, 4, 8, 16, 32)
STEP = {64: (-1, 0), 128: (-1, 1), 1: (0, 1), 2: (1, 1), 4: (1, 0), 8: (1, -1), 16: (0, -1), 32: (-1, -1)}


# ---------------------------------------------------------------- raster helpers

def rasterize(geoms, shape_, transform, all_touched=False, values=None, dtype="uint8"):
    shapes = list(zip(geoms, values)) if values is not None else [(g, 1) for g in geoms]
    if not shapes:
        return np.zeros(shape_, dtype=dtype)
    return rio_features.rasterize(shapes, out_shape=shape_, transform=transform, fill=0,
                                  all_touched=all_touched, dtype=dtype)


def distance_to(mask: np.ndarray, res: float) -> np.ndarray:
    """Distance (m) from every cell to the nearest True cell (inf if none)."""
    if not mask.any():
        return np.full(mask.shape, np.inf, dtype="float32")
    return (ndimage.distance_transform_edt(~mask) * res).astype("float32")


# ---------------------------------------------------------------- core steps (tested)

def condition_dem(dem: np.ndarray, burn: np.ndarray, depth: float = BURN_DEPTH_M) -> np.ndarray:
    """Cut burn cells down by `depth` metres (later filling restores the far side)."""
    return np.where(burn, dem - depth, dem)


def flow(dem: np.ndarray, transform: Affine, weights: dict[str, np.ndarray] | None = None):
    """D8 flow direction and accumulation (cells). Returns fdir, acc, {name: weighted acc}."""
    vf = ViewFinder(affine=transform, shape=dem.shape, nodata=np.float64(-9999.0))
    grid = Grid(viewfinder=vf)
    r = Raster(dem.astype("float64"), viewfinder=vf)
    filled = grid.resolve_flats(grid.fill_depressions(grid.fill_pits(r)))
    fdir = grid.flowdir(filled, dirmap=DIRMAP)
    acc = np.asarray(grid.accumulation(fdir, dirmap=DIRMAP), dtype="float64")
    wacc = {}
    for name, w in (weights or {}).items():
        wacc[name] = np.asarray(grid.accumulation(fdir, weights=Raster(w.astype("float64"), viewfinder=vf),
                                                  dirmap=DIRMAP), dtype="float64")
    return np.asarray(fdir, dtype="int64"), acc, wacc


def drain_points(stream: np.ndarray, surface: np.ndarray, acc: np.ndarray) -> list[tuple[int, int]]:
    """One point per place a flow line crosses a road/rail surface: the cell
    with the largest catchment in each connected crossing."""
    crossing = stream & surface
    labels, n = ndimage.label(crossing, structure=np.ones((3, 3)))
    if n == 0:
        return []
    idx = ndimage.maximum_position(acc, labels=labels, index=np.arange(1, n + 1))
    return [(int(r), int(c_)) for r, c_ in idx]


def merge_points(points: list[tuple[int, int]], acc: np.ndarray, radius_cells: float) -> list[tuple[int, int]]:
    """Greedy: keep the biggest-catchment point, drop others within radius."""
    kept: list[tuple[int, int]] = []
    for r, c_ in sorted(points, key=lambda p: -acc[p]):
        if all((r - kr) ** 2 + (c_ - kc) ** 2 > radius_cells ** 2 for kr, kc in kept):
            kept.append((r, c_))
    return kept


def trace(fdir: np.ndarray, r: int, c_: int, res: float, max_m: float = TRACE_M) -> list[tuple[int, int, float]]:
    """Follow flow directions downslope from (r, c) for up to max_m metres."""
    out, d = [(r, c_, 0.0)], 0.0
    seen = {(r, c_)}
    ny, nx = fdir.shape
    while d < max_m:
        code = int(fdir[r, c_])
        if code not in STEP:
            break
        dr, dc = STEP[code]
        r, c_ = r + dr, c_ + dc
        if not (0 <= r < ny and 0 <= c_ < nx) or (r, c_) in seen:
            break
        seen.add((r, c_))
        d += res * (1.4142135 if dr and dc else 1.0)
        out.append((r, c_, d))
    return out


def thin_by_block(eligible: np.ndarray, acc: np.ndarray, block: int) -> np.ndarray:
    """Keep the eligible cell with the largest catchment in each block×block tile."""
    rows, cols = np.nonzero(eligible)
    if rows.size == 0:
        return np.zeros((0, 2), dtype=int)
    bid = (rows // block) * (eligible.shape[1] // block + 1) + cols // block
    order = np.lexsort((-acc[rows, cols], bid))
    bid_sorted = bid[order]
    first = np.ones(order.size, dtype=bool)
    first[1:] = bid_sorted[1:] != bid_sorted[:-1]
    keep = order[first]
    return np.column_stack([rows[keep], cols[keep]])


# ---------------------------------------------------------------- inputs

def warp_overlay(rgba: np.ndarray, src_transform, src_crs, res_m: float):
    """Warp an RGBA raster to Web Mercator; return array and lon/lat corners."""
    from rasterio.warp import Resampling, calculate_default_transform, reproject
    h0, w0 = rgba.shape[:2]
    left, bottom, right, top = rasterio.transform.array_bounds(h0, w0, src_transform)  # W, S, E, N
    lat = Transformer.from_crs(src_crs, c.WEB_CRS, always_xy=True).transform((left + right) / 2, (top + bottom) / 2)[1]
    dst_t, w, h = calculate_default_transform(src_crs, "EPSG:3857", w0, h0, left, bottom, right, top,
                                              resolution=res_m / np.cos(np.radians(lat)))
    out = np.zeros((4, h, w), dtype="uint8")
    for b in range(4):
        reproject(rgba[..., b], out[b], src_transform=src_transform, src_crs=src_crs, dst_transform=dst_t,
                  dst_crs="EPSG:3857", resampling=Resampling.max)
    to_ll = Transformer.from_crs("EPSG:3857", c.WEB_CRS, always_xy=True).transform
    l, t = dst_t.c, dst_t.f
    r_, b_ = l + w * dst_t.a, t + h * dst_t.e
    corners = [to_ll(l, t), to_ll(r_, t), to_ll(r_, b_), to_ll(l, b_)]
    return np.moveaxis(out, 0, -1), [[round(x, 6), round(y, 6)] for x, y in corners]


# ---------------------------------------------------------------- flow grid export

FLOW_CODES = {code: k + 1 for k, code in enumerate(DIRMAP)}  # 64→1 (N), 128→2 (NE) … 32→8 (NW)


def fit_poly(x, y, z, order=3):
    """Least-squares 2-D polynomial z ≈ Σ c_ij x^i y^j (i + j ≤ order)."""
    terms = [(i, j) for i in range(order + 1) for j in range(order + 1 - i)]
    A = np.column_stack([x ** i * y ** j for i, j in terms])
    coef, *_ = np.linalg.lstsq(A, z, rcond=None)
    return terms, coef


def export_flow_grid(fdir, sealed, gravel, rail, valid, T, shp):
    codes = np.zeros(shp, dtype=np.uint8)
    for code, k in FLOW_CODES.items():
        codes[fdir == code] = k
    codes[~valid] = 0
    surface = np.zeros(shp, dtype=np.uint8)
    surface[sealed] = 1
    surface[gravel] = 2
    surface[rail] = 3
    grid = codes | (surface << 4)
    Image.fromarray(grid, mode="L").save(c.DATA_DIR / "flowgrid.png", optimize=True)

    # lon/lat ↔ pixel as fitted polynomials (no projection library in the browser)
    to_mga = Transformer.from_crs(c.WEB_CRS, c.WORK_CRS, always_xy=True).transform
    to_ll = Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform
    rows, cols = np.meshgrid(np.linspace(0, shp[0], 25), np.linspace(0, shp[1], 25), indexing="ij")
    xs, ys = T * (cols.ravel(), rows.ravel())
    lons, lats = to_ll(xs, ys)
    lon0, lat0 = float(np.mean(lons)), float(np.mean(lats))
    u, v = (np.asarray(lons) - lon0) * 100, (np.asarray(lats) - lat0) * 100  # ~1 km units
    terms, ccol = fit_poly(u, v, cols.ravel())
    _, crow = fit_poly(u, v, rows.ravel())
    pu, pv = (cols.ravel() / shp[1]) * 2 - 1, (rows.ravel() / shp[0]) * 2 - 1
    _, clon = fit_poly(pu, pv, np.asarray(lons))
    _, clat = fit_poly(pu, pv, np.asarray(lats))
    # check the fit on fresh points
    rng = np.random.default_rng(1)
    tr, tc = rng.uniform(0, shp[0], 400), rng.uniform(0, shp[1], 400)
    tx, ty = T * (tc, tr)
    tlon, tlat = to_ll(tx, ty)
    tu, tv = (np.asarray(tlon) - lon0) * 100, (np.asarray(tlat) - lat0) * 100
    ev = lambda cf, a, b: sum(cc * a ** i * b ** j for (i, j), cc in zip(terms, cf))
    err_px = float(np.max(np.hypot(ev(ccol, tu, tv) - tc, ev(crow, tu, tv) - tr)))
    meta = {"width": shp[1], "height": shp[0], "res_m": float(T.a), "lon0": lon0, "lat0": lat0,
            "terms": terms, "col": ccol.tolist(), "row": crow.tolist(), "lon": clon.tolist(), "lat": clat.tolist(),
            "dir_order": ["N", "NE", "E", "SE", "S", "SW", "W", "NW"], "surface_codes": ["pasture", "sealed", "gravel", "rail"],
            "fit_error_px": round(err_px, 4)}
    terrain = json.loads((c.DATA_DIR / "terrain.json").read_text())
    terrain["flowgrid"] = meta
    (c.DATA_DIR / "terrain.json").write_text(json.dumps(terrain, indent=1) + "\n")
    size = (c.DATA_DIR / "flowgrid.png").stat().st_size
    print(f"  flowgrid.png {shp[1]}x{shp[0]}  {size / 1024:.0f} KB  (lon/lat fit error {err_px:.3f} px)")
    c.record_source("flowgrid.png", title="Flow directions and surfaces", source="Derived from the fused DEM with pysheds D8",
                    url=f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer",
                    notes="One byte per 2 m cell: flow direction (low 4 bits) and surface type (high bits).")


# ---------------------------------------------------------------- the pipeline

def load_vectors(folder, to_mga) -> dict:
    """Vector inputs in MGA, as lists of (geometry, properties)."""
    def load(name):
        fc = json.loads((folder / name).read_text())
        return [(shp_transform(to_mga, shape(f["geometry"])), f["properties"]) for f in fc["features"]]
    names = {"roads": "roads.geojson", "rail": "rail.geojson", "wim": "watercourses_wim.geojson",
             "topo": "watercourses_topo.geojson", "parcels": "parcels.geojson", "waterbodies": "waterbodies.geojson",
             "landuse": "landuse.geojson"}
    return {k: load(v) for k, v in names.items()}


def analyse(dem, valid, lidar, T, res, vec, A, grazing_prefixes, *, keep_mask, keep_point, keep_lonlat, log=print):
    """The site-finder on one elevation grid (SPEC §6). Returns candidate
    features, drainage-point features and the arrays the overlays need.

    keep_mask: cells that may hold candidates; keep_point(x, y) for drainage
    points (MGA); keep_lonlat(lon, lat) final check on candidates."""
    shp = dem.shape
    to_ll = Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform
    # --- surfaces -------------------------------------------------------
    roads = vec["roads"]
    sealed_geoms, gravel_geoms = [], []
    for g, pr in roads:
        if pr.get("surface_type") == "Unsealed":
            gravel_geoms.append(g.buffer(A["road_width_unsealed_m"] / 2, cap_style=2))
        else:
            extra = 1.5 if pr.get("class") == "Highway" else 0
            sealed_geoms.append(g.buffer((A["road_width_sealed_m"] + extra) / 2, cap_style=2))
    rail_geoms = [g.buffer(A["rail_corridor_m"] / 2, cap_style=2) for g, _ in vec["rail"]]
    sealed = rasterize(sealed_geoms, shp, T, all_touched=True).astype(bool)
    gravel = rasterize(gravel_geoms, shp, T, all_touched=True).astype(bool) & ~sealed
    rail = rasterize(rail_geoms, shp, T, all_touched=True).astype(bool) & ~sealed & ~gravel
    surface = sealed | gravel | rail
    dist_surface = distance_to(surface, res)

    # --- lines -----------------------------------------------------------
    wim = vec["wim"]
    raster_lines = lambda gs: rasterize(gs, shp, T, all_touched=True).astype(bool)
    wim_wc = raster_lines([g for g, pr in wim if pr["kind"] == "watercourse"])
    wim_df = raster_lines([g for g, pr in wim if pr["kind"] == "drainage_feature"])
    wim_un = raster_lines([g for g, pr in wim if pr["kind"] == "unmapped"])
    topo = raster_lines([g for g, _ in vec["topo"]])

    # --- 1. burn mapped lines through embankments ---------------------------
    burn = (topo | wim_wc | wim_df) & (dist_surface <= BURN_NEAR_SURFACE_M)
    dem_c = condition_dem(np.where(valid, dem, np.nanmax(dem[valid])), burn)
    log(f"  burned {int(burn.sum())} cells where mapped drainage meets roads/rail")

    # --- 2–3. flow and surface accumulation ---------------------------------
    cell_m2 = res * res
    fdir, acc, wacc = flow(dem_c, T, {"sealed": sealed, "gravel": gravel, "rail": rail})
    catch = acc * cell_m2
    log(f"  flow done; largest catchment in grid {catch.max() / 1e4:.0f} ha")

    # --- 4. drainage points + traces ----------------------------------------
    stream = catch >= A["drain_point_min_catchment_ha"] * 1e4
    dps = merge_points(drain_points(stream, surface, acc), acc, A["drain_point_merge_m"] / res)
    drain_feats, along = [], {}
    for i, (r, c_) in enumerate(dps):
        x, y = T * (c_ + 0.5, r + 0.5)
        if not keep_point(x, y):
            continue
        kind = "rail" if rail[r, c_] else ("gravel road" if gravel[r, c_] else "road")
        lon, lat = to_ll(x, y)
        drain_feats.append({"type": "Feature",
                            "properties": {"id": len(drain_feats), "kind": kind, "catchment_ha": round(catch[r, c_] / 1e4, 2)},
                            "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]}})
        for rr, cc, d in trace(fdir, r, c_, res):
            if d < along.get((rr, cc), (np.inf,))[0]:
                along[(rr, cc)] = (d, len(drain_feats) - 1)
    log(f"  drainage points: {len(drain_feats)}")

    # --- 5. exclusions and factors --------------------------------------------
    reserve_geoms = [g for g, pr in vec["parcels"] if pr.get("parcel_typ") in ("Road Type Parcel", "Watercourse")]
    lot_geoms, lot_ids = [], []
    for i, (g, pr) in enumerate(vec["parcels"]):
        if pr.get("parcel_typ") == "Lot Type Parcel":
            lot_geoms.append(g)
            lot_ids.append(i + 1)
    reserve = rasterize(reserve_geoms, shp, T).astype(bool)
    # road reserve for the pond-footprint setback: road-type parcels, road
    # surfaces, and the rail corridor (corridor parcels aren't identified in
    # the cadastre data, so the rail line is widened to a typical reserve)
    road_parcels = [g for g, pr in vec["parcels"] if pr.get("parcel_typ") == "Road Type Parcel"]
    rail_reserve = rasterize([g.buffer(A["rail_reserve_width_m"] / 2, cap_style=2) for g, _ in vec["rail"]],
                             shp, T, all_touched=True).astype(bool)
    road_reserve = rasterize(road_parcels, shp, T).astype(bool) | surface | rail_reserve
    dist_reserve = distance_to(road_reserve, res)
    parcel_r = rasterize(lot_geoms, shp, T, values=lot_ids, dtype="int32")

    wb_geoms = [g.buffer(FARM_DAM_RADIUS_M) if g.geom_type == "Point" else g for g, _ in vec["waterbodies"]]
    waterbody = rasterize(wb_geoms, shp, T, all_touched=True).astype(bool)

    lu = vec["landuse"]
    lu_r = rasterize([g for g, _ in lu], shp, T, values=list(range(1, len(lu) + 1)), dtype="int32")

    dist_wc = distance_to(wim_wc, res)
    dist_df = distance_to(wim_df, res)
    dist_un = distance_to(wim_un, res)
    g = ndimage.gaussian_filter(dem, SLOPE_SIGMA_M / res)
    gy, gx = np.gradient(g, res)
    slope = 100 * np.hypot(gx, gy)

    eligible = (valid & (catch >= A["candidate_min_catchment_ha"] * 1e4) & (catch <= A["candidate_max_catchment_ha"] * 1e4)
                & ~surface & ~reserve & ~waterbody & (dist_wc > ON_WATERCOURSE_M)
                & (dist_surface <= LIVE_MAX_ROAD_M) & (slope <= LIVE_MAX_SLOPE_PCT))
    eligible &= keep_mask
    picked = {tuple(x) for x in thin_by_block(eligible, acc, max(1, round(A["candidate_spacing_m"] / res)))}
    for (rr, cc), (d, _) in along.items():  # make sure sites below drain points are offered
        if eligible[rr, cc] and d >= TRACE_STEP_M * 0.8 and abs(d / TRACE_STEP_M - round(d / TRACE_STEP_M)) < 0.15:
            picked.add((rr, cc))

    feats = []
    for rr, cc in sorted(picked):
        x, y = T * (cc + 0.5, rr + 0.5)
        lon, lat = to_ll(x, y)
        if not keep_lonlat(lon, lat):
            continue  # e.g. the projected envelope is a little larger than the box
        li = int(lu_r[rr, cc]) - 1
        lup = lu[li][1] if li >= 0 else {}
        alum = lup.get("alum_code") or ""
        pid = int(parcel_r[rr, cc]) - 1
        d_drain = along.get((rr, cc))
        feats.append({"type": "Feature", "properties": {
            "catchment_m2": int(round(catch[rr, cc])),
            "sealed_m2": int(round(wacc["sealed"][rr, cc] * cell_m2)),
            "gravel_m2": int(round(wacc["gravel"][rr, cc] * cell_m2)),
            "rail_m2": int(round(wacc["rail"][rr, cc] * cell_m2)),
            "dist_road_m": int(round(float(dist_surface[rr, cc]))),
            "dist_reserve_m": int(round(float(dist_reserve[rr, cc]))),
            "dist_watercourse_m": None if np.isinf(dist_wc[rr, cc]) else int(round(float(dist_wc[rr, cc]))),
            "dist_drainage_feature_m": None if np.isinf(dist_df[rr, cc]) else int(round(float(dist_df[rr, cc]))),
            "dist_unassessed_m": None if np.isinf(dist_un[rr, cc]) else int(round(float(dist_un[rr, cc]))),
            "dist_drain_m": None if d_drain is None else int(round(d_drain[0])),
            "drain_point": None if d_drain is None else d_drain[1],
            "landuse": lup.get("tertiary"),
            "grazing": any(alum.startswith(p_) for p_ in grazing_prefixes),
            "slope_pct": round(float(slope[rr, cc]), 1),
            "parcel_id": pid if pid >= 0 else None,
            "dem": "lidar" if lidar[rr, cc] else "coarse",
            "elev_m": round(float(dem[rr, cc]), 1),
        }, "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]}})
    for i, f in enumerate(feats):
        f["properties"] = {"id": i, **f["properties"]}
    arrays = {"catch": catch, "fdir": fdir, "sealed": sealed, "gravel": gravel, "rail": rail}
    return feats, drain_feats, arrays



# ---------------------------------------------------------------- main

def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--dem", default=str(c.RAW_DIR / "dem_2m.tif"))
    p.add_argument("--mask", default=str(c.RAW_DIR / "lidar_mask_2m.tif"))
    args = p.parse_args()
    A = c.load_assumptions()
    bbox = c.resolve_bbox(args.bbox)

    with rasterio.open(args.dem) as src:
        dem = src.read(1).astype("float64")
        T, crs, res = src.transform, src.crs, src.res[0]
        valid = dem > (src.nodata or -9999) / 2
    with rasterio.open(args.mask) as m:
        lidar = m.read(1).astype(bool)
    shp = dem.shape
    to_mga = Transformer.from_crs(c.WEB_CRS, c.WORK_CRS, always_xy=True).transform
    to_ll = Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform
    print(f"  DEM {shp[1]}x{shp[0]} at {res:g} m")

    vec = load_vectors(c.DATA_DIR, to_mga)
    stats = json.loads((c.DATA_DIR / "stats.json").read_text())
    box_mga = shp_transform(to_mga, c.bbox_polygon(bbox))
    rows, cols = np.indices(shp)
    xs, ys = T * (cols + 0.5, rows + 0.5)
    inbox = (xs >= box_mga.bounds[0]) & (xs <= box_mga.bounds[2]) & (ys >= box_mga.bounds[1]) & (ys <= box_mga.bounds[3])
    del rows, cols, xs, ys
    feats, drain_feats, arr = analyse(
        dem, valid, lidar, T, res, vec, A, stats["grazing_alum_prefixes"], keep_mask=inbox,
        keep_point=lambda x, y: box_mga.contains(Point(x, y)),
        keep_lonlat=lambda lon, lat: bbox[0] <= lon <= bbox[2] and bbox[1] <= lat <= bbox[3])
    catch, fdir, sealed, gravel, rail = arr["catch"], arr["fdir"], arr["sealed"], arr["gravel"], arr["rail"]

    size = c.write_geojson(c.DATA_DIR / "candidates.geojson", feats)
    c.report("candidates.geojson", len(feats), size)
    size = c.write_geojson(c.DATA_DIR / "drain_points.geojson", drain_feats)
    c.report("drain_points.geojson", len(drain_feats), size)

    # --- overlay -----------------------------------------------------------------
    t = np.clip((np.log10(np.maximum(catch, 1)) - np.log10(FLOWACC_MIN_M2)) /
                (np.log10(FLOWACC_MAX_M2) - np.log10(FLOWACC_MIN_M2)), 0, 1)
    t[(catch < FLOWACC_MIN_M2) | ~valid] = 0
    rgba = np.zeros(shp + (4,), dtype="uint8")
    rgba[..., 0], rgba[..., 1], rgba[..., 2] = 0x4f, 0xd1, 0xe8
    alpha = np.where(t > 0, 70 + 185 * t ** 0.8, 0) * np.where(lidar, 1.0, FLOWACC_COARSE_ALPHA)
    rgba[..., 3] = alpha.astype("uint8")
    png, corners = warp_overlay(rgba, T, crs, 3.0)
    Image.fromarray(png, "RGBA").save(c.DATA_DIR / "flowacc.png", optimize=True)
    terrain = json.loads((c.DATA_DIR / "terrain.json").read_text())
    terrain["flowacc_corners"] = corners
    (c.DATA_DIR / "terrain.json").write_text(json.dumps(terrain, indent=2) + "\n")
    print(f"  flowacc.png  {(c.DATA_DIR / 'flowacc.png').stat().st_size / 1024:.0f} KB")

    src_note = "Derived from the fused DEM (DEM_TimeSeries LiDAR + SRTM fill) with pysheds D8 flow routing."
    url = f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer"
    c.record_source("candidates.geojson", title="Site-finder candidates", source=src_note, url=url, count=len(feats),
                    notes="Raw factors per site; the app filters and scores them live (SPEC §6).")
    c.record_source("drain_points.geojson", title="Road and rail drainage points (approximate)", source=src_note,
                    url=url, count=len(drain_feats),
                    notes="Where flow lines cross road or rail surfaces; approximate culverts, need on-ground checking.")
    c.record_source("flowacc.png", title="Flow accumulation", source=src_note, url=url,
                    notes="Log-scaled upstream catchment, from 0.3 ha; fainter where there is no LiDAR.")

    # --- flow grid for the browser ------------------------------------------------
    # One byte per 2 m cell: low 4 bits = flow direction (1–8, 0 = none), high
    # bits = surface (0 pasture, 1 sealed, 2 gravel, 3 rail). Lets the app trace
    # any pond's catchment upslope and its overflow downslope (SPEC §2, §7.1).
    export_flow_grid(fdir, sealed, gravel, rail, valid, T, shp)

    # Add reference scores (default settings) with the same JS the browser uses.
    if (c.PROJECT_DIR / "js" / "sitefinder.js").exists():
        subprocess.run(["node", "scripts/score_candidates.mjs"], cwd=c.PROJECT_DIR, check=True)


if __name__ == "__main__":
    main()
