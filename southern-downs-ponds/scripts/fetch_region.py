"""Regional inputs for Stage 5 (SPEC §10, Stage 5): the whole Southern Downs.

Writes (committed, small):
  data/region/lga.geojson         Southern Downs Regional Council boundary (simplified)
  data/region/region_stats.json   herd, grazing area and hay figures, with sources
  data/region/climate_<town>.json SILO daily climate for Warwick, Stanthorpe,
                                  Killarney and Allora (Cunningham is data/climate_silo.json)

Writes (gitignored, large, for find_sites_region.py):
  data-raw/region/*.geojson       roads, rail, watercourses, water bodies, land use
                                  and road/watercourse parcels for the whole council area

Public, region-wide data only: no parcel identifiers are requested.
"""

from __future__ import annotations

import io
import json

import openpyxl
from pyproj import Geod
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

import common as c
from fetch_climate import fetch_silo
from fetch_vectors import LANDUSE, LPPF, OTHER, ROADS, TOPO, WIM

ADMIN = f"{c.GIS}/Boundaries/AdminBoundariesFramework/MapServer/11"
LGA_NAME = "SOUTHERN DOWNS"
REGION_DIR = c.DATA_DIR / "region"
RAW_REGION = c.RAW_DIR / "region"
MARGIN_DEG = 0.01  # vectors a little past the boundary, for tiles at the edge

ABS_2021 = ("https://www.abs.gov.au/statistics/industry/agriculture/agricultural-commodities-australia/"
            "2020-21/AGCDCLGA202021.xlsx")
ABS_2016 = ("https://www.abs.gov.au/AUSSTATS/subscriber.nsf/log?openagent&7121do011_201516.csv&7121.0&"
            "Data%20Cubes&A021AC4C9395F561CA2583350013B803&0&2015-16&30.10.2018&Previous")
ABS_ITEMS = {  # data item code → our key
    "AGCATLDISPANO_F": "cattle_total",
    "AGBEEFCATLANO_F": "cattle_meat",
    "AGDAIRY_ANO_F": "cattle_dairy",
}
ABS_TEXT_ITEMS = {  # 2020-21 only: matched on the description
    "Land use - Land mainly used for grazing - Total area (ha)": "grazing_land_ha",
    "Hay and silage - Pasture (including lucerne), cereal and other crops cut for hay - Total production (t)": "hay_production_t",
}

# Climate points for the regional view: the towns the SPEC names. Each future
# pond site uses the nearest one (or Cunningham's existing series).
TOWNS = {
    "warwick": ("Warwick", -28.215, 152.035),
    "stanthorpe": ("Stanthorpe", -28.655, 151.935),
    "killarney": ("Killarney", -28.335, 152.295),
    "allora": ("Allora", -28.035, 151.985),
}


def fetch_lga():
    feats = c.get(f"{ADMIN}/query", {
        "where": f"abbrev_name = '{LGA_NAME}'", "outFields": "lga,lga_code,ca_area_sqkm",
        "returnGeometry": "true", "outSR": 4326, "f": "geojson",
    }).json()["features"]
    if len(feats) != 1:
        raise RuntimeError(f"expected one council area, got {len(feats)}")
    f = feats[0]
    geom = shape(f["geometry"]).buffer(0)
    simple = geom.simplify(0.0005, preserve_topology=True)  # ≈ 50 m, for display
    props = {"name": f["properties"]["lga"], "area_km2": round(f["properties"]["ca_area_sqkm"])}
    REGION_DIR.mkdir(parents=True, exist_ok=True)
    size = c.write_geojson(REGION_DIR / "lga.geojson", [{"type": "Feature", "properties": props, "geometry": mapping(simple)}])
    c.record_source("region/lga.geojson", title="Southern Downs Regional Council boundary",
                    source="QLD Administrative Boundaries Framework, layer 11 (Local Government area)", url=ADMIN,
                    count=1, notes="Simplified to about 50 m for display.")
    c.report("region/lga.geojson", 1, size)
    return geom, props


