"""Fetch vector layers for the area of interest from QLD government services.

Layer IDs and field names were checked against the live services on
2026-11-28 (see SPEC.md §3 and the Stage 1 notes in README.md).

Writes to data/:
  parcels.geojson            cadastral parcel boundaries (type and tenure only)
  watercourses_wim.geojson   Watercourse Identification Map, tagged by kind:
                             watercourse | drainage_feature | unmapped
  watercourses_topo.geojson  topographic watercourse lines
  waterbodies.geojson        reservoirs (polygons) and farm dams (points)
  roads.geojson, rail.geojson, landuse.geojson

Privacy: no lot/plan numbers, parcel areas or owner-style fields are kept
(boundaries only), and everything is clipped to the general area box, never
to one property.
"""

from __future__ import annotations

import common as c

LPPF = f"{c.GIS}/PlanningCadastre/LandParcelPropertyFramework/MapServer"
WIM = f"{c.GIS}/InlandWaters/WatercourseIdentificationMap/MapServer"
TOPO = f"{c.GIS}/InlandWaters/WaterCoursesAndBodies/MapServer"
ROADS = f"{c.GIS}/Transportation/RoadsAndTracks/MapServer"
OTHER = f"{c.GIS}/Transportation/OtherTransport/MapServer"
LANDUSE = f"{c.GIS}/PlanningCadastre/LandUse/MapServer"
SOILS = f"{c.GIS}/GeoscientificInformation/SoilsAndLandResource/MapServer"

# Fields allowed into committed parcel data. check_data.py enforces this.
# Lot/plan is deliberately left out: the repo is public.
PARCEL_FIELDS = ["parcel_typ", "tenure"]


def fetch(layer_url, bbox, fields, **kw):
    print(f"  querying {layer_url.split('/services/')[1]} ...", flush=True)
    return c.arcgis_query(layer_url, bbox, fields, **kw)


def main() -> None:
    args = c.arg_parser(__doc__).parse_args()
    bbox = c.resolve_bbox(args.bbox)
    clip = c.bbox_polygon(bbox)
    out = c.DATA_DIR

    def save(name, feats, **source):
        size = c.write_geojson(out / name, feats)
        c.record_source(name, count=len(feats), bbox=bbox, **source)
        c.report(name, len(feats), size)

    # Parcels ------------------------------------------------------------
    raw = fetch(f"{LPPF}/4", bbox, PARCEL_FIELDS)
    save("parcels.geojson", c.clip_features(raw, clip, keep=PARCEL_FIELDS),
         title="Property boundaries (cadastre)",
         source="QLD Land Parcel Property Framework, layer 4 (Cadastral parcels)", url=f"{LPPF}/4",
         notes="Boundaries with parcel type and tenure only; no lot/plan numbers or areas.")

    # Regulatory watercourses (WIM) -----------------------------------------
    wim_fields = ["name", "reference", "url", "determined"]
    feats = []
    for layer, kind in ((300, "watercourse"), (400, "drainage_feature")):
        raw = fetch(f"{WIM}/{layer}", bbox, wim_fields)
        for f in raw:  # epoch ms → ISO date
            d = f["properties"].get("determined")
            if isinstance(d, (int, float)):
                import datetime as dt
                f["properties"]["determined"] = dt.datetime.fromtimestamp(d / 1000, dt.UTC).date().isoformat()
        feats += c.clip_features(raw, clip, keep=wim_fields, extra={"kind": kind})
    raw = fetch(f"{WIM}/900", bbox, [])
    feats += c.clip_features(raw, clip, keep=[], extra={"kind": "unmapped"})
    save("watercourses_wim.geojson", feats,
         title="Mapped watercourses (regulatory)",
         source="QLD Watercourse Identification Map [Water Act 2000], layers 300 (watercourse), "
                "400 (drainage feature), 900 (unmapped)",
         url=WIM,
         notes="Under the Water Act a drainage feature is not a watercourse; 'unmapped' lines have "
               "not been assessed. Not legal advice.")

    # Topographic watercourses and water bodies --------------------------------
    raw = fetch(f"{TOPO}/33", bbox, ["name", "perenniality", "hierarchy", "stream_order", "feature_type"])
    save("watercourses_topo.geojson",
         c.clip_features(raw, clip, keep=["name", "perenniality", "hierarchy", "stream_order", "feature_type"]),
         title="Watercourses (topographic)", source="QLD Water Courses and Bodies, layer 33 (Watercourse lines)",
         url=f"{TOPO}/33")

    feats = c.clip_features(fetch(f"{TOPO}/28", bbox, ["name"]), clip, keep=["name"], extra={"kind": "reservoir"})
    feats += c.clip_features(fetch(f"{TOPO}/20", bbox, ["name"]), clip, keep=["name"], extra={"kind": "farm_dam"})
    save("waterbodies.geojson", feats,
         title="Water bodies (topographic)",
         source="QLD Water Courses and Bodies, layers 28 (Reservoir) and 20 (Farm dam, points)", url=TOPO)

    # Roads and rail ----------------------------------------------------------
    road_fields = ["road_name_full", "class", "surface_type"]
    raw = fetch(f"{ROADS}/10", bbox, road_fields)
    save("roads.geojson", c.clip_features(raw, clip, keep=road_fields, rename={"road_name_full": "name"}),
         title="Roads", source="QLD Roads and Tracks, layer 10", url=f"{ROADS}/10")

    rail_fields = ["route_name", "section_name", "operational_status"]
    raw = fetch(f"{OTHER}/155", bbox, rail_fields)
    save("rail.geojson", c.clip_features(raw, clip, keep=rail_fields),
         title="Railways", source="QLD Other Transport, layer 155 (Railways [detail])", url=f"{OTHER}/155")

    # Soils (best available polygon mapping) ------------------------------------
    soil_fields = ["asc_ord", "spc_generic_group", "map_code_meaning", "dominant_entity_meaning", "permeability", "drainage"]
    raw = fetch(f"{SOILS}/153", bbox, soil_fields)
    save("soils.geojson", c.clip_features(raw, clip, keep=soil_fields,
                                          rename={"asc_ord": "order", "spc_generic_group": "group", "map_code_meaning": "unit",
                                                  "dominant_entity_meaning": "dominant"}),
         title="Soils (best available mapping)",
         source="QLD Soils and Land Resource, layer 153 (best available polygon mapping)", url=f"{SOILS}/153",
         notes="Soil order per polygon; plant-available water is looked up from the order (approximate).")

    # Land use (QLUMP) -------------------------------------------------------------
    lu_fields = ["primary_", "secondary", "tertiary", "alum_code", "year"]
    raw = fetch(f"{LANDUSE}/0", bbox, lu_fields)
    feats = c.clip_features(raw, clip, keep=lu_fields, rename={"primary_": "primary"})
    years = sorted({f["properties"].get("year") for f in feats if f["properties"].get("year")})
    save("landuse.geojson", feats,
         title="Land use (QLUMP)", source="Queensland Land Use – Current, layer 0", url=f"{LANDUSE}/0",
         notes=f"Mapping year(s) in this area: {', '.join(map(str, years)) or 'unknown'}.")


if __name__ == "__main__":
    main()
