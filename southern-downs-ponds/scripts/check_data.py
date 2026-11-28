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
}
OTHER_FILES = ["aoi.json", "terrain.json", "dem_hillshade.png", "manifest.json"]
MAX_KB = {"contours_1m.geojson": 6144, "dem_hillshade.png": 4096}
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