def abs_figures():
    RAW_REGION.mkdir(parents=True, exist_ok=True)
    out = {}
    x = c.get(ABS_2021, timeout=300).content
    (RAW_REGION / "abs_lga_2020-21.xlsx").write_bytes(x)
    ws = openpyxl.load_workbook(io.BytesIO(x), read_only=True)["Table 1"]
    y21 = {}
    for row in ws.iter_rows(values_only=True):
        if not row or row[1] != "Southern Downs":
            continue
        if row[2] in ABS_ITEMS:
            y21[ABS_ITEMS[row[2]]] = round(float(row[4]))
        if row[3] in ABS_TEXT_ITEMS:
            y21[ABS_TEXT_ITEMS[row[3]]] = round(float(row[4]))
    text = c.get(ABS_2016, timeout=300).content.decode("latin-1")
    (RAW_REGION / "abs_lga_2015-16.csv").write_text(text)
    y16 = {}
    for line in text.splitlines():
        parts = line.split(",")
        if len(parts) >= 5 and parts[1].startswith("Southern Downs") and parts[2] in ABS_ITEMS:
            y16[ABS_ITEMS[parts[2]]] = round(float(parts[4]))
    for k in ABS_ITEMS.values():
        if k not in y21 or k not in y16:
            raise RuntimeError(f"ABS figure {k} missing (2020-21: {k in y21}, 2015-16: {k in y16})")
    out["abs_2020_21"] = {**y21, "source": "ABS Agricultural Commodities, Australia, 2020-21 (LGA data cube)", "url": ABS_2021}
    out["abs_2015_16"] = {**y16, "source": "ABS Agricultural Commodities, Australia, 2015-16 (LGA data, csv)", "url": ABS_2016}
    print(f"  cattle: {y21['cattle_total']:,} (2020-21), {y16['cattle_total']:,} (2015-16)")
    return out


def fetch_layer(url, bbox, fields, clip, **kw):
    print(f"  querying {url.split('/services/')[1]} ...", flush=True)
    raw = c.arcgis_query(url, bbox, fields, page_size=2000, **kw)
    return c.clip_features(raw, clip, keep=fields)


def region_vectors(geom):
    bbox = tuple(round(v, 4) for v in (geom.bounds[0] - MARGIN_DEG, geom.bounds[1] - MARGIN_DEG,
                                       geom.bounds[2] + MARGIN_DEG, geom.bounds[3] + MARGIN_DEG))
    clip = geom.buffer(MARGIN_DEG)
    simplify = {"maxAllowableOffset": 0.00003}  # ≈ 3 m: below the 5 m regional grid
    RAW_REGION.mkdir(parents=True, exist_ok=True)

    def save(name, feats):
        c.write_geojson(RAW_REGION / name, feats)
        print(f"    {name}: {len(feats):,} features")

    save("roads.geojson", fetch_layer(f"{ROADS}/10", bbox, ["class", "surface_type"], clip))
    save("rail.geojson", fetch_layer(f"{OTHER}/155", bbox, ["operational_status"], clip))
    wim = []
    for layer, kind in ((300, "watercourse"), (400, "drainage_feature"), (900, "unmapped")):
        for f in fetch_layer(f"{WIM}/{layer}", bbox, [], clip):
            f["properties"] = {"kind": kind}
            wim.append(f)
    save("watercourses_wim.geojson", wim)
    save("watercourses_topo.geojson", fetch_layer(f"{TOPO}/33", bbox, [], clip))
    wb = []
    for layer, kind in ((28, "reservoir"), (20, "farm_dam")):
        for f in fetch_layer(f"{TOPO}/{layer}", bbox, ["name"] if layer == 28 else [], clip):
            f["properties"] = {**f["properties"], "kind": kind}
            wb.append(f)
    save("waterbodies.geojson", wb)
    save("landuse.geojson", fetch_layer(f"{LANDUSE}/0", bbox, ["alum_code", "year"], clip, extra=simplify))
    save("reserves.geojson", fetch_layer(f"{LPPF}/4", bbox, ["parcel_typ"], clip,
                                         where="parcel_typ IN ('Road Type Parcel','Watercourse')", extra=simplify))


def region_watercourses():
    """Regulatory watercourses and drainage features (WIM) for the whole council
    area, simplified to about 5 m, outside the Cunningham box (which has its own
    detailed file), for the map. 'Unmapped' lines stay Cunningham-only (too many)."""
    from shapely.geometry import box as sbox
    aoi = json.loads((c.DATA_DIR / "aoi.json").read_text())["bbox"]
    hole = sbox(*aoi)
    feats = []
    for f in json.loads((RAW_REGION / "watercourses_wim.geojson").read_text())["features"]:
        kind = f["properties"].get("kind")
        if kind not in ("watercourse", "drainage_feature"):
            continue
        g = shape(f["geometry"]).difference(hole).simplify(0.00005, preserve_topology=False)
        if g.is_empty:
            continue
        feats.append({"type": "Feature", "properties": {"kind": kind}, "geometry": mapping(g)})
    out = REGION_DIR / "watercourses_wim.geojson"
    size = c.write_geojson(out, feats)
    c.record_source("region/watercourses_wim.geojson", title="Mapped watercourses, whole council area",
                    source="QLD Watercourse Identification Map [Water Act 2000], layers 300 (watercourse) and 400 (drainage feature)",
                    url=WIM, count=len(feats),
                    notes="Simplified to about 5 m for the regional map; the Cunningham area uses the detailed file.")
    c.report("region/watercourses_wim.geojson", len(feats), size)


