"""Region-wide site-finder (SPEC §10, "Region-wide site-finder").

Runs the Stage 2 site-finder (find_sites.analyse) across the whole Southern
Downs council area, in 5 km tiles at 5 m, so Stage 5 knows how many pond
sites there realistically are and where. Only the pond sites are shipped.

  1. Tiles: a 5 km grid in MGA over the council area, each fetched with a
     500 m margin so catchments that cross a tile edge are traced. Sites are
     kept only from the tile's core, so none is counted twice.
  2. Elevation: the QLD DEM service resampled to 5 m. Where LiDAR covers part
     of a tile, the coarse 30 m data is fused onto it as in fetch_dem.py.
     Sites without LiDAR are flagged "coarse": 30 m data can't see road
     drains well, so they are approximate.
  3. Each tile's raw candidates are cached in data-raw/region/tiles/, so the
     run can be stopped and resumed.
  4. scripts/score_region.mjs then applies the default filters and scores with
     the same code as the browser, removes near-duplicates across the whole
     region and writes data/region/sites.json.

Needs data-raw/region/ from fetch_region.py. Takes about an hour.
"""

from __future__ import annotations

import json
import math
import multiprocessing as mp
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed

import numpy as np
from affine import Affine
from pyproj import Transformer
from shapely.geometry import Point, box, shape
from shapely.ops import transform as shp_transform
from shapely.strtree import STRtree

import common as c
import fetch_dem as fd
from find_sites import analyse, rasterize

RES_M = 5.0
TILE_M = 5000.0
MARGIN_M = 500.0
RAW_REGION = c.RAW_DIR / "region"
TILE_DIR = RAW_REGION / "tiles"
WORKERS = 3

_state: dict = {}


def load_region():
    to_mga = Transformer.from_crs(c.WEB_CRS, c.WORK_CRS, always_xy=True).transform
    lga = json.loads((c.DATA_DIR / "region" / "lga.geojson").read_text())["features"][0]
    # the simplified display boundary (≈ 50 m) is close enough for choosing sites
    lga_mga = shp_transform(to_mga, shape(lga["geometry"])).buffer(0)

    def load(name):
        fc = json.loads((RAW_REGION / name).read_text())
        items = [(shp_transform(to_mga, shape(f["geometry"])), f["properties"]) for f in fc["features"]]
        items = [(g, p) for g, p in items if not g.is_empty]
        return items, STRtree([g for g, _ in items])

    names = {"roads": "roads.geojson", "rail": "rail.geojson", "wim": "watercourses_wim.geojson",
             "topo": "watercourses_topo.geojson", "parcels": "reserves.geojson", "waterbodies": "waterbodies.geojson",
             "landuse": "landuse.geojson"}
    layers = {k: load(v) for k, v in names.items()}
    stats = json.loads((c.DATA_DIR / "stats.json").read_text())
    return lga_mga, layers, stats["grazing_alum_prefixes"]


def tiles_for(lga_mga):
    x0, y0, x1, y1 = lga_mga.bounds
    x0, y0 = math.floor(x0 / TILE_M) * TILE_M, math.floor(y0 / TILE_M) * TILE_M
    out = []
    for i, x in enumerate(np.arange(x0, x1, TILE_M)):
        for j, y in enumerate(np.arange(y0, y1, TILE_M)):
            core = box(x, y, x + TILE_M, y + TILE_M)
            if core.intersects(lga_mga):
                out.append((f"{int(x / 1000)}_{int(y / 1000)}", float(x), float(y)))
    return out


def _init():
    _state["lga"], _state["layers"], _state["grazing"] = load_region()
    _state["A"] = c.load_assumptions()


def fill_nearest(a: np.ndarray, ok: np.ndarray) -> np.ndarray:
    """Replace cells where ok is False with the nearest ok cell's value."""
    if ok.all() or not ok.any():
        return a
    from scipy import ndimage
    idx = ndimage.distance_transform_edt(~ok, return_distances=False, return_indices=True)
    return a[tuple(idx)]


def fetch_elevation(x0, y0, x1, y1, w, h):
    """5 m elevation and LiDAR mask for one tile (with margin), fused as in fetch_dem."""
    dem = fd.fetch_tile(x0, y0, x1, y1, w, h)
    to_ll = Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform
    lon0, lat0 = to_ll(x0, y0)
    lon1, lat1 = to_ll(x1, y1)
    bb = (min(lon0, lon1), min(lat0, lat1), max(lon0, lon1), max(lat0, lat1))
    fine = fd.catalogue(bb, f"res_value <= {fd.FINE_RES_M}")
    if fine:
        rule = {"mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": [i for i, _, _ in fine]}
        mask = (fd.fetch_tile(x0, y0, x1, y1, w, h, rule) > fd.NODATA / 2).astype("uint8")
    else:
        mask = np.zeros((h, w), dtype="uint8")
    if 0.002 < mask.mean() < 0.998:
        coarse_ids = fd.catalogue(bb, f"res_value > {fd.FINE_RES_M}")
        rule = {"mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": [i for i, _, _ in coarse_ids]}
        coarse = fd.fetch_tile(x0, y0, x1, y1, w, h, rule)
        coarse = np.where(coarse > fd.NODATA / 2, coarse, dem)
        valid = dem > fd.NODATA / 2
        if valid.any():
            # tiles reaching into NSW have no QLD elevation there: fill those gaps
            # from the nearest real value first, or the smoothing in fuse() drags
            # the no-data value (-9999) into the cells along the border
            coarse = fill_nearest(coarse, coarse > fd.NODATA / 2)
            fine = fill_nearest(np.where(valid, dem, coarse), valid)
            mask = mask & valid
            dem = np.where(valid, fd.fuse(fine, mask, coarse, RES_M), fd.NODATA)
    return dem.astype("float64"), mask.astype(bool)


