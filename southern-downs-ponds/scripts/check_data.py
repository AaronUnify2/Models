"""Check the generated data before committing it.

Fails (exit 1) if:
  * an expected file is missing or doesn't parse
  * a feature lies outside the area box
  * a file is over its size limit
  * a property outside the allowed list appears (privacy: no lot/plan
    numbers, parcel areas, addresses or owner-style fields in the public repo)
  * anything shaped like a QLD lot/plan number (e.g. 3RP123456) appears in
    any data file
  * a data file isn't listed in data/manifest.json
  * config.local.json is tracked by git
"""

from __future__ import annotations

import json
import re
import subprocess
import sys

import common as c

# file: allowed property keys (None = geometry-only data or not GeoJSON)
ALLOWED = {
    "aoi.geojson": {"locality", "lga"},
    "parcels.geojson": {"parcel_typ", "tenure"},
    "watercourses_wim.geojson": {"name", "reference", "url", "determined", "kind"},
    "watercourses_topo.geojson": {"name", "perenniality", "hierarchy", "stream_order", "feature_type"},
    "waterbodies.geojson": {"name", "kind"},
    "roads.geojson": {"name", "class", "surface_type"},
    "rail.geojson": {"route_name", "section_name", "operational_status"},
    "landuse.geojson": {"primary", "secondary", "tertiary", "alum_code", "year"},
    "contours_5m.geojson": {"elev", "index"},
    "contours_1m.geojson": {"elev", "index"},
    "elevation_coarse.geojson": {"note"},
    "candidates.geojson": {"id", "catchment_m2", "sealed_m2", "gravel_m2", "rail_m2", "dist_road_m", "dist_reserve_m",
                           "dist_watercourse_m", "dist_drainage_feature_m", "dist_unassessed_m", "dist_drain_m",
                           "drain_point", "landuse", "grazing", "slope_pct", "parcel_id", "dem", "elev_m",
                           "expected_ML_per_yr", "score"},
    "drain_points.geojson": {"id", "kind", "catchment_ha"},
    "soils.geojson": {"order", "group", "unit", "dominant", "permeability", "drainage"},
}
OTHER_FILES = ["aoi.json", "terrain.json", "dem_hillshade.png", "flowacc.png", "flowgrid.png", "manifest.json",
               "climate_silo.json", "climate_summary.json"]
# candidates.geojson is large on disk but GitHub Pages gzips it (~200 KB sent)
MAX_KB = {"contours_1m.geojson": 6144, "dem_hillshade.png": 4096, "candidates.geojson": 3072, "flowgrid.png": 3072}
ON_WATERCOURSE_M = 6        # find_sites.py excludes sites closer than this
DIST_TOLERANCE_M = 3.0      # raster distance vs exact vector distance
DEFAULT_MAX_KB = 1536
# Lot number + plan type letters + plan number, e.g. 3RP150782, 12SP234567,
# 1M4321, ARP12345 (lot A). Deliberately broad: any plan type code matches.
LOTPLAN_RE = re.compile(r"\b(?:\d{1,5}|[A-Z]{1,2})[A-Z]{1,4}\d{2,7}\b")  # lot may be a letter, e.g. ARP
BBOX_TOLERANCE = 0.0005  # degrees (~50 m): clipping + rounding slack


def coords(geom):
    def walk(c_):
        if isinstance(c_[0], (int, float)):
            yield c_
        else:
            for x in c_:
                yield from walk(x)
    yield from walk(geom["coordinates"])


def check_candidates_vs_watercourses() -> list[str]:
    """Independently recompute each candidate's distance to the mapped (WIM)
    watercourses with exact vector geometry. None may sit on a watercourse,
    and the stored distance (which the browser's buffer filter uses) must
    agree, so a bug in find_sites.py can't hide a site inside the buffer."""
    from pyproj import Transformer
    from shapely.geometry import Point, shape
    from shapely.ops import transform, unary_union
    path = c.DATA_DIR / "candidates.geojson"
    if not path.exists():
        return []
    to_mga = Transformer.from_crs(c.WEB_CRS, c.WORK_CRS, always_xy=True).transform
    wim = json.loads((c.DATA_DIR / "watercourses_wim.geojson").read_text())["features"]
    lines = unary_union([transform(to_mga, shape(f["geometry"])) for f in wim if f["properties"]["kind"] == "watercourse"])
    errs, worst = [], 0.0
    for f in json.loads(path.read_text())["features"]:
        p = f["properties"]
        d = transform(to_mga, Point(f["geometry"]["coordinates"])).distance(lines)
        if d < ON_WATERCOURSE_M - DIST_TOLERANCE_M:
            errs.append(f"candidate {p['id']} is {d:.1f} m from a mapped watercourse")
        stored = p.get("dist_watercourse_m")
        if stored is not None:
            worst = max(worst, abs(stored - d))
            if abs(stored - d) > DIST_TOLERANCE_M:
                errs.append(f"candidate {p['id']}: stored watercourse distance {stored} m, actual {d:.1f} m")
    print(f"  ok candidates vs WIM watercourses: worst distance mismatch {worst:.1f} m")
    return errs[:20] + ([f"... and {len(errs) - 20} more"] if len(errs) > 20 else [])


