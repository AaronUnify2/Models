"""Flow directions for the whole council area, so ponds can be designed anywhere.

The Cunningham box has a 2 m flow grid (data/flowgrid.png). This script makes
the same thing for the whole Southern Downs at 10 m, in the 5 km tiles that
find_sites_region.py uses, and also ships the region's roads, rail and road
reserves for the pond rules:

  data/region/flowgrid/<tile>.png   one byte per 10 m cell: low 4 bits = D8
                                    direction (1–8 = N … NW, 0 = none), high
                                    bits = surface (0 pasture, 1 sealed,
                                    2 gravel, 3 rail), as in data/flowgrid.png
  data/region/flowgrid.json         tile index (MGA zone 56 origins)
  data/region/roads.geojson         roads (class, surface) for the reserve check
  data/region/rail.geojson          railways
  data/region/road_parcels.geojson  road-type parcels (no identifiers)

Each tile is computed with a 500 m margin and cropped to its 5 km core, so
flow paths near tile edges see the land beyond. Mapped drainage lines are cut
through road and rail embankments near the crossings, as in find_sites.py.

Needs data-raw/region/ from fetch_region.py. Takes about 15 minutes.
"""

from __future__ import annotations

import json
import multiprocessing as mp
import time
from concurrent.futures import ProcessPoolExecutor, as_completed

import numpy as np
from affine import Affine
from PIL import Image
from shapely.geometry import box, mapping, shape

import common as c
import fetch_dem as fd
from find_sites import BURN_NEAR_SURFACE_M, FLOW_CODES, condition_dem, distance_to, flow, rasterize
from find_sites_region import MARGIN_M, TILE_M, fill_nearest, load_region, tiles_for

RES_M = 10.0
OUT_DIR = c.DATA_DIR / "region" / "flowgrid"
_state: dict = {}


def _init():
    _state["lga"], _state["layers"], _ = load_region()
    _state["A"] = c.load_assumptions()


def elevation(x0, y0, x1, y1, w, h):
    dem = fd.fetch_tile(x0, y0, x1, y1, w, h)
    to_ll = __import__("pyproj").Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform
    lon0, lat0 = to_ll(x0, y0)
    lon1, lat1 = to_ll(x1, y1)
    bb = (min(lon0, lon1), min(lat0, lat1), max(lon0, lon1), max(lat0, lat1))
    fine = fd.catalogue(bb, f"res_value <= {fd.FINE_RES_M}")
    mask = np.zeros((h, w), dtype="uint8")
    if fine:
        rule = {"mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": [i for i, _, _ in fine]}
        mask = (fd.fetch_tile(x0, y0, x1, y1, w, h, rule) > fd.NODATA / 2).astype("uint8")
    valid = dem > fd.NODATA / 2
    if 0.002 < mask.mean() < 0.998 and valid.any():
        rule = {"mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": [i for i, _, _ in fd.catalogue(bb, f"res_value > {fd.FINE_RES_M}")]}
        coarse = fd.fetch_tile(x0, y0, x1, y1, w, h, rule)
        coarse = fill_nearest(np.where(coarse > fd.NODATA / 2, coarse, dem), (coarse > fd.NODATA / 2) | valid)
        fine_dem = fill_nearest(np.where(valid, dem, coarse), valid)
        dem = np.where(valid, fd.fuse(fine_dem, mask & valid, coarse, RES_M), fd.NODATA)
    return dem.astype("float64"), valid


def run_tile(tile):
    name, tx, ty = tile
    out = OUT_DIR / f"{name}.png"
    if out.exists():
        return name, True
    layers, A = _state["layers"], _state["A"]
    m = MARGIN_M
    x0, y0, x1, y1 = tx - m, ty - m, tx + TILE_M + m, ty + TILE_M + m
    n = int(round((x1 - x0) / RES_M))
    dem, valid = elevation(x0, y0, x1, y1, n, n)
    core = int(round(m / RES_M)), int(round((m + TILE_M) / RES_M))
    if valid.mean() < 0.02:
        Image.fromarray(np.zeros((core[1] - core[0],) * 2, np.uint8), "L").save(out, optimize=True)
        return name, False
    T = Affine(RES_M, 0, x0, 0, -RES_M, y1)
    ext = box(x0, y0, x1, y1)
    pick = lambda k: [layers[k][0][i] for i in layers[k][1].query(ext)]
    roads, rail = pick("roads"), pick("rail")
    sealed_g, gravel_g = [], []
    for g, pr in roads:
        if pr.get("surface_type") == "Unsealed":
            gravel_g.append(g.buffer(A["road_width_unsealed_m"] / 2, cap_style=2))
        else:
            sealed_g.append(g.buffer((A["road_width_sealed_m"] + (1.5 if pr.get("class") == "Highway" else 0)) / 2, cap_style=2))
    sealed = rasterize(sealed_g, dem.shape, T, all_touched=True).astype(bool)
    gravel = rasterize(gravel_g, dem.shape, T, all_touched=True).astype(bool) & ~sealed
    rl = rasterize([g.buffer(A["rail_corridor_m"] / 2, cap_style=2) for g, _ in rail], dem.shape, T, all_touched=True).astype(bool) & ~sealed & ~gravel
    surface = sealed | gravel | rl
    lines = [g for g, pr in pick("wim") if pr.get("kind") in ("watercourse", "drainage_feature")] + [g for g, _ in pick("topo")]
    burn = rasterize(lines, dem.shape, T, all_touched=True).astype(bool) & (distance_to(surface, RES_M) <= BURN_NEAR_SURFACE_M)
    filled = np.where(valid, dem, np.nanmax(dem[valid]))
    fdir, _, _ = flow(condition_dem(filled, burn), T)
    codes = np.zeros(dem.shape, np.uint8)
    for code, k in FLOW_CODES.items():
        codes[fdir == code] = k
    codes[~valid] = 0
    surf = np.zeros(dem.shape, np.uint8)
    surf[sealed] = 1
    surf[gravel] = 2
    surf[rl] = 3
    grid = (codes | (surf << 4))[core[0]:core[1], core[0]:core[1]]
    Image.fromarray(grid, "L").save(out, optimize=True)
    return name, False


