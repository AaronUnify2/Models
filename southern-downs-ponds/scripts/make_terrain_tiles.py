"""Make terrain-RGB tiles for the optional 3D terrain view.

MapLibre drapes the map over a surface given as PNG tiles whose pixel
colours encode height (the "mapbox" terrain-RGB encoding:
height = -10000 + (R*65536 + G*256 + B) * 0.1 m). We build them from the
same fused DEM as everything else, so the 3D view shows the LiDAR detail
rather than a coarse global dataset.

Reads  data-raw/dem_2m.tif
Writes data/terrain-rgb/{z}/{x}/{y}.png   and adds terrain_tiles to data/terrain.json
"""

from __future__ import annotations

import json
import math
import shutil

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject
from scipy.ndimage import distance_transform_edt

import common as c

TILE = 256
MIN_ZOOM, MAX_ZOOM = 11, 15  # MapLibre over-zooms beyond 15 smoothly
QUANT_M = 0.2  # round heights so PNGs compress well; finer than the 1.5x view can show
ORIGIN = 20037508.342789244


def tile_range(bbox, z):
    def xy(lon, lat):
        n = 2 ** z
        x = (lon + 180) / 360 * n
        y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
        return x, y
    x0, y0 = xy(bbox[0], bbox[3])
    x1, y1 = xy(bbox[2], bbox[1])
    return range(int(x0), int(x1) + 1), range(int(y0), int(y1) + 1)


def tile_bounds(x, y, z):
    size = 2 * ORIGIN / 2 ** z
    minx = -ORIGIN + x * size
    maxy = ORIGIN - y * size
    return minx, maxy - size, minx + size, maxy


def encode(h: np.ndarray) -> np.ndarray:
    v = np.round((np.round(h / QUANT_M) * QUANT_M + 10000) / 0.1).astype(np.int64)
    rgb = np.stack([(v >> 16) & 255, (v >> 8) & 255, v & 255], axis=-1).astype(np.uint8)
    return rgb


def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--dem", default=str(c.RAW_DIR / "dem_2m.tif"))
    args = p.parse_args()
    bbox = c.resolve_bbox(args.bbox)
    out_dir = c.DATA_DIR / "terrain-rgb"
    if out_dir.exists():
        shutil.rmtree(out_dir)

    total, count = 0, 0
    with rasterio.open(args.dem) as src:
        dem = src.read(1)
        for z in range(MIN_ZOOM, MAX_ZOOM + 1):
            xs, ys = tile_range(bbox, z)
            for x in xs:
                for y in ys:
                    dst = np.full((TILE, TILE), np.nan, dtype="float32")
                    reproject(dem, dst, src_transform=src.transform, src_crs=src.crs, src_nodata=src.nodata,
                              dst_transform=from_bounds(*tile_bounds(x, y, z), TILE, TILE), dst_crs="EPSG:3857",
                              dst_nodata=np.nan, resampling=Resampling.bilinear if z >= 14 else Resampling.average)
                    missing = np.isnan(dst)
                    if missing.all():
                        continue
                    if missing.any():  # extend edge heights outwards: no cliffs at the data edge
                        idx = distance_transform_edt(missing, return_distances=False, return_indices=True)
                        dst = dst[tuple(idx)]
                    path = out_dir / str(z) / str(x) / f"{y}.png"
                    path.parent.mkdir(parents=True, exist_ok=True)
                    Image.fromarray(encode(dst), "RGB").save(path, optimize=True)
                    total += path.stat().st_size
                    count += 1
            print(f"  z{z}: {len(xs) * len(ys)} tiles in range")

    print(f"  terrain-rgb: {count} tiles, {total / 1024 / 1024:.1f} MB")
    terrain = c.DATA_DIR / "terrain.json"
    info = json.loads(terrain.read_text())
    info["terrain_tiles"] = {"path": "data/terrain-rgb/{z}/{x}/{y}.png", "encoding": "mapbox",
                             "minzoom": MIN_ZOOM, "maxzoom": MAX_ZOOM, "tileSize": TILE,
                             "bounds": [round(v, 6) for v in bbox]}
    terrain.write_text(json.dumps(info, indent=2) + "\n")
    c.record_source("terrain-rgb/", title="3D terrain tiles", source="Derived from QLD Elevation DEM_TimeSeries (LiDAR + SRTM fill)",
                    url=f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer",
                    notes=f"Terrain-RGB (mapbox encoding), zoom {MIN_ZOOM}–{MAX_ZOOM}, heights rounded to {QUANT_M} m.")


if __name__ == "__main__":
    main()
