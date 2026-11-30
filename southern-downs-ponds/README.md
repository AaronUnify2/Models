# Southern Downs Pond Model

A browser-based model of small off-stream ponds that catch runoff beside road
and rail drainage in the Southern Downs, QLD. A solar pump, tank and
sprinklers carry that water into dry spells to keep pasture alive, so the
soil builds organic matter over time. The full spec is in [SPEC.md](SPEC.md).

**Status:** Stages 1 (the map), 2 (the site-finder), 3 (pond designer and daily simulation) and 4 (timeline, soil feedback, several ponds) are done, and Stage 5 (the regional view: the economic case) is built.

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
.venv/bin/python scripts/fetch_region.py         # Stage 5: council area, herd, grazing land, town climates, vectors
.venv/bin/python scripts/find_sites_region.py    # Stage 5: site-finder over the whole council area (~20 min)
.venv/bin/python scripts/fetch_dams.py           # Stage 5: dam catchments and gauge inflows (~20 min)
.venv/bin/python scripts/make_region_flowgrid.py # ponds anywhere: 10 m flow tiles, region roads/rail/reserves (~10 min)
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

## How the simulation works (Stage 3)

`js/sim/` holds pure functions (no DOM), tested with `node --test`. For one pond
it runs every day of the SILO record (1990 to yesterday, about 13,500 days, in
~30 ms) for the system and an unirrigated baseline paddock on the same weather:

- **Pond**: a truncated pyramid from surface area, depth, batter and shape, so the
  water surface shrinks as it drains. In: runoff by surface (sealed, gravel, rail,
  pasture) with wetness-dependent initial losses and an intense-day boost, delayed
  seepage from the catchment's deep drainage, and rain on the water surface.
  Out: evaporation (pan × 0.8 × current surface), seepage over the wetted area,
  stock drinking, pumping and spill.
- **Energy**: PV from daily radiation, a battery carried between days, and pump
  energy from head and efficiency. The transfer pump runs first, then the
  sprinkler pump.
- **Soil and pasture**: a bucket per zone; green above 50% of plant-available
  water, dormant after more than 14 days below 20%. Frost dormancy (3 of the last
  7 days below 2 °C) is counted separately and never against the system.
- **Control**: Smart (irrigate below 50% of PAW, top up to 80%, skip after more
  than 5 mm in 2 days) or Simple.
- **Results**: survival target (zero drought-kill days across the record) and
  reliability, value of extra green days (with drought hay prices during dry
  spells), capital cost with researched prices (still unconfirmed), payback.

**Calibration** (`js/sim/calibration.js`, SPEC §7.7). The owner's gully ponds
fill only when about 10 mm falls within a couple of hours on wet ground, not
when 10 mm falls over a day. SILO is daily, so pasture runoff is worked out on a
seasonal share of each day's rain falling in its heaviest burst (60% summer, 30%
winter); roads shed all their rain. A 10 mm burst on wet ground then fills the
30 kL pond from 1.25–1.5 ha, while a day-long 10 mm doesn't. The calibrated
model's yearly pasture runoff is about 2.4%, and the site-finder uses the same
(2.5%). With no stock drinking, the ponds emptying in about a month of autumn
needs ~28 mm/day seepage through the gully (eroded gullies often cut into
leakier subsoil); the results show what a designed pond would do if it leaked
like that.

**Value of a green day** follows the SPEC Stage 5 method by default: pasture grown
(kg DM/ha/day by season) × utilisation, priced as the hay it replaces, with
drought prices during dry spells. The SPEC §8.1 stocking-rate options remain.

**Road reserve.** Ponds belong on private land beside the drain outlet, not in
the road reserve (SPEC §11). The site-finder keeps each pond's footprint (its
radius: designed ponds are round) plus a setback outside road-type parcels, road
surfaces and the rail corridor. In the designer the pond and the irrigated
paddock can be dragged, the paddock starts on the side away from roads, and the
pond warns if it reaches into a reserve or the watercourse buffer.

## Timeline, soil feedback and several ponds (Stage 4)

