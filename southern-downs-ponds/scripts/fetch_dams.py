"""Downstream water check for Stage 5: dam catchments and their inflows.

SPEC Stage 5 asks how much of the water heading for Leslie, Storm King and
Connolly dams the ponds would catch. This script:

  1. Fetches 10 m elevation around each dam and gauge and routes flow (pysheds D8),
     widening the window until the catchment fits.
  2. Traces each dam's catchment from its outlet (the cell with the largest
     upstream area inside the reservoir) and each stream gauge's catchment.
  3. Reads yearly flows for the gauges above the dams from the QLD
     water-monitoring service and turns them into a runoff depth (mm/yr),
     which is scaled to each dam's catchment. Connolly Dam has no usable
     gauge, so it borrows the average depth of the other two (flagged).

The BoM water storage site (bom.gov.au) is blocked from this environment,
so the QLD service is used instead. Gauge records are old or short; the
figures are a guide to the order of magnitude, shown as a range.

Writes data/region/dams.geojson (catchment outlines + inflow estimates).
"""

from __future__ import annotations

import json
import math
import urllib.parse

import numpy as np
from affine import Affine
from pyproj import Transformer
from rasterio import features as rio_features
from shapely.geometry import Point, mapping, shape
from shapely.ops import transform as shp_transform
from shapely.ops import unary_union

import common as c
import fetch_dem as fd
from find_sites import DIRMAP, flow

RES_M = 10.0
START_HALF_M = 9000.0   # first window: 18 km across
MAX_HALF_M = 40000.0
OUTLINE_RES_M = 30.0     # dam catchment outlines
WMIP = "https://water-monitoring.information.qld.gov.au/cgi/webservice.pl"
ML_PER_CUMEC_YEAR = 31536.0  # 1 m³/s for a year = 31.536 GL

# Dams named in the SPEC (reservoir names in the topographic water bodies layer)
DAMS = {
    # published_km2: catchment areas as published for each dam (Wikipedia, citing the owners)
    "leslie": {"name": "Leslie Dam", "reservoir": "Lake Leslie", "gauge": "422356A", "published_km2": 603},
    "storm_king": {"name": "Storm King Dam", "reservoir": "Storm King Dam", "gauge": "416304A", "published_km2": 93},
    "connolly": {"name": "Connolly Dam", "reservoir": "Connolly Dam", "gauge": None, "published_km2": 134},
}
# Gauges above the dams: (name, period to read)
GAUGES = {
    "422356A": ("Sandy Creek at Granite Hills", "19940201", "20000201"),
    "416304A": ("Quart Pot Creek at Upper Eukey", "19380801", "19620701"),
}


def wmip(obj):
    url = WMIP + "?" + urllib.parse.quote(json.dumps(obj, separators=(",", ":")))
    r = c.get(url, timeout=180)
    d = r.json()
    if d.get("error_num"):
        raise RuntimeError(f"water-monitoring error: {d.get('error_msg')}")
    return d["return"]


def gauge_site(station):
    rows = wmip({"function": "get_db_info", "version": "3", "params": {
        "table_name": "site", "return_type": "hash", "filter_values": {"station": station},
        "field_list": ["station", "stname", "latitude", "longitude"]}})["rows"]
    r = rows[station]
    return float(r["longitude"]), float(r["latitude"])


def gauge_yearly_ML(station, start, end):
    ret = wmip({"function": "get_ts_traces", "version": "2", "params": {
        "site_list": station, "datasource": "A", "varfrom": "100", "varto": "140",
        "start_time": start + "000000", "end_time": end + "000000",
        "interval": "year", "multiplier": "1", "data_type": "mean"}})
    trace = ret["traces"][0]["trace"]
    return [float(x["v"]) * ML_PER_CUMEC_YEAR for x in trace if x.get("v") not in ("", None) and x.get("q") != "255"]


STEP = {64: (-1, 0), 128: (-1, 1), 1: (0, 1), 2: (1, 1), 4: (1, 0), 8: (1, -1), 16: (0, -1), 32: (-1, -1)}