REGION_FILES = ["lga.geojson", "region_stats.json", "sites.json", "dams.geojson", "watercourses_wim.geojson",
                "flowgrid.json", "roads.geojson", "rail.geojson", "road_parcels.geojson"]
REGION_SITE_FIELDS = ["lon", "lat", "score", "expected_ML", "catchment_m2", "sealed_m2", "gravel_m2", "rail_m2",
                      "dist_road_m", "dist_watercourse_m", "slope_pct", "coarse", "climate"]
# watercourses: GitHub Pages gzips it (~1.1 MB sent)
REGION_MAX_KB = {"sites.json": 2048, "lga.geojson": 512, "watercourses_wim.geojson": 6144,
                 "roads.geojson": 3072, "road_parcels.geojson": 3072}
# region vector files: only these properties may appear (no parcel identifiers)
REGION_ALLOWED = {"roads.geojson": {"class", "surface_type"}, "rail.geojson": {"operational_status"},
                  "road_parcels.geojson": {"parcel_typ"}, "watercourses_wim.geojson": {"kind"}}
REGION_FLOWGRID_MAX_MB = 25


def check_region() -> list[str]:
    """Stage 5 regional files: present, small, only the expected fields, inside the council area."""
    folder = c.DATA_DIR / "region"
    if not folder.exists():
        return []  # Stage 5 data not generated yet
    errors = []
    manifest = json.loads((c.DATA_DIR / "manifest.json").read_text())["files"]
    for name in REGION_FILES:
        path = folder / name
        if not path.exists():
            errors.append(f"region/{name}: missing")
            continue
        kb = path.stat().st_size / 1024
        if kb > REGION_MAX_KB.get(name, DEFAULT_MAX_KB):
            errors.append(f"region/{name}: {kb:.0f} KB is over the limit")
    for path in sorted(folder.glob("climate_*.json")):
        if path.stat().st_size / 1024 > DEFAULT_MAX_KB:
            errors.append(f"region/{path.name}: over size limit")
    for path in sorted(folder.glob("*.json")) + sorted(folder.glob("*.geojson")):
        if f"region/{path.name}" not in manifest:
            errors.append(f"region/{path.name}: not listed in manifest.json")
        text = path.read_text(encoding="utf-8")
        hits = sorted({m.group(0) for m in LOTPLAN_RE.finditer(text)})
        if hits:
            errors.append(f"region/{path.name}: lot/plan-shaped values found ({len(hits)})")
        if "@" in text:
            errors.append(f"region/{path.name}: contains '@' (possible email)")
    for name, allowed in REGION_ALLOWED.items():
        path = folder / name
        if path.exists():
            extra = set().union(*(set(f["properties"]) for f in json.loads(path.read_text())["features"])) - allowed
            if extra:
                errors.append(f"region/{name}: properties not on the allowed list: {sorted(extra)}")
    fg = folder / "flowgrid"
    if fg.exists():
        mb = sum(t.stat().st_size for t in fg.glob("*.png")) / 1e6
        index = json.loads((folder / "flowgrid.json").read_text()) if (folder / "flowgrid.json").exists() else {"tiles": {}}
        missing = [n for n in index["tiles"] if not (fg / f"{n}.png").exists()]
        if mb > REGION_FLOWGRID_MAX_MB:
            errors.append(f"region/flowgrid: {mb:.1f} MB is over the {REGION_FLOWGRID_MAX_MB} MB limit")
        if missing:
            errors.append(f"region/flowgrid: {len(missing)} tiles in the index are missing")
        print(f"  ok region/flowgrid/            {len(index['tiles']):>5} tiles    {mb * 1024:>8.0f} KB")
    sites_path, lga_path = folder / "sites.json", folder / "lga.geojson"
    if sites_path.exists() and lga_path.exists():
        data = json.loads(sites_path.read_text())
        if data.get("fields") != REGION_SITE_FIELDS:
            errors.append(f"region/sites.json: fields {data.get('fields')} are not the expected list")
        lga = json.loads(lga_path.read_text())["features"][0]
        xs, ys = zip(*coords(lga["geometry"]))
        lo_x, lo_y, hi_x, hi_y = min(xs) - 0.001, min(ys) - 0.001, max(xs) + 0.001, max(ys) + 0.001
        outside = sum(1 for r in data["rows"] if not (lo_x <= r[0] <= hi_x and lo_y <= r[1] <= hi_y))
        if outside:
            errors.append(f"region/sites.json: {outside} sites outside the council area box")
        print(f"  ok region/sites.json           {len(data['rows']):>5} sites    {sites_path.stat().st_size / 1024:>8.0f} KB")
    return errors


