"""Download the elevation model (DEM) for the area of interest.

Source: QLD Elevation, DEM_TimeSeries_AllUsers ImageServer. Its default
mosaic uses the best dataset at each spot: 1 m LiDAR where it exists
("Southern Downs 2010" covers most of Cunningham), otherwise the 30 m
SRTM-derived DEM. The service reprojects to GDA2020 / MGA zone 56
(EPSG:7856), and we request tiles on a grid snapped to the resolution, so
every pixel is exactly --res metres.

A second pass locks the mosaic to the LiDAR rasters only, to record exactly
where fine elevation exists. Elsewhere, contours and flow paths are coarse
and the app says so.

Fusing the two: the coarse data sits about 2 m above the LiDAR here
(different survey and vertical reference), which leaves a false step at
every LiDAR tile edge. That step would draw lines on the hillshade and make
false ridges for the flow analysis, so the coarse data is smoothed, shifted
by the locally measured offset to the LiDAR, and feathered in.

Writes (gitignored; regenerate any time):
  data-raw/dem_<res>m.tif         fused elevation, metres (LiDAR where present)
  data-raw/lidar_mask_<res>m.tif  1 = LiDAR, 0 = coarse (SRTM) fill
"""

from __future__ import annotations

import io
import json
import math

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.transform import from_origin
from scipy.ndimage import gaussian_filter

import common as c

DEM_SERVICE = f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer"
TILE_PX = 1000   # service maximum is 4096 x 2048; large tiles drift slightly
MARGIN_PX = 16   # overlap fetched around each tile, then cropped: the
                 # service resamples edge pixels badly, which leaves seams
FINE_RES_M = 2   # catalogue items at or below this resolution count as "fine"
COARSE_SIGMA_M = 24.0    # smoothing for the coarse fill (blocky once resampled)
OFFSET_SIGMA_M = 300.0   # how far the measured LiDAR offset is spread
OFFSET_LOCAL_SIGMA_M = 40.0  # local offset used close to LiDAR edges
BLEND_SIGMA_M = 30.0     # feather width at the LiDAR edge
NODATA = -9999.0


def projected_bounds(bbox, res: float):
    t = Transformer.from_crs(c.WEB_CRS, c.WORK_CRS, always_xy=True)
    min_lon, min_lat, max_lon, max_lat = bbox
    xs, ys = [], []
    for lon in np.linspace(min_lon, max_lon, 11):  # sample edges: lines curve in MGA
        for lat in (min_lat, max_lat):
            x, y = t.transform(lon, lat); xs.append(x); ys.append(y)
    for lat in np.linspace(min_lat, max_lat, 11):
        for lon in (min_lon, max_lon):
            x, y = t.transform(lon, lat); xs.append(x); ys.append(y)
    snap = lambda v, f: f(v / res) * res
    return snap(min(xs), math.floor), snap(min(ys), math.floor), snap(max(xs), math.ceil), snap(max(ys), math.ceil)


def catalogue(bbox, where: str) -> list[tuple[int, str, int]]:
    """Catalogue items intersecting the bbox: (objectid, name, year)."""
    r = c.get(f"{DEM_SERVICE}/query", {
        "geometry": ",".join(map(str, bbox)), "geometryType": "esriGeometryEnvelope", "inSR": 4326,
        "spatialRel": "esriSpatialRelIntersects", "where": where,
        "outFields": "objectid,name,year,res_value", "returnGeometry": "false", "f": "json",
    }).json()
    if "error" in r:
        raise RuntimeError(f"catalogue query failed: {r['error']}")
    return [(f["attributes"]["objectid"], f["attributes"]["name"], f["attributes"]["year"])
            for f in r.get("features", [])]


def fetch_tile(x0, y0, x1, y1, w, h, mosaic_rule: dict | None = None) -> np.ndarray:
    params = {
        "bbox": f"{x0},{y0},{x1},{y1}",
        "bboxSR": 7856,
        "imageSR": 7856,
        "size": f"{w},{h}",
        "format": "tiff",
        "pixelType": "F32",
        "noData": NODATA,
        "interpolation": "RSP_BilinearInterpolation",
        "f": "image",
    }
    if mosaic_rule:
        params["mosaicRule"] = json.dumps(mosaic_rule)
    r = c.get(f"{DEM_SERVICE}/exportImage", params, timeout=300)
    if not r.content.startswith((b"II*\x00", b"MM\x00*")):
        raise RuntimeError(f"DEM service did not return a TIFF: {r.content[:200]!r}")
    with rasterio.open(io.BytesIO(r.content)) as src:
        a = src.read(1)
    if a.shape != (h, w):
        raise RuntimeError(f"unexpected tile shape {a.shape}, wanted {(h, w)}")
    return a


def fetch_grid(x0, y1, width, height, res, mosaic_rule=None, label="") -> np.ndarray:
    out = np.full((height, width), NODATA, dtype="float32")
    m = MARGIN_PX
    for row in range(0, height, TILE_PX):
        for col in range(0, width, TILE_PX):
            w, h = min(TILE_PX, width - col), min(TILE_PX, height - row)
            tx0, ty1 = x0 + col * res, y1 - row * res
            print(f"  {label} tile row {row} col {col} ({w}x{h}) ...", flush=True)
            t = fetch_tile(tx0 - m * res, ty1 - (h + m) * res, tx0 + (w + m) * res, ty1 + m * res,
                           w + 2 * m, h + 2 * m, mosaic_rule)
            out[row:row + h, col:col + w] = t[m:m + h, m:m + w]
    return out