def run_tile(tile):
    name, tx, ty = tile
    out_path = TILE_DIR / f"{name}.json"
    if out_path.exists():
        return name, json.loads(out_path.read_text())["summary"], True
    lga, layers, A = _state["lga"], _state["layers"], _state["A"]
    m = MARGIN_M
    x0, y0, x1, y1 = tx - m, ty - m, tx + TILE_M + m, ty + TILE_M + m
    w = h = int(round((x1 - x0) / RES_M))
    dem, lidar = fetch_elevation(x0, y0, x1, y1, w, h)
    valid = dem > fd.NODATA / 2
    summary = {"lidar_pct": round(100 * float(lidar.mean()), 1), "candidates": 0, "drain_points": 0}
    if valid.mean() < 0.05:
        out_path.write_text(json.dumps({"summary": summary, "candidates": []}))
        return name, summary, False
    T = Affine(RES_M, 0, x0, 0, -RES_M, y1)
    ext = box(x0, y0, x1, y1)
    vec = {}
    for k, (items, tree) in layers.items():
        vec[k] = [items[i] for i in tree.query(ext)]
    core = box(tx, ty, tx + TILE_M, ty + TILE_M).intersection(lga)
    keep = rasterize([core], dem.shape, T).astype(bool) if not core.is_empty else np.zeros(dem.shape, bool)
    feats, drains, _ = analyse(
        dem, valid, lidar, T, RES_M, vec, A, _state["grazing"], keep_mask=keep,
        keep_point=lambda x, y: core.contains(Point(x, y)), keep_lonlat=lambda lon, lat: True,
        log=lambda *a: None)
    rows = []
    for f in feats:
        p = f["properties"]
        for k in ("id", "parcel_id", "landuse", "drain_point", "elev_m"):
            p.pop(k, None)
        rows.append({**p, "lon": f["geometry"]["coordinates"][0], "lat": f["geometry"]["coordinates"][1]})
    summary.update(candidates=len(rows), drain_points=len(drains))
    out_path.write_text(json.dumps({"summary": summary, "candidates": rows}, separators=(",", ":")))
    return name, summary, False


def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--limit", type=int, default=0, help="only the first N tiles (testing)")
    p.add_argument("--only", default="", help="comma-separated tile names")
    p.add_argument("--workers", type=int, default=WORKERS)
    args = p.parse_args()
    TILE_DIR.mkdir(parents=True, exist_ok=True)
    lga, _, _ = load_region()
    tiles = tiles_for(lga)
    if args.only:
        wanted = set(args.only.split(","))
        tiles = [t for t in tiles if t[0] in wanted]
    if args.limit:
        tiles = tiles[:args.limit]
    print(f"  {len(tiles)} tiles of {TILE_M / 1000:g} km at {RES_M:g} m", flush=True)
    t0, done, n_cand = time.time(), 0, 0
    with ProcessPoolExecutor(max_workers=args.workers, initializer=_init, mp_context=mp.get_context("spawn")) as ex:
        futs = {ex.submit(run_tile, t): t for t in tiles}
        for fu in as_completed(futs):
            try:
                name, s, cached = fu.result()
            except Exception as e:  # keep going; a rerun retries missing tiles
                print(f"  tile {futs[fu][0]} failed: {e}", flush=True)
                continue
            done += 1
            n_cand += s["candidates"]
            if done % 10 == 0 or done == len(tiles):
                el = time.time() - t0
                print(f"  {done}/{len(tiles)} tiles, {n_cand:,} raw candidates, {el / 60:.0f} min", flush=True)
    missing = [t[0] for t in tiles if not (TILE_DIR / f"{t[0]}.json").exists()]
    if missing:
        sys.exit(f"  {len(missing)} tiles missing; run again to retry: {','.join(missing[:20])}")
    if not args.limit and not args.only:
        subprocess.run(["node", "scripts/score_region.mjs"], cwd=c.PROJECT_DIR, check=True)
        record()


def record() -> None:
    summary = json.loads((c.DATA_DIR / "region" / "sites.json").read_text())["summary"]
    c.record_source("region/sites.json", title="Region-wide pond sites (5 m site-finder)",
                    source="Site-finder (find_sites.py) on the QLD DEM resampled to 5 m, in 5 km tiles",
                    url=f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer", count=summary["sites"],
                    notes=f"Default site-finder settings; {summary['coarse_sites']} of {summary['sites']} sites have no "
                          "LiDAR (30 m elevation) and are approximate.")


if __name__ == "__main__":
    main()
