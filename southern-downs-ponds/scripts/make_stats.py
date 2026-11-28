"""Summarise the area of interest for the app's headline figures.

Reads the files in data/ and writes data/stats.json: area, land use shares,
lengths of roads, rail and watercourses, elevation range and LiDAR coverage.
Areas and lengths are measured in GDA2020 / MGA zone 56.
"""

from __future__ import annotations

import json
from collections import defaultdict

from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import transform

import common as c

# ALUM classes counted as grazing land (Australian Land Use and Management
# classification): native vegetation, modified pastures, irrigated pastures.
GRAZING_ALUM_PREFIXES = ["2.1", "3.2", "4.2"]


def load(name):
    return json.loads((c.DATA_DIR / name).read_text())["features"]


def main() -> None:
    to_mga = Transformer.from_crs(c.WEB_CRS, c.WORK_CRS, always_xy=True).transform
    proj = lambda f: transform(to_mga, shape(f["geometry"]))
    bbox = c.resolve_bbox(None)
    box_ha = transform(to_mga, c.bbox_polygon(bbox)).area / 1e4
    aoi = load("aoi.geojson")
    locality_ha = proj(aoi[0]).area / 1e4 if aoi else None

    lu = defaultdict(float)
    for f in load("landuse.geojson"):
        p = f["properties"]
        lu[(p["alum_code"], p["tertiary"])] += proj(f).area / 1e4
    lu_total = sum(lu.values()) or 1
    landuse = [{"alum_code": k[0], "class": k[1], "ha": round(v, 1), "pct": round(100 * v / lu_total, 1),
                "grazing": any(k[0].startswith(g) for g in GRAZING_ALUM_PREFIXES)}
               for k, v in sorted(lu.items(), key=lambda kv: -kv[1])]

    def km(name, key=None):
        out = defaultdict(float)
        for f in load(name):
            out[f["properties"].get(key) if key else "all"] += proj(f).length / 1000
        return {k or "unknown": round(v, 2) for k, v in out.items()}

    terrain = json.loads((c.DATA_DIR / "terrain.json").read_text())
    stats = {
        "box_ha": round(box_ha),
        "locality_ha": round(locality_ha) if locality_ha else None,
        "grazing_alum_prefixes": GRAZING_ALUM_PREFIXES,
        "grazing_pct": round(sum(x["pct"] for x in landuse if x["grazing"]), 1),
        "landuse": landuse,
        "landuse_year": sorted({f["properties"]["year"] for f in load("landuse.geojson")}),
        "road_km": km("roads.geojson", "class"),
        "rail_km": km("rail.geojson")["all"],
        "wim_km": km("watercourses_wim.geojson", "kind"),
        "parcels": len(load("parcels.geojson")),
        "elev_min": terrain["elev_min"],
        "elev_max": terrain["elev_max"],
        "lidar_pct": round(100 * terrain.get("lidar_fraction", 0)),
    }
    (c.DATA_DIR / "stats.json").write_text(json.dumps(stats, indent=2) + "\n")
    print(json.dumps({k: v for k, v in stats.items() if k != "landuse"}, indent=1))


if __name__ == "__main__":
    main()
