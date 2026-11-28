"""Build the default area of interest from a QLD locality boundary.

Writes:
  data/aoi.geojson  the locality outline (drawn faintly on the map)
  data/aoi.json     the working bbox (locality box + padding) used by the
                    other scripts and the app's opening view

Usage:
  python scripts/fetch_aoi.py                      # Cunningham (default)
  python scripts/fetch_aoi.py --locality Allora
  python scripts/fetch_aoi.py --bbox 151.79,-28.19,151.84,-28.14   # skip lookup
"""

from __future__ import annotations

import json
import math

from shapely.geometry import shape

import common as c

LOCALITY_LAYER = f"{c.GIS}/PlanningCadastre/LandParcelPropertyFramework/MapServer/19"


def pad_bbox(bbox, metres: float):
    min_lon, min_lat, max_lon, max_lat = bbox
    mid_lat = (min_lat + max_lat) / 2
    dlat = metres / 110_900
    dlon = metres / (111_320 * math.cos(math.radians(mid_lat)))
    return (min_lon - dlon, min_lat - dlat, max_lon + dlon, max_lat + dlat)


def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--locality", default="Cunningham", help="QLD locality name (title case)")
    p.add_argument("--pad-m", type=float, default=500, help="padding around the locality box (m)")
    args = p.parse_args()

    features = []
    if args.bbox is None:
        name = args.locality.replace("'", "''")
        r = c.get(f"{LOCALITY_LAYER}/query", {
            "where": f"locality='{name}'",
            "outFields": "locality,lga",
            "outSR": 4326,
            "f": "geojson",
        }).json()
        features = r.get("features", [])
        if not features:
            raise SystemExit(f"Locality '{args.locality}' not found (names are title case).")
        geom = shape(features[0]["geometry"])
        locality_bbox = geom.bounds
        bbox = pad_bbox(locality_bbox, args.pad_m)
        label = features[0]["properties"]["locality"]
    else:
        locality_bbox = None
        bbox = args.bbox
        label = "Custom area"

    aoi_feats = c.clip_features(features, c.bbox_polygon(bbox), keep=["locality", "lga"]) if features else []
    size = c.write_geojson(c.DATA_DIR / "aoi.geojson", aoi_feats)

    info = {
        "label": label,
        "bbox": [round(v, 6) for v in bbox],
        "locality_bbox": [round(v, 6) for v in locality_bbox] if locality_bbox else None,
        "centre": [round((bbox[0] + bbox[2]) / 2, 6), round((bbox[1] + bbox[3]) / 2, 6)],
        "pad_m": args.pad_m if locality_bbox else 0,
    }
    (c.DATA_DIR / "aoi.json").write_text(json.dumps(info, indent=2) + "\n")
    c.record_source("aoi.geojson", title="Locality boundary", source="QLD Land Parcel Property Framework, layer 19 (Locality Boundaries)",
                    url=LOCALITY_LAYER, count=len(aoi_feats), bbox=bbox)
    c.report("aoi.geojson", len(aoi_feats), size)
    print(f"  working bbox: {','.join(f'{v:.5f}' for v in bbox)}")


if __name__ == "__main__":
    main()