class Window:
    """Elevation and flow directions around one point, at RES_M."""

    def __init__(self, x, y, half_m):
        x0, y0 = math.floor((x - half_m) / RES_M) * RES_M, math.floor((y - half_m) / RES_M) * RES_M
        self.T = Affine(RES_M, 0, x0, 0, -RES_M, y0 + 2 * half_m)
        n = int(round(2 * half_m / RES_M))
        dem = fd.fetch_grid(x0, y0 + 2 * half_m, n, n, RES_M, label="dem").astype("float64")
        valid = dem > fd.NODATA / 2
        dem = np.where(valid, dem, np.nanmax(dem[valid]) + 50)  # outside QLD: high ground
        self.fdir, self.acc, _ = flow(dem, self.T)

    def cell(self, x, y):
        col, row = ~self.T * (x, y)
        return int(row), int(col)

    def snap(self, r0, c0, radius_m):
        k = max(1, int(radius_m / RES_M))
        win = self.acc[max(0, r0 - k):r0 + k + 1, max(0, c0 - k):c0 + k + 1]
        dr, dc = np.unravel_index(np.argmax(win), win.shape)
        return max(0, r0 - k) + int(dr), max(0, c0 - k) + int(dc)

    def outlet_in(self, poly_mga):
        """Just below the dam wall: the cell with the largest upstream area within
        a couple of cells of the reservoir. (The lake itself is flat in the
        elevation data, so a cell inside it may drain only one arm of the lake.)"""
        ring = poly_mga.buffer(2 * RES_M)
        m = rio_features.rasterize([(ring, 1)], out_shape=self.acc.shape, transform=self.T, fill=0, all_touched=True).astype(bool)
        idx = np.argmax(np.where(m, self.acc, -1))
        return tuple(int(v) for v in np.unravel_index(idx, self.acc.shape))

    def upstream(self, r0, c0):
        """Cells draining to (r0, c0): walk the flow directions backwards."""
        fdir = self.fdir
        ny, nx = fdir.shape
        mask = np.zeros(fdir.shape, dtype=bool)
        stack = [(r0, c0)]
        mask[r0, c0] = True
        while stack:
            r, cc = stack.pop()
            for code, (dr, dc) in STEP.items():
                rr, c2 = r - dr, cc - dc
                if 0 <= rr < ny and 0 <= c2 < nx and not mask[rr, c2] and fdir[rr, c2] == code:
                    mask[rr, c2] = True
                    stack.append((rr, c2))
        return mask

    def outline(self, mask, to_ll):
        polys = [shape(g) for g, v in rio_features.shapes(mask.astype("uint8"), mask=mask, transform=self.T) if v == 1]
        return shp_transform(to_ll, unary_union(polys)).simplify(0.001, preserve_topology=True)


def trace(x, y, locate, label):
    """Trace a catchment, widening the window until it doesn't touch the edge."""
    half = START_HALF_M
    while True:
        print(f"  {label}: tracing in a {2 * half / 1000:.0f} km window at {RES_M:g} m", flush=True)
        w = Window(x, y, half)
        mask = w.upstream(*locate(w))
        edge = mask[0].any() or mask[-1].any() or mask[:, 0].any() or mask[:, -1].any()
        if not edge or half >= MAX_HALF_M:
            return w, mask, bool(edge)
        half *= 1.6


