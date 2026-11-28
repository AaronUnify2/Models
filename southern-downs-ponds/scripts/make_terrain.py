"""Make the hillshade overlay and contour lines from the DEM.

Reads  data-raw/dem_2m.tif and lidar_mask_2m.tif (from fetch_dem.py, EPSG:7856)
Writes data/dem_hillshade.png   shading as grey + alpha (dark = shadow,
                                 light = sunlit), so it blends over imagery
       data/terrain.json        hillshade corner coordinates + elevation range
       data/contours_5m.geojson always loaded
       data/contours_1m.geojson loaded on demand (zoomed in), LiDAR areas only
       data/elevation_coarse.geojson  where there is no LiDAR (30 m SRTM fill)

The DEM arrives already fused by fetch_dem.py (coarse fill smoothed and
shifted onto the LiDAR), so no seams show at LiDAR tile edges.

The hillshade is warped to Web Mercator before it is saved: MapLibre
stretches an image linearly between its corners in Web Mercator, and MGA
zone 56 is rotated about 0.6° from that here, which would shift the edges
by tens of metres if we skipped the warp.
"""

from __future__ import annotations

import json

import contourpy
import numpy as np
import rasterio
from PIL import Image
from pyproj import Transformer
from rasterio.warp import Resampling, calculate_default_transform, reproject
from scipy.ndimage import gaussian_filter
from rasterio import features as rio_features
from shapely.geometry import LineString, MultiLineString, mapping, shape
from shapely.ops import unary_union
from shapely.ops import transform as shp_transform

import common as c

# Hillshade -----------------------------------------------------------------
# Several light directions, weighted, give a soft look that doesn't hide
# slopes facing away from one sun (a common "multidirectional" approach).
LIGHTS = [(315, 0.45), (270, 0.2), (0, 0.2), (225, 0.15)]  # (azimuth°, weight)
ALTITUDE = 45.0
Z_FACTOR = 2.0       # exaggerate gentle downs country so it reads at all
HILLSHADE_RES = 3.0  # m per pixel of the saved PNG (balance detail vs file size)
LIDAR_EDGE_M = 20.0    # 1 m contours stop this far inside the LiDAR edge

# Contours -------------------------------------------------------------------
CONTOUR_SETS = {
    # name: (interval m, index every n m, smoothing sigma px, simplify tol m, min length m)
    # name: (..., LiDAR areas only?)
    "contours_5m.geojson": (5.0, 25.0, 3.0, 1.0, 40.0, False),
    "contours_1m.geojson": (1.0, 5.0, 2.0, 0.6, 30.0, True),
}


def hillshade(dem: np.ndarray, res: float) -> np.ndarray:
    z = gaussian_filter(dem, 1.0) * Z_FACTOR
    dzdy, dzdx = np.gradient(z, res)
    dzdy = -dzdy  # rows run north→south
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(dzdy, -dzdx)
    alt = np.radians(ALTITUDE)
    out = np.zeros_like(dem, dtype="float32")
    for az_deg, w in LIGHTS:
        az = np.radians(360.0 - az_deg + 90.0)
        out += w * (np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect))
    return np.clip(out, 0, 1)


