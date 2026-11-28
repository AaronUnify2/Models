# Southern Downs Pond Model

A browser-based model of small off-stream ponds that catch runoff beside road
and rail drainage in the Southern Downs, QLD. A solar pump, tank and
sprinklers carry that water into dry spells to keep pasture alive, so the
soil builds organic matter over time. The full spec is in [SPEC.md](SPEC.md).

**Status:** Stages 1 (the map) and 2 (the site-finder) are done. Stage 3 (pond designer and simulation) is next.

Personal exploration only, not a council or regulatory tool. The water rules
and all prices are **unconfirmed placeholders**, adjustable in the app.

## Run it

Plain HTML, CSS and JavaScript, with no build step. Serve this folder with
any static server:

```sh
cd southern-downs-ponds
python3 -m http.server 8765
# open http://localhost:8765/
```

On GitHub Pages (served from `main`), the app is at
`https://<user>.github.io/Models/southern-downs-ponds/`.

## Tests

```sh
node --test                                  # unit tests (Node 20+)
python3 -m unittest discover -s scripts -p "test_*.py"   # site-finder flow tests
python3 scripts/check_data.py                # data bounds, sizes, privacy, sites vs watercourses
node tests/browser-smoke.cjs http://localhost:8765/   # needs Playwright
```

## Regenerate the data

The app reads only local files in `data/`. Scripts in `scripts/` fetch and
prepare them from Queensland government services:

```sh
python3 -m venv .venv && .venv/bin/pip install -r scripts/requirements.txt
.venv/bin/python scripts/fetch_aoi.py            # Cunningham locality → data/aoi.json
.venv/bin/python scripts/fetch_vectors.py        # parcels, water, roads, rail, land use
.venv/bin/python scripts/fetch_dem.py            # 2 m DEM → data-raw/ (not committed)
.venv/bin/python scripts/make_terrain.py         # hillshade, contours, coarse-elevation outline
.venv/bin/python scripts/make_terrain_tiles.py   # 3D terrain tiles
.venv/bin/python scripts/make_stats.py           # headline figures
.venv/bin/python scripts/fetch_climate.py        # SILO daily climate (needs email in config.local.json)
.venv/bin/python scripts/find_sites.py           # site-finder: candidates, drainage points, flow overlay
.venv/bin/python scripts/check_data.py
```

Every script takes `--bbox minLon,minLat,maxLon,maxLat` for other areas
(`fetch_aoi.py` also takes `--locality Name`).

**Privacy:** this repo is public. Committed data is always built from the
general Cunningham area. Property boundaries carry **no lot/plan numbers**
(only parcel type and tenure), a deliberate change from SPEC §5's "lot/plan
label on hover". A private `config.local.json` (gitignored; see
`config.local.example.json`) may hold personal settings, and must never change
anything written to `data/`. `check_data.py` fails if any parcel field beyond
type and tenure appears, if anything shaped like a lot/plan number appears in
any data file, or if `config.local.json` is tracked.

## What Stage 1 found in the data (checked 28 Nov 2026)

| Layer | Service and layer | Notes |
|---|---|---|
| Area of interest | LandParcelPropertyFramework / 19 (Locality Boundaries) | Cunningham's centre is about −28.167, 151.819 (the spec's 151.87 is ~5 km east). Names are title case. |
| Elevation | Elevation/DEM_TimeSeries_AllUsers | 1 m LiDAR (Southern Downs 2010) covers ~70% of the area; the south-west is 30 m SRTM fill, offset by up to a few metres. The two are fused without seams, and the app outlines the coarse area. |
| Parcels | LandParcelPropertyFramework / 4 | Layers 5 and 6 are deprecated. Boundaries only: lot/plan is not kept. |
| Regulatory watercourses | WatercourseIdentificationMap / 300, 400, 900 | 300 = watercourse (no-go plus buffer), 400 = drainage feature (not a watercourse; caution), 900 = unmapped (not assessed; off by default). |
| Topographic water | WaterCoursesAndBodies / 33, 28, 20 | Farm dams (20) are points. |
| Roads | RoadsAndTracks / 10 | `class`, `surface_type`; no width field. |
| Rail | OtherTransport / 155 (Railways [detail]) | Toowoomba–Thallon line. |
| Land use | LandUse / 0 | Field `primary_`. Mapped 2012 for this area; 82% grazing. |
| Imagery | Basemaps/LatestStateProgram_AllUsers (QLD) or Esri World Imagery | QLD is sharper here and the default. |

## How the site-finder works (Stage 2)

`find_sites.py` runs D8 flow analysis (pysheds) on the fused 2 m DEM, with mapped
drainage lines burned through road and rail embankments near crossings so flow
passes where culverts are likely. For every cell it knows the upstream catchment
and how much of it is sealed road, gravel road or rail. Drainage points are where
flow lines cross a road or rail surface; each is traced 100 m downslope.
Candidates are sampled along flow lines with their **raw factors** only.

The browser (`js/sitefinder.js`, pure functions) does the rest live:
expected median-year yield = median rainfall × Σ(surface area × runoff
coefficient); filters (watercourse buffer applied to the pond's footprint, road
distance, catchment range, slope, grazing, property, coarse elevation); a 0–100
weighted score; and keeps the best site within 50 m. Every number is an
adjustable assumption in `js/config/defaults.js`, which the Python scripts also
read (through Node). `check_data.py` independently recomputes every candidate's
distance to the mapped watercourses with exact geometry.

Limits worth knowing: about 30% of the area has only coarse 30 m elevation, so
sites there are dimmed and marked "≈ approximate"; drainage points are
estimates that need on-ground checking; yearly runoff coefficients (pasture in
particular) are screening placeholders until Stage 3 calibrates the daily model.

## Data credits

Daily climate from SILO (Queensland Government), CC BY 4.0. Queensland Government spatial data (cadastre, Watercourse Identification Map,
hydrography, roads, rail, land use, elevation, imagery), © State of
Queensland, CC BY 4.0. Esri World Imagery © Esri and partners. Full source
details are listed in the app's **Data sources** panel (from
`data/manifest.json`).

Built with MapLibre GL JS (BSD-3), Turf.js (MIT), Inter, Space Grotesk and
Noto Sans (SIL OFL).