**Soil feedback** (`js/sim/soil.js`). Each zone (irrigated, baseline, and the
catchment if *Catchment improves* is on) carries soil organic matter (SOM) and
root depth. SOM rises in years the pasture is mostly green and falls in years
it is mostly dormant, between a floor and a ceiling. Each 1% of SOM adds
plant-available water, and higher SOM lets more rain soak in, so less runs off.
Roots deepen through green seasons and die back after drought. All rates are
placeholders with ranges. With the defaults, a 2.5 ML pond at a typical site
takes the paddock from 2.0% to about 2.9% SOM over the 36-year record. The
unwatered paddock also drifts up, to about 2.6%, because the 2.0% start sits
below what these rates settle at. The gap between the two is the pond's effect.
Turn *Soil feedback* off to compare.

**Flow grid** (`data/flowgrid.png`, made by `find_sites.py`). One byte per 2 m
cell holds the D8 flow direction and the surface type (pasture, sealed, gravel
or rail). The browser traces each pond's catchment uphill from its footprint,
stopping at other ponds. A pond whose catchment holds another pond is in series:
the upper pond's spill flows into it. Soil types come from the QLD soils layer,
with water-holding capacity looked up by soil order. The CSIRO soil grid needs a
TERN API key, so it isn't used.

**Several ponds.** Place ponds from a site card or with *Place pond*, and drag
them and their paddocks. Each pond has its own size, paddock, tank, solar and
battery, and the farm card adds them up. Simulations run in a Web Worker so the
page stays smooth.

**Pond score** (0–100): Water 50%, Pasture 30%, Money 20%. A broken rule (road
reserve, watercourse buffer, the 5 ML limit) caps the score at 40. Each part
opens into its own figures, and those open into the settings behind them.

**Progressive disclosure.** At first you see the score, the rules and five
essentials: pond size, irrigated area, tank, solar and battery. *More* settings
sit in collapsed sections. *Advanced* (panel tools) shows the rest, including
calibration. The site-finder's weights sit under *Fine-tune*, and the less-used
layers sit under *More layers*.

**Timeline.** Play the record day by day at several speeds, drag the range, or
use the arrow keys. Pond water levels, the paddock's green or dry state and an
SOM heat map follow the date. *Split* puts the system on one side and the
no-pond baseline on the other, with a draggable divider.

**Energy order and drought reserve.** Each day the pump first lifts the water
needed for today's watering, then waters, then tops up the tank. Smart control
keeps half the pond as a drought reserve and only draws on it to keep pasture
alive (below 25% of plant-available water). Without this, a bigger tank could
make reliability worse.

**Optimiser.** It answers three questions:
- *How much land?* The largest paddock that survives every drought, found by
  bisection.
- *Cheapest kit?* It tries all 252 mixes of pond size, solar, tank and battery
  and plots cost against reliability.
- *Add ponds?* It adds the next-best unconnected sites within 1 km, one at a
  time.

**Save, snapshot and tour.** The design autosaves in this browser. *Save* and
*Load* use a JSON file. *Snapshot* saves a PNG of the map with the score card.
*Tour* walks through seven steps and is offered on the first visit. A saved
design holds pond coordinates, so keep it private if it points to your own
block.

**Round ponds.** Designed ponds are round: a truncated cone, the most common
farm-dam shape, used as the approximation (a site inspection sets the real
outline). A 2.5 ML pond, 2.5 m deep with 3:1 batters, is about 43 m across at
the water line. Its true radius (21.5 m) drives the map footprint, the
catchment, the buffer and reserve checks and both site-finders. Only the
owner's existing gully ponds stay rectangular, for calibration.

## Region-wide sites (Stage 5, first part)

`fetch_region.py` gathers the regional inputs:
- **Council area:** Southern Downs Regional, 7,089 km².
- **Cattle (ABS):** 76,660 head in 2020–21 and 81,937 in 2015–16. The
  2020–21 count came straight after the 2019 drought, so 2015–16 sets the top
  of the herd range.
- **Grazing land:** QLUMP maps 513,729 ha as grazing. ABS counts 324,459 ha
  "mainly used for grazing" on agricultural holdings, a narrower definition.