def ship_vectors():
    """Roads, rail and road-type parcels for the whole council area (reserve check)."""
    aoi_hole = box(*json.loads((c.DATA_DIR / "aoi.json").read_text())["bbox"])

    def save(name, src, keep, where=lambda p: True, tol=0.00002):
        feats = []
        for f in json.loads((c.RAW_DIR / "region" / src).read_text())["features"]:
            p = f["properties"]
            if not where(p):
                continue
            g = shape(f["geometry"])
            if g.within(aoi_hole):
                continue  # the Cunningham box has its own, more detailed copy
            g = g.simplify(tol, preserve_topology=True)
            if not g.is_empty:
                feats.append({"type": "Feature", "properties": {k: p.get(k) for k in keep}, "geometry": mapping(g)})
        size = c.write_geojson(c.DATA_DIR / "region" / name, feats)
        c.record_source(f"region/{name}", title=f"{name.split('.')[0].replace('_', ' ').capitalize()}, whole council area",
                        source="QLD Roads and Tracks (10), Other Transport (155) and Land Parcel Property Framework (4)",
                        url=c.GIS, count=len(feats), notes="For the road-reserve check on ponds outside Cunningham. No parcel identifiers.")
        c.report(f"region/{name}", len(feats), size)

    save("roads.geojson", "roads.geojson", ["class", "surface_type"])
    save("rail.geojson", "rail.geojson", ["operational_status"])
    save("road_parcels.geojson", "reserves.geojson", ["parcel_typ"], where=lambda p: p.get("parcel_typ") == "Road Type Parcel")


def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--workers", type=int, default=3)
    p.add_argument("--only", default="")
    args = p.parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    ship_vectors()
    lga, _, _ = load_region()
    tiles = tiles_for(lga)
    if args.only:
        tiles = [t for t in tiles if t[0] in set(args.only.split(","))]
    t0, done = time.time(), 0
    with ProcessPoolExecutor(max_workers=args.workers, initializer=_init, mp_context=mp.get_context("spawn")) as ex:
        futs = {ex.submit(run_tile, t): t for t in tiles}
        for fu in as_completed(futs):
            try:
                fu.result()
            except Exception as e:
                print(f"  tile {futs[fu][0]} failed: {e}", flush=True)
                continue
            done += 1
            if done % 20 == 0 or done == len(tiles):
                print(f"  {done}/{len(tiles)} tiles, {(time.time() - t0) / 60:.0f} min", flush=True)
    names = sorted(t[0] for t in tiles_for(lga) if (OUT_DIR / f"{t[0]}.png").exists())
    index = {"res_m": RES_M, "tile_m": TILE_M, "cells": int(TILE_M / RES_M), "crs": c.WORK_CRS,
             "dir_order": ["N", "NE", "E", "SE", "S", "SW", "W", "NW"], "surface_codes": ["pasture", "sealed", "gravel", "rail"],
             "tiles": {n: [float(n.split("_")[0]) * 1000, float(n.split("_")[1]) * 1000] for n in names}}
    (c.DATA_DIR / "region" / "flowgrid.json").write_text(json.dumps(index, separators=(",", ":")))
    total = sum((OUT_DIR / f"{n}.png").stat().st_size for n in names)
    c.record_source("region/flowgrid.json", title="Flow directions, whole council area (10 m tiles)",
                    source="QLD DEM resampled to 10 m, pysheds D8, in 5 km tiles with 500 m margins",
                    url=f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer", count=len(names),
                    notes=f"{len(names)} tiles in data/region/flowgrid/, {total / 1e6:.1f} MB; loaded only around ponds outside Cunningham.")
    print(f"  {len(names)} tiles, {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