def main() -> int:
    errors: list[str] = []
    bbox = c.resolve_bbox(None)
    lo_x, lo_y, hi_x, hi_y = (bbox[0] - BBOX_TOLERANCE, bbox[1] - BBOX_TOLERANCE,
                              bbox[2] + BBOX_TOLERANCE, bbox[3] + BBOX_TOLERANCE)
    manifest = json.loads((c.DATA_DIR / "manifest.json").read_text())["files"]

    for name, allowed in ALLOWED.items():
        path = c.DATA_DIR / name
        if not path.exists():
            errors.append(f"{name}: missing")
            continue
        size_kb = path.stat().st_size / 1024
        if size_kb > MAX_KB.get(name, DEFAULT_MAX_KB):
            errors.append(f"{name}: {size_kb:.0f} KB is over the {MAX_KB.get(name, DEFAULT_MAX_KB)} KB limit")
        try:
            fc = json.loads(path.read_text())
        except json.JSONDecodeError as e:
            errors.append(f"{name}: invalid JSON ({e})")
            continue
        extra_keys, outside = set(), 0
        for f in fc["features"]:
            extra_keys |= set(f["properties"]) - allowed
            outside += sum(1 for x, y in coords(f["geometry"]) if not (lo_x <= x <= hi_x and lo_y <= y <= hi_y))
        if extra_keys:
            errors.append(f"{name}: properties not on the allowed list: {sorted(extra_keys)}")
        if outside:
            errors.append(f"{name}: {outside} coordinates outside the area box")
        if name not in manifest:
            errors.append(f"{name}: not listed in manifest.json")
        print(f"  ok {name:<28} {len(fc['features']):>5} features {size_kb:>8.0f} KB")

    for name in OTHER_FILES:
        path = c.DATA_DIR / name
        if not path.exists():
            errors.append(f"{name}: missing")
        elif path.stat().st_size / 1024 > MAX_KB.get(name, DEFAULT_MAX_KB):
            errors.append(f"{name}: over size limit")
    if "dem_hillshade.png" not in manifest:
        errors.append("dem_hillshade.png: not listed in manifest.json")

    tiles = list((c.DATA_DIR / "terrain-rgb").rglob("*.png"))
    tiles_mb = sum(t.stat().st_size for t in tiles) / 1024 / 1024
    if tiles and tiles_mb > 5:
        errors.append(f"terrain-rgb: {tiles_mb:.1f} MB is over the 5 MB limit")
    print(f"  ok terrain-rgb/                {len(tiles):>5} tiles    {tiles_mb * 1024:>8.0f} KB")

    for path in sorted(c.DATA_DIR.glob("*.json")) + sorted(c.DATA_DIR.glob("*.geojson")):
        hits = sorted({m.group(0) for m in LOTPLAN_RE.finditer(path.read_text(encoding="utf-8"))})
        if hits:
            errors.append(f"{path.name}: lot/plan-shaped values found ({len(hits)}), e.g. {hits[0][:2]}…")

    errors += check_candidates_vs_watercourses()
    errors += check_region()

    tracked = subprocess.run(["git", "ls-files", "--", "config.local.json", "**/config.local.json"],
                             cwd=c.PROJECT_DIR, capture_output=True, text=True).stdout.strip()
    if tracked:
        errors.append(f"config.local.json is tracked by git: {tracked}")

    if errors:
        print("\nProblems:")
        for e in errors:
            print(f"  ✗ {e}")
        return 1
    print("\nAll data checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