- **Hay:** 21,665 t grown in 2020–21 (ABS).
- **Climate:** SILO daily climate for Warwick (median 594 mm/yr), Stanthorpe
  (767), Killarney (686) and Allora (623), plus Cunningham (597). Each site
  uses the nearest one.

`find_sites_region.py` runs the Stage 2 site-finder (the same code, via
`find_sites.analyse`) over the whole council area. It works in 342 tiles of
5 km at 5 m, each with a 500 m margin so catchments crossing a tile edge are
traced. Where a tile is part LiDAR, the 30 m data is fused onto the LiDAR as
in Stage 1. Gaps on the NSW side are filled from the nearest value first.
`score_region.mjs` then applies the default filters and scores with the
browser's own code and keeps the best site within 50 m.

Result with default settings:
- 719,051 sampled spots, 19,878 pass the filters, **8,778 sites** (round
  ponds; see below).
- **3,765 sites are on LiDAR and 5,013 on 30 m elevation only.** The coarse
  sites are approximate: 30 m data can't see road drains well. LiDAR covers
  about half the council area.
- **Most spots fail on:** too far from road or rail, or a catchment too
  small to fill a pond.
- **Sites by climate:** Stanthorpe 3,224, Cunningham 2,561, Warwick 1,668,
  Killarney 730, Allora 595.

**Check against Stage 2.** Inside the Cunningham box the 5 m run finds 96
sites to the 2 m run's 68. 58 of the 68 have a 5 m site within 100 m, and
8 of the 2 m top 10 do. So the coarser grid finds the same places but
ranks them differently. Use the regional sites for counts and patterns, and
the Cunningham view for choosing a spot.

**Watercourses across the region.** Regulatory watercourses and drainage
features (WIM) for the whole council area ship as
`data/region/watercourses_wim.geojson` (simplified to about 5 m; about 1 MB
sent) and draw like the Cunningham ones, with the no-go buffer.
Topographic watercourses and reservoirs beyond Cunningham (124,000 lines,
too many to ship) are drawn live by the QLD map service in the theme's water
colour. Unassessed WIM lines stay Cunningham-only.

**Terrain across the region.** In 3D, and for the hillshade, the map uses free
global terrain tiles (Mapzen terrain tiles on AWS Open Data, about 30 m detail)
anywhere in the region. When you zoom in on Cunningham, it switches to the
LiDAR-built tiles. Contours beyond Cunningham come live from the QLD Contours
service: 5 m from LiDAR where it exists (Killarney town and the Scenic Rim
edge included), 10 m from SRTM elsewhere, and 1 m from LiDAR when the 1 m
setting is chosen and you zoom in. Up close in Cunningham the app's own LiDAR
contours and hillshade show instead, so nothing doubles up.

**Property boundaries across the region.** Outside the Cunningham box, from
zoom 12, boundaries are drawn live by the QLD cadastre service: outlines
only, with labels off, so no lot/plan numbers appear and none are stored in
this repo. They aren't clickable there; Cunningham keeps its clickable
boundaries for "Select this property".

**Ponds anywhere in the region.** Place a pond anywhere, or use "Place
pond here" on a region-wide site, and it gets the full designer:
- **Catchment:** traced on 10 m flow-direction tiles for the whole council
  area (`data/region/flowgrid/`, 342 tiles of 5 km, 11 MB in all). Only the
  tiles around the pond load, about 0.4 MB. Ponds whose tiles overlap share
  one grid, so the series and spill checks still work.
- **Climate:** from the nearest town (Warwick, Stanthorpe, Killarney, Allora
  or Cunningham), shown in the Water section.
- **Road-reserve check:** against the region's road parcels, roads and rail
  (`data/region/road_parcels.geojson`, `roads.geojson`, `rail.geojson`; no
  parcel identifiers).
- **Watercourse buffer:** against the region-wide watercourses.
- **Soil:** typical outside Cunningham, where soil mapping isn't loaded.

Ponds inside the Cunningham box keep the 2 m grid and exact data. The
timeline's rain line is still Cunningham's.