def main() -> None:
    to_mga = Transformer.from_crs(c.WEB_CRS, c.WORK_CRS, always_xy=True).transform
    to_ll = Transformer.from_crs(c.WORK_CRS, c.WEB_CRS, always_xy=True).transform
    cell_km2 = RES_M * RES_M / 1e6

    # gauges: runoff depth (mm/yr = ML/km²)
    depths = {}
    for st, (gname, s, e) in GAUGES.items():
        x, y = to_mga(*gauge_site(st))
        w, mask, edge = trace(x, y, lambda w: w.snap(*w.cell(x, y), 150), gname)
        area = float(mask.sum() * cell_km2)
        ml = sorted(gauge_yearly_ML(st, s, e))
        depths[st] = {"name": gname, "station": st, "years": f"{s[:4]}–{e[:4]}", "n_years": len(ml),
                      "catchment_km2": round(area, 1),
                      "mean_mm": round(sum(ml) / len(ml) / area, 1), "median_mm": round(ml[len(ml) // 2] / area, 1)}
        print(f"  gauge {gname}: {area:.0f} km², mean {depths[st]['mean_mm']} mm/yr, median {depths[st]['median_mm']} mm/yr "
              f"({len(ml)} years)", flush=True)
    avg_mean = sum(d["mean_mm"] for d in depths.values()) / len(depths)
    avg_median = sum(d["median_mm"] for d in depths.values()) / len(depths)

    # dam catchment outlines, for telling which ponds sit above which dam: one
    # 30 m grid of the council area (a reservoir's outlet is the most-flowing
    # cell it touches). Inflows are scaled by the published catchment areas,
    # since D8 routing on the flat granite plateau joins neighbouring valleys
    # for the smaller dams.
    lga = shape(json.loads((c.DATA_DIR / "region" / "lga.geojson").read_text())["features"][0]["geometry"])
    b0 = lga.bounds
    bbox = (b0[0] - 0.06, b0[1] - 0.06, b0[2] + 0.06, b0[3] + 0.06)
    x0, y0, x1, y1 = fd.projected_bounds(bbox, OUTLINE_RES_M)
    w, h = round((x1 - x0) / OUTLINE_RES_M), round((y1 - y0) / OUTLINE_RES_M)
    print(f"  dam outlines: {w} x {h} grid at {OUTLINE_RES_M:g} m", flush=True)
    win = Window.__new__(Window)
    win.T = Affine(OUTLINE_RES_M, 0, x0, 0, -OUTLINE_RES_M, y1)
    dem = fd.fetch_grid(x0, y1, w, h, OUTLINE_RES_M, label="dem30").astype("float64")
    valid = dem > fd.NODATA / 2
    dem = np.where(valid, dem, np.nanmax(dem[valid]) + 50)
    win.fdir, win.acc, _ = flow(dem, win.T)
    cell30 = OUTLINE_RES_M * OUTLINE_RES_M / 1e6

    wb = json.loads((c.RAW_DIR / "region" / "waterbodies.geojson").read_text())["features"]
    feats = []
    for key, d in DAMS.items():
        polys = [shape(f["geometry"]) for f in wb if f["properties"].get("name") == d["reservoir"]]
        if not polys:
            raise RuntimeError(f"reservoir {d['reservoir']} not found")
        res_mga = shp_transform(to_mga, unary_union(polys))
        m = rio_features.rasterize([(res_mga, 1)], out_shape=win.acc.shape, transform=win.T, fill=0, all_touched=True).astype(bool)
        r0, c0 = np.unravel_index(np.argmax(np.where(m, win.acc, -1)), win.acc.shape)
        mask = win.upstream(int(r0), int(c0))
        traced = float(mask.sum() * cell30)
        area = d["published_km2"]
        g = depths.get(d["gauge"]) if d["gauge"] else None
        mean_mm, median_mm = (g["mean_mm"], g["median_mm"]) if g else (avg_mean, avg_median)
        props = {
            "key": key, "name": d["name"], "catchment_km2": round(traced, 1), "published_km2": area,
            "inflow_ML_median": round(median_mm * area), "inflow_ML_mean": round(mean_mm * area),
            "basis": (f"Runoff depth from the gauge on {g['name']} ({g['years']}, {g['n_years']} years) × the published catchment of {area} km²"
                      if g else f"No usable gauge: average runoff depth of the two gauged catchments × the published catchment of {area} km² (estimate)")
                     + (f". The outline is traced from 30 m elevation and comes out larger than published ({traced:.0f} km²), so the share of inflow the ponds take errs high."
                        if traced > 1.3 * area else "."),
            "estimated": g is None,
        }
        feats.append({"type": "Feature", "properties": props, "geometry": mapping(win.outline(mask, to_ll))})
        print(f"  {d['name']}: traced {traced:.0f} km² (published {area} km²), inflow ≈ {props['inflow_ML_median']:,}–{props['inflow_ML_mean']:,} ML/yr", flush=True)

    out = c.DATA_DIR / "region" / "dams.geojson"
    size = c.write_geojson(out, feats)
    meta = {"gauges": list(depths.values()), "avg_mean_mm": round(avg_mean, 1), "avg_median_mm": round(avg_median, 1)}
    stats_path = c.DATA_DIR / "region" / "region_stats.json"
    stats = json.loads(stats_path.read_text())
    stats["runoff_gauges"] = meta
    stats_path.write_text(json.dumps(stats, indent=1) + "\n")
    c.record_source("region/dams.geojson", title="Dam catchments and inflow estimates",
                    source="Catchments traced on the QLD DEM (gauges at 10 m, dam outlines at 30 m); flows from QLD water-monitoring gauges; published dam catchment areas", url=WMIP,
                    count=len(feats), notes="Gauge records are old or short (see basis per dam); a guide to the order of magnitude.")
    c.report("region/dams.geojson", len(feats), size)


if __name__ == "__main__":
    main()
