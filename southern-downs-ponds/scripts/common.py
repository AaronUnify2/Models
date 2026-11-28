"""Shared helpers for the offline data-prep scripts.

Every script takes --bbox minLon,minLat,maxLon,maxLat. When it's omitted, the
box written by fetch_aoi.py (data/aoi.json) is used, which is the general
Cunningham area. Committed data is always built from that general box: the
private focus_lotplan in config.local.json must never change anything that
ends up in data/.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import time
from pathlib import Path
from typing import Iterable

import requests
from shapely.geometry import box, mapping, shape
from shapely.geometry.base import BaseGeometry

PROJECT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_DIR / "data"
RAW_DIR = PROJECT_DIR / "data-raw"  # gitignored

GIS = "https://spatial-gis.information.qld.gov.au/arcgis/rest/services"
IMG = "https://spatial-img.information.qld.gov.au/arcgis/rest/services"

WORK_CRS = "EPSG:7856"  # GDA2020 / MGA zone 56, for analysis
WEB_CRS = "EPSG:4326"  # WGS84, for the browser

QLD_LICENCE = "CC BY 4.0, © State of Queensland"
USER_AGENT = "southern-downs-ponds-dataprep/0.1"

COORD_DECIMALS = 6  # ≈ 0.1 m


# ---------------------------------------------------------------- arguments

def parse_bbox(text: str) -> tuple[float, float, float, float]:
    parts = [float(p) for p in text.split(",")]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError("bbox needs four numbers: minLon,minLat,maxLon,maxLat")
    min_lon, min_lat, max_lon, max_lat = parts
    if not (min_lon < max_lon and min_lat < max_lat):
        raise argparse.ArgumentTypeError("bbox min values must be less than max values")
    return min_lon, min_lat, max_lon, max_lat


def arg_parser(description: str) -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=description)
    p.add_argument("--bbox", type=parse_bbox, default=None,
                   help="minLon,minLat,maxLon,maxLat (default: box from data/aoi.json)")
    return p


def resolve_bbox(bbox) -> tuple[float, float, float, float]:
    if bbox is not None:
        return bbox
    aoi = DATA_DIR / "aoi.json"
    if not aoi.exists():
        raise SystemExit("No --bbox given and data/aoi.json is missing. Run fetch_aoi.py first.")
    return tuple(json.loads(aoi.read_text())["bbox"])


# ---------------------------------------------------------------- assumptions

def load_assumptions() -> dict:
    """Read ASSUMPTIONS from js/config/defaults.js (the single source of truth).

    Uses Node to import the module, so Python and the browser always agree.
    Returns {key: value}.
    """
    import subprocess
    code = ("import('./js/config/defaults.js').then(m => process.stdout.write(JSON.stringify("
            "Object.fromEntries(Object.entries(m.ASSUMPTIONS).map(([k, v]) => [k, v.value])))))")
    out = subprocess.run(["node", "--input-type=module", "-e", code], cwd=PROJECT_DIR,
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out)


# ---------------------------------------------------------------- HTTP

_session = requests.Session()
_session.headers["User-Agent"] = USER_AGENT


def get(url: str, params: dict | None = None, *, retries: int = 4, timeout: int = 120) -> requests.Response:
    """GET with simple exponential backoff on network errors and 5xx."""
    delay = 2.0
    for attempt in range(retries + 1):
        try:
            r = _session.get(url, params=params, timeout=timeout)
            if r.status_code < 500:
                r.raise_for_status()
                return r
            err = f"HTTP {r.status_code}"
        except requests.RequestException as e:  # network trouble
            err = str(e)
        if attempt == retries:
            raise RuntimeError(f"GET failed after {retries + 1} tries: {url} ({err})")
        time.sleep(delay)
        delay *= 2
    raise AssertionError("unreachable")


def arcgis_query(layer_url: str, bbox, out_fields: Iterable[str], *, where: str = "1=1",
                 page_size: int = 1000, extra: dict | None = None) -> list[dict]:
    """Query an ArcGIS MapServer layer by envelope; return GeoJSON features (WGS84).

    Pages through results with resultOffset, because these services cap a
    single response at 2,000–5,000 records.
    """
    features: list[dict] = []
    offset = 0
    while True:
        params = {
            "where": where,
            "geometry": ",".join(str(v) for v in bbox),
            "geometryType": "esriGeometryEnvelope",
            "inSR": 4326,
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": ",".join(out_fields) or "objectid",
            "returnGeometry": "true",
            "outSR": 4326,
            "resultOffset": offset,
            "resultRecordCount": page_size,
            "f": "geojson",
            **(extra or {}),
        }
        data = get(f"{layer_url}/query", params).json()
        if "error" in data:
            raise RuntimeError(f"ArcGIS error from {layer_url}: {data['error']}")
        batch = data.get("features", [])
        features.extend(batch)
        more = data.get("exceededTransferLimit") or data.get("properties", {}).get("exceededTransferLimit")
        if not batch or not more:
            break
        offset += len(batch)
    return features


# ---------------------------------------------------------------- geometry

def bbox_polygon(bbox) -> BaseGeometry:
    return box(*bbox)


def _round_coords(obj, nd: int):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(float(v), nd) for v in obj[:2]]
        return [_round_coords(o, nd) for o in obj]
    return obj


def clip_features(features: list[dict], clip: BaseGeometry, keep: Iterable[str] | None = None,
                  rename: dict | None = None, extra: dict | None = None) -> list[dict]:
    """Clip features to a polygon, keep only allowed properties, round coordinates."""
    keep = list(keep) if keep is not None else None
    rename = rename or {}
    out = []
    for f in features:
        if not f.get("geometry"):
            continue
        g = shape(f["geometry"])
        if not g.is_valid:
            g = g.buffer(0)
        if not g.intersects(clip):
            continue
        g = g.intersection(clip)
        if g.is_empty:
            continue
        # drop stray points/lines produced by clipping polygons
        if f["geometry"]["type"] in ("Polygon", "MultiPolygon"):
            if g.geom_type == "GeometryCollection":
                polys = [p for p in g.geoms if p.geom_type in ("Polygon", "MultiPolygon")]
                if not polys:
                    continue
                from shapely.ops import unary_union
                g = unary_union(polys)
            if g.geom_type not in ("Polygon", "MultiPolygon"):
                continue
        props_in = f.get("properties") or {}
        props = {}
        for k in (keep if keep is not None else props_in.keys()):
            v = props_in.get(k)
            if isinstance(v, str):
                v = v.strip()
            props[rename.get(k, k)] = v
        if extra:
            props.update(extra)
        geom = mapping(g)
        out.append({"type": "Feature", "properties": props,
                    "geometry": {"type": geom["type"],
                                 "coordinates": _round_coords(geom["coordinates"], COORD_DECIMALS)}})
    return out


# ---------------------------------------------------------------- output

def write_geojson(path: Path, features: list[dict]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps({"type": "FeatureCollection", "features": features},
                      separators=(",", ":"), ensure_ascii=False)
    path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


def record_source(file_name: str, *, title: str, source: str, url: str,
                  licence: str = QLD_LICENCE, notes: str = "", count: int | None = None,
                  bbox=None) -> None:
    """Add or update an entry in data/manifest.json (read by the About panel)."""
    path = DATA_DIR / "manifest.json"
    manifest = json.loads(path.read_text()) if path.exists() else {"files": {}}
    entry = {
        "title": title,
        "source": source,
        "url": url,
        "licence": licence,
        "fetched": dt.date.today().isoformat(),
    }
    if notes:
        entry["notes"] = notes
    if count is not None:
        entry["features"] = count
    if bbox is not None:
        entry["bbox"] = [round(v, 5) for v in bbox]
    manifest["files"][file_name] = entry
    manifest["files"] = dict(sorted(manifest["files"].items()))
    path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def report(name: str, count: int, size: int) -> None:
    print(f"  {name:<28} {count:>6} features  {size / 1024:>8.1f} KB")