def grazing_area(geom):
    """Hectares of QLUMP grazing classes inside the council area."""
    stats = json.loads((c.DATA_DIR / "stats.json").read_text())
    prefixes = stats["grazing_alum_prefixes"]
    lu = json.loads((RAW_REGION / "landuse.geojson").read_text())["features"]
    geod = Geod(ellps="GRS80")
    by_year, total = {}, 0.0
    for f in lu:
        alum = f["properties"].get("alum_code") or ""
        if not any(alum.startswith(p) for p in prefixes):
            continue
        g = shape(f["geometry"]).intersection(geom)
        if g.is_empty:
            continue
        a = abs(geod.geometry_area_perimeter(g)[0]) / 1e4
        total += a
        y = f["properties"].get("year")
        by_year[y] = by_year.get(y, 0) + a
    print(f"  QLUMP grazing land: {total:,.0f} ha")
    return {"ha": round(total), "alum_prefixes": prefixes,
            "mapping_years": sorted(y for y in by_year if y),
            "source": "Queensland Land Use – Current (QLUMP), layer 0", "url": f"{LANDUSE}/0"}


def town_climates():
    out = {}
    for key, (name, lat, lon) in TOWNS.items():
        rec, dates, series = fetch_silo(lat, lon)
        rec["place"] = name
        (REGION_DIR / f"climate_{key}.json").write_text(json.dumps(rec, separators=(",", ":")))
        full = {}
        for i, d in enumerate(dates):
            y = d[:4]
            full.setdefault(y, [0, 0.0])
            full[y][0] += 1
            full[y][1] += series["rain"][i] or 0
        rains = sorted(v[1] for v in full.values() if v[0] >= 365)
        out[key] = {"name": name, "lat": rec["lat"], "lon": rec["lon"], "file": f"climate_{key}.json",
                    "median_annual_rain_mm": round(rains[len(rains) // 2])}
        c.record_source(f"region/climate_{key}.json", title=f"Daily climate, {name} (SILO)",
                        source=f"SILO DataDrill grid point {rec['lat']}, {rec['lon']}",
                        url="https://www.longpaddock.qld.gov.au/silo/", licence="CC BY 4.0, © State of Queensland",
                        notes=f"{rec['start']} to {rec['end']}.")
        print(f"    {name}: median {out[key]['median_annual_rain_mm']} mm/yr")
    aoi = json.loads((c.DATA_DIR / "aoi.json").read_text())
    cs = json.loads((c.DATA_DIR / "climate_summary.json").read_text())
    out["cunningham"] = {"name": "Cunningham", "lat": cs["lat"], "lon": cs["lon"], "file": "../climate_silo.json",
                         "median_annual_rain_mm": cs["median_annual_rain_mm"]}
    return out


def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--skip-vectors", action="store_true", help="reuse data-raw/region vectors")
    p.add_argument("--skip-climate", action="store_true", help="reuse the town climate files")
    p.add_argument("--water-only", action="store_true", help="only rebuild the region-wide watercourses from data-raw")
    args = p.parse_args()
    if args.water_only:
        region_watercourses()
        return
    geom, props = fetch_lga()
    stats = {"council": props}
    stats.update(abs_figures())
    if not args.skip_vectors:
        region_vectors(geom)
    region_watercourses()
    stats["grazing_qlump"] = grazing_area(geom)
    if args.skip_climate:
        stats["climate_points"] = json.loads((REGION_DIR / "region_stats.json").read_text())["climate_points"]
    else:
        stats["climate_points"] = town_climates()
    (REGION_DIR / "region_stats.json").write_text(json.dumps(stats, indent=1) + "\n")
    c.record_source("region/region_stats.json", title="Regional herd, grazing land and hay",
                    source="ABS Agricultural Commodities (2020-21 and 2015-16, LGA level); QLUMP land use",
                    url=ABS_2021, licence="CC BY 4.0, © Commonwealth of Australia (ABS); QLUMP © State of Queensland",
                    notes="Cattle numbers for Southern Downs (R); 2015-16 gives the upper end of the herd range.")
    print("  wrote data/region/region_stats.json")


if __name__ == "__main__":
    main()