def shade_to_la(shade: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """Encode shading relative to flat ground as grey+alpha.

    Flat ground → fully transparent. Shadow → black with alpha. Sunlit → white
    with (weaker) alpha. This lets the imagery show through where nothing is
    happening, and MapLibre needs no blend modes.
    """
    flat = np.sin(np.radians(ALTITUDE))
    v = shade - flat
    lum = np.where(v < 0, 0, 255).astype("uint8")
    alpha = np.where(v < 0, np.clip(-v * 2.4, 0, 1) * 235, np.clip(v * 2.0, 0, 1) * 150)
    alpha = np.where(valid, alpha, 0).astype("uint8")
    return np.dstack([lum, alpha])


def load_dem(src):
    """The fused DEM from fetch_dem.py (LiDAR + offset-corrected coarse fill)."""
    dem = src.read(1).astype("float32")
    valid = dem > src.nodata / 2 if src.nodata is not None else np.ones_like(dem, bool)
    return np.where(valid, dem, np.nanmean(dem[valid])), valid


def make_hillshade(src, dem: np.ndarray, valid: np.ndarray) -> dict:
    shade = hillshade(dem, src.res[0])

    dst_crs = "EPSG:3857"
    # Web Mercator metres are stretched by 1/cos(lat) here; keep ground res ≈ HILLSHADE_RES
    lat = Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform(
        (src.bounds.left + src.bounds.right) / 2, (src.bounds.top + src.bounds.bottom) / 2)[1]
    merc_res = HILLSHADE_RES / np.cos(np.radians(lat))
    transform, w, h = calculate_default_transform(src.crs, dst_crs, src.width, src.height,
                                                  *src.bounds, resolution=merc_res)
    out = np.zeros((h, w), dtype="float32")
    ok = np.zeros((h, w), dtype="uint8")
    reproject(shade, out, src_transform=src.transform, src_crs=src.crs, dst_transform=transform,
              dst_crs=dst_crs, resampling=Resampling.bilinear)
    reproject(valid.astype("uint8"), ok, src_transform=src.transform, src_crs=src.crs,
              dst_transform=transform, dst_crs=dst_crs, resampling=Resampling.nearest, dst_nodata=0)

    Image.fromarray(shade_to_la(out, ok.astype(bool)), mode="LA").save(
        c.DATA_DIR / "dem_hillshade.png", optimize=True)

    to_ll = Transformer.from_crs(dst_crs, c.WEB_CRS, always_xy=True).transform
    left, top = transform.c, transform.f
    right, bottom = left + w * transform.a, top + h * transform.e
    corners = [to_ll(left, top), to_ll(right, top), to_ll(right, bottom), to_ll(left, bottom)]
    size = (c.DATA_DIR / "dem_hillshade.png").stat().st_size
    print(f"  dem_hillshade.png            {w}x{h} px  {size / 1024:>8.1f} KB")
    return {"hillshade_corners": [[round(x, 6), round(y, 6)] for x, y in corners],
            "elev_min": round(float(dem[valid].min()), 1), "elev_max": round(float(dem[valid].max()), 1)}


def make_contours(src, dem, valid, mask, clip, name, interval, index_every, sigma, tol, min_len,
                  lidar_only) -> None:
    smooth = gaussian_filter(dem.astype("float64"), sigma)
    keep = valid & (mask == 1) if lidar_only else valid
    if lidar_only:  # pull back from the LiDAR edge, where the blend lives
        from scipy.ndimage import binary_erosion
        keep = binary_erosion(keep, iterations=int(LIDAR_EDGE_M / src.res[0]))
    smooth[~keep] = np.nan
    gen = contourpy.contour_generator(z=smooth, line_type=contourpy.LineType.Separate)
    T = src.transform
    to_ll = Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform

    lo = np.ceil(np.nanmin(smooth) / interval) * interval
    hi = np.nanmax(smooth)
    features, verts = [], 0
    for level in np.arange(lo, hi + 1e-9, interval):
        lines = []
        for seg in gen.lines(level):
            if len(seg) < 2:
                continue
            # pixel (col,row) centres → MGA metres
            xs = T.c + (seg[:, 0] + 0.5) * T.a
            ys = T.f + (seg[:, 1] + 0.5) * T.e
            ln = LineString(np.column_stack([xs, ys]))
            if ln.length < min_len:
                continue
            ln = ln.simplify(tol, preserve_topology=False)
            if len(ln.coords) >= 2:
                lines.append(ln)
        if not lines:
            continue
        geom = shp_transform(to_ll, MultiLineString(lines))
        elev = int(round(level))
        clipped = c.clip_features([{"type": "Feature", "properties": {}, "geometry": mapping(geom)}], clip,
                                  keep=[], extra={"elev": elev, "index": elev % int(index_every) == 0})
        for f in clipped:
            verts += sum(1 for _ in _iter_coords(f["geometry"]["coordinates"]))
        features += clipped
    size = c.write_geojson(c.DATA_DIR / name, features)
    print(f"  {name:<28} {len(features):>6} levels  {verts:>8} vertices  {size / 1024:>8.1f} KB")
    c.record_source(name, title=f"Contours ({interval:g} m)", source="Derived from QLD Elevation DEM_TimeSeries (LiDAR + SRTM fill)",
                    url=f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer",
                    notes=f"Smoothed (σ = {sigma * src.res[0]:g} m) and simplified ({tol:g} m) for display; "
                          f"index contour every {index_every:g} m."
                          + (" Drawn only where LiDAR exists." if lidar_only else
                             " Approximate where there is no LiDAR (see elevation_coarse.geojson)."))


def _iter_coords(obj):
    if obj and isinstance(obj[0], (int, float)):
        yield obj
    else:
        for o in obj:
            yield from _iter_coords(o)


def make_coarse_outline(src, mask: np.ndarray, clip) -> None:
    """Polygons where there's no LiDAR, simplified, in WGS84."""
    step = 5  # vectorise at 10 m: plenty for an outline
    small = mask[::step, ::step]
    T = src.transform * src.transform.scale(step, step)
    polys = [shape(g) for g, v in rio_features.shapes(small, mask=small == 0, transform=T) if v == 0]
    feats = []
    if polys:
        to_ll = Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform
        geom = unary_union(polys).buffer(0).simplify(10)
        geom = shp_transform(to_ll, geom)
        gj = mapping(geom)
        feats = c.clip_features([{"type": "Feature", "properties": {}, "geometry": gj}],
                                clip, keep=[],
                                extra={"note": "No LiDAR here: elevation is the 30 m SRTM-derived DEM"})
    size = c.write_geojson(c.DATA_DIR / "elevation_coarse.geojson", feats)
    c.report("elevation_coarse.geojson", len(feats), size)
    c.record_source("elevation_coarse.geojson", title="Coarse elevation (no LiDAR)",
                    source="Derived from the QLD DEM_TimeSeries catalogue (LiDAR coverage)",
                    url=f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer",
                    notes=f"LiDAR covers {100 * mask.mean():.0f}% of the area box.")


def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--dem", default=str(c.RAW_DIR / "dem_2m.tif"))
    p.add_argument("--mask", default=str(c.RAW_DIR / "lidar_mask_2m.tif"))
    args = p.parse_args()
    clip = c.bbox_polygon(c.resolve_bbox(args.bbox))
    with rasterio.open(args.mask) as m:
        mask = m.read(1)
    with rasterio.open(args.dem) as src:
        dem, valid = load_dem(src)
        info = make_hillshade(src, dem, valid)
        info["lidar_fraction"] = round(float(mask.mean()), 3)
        for name, params in CONTOUR_SETS.items():
            make_contours(src, dem, valid, mask, clip, name, *params)
        make_coarse_outline(src, mask, clip)
    terrain = c.DATA_DIR / "terrain.json"
    old = json.loads(terrain.read_text()) if terrain.exists() else {}
    old.update(info)
    terrain.write_text(json.dumps(old, indent=2) + "\n")
    c.record_source("dem_hillshade.png", title="Hillshade", source="Derived from QLD Elevation DEM_TimeSeries (LiDAR + SRTM fill)",
                    url=f"{c.IMG}/Elevation/DEM_TimeSeries_AllUsers/ImageServer",
                    notes=f"Multi-directional, vertical exaggeration {Z_FACTOR:g}×, {HILLSHADE_RES:g} m pixels.")


if __name__ == "__main__":
    main()