def fuse(fine: np.ndarray, mask: np.ndarray, coarse: np.ndarray, res: float) -> np.ndarray:
    """LiDAR where present; elsewhere smoothed coarse data shifted onto the LiDAR."""
    m = mask.astype("float32")
    coarse_s = gaussian_filter(coarse, COARSE_SIGMA_M / res)
    diff = np.where(mask == 1, fine - coarse_s, 0.0).astype("float32")
    # normalised convolution: average the nearby offset and spread it into the
    # gaps, at two scales: local (to match each edge closely) and wide (for
    # areas far from any LiDAR)
    global_offset = float(diff[mask == 1].mean()) if mask.any() else 0.0

    def spread(sigma_m):
        sig = sigma_m / res
        num, den = gaussian_filter(diff, sig, mode="nearest"), gaussian_filter(m, sig, mode="nearest")
        return np.where(den > 1e-3, num / np.maximum(den, 1e-3), global_offset), den

    wide, _ = spread(OFFSET_SIGMA_M)
    local, den_local = spread(OFFSET_LOCAL_SIGMA_M)
    k = np.clip(den_local / 0.15, 0, 1)
    offset = local * k + wide * (1 - k)
    filled = coarse_s + offset
    base = np.where(mask == 1, fine, filled)
    # feather: smooth weight from 0 at the edge to 1 inside the LiDAR
    g = gaussian_filter(m, BLEND_SIGMA_M / res)
    w = np.clip((g - 0.5) * 2.5, 0, 1)
    smooth_base = gaussian_filter(base, BLEND_SIGMA_M / (2 * res))
    print(f"  coarse→LiDAR offset: mean {global_offset:+.2f} m "
          f"(local range {np.percentile(offset, 2):+.2f} to {np.percentile(offset, 98):+.2f} m)")
    return (base * w + smooth_base * (1 - w)).astype("float32")


def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--res", type=float, default=2.0, help="pixel size in metres (default 2)")
    args = p.parse_args()
    bbox = c.resolve_bbox(args.bbox)
    res = args.res

    x0, y0, x1, y1 = projected_bounds(bbox, res)
    width, height = round((x1 - x0) / res), round((y1 - y0) / res)
    print(f"  DEM grid {width} x {height} px at {res:g} m  ({(x1 - x0) / 1000:.1f} x {(y1 - y0) / 1000:.1f} km)")

    dem = fetch_grid(x0, y1, width, height, res, label="dem")
    valid = dem > NODATA / 2
    print(f"  elevation {dem[valid].min():.1f} – {dem[valid].max():.1f} m, {(~valid).sum()} missing pixels")

    fine = catalogue(bbox, f"res_value <= {FINE_RES_M}")
    print(f"  fine-resolution datasets: {[(n, y) for _, n, y in fine] or 'none'}")
    if fine:
        rule = {"mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": [i for i, _, _ in fine]}
        lidar = fetch_grid(x0, y1, width, height, res, rule, label="lidar mask")
        mask = (lidar > NODATA / 2).astype("uint8")
    else:
        mask = np.zeros_like(dem, dtype="uint8")
    print(f"  LiDAR covers {100 * mask.mean():.0f}% of the grid")

    if 0 < mask.mean() < 1:
        coarse_ids = catalogue(bbox, f"res_value > {FINE_RES_M}")
        rule = {"mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": [i for i, _, _ in coarse_ids]}
        coarse = fetch_grid(x0, y1, width, height, res, rule, label="coarse")
        coarse = np.where(coarse > NODATA / 2, coarse, dem)
        dem = fuse(dem, mask, coarse, res)

    c.RAW_DIR.mkdir(exist_ok=True)
    profile = dict(driver="GTiff", width=width, height=height, count=1, crs=c.WORK_CRS,
                   transform=from_origin(x0, y1, res, res), compress="deflate", tiled=True)
    out = c.RAW_DIR / f"dem_{res:g}m.tif"
    with rasterio.open(out, "w", dtype="float32", nodata=NODATA, predictor=3, **profile) as dst:
        dst.write(dem, 1)
        dst.update_tags(fine_datasets=json.dumps([(n, y) for _, n, y in fine]))
    with rasterio.open(c.RAW_DIR / f"lidar_mask_{res:g}m.tif", "w", dtype="uint8", **profile) as dst:
        dst.write(mask, 1)
    print(f"  wrote {out.relative_to(c.PROJECT_DIR)} and lidar_mask_{res:g}m.tif")

    names = ", ".join(f"{n.replace('_', ' ')} ({y})" for _, n, y in fine) or "none"
    c.record_source(f"data-raw/dem_{res:g}m.tif", title="Elevation (DEM)",
                    source="QLD Elevation DEM_TimeSeries_AllUsers ImageServer",
                    url=DEM_SERVICE, bbox=bbox,
                    notes=f"Resampled by the service to {res:g} m in EPSG:7856. LiDAR: {names}, "
                          f"covering {100 * mask.mean():.0f}% of the area; the rest is the 30 m SRTM-derived DEM.")


if __name__ == "__main__":
    main()