**Opening view.** The app opens in the Region view the first time, then in
whichever view was used last (remembered in this browser).

Switch on **Region-wide sites** (left panel) to load them. The map then zooms
out to the whole council area, with a glow where sites cluster and dots from
zoom 10.5. Coarse sites are drawn fainter and marked "≈".

## The regional view (Stage 5)

Switch the right panel from **Farm** to **Region**. Move the slider to choose
how many ponds are built. It takes the best sites first: those whose pond adds
the most feed in droughts.

**How it works** (`js/region.js`, run in a Web Worker):
- **Groups:** the 8,778 sites fall into 80 groups by climate point, catchment
  yield and how much road they drain.
- **Representative ponds:** one pond per group, with the default kit, runs day
  by day from 1990.
- **Feed counted:** growth on days the watered paddock is green and the
  unwatered one isn't, × grazing utilisation.
- **Drought days:** days when at least half the climate points have been dry
  for over 30 days. On those days the whole ration is bought in, so pond
  feed replaces hay at the drought price.
- **Capital and upkeep:** spent at the start and again each asset life;
  upkeep every year.
- **Destocking:** an optional curve, results shown both ways.

**What it shows**, with the defaults:
- **Drought feed:** with 1,000 ponds, under 0.1% of the herd's drought feed;
  with all 8,778, about 0.1%.
- **Worst drought:** the longest regional drought ran 82 days from July 2019.
  By then the ponds have run dry, so watering only keeps paddocks alive and
  they grow next to nothing. No number of sites carries even 25% of the herd
  through it ("not reachable").
- **Money:** 1,000 ponds cost about $34m (about $34k each) and avoid about
  500 t of hay (about $0.3m) over 37 years. Net for the region over the
  record: about −$105m.
- **What would it take?** To carry a quarter of the herd through that drought:
  about 44,000 ha kept green, needing about 114 GL in store when it starts.
  All 8,778 ponds hold about 22 GL when full, though they would catch about
  122 GL in an average year. **Storage, not catchment, is the limit.**
- **Water taken from downstream.** 1,000 ponds would catch about 22 GL/yr,
  3–4% of the council area's runoff (about 520–690 GL/yr from gauge runoff
  depths).
  - **Leslie Dam:** 62–74 GL/yr inflow; the ponds take about 1.5%.
  - **Connolly Dam:** an estimate (no usable gauge), 10–13 GL/yr; about 2–3%.
  - **Storm King Dam:** 4–7 GL/yr, and the ponds would take **15–24%**. The
    panel warns, since that is the most likely objection to building at
    scale. The traced outline is larger than the published catchment, so
    this errs high.

**Water data.** The BoM water storage site (bom.gov.au) is blocked from
this environment (403), so `fetch_dams.py` uses the QLD water-monitoring
service instead:
- Runoff depth comes from the gauges above Leslie Dam (Sandy Creek at Granite
  Hills, 1994–2000) and Storm King Dam (Quart Pot Creek at Upper Eukey,
  1938–62), with gauge catchments traced at 10 m.
- That depth is multiplied by each dam's published catchment area (Leslie
  603, Storm King 93, Connolly 134 km²).
- The dam outlines, used to tell which ponds sit above which dam, are traced
  at 30 m. Leslie's matches its published area. The two smaller dams' outlines
  come out larger, because D8 routing joins neighbouring valleys on the flat
  granite plateau.

The records are old or short, so treat these figures as the order of
magnitude.

**Not modelled:** drought hay prices would rise less if the region bought less
hay (a second-order effect). Hay and all costs are unconfirmed placeholders.

## Data credits

Daily climate from SILO (Queensland Government), CC BY 4.0. Queensland Government spatial data (cadastre, Watercourse Identification Map,
hydrography, roads, rail, land use, elevation, imagery), © State of
Queensland, CC BY 4.0. Esri World Imagery © Esri and partners. Full source
details are listed in the app's **Data sources** panel (from
`data/manifest.json`).

Built with MapLibre GL JS (BSD-3), Turf.js (MIT), Inter, Space Grotesk and
Noto Sans (SIL OFL).
