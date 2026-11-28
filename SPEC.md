# Southern Downs Pond Model: Project Spec

A browser-based tool for designing small off-stream ponds that catch runoff beside existing road and rail drainage, and for simulating how a solar-pumped tank and sprinkler system can keep pasture alive through dry spells. Over the years, the living pasture should build soil organic matter so the land itself holds more water.

- **Owner:** Aaron (Southern Downs, QLD)
- **Purpose:** Personal curiosity and exploration. It is not a council or regulatory tool.
- **First test area:** the Cunningham area, west of Warwick, QLD 4370 (general area only; no specific property in the public repo)
- **Stack:** Plain HTML, CSS and JavaScript web app (no framework required), plus offline data-prep scripts
- **Status:** Scoped and ready to build in stages (see §10). Stages 1–4 cover one area; stage 5 scales up to the whole region's herd and hay economics.

---

## 1. The idea in one paragraph

Southern Downs pasture dies back twice a year, in summer heat and winter cold, and what's missing both times is water. Rain that falls on roads and rail corridors is shed quickly through existing drains and culverts. Small ponds dug next to those drains could catch some of it. A solar pump moves water from the pond into a tank, and a second pump runs sprinklers on the nearby pasture, carrying it further into each dry spell. Pasture kept alive year round grows deeper roots and builds topsoil and organic matter. The soil becomes more sponge-like, so the land, not just the pond, stores more water every year. The model should show:

1. Where the good pond sites are
2. How much each pond, tank and battery setup can deliver
3. What it costs
4. How the soil improves over the years

---

## 2. Regulatory rules the model must respect

These rules come from two earlier research chats (February 2026 and October 2026). They are **not legal advice**. Every number below must be an adjustable setting, with the default shown.

| Rule | Default | Notes |
|---|---|---|
| Max pond capacity (limited capacity overland flow works, accepted development) | **5 ML per pond** | Applies in both the Condamine–Balonne and Border Rivers plan areas, which cover all of Southern Downs. The 5 ML figure came from an *older* version of the water plan's definition, so it needs checking against the current Water Regulation 2016 Schedule 9 and accepted development requirements (WSS/2022/6191). |
| Ponds must not be connected | Enforced | Works "connected, physically or by any device that can transfer water, to other storage" don't count as separate. The model must flag any two ponds that share a pipe, pump or overflow path, including ponds fed from the same culvert in series. |
| No ponds on a mapped watercourse | Enforced | A pond on a watercourse needs a licence at any size. Exclude these spots outright. |
| Buffer from mapped watercourses | **50 m (placeholder)** | No official setback distance was found. Keep it user-adjustable from 0 to 500 m. |
| Stock and domestic route | Optional mode | An alternative where pond size is set by the property's stock and household water needs (worksheet on the notification form). |
| Notification | Info only | Notify the department within 60 days of completing the works. |
| Council approval | Info only | Southern Downs planning scheme may require Operational Works approval for excavation. Show this as a "check with council" note. |

**Design intent:** keep every pond inside the accepted development path so no extra agencies are involved: off-watercourse, catching overland flow only, 5 ML or less, and not connected to any other storage.

Sources to cite in the app's "About" panel:
- Business Queensland, Overland flow: https://www.business.qld.gov.au/industries/mining-energy-water/water/authorisations/overland-flow
- Notification form for accepted development works to take overland flow: https://www.rdmw.qld.gov.au/__data/assets/pdf_file/0013/145003/w2f082-notif-sa-works-olf.pdf
- Water Regulation 2016, Schedule 9 (AustLII)

---

## 3. Data sources

All of these are free public Queensland and Australian government services. **Prepare data offline** with scripts in `scripts/`, write the results to `data/`, and have the web app read only local files. That keeps the app fast, avoids CORS problems and works offline.

| Layer | Source | Endpoint (verify layer IDs before use) |
|---|---|---|
| Elevation (DEM, for contours and flow analysis) | QLD Elevation DEM, 1 m LiDAR where available | `https://spatial-img.information.qld.gov.au/arcgis/rest/services/Elevation/QldDem/ImageServer` (use `exportImage` to get a GeoTIFF for the area of interest). Alternative: `Elevation/DEM_TimeSeries_AllUsers/ImageServer`. Fallback: Geoscience Australia ELVIS (`elevation.fsdf.org.au`). |
| Property boundaries (cadastre) | QLD Land Parcel Property Framework | `https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/LandParcelPropertyFramework/MapServer` (query the parcel layer with an envelope, `f=geojson`) |
| Mapped watercourses (regulatory) | Watercourse Identification Map | `https://spatial-gis.information.qld.gov.au/arcgis/rest/services/InlandWaters/WatercourseIdentificationMap/MapServer` |
| Watercourses and water bodies (topographic, for context) | QLD hydrographic features | `https://spatial-gis.information.qld.gov.au/arcgis/rest/services/InlandWaters/WaterCoursesAndBodies/MapServer` |
| Roads | QLD Roads and Tracks | `https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Transportation/RoadsAndTracks/MapServer` |
| Rail | QLD transport features | `https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Transportation/OtherTransport/MapServer` (confirm which layer is railways) |
| Land use (grazing, cropping, residential and so on) | QLUMP, Queensland Land Use – Current | `https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/LandUse/MapServer/0` |
| Council zoning (as on a rates notice) | Southern Downs planning scheme | Optional, stage 4+. Find the council's or state's planning scheme zoning service. |
| Soils | QLD soil and land resource data | Optional, stage 4+. Linked from data.qld.gov.au "Queensland soil and land resource data web map service". |
| Satellite imagery | Basemap tiles | Esri World Imagery tiles, or QLD Globe imagery services. Include attribution. |
| Daily climate (rainfall, evaporation, radiation, temperature) | SILO, Queensland Government | DataDrill point API at the site's coordinates: https://www.longpaddock.qld.gov.au/silo/api-documentation/reference. Needs an email address as the username. Pull 1990 to present. Variables: `daily_rain`, `evap_pan` (or `evap_morton_lake`), `radiation`, `max_temp`, `min_temp`. |

### Network access needed in the Claude Code environment
Add these hosts to the allowlist:
- `spatial-img.information.qld.gov.au`
- `spatial-gis.information.qld.gov.au`
- `www.longpaddock.qld.gov.au`
- `elevation.fsdf.org.au` (fallback DEM)
- `www.abs.gov.au` (regional cattle numbers, stage 5)
- Basemap tile host, for example `server.arcgisonline.com` (this is only needed by the browser, not by the scripts)

### Area of interest
- **Default view: the Cunningham area in general, never one specific property.** The repo and the published site are public, so no lot/plan, address or "home" parcel goes in the code, data file names, commits or docs.
- Build the default area of interest from the Cunningham locality boundary (QLD locality boundaries service), or a box of about 5 × 5 km around the locality's centre (roughly −28.17, 151.87; confirm from the locality boundary). The map opens at that extent with no parcel highlighted.
- **Private local option:** a gitignored file `config.local.json` can hold a personal `focus_lotplan` for Aaron's own use. If present, the scripts may use it to tighten the area of interest; the app must never display or label it as "home". Add `config.local.json` to `.gitignore` in the first commit and include a `config.local.example.json` with an empty value.
- All scripts take `--bbox minLon,minLat,maxLon,maxLat`, so other areas can be added later.
- Working projection: GDA2020 / MGA Zone 56 (EPSG:7856) for analysis; WGS84 (EPSG:4326) GeoJSON for the browser.

---

## 4. Repository layout

```
southern-downs-ponds/
├── SPEC.md                 ← this file
├── README.md               ← how to run, data credits
├── index.html              ← the app
├── css/app.css
├── js/
│   ├── main.js             ← app bootstrap, state
│   ├── map.js              ← map + layer toggles + timeline control
│   ├── sitefinder.js       ← loads precomputed candidates, scoring with live weights
│   ├── designer.js         ← right-panel pond designer UI
│   ├── sim/
│   │   ├── engine.js       ← daily simulation loop (pure functions, no DOM)
│   │   ├── pond.js         ← pond geometry + water balance
│   │   ├── energy.js       ← solar, battery, pump energy
│   │   ├── soil.js         ← soil water bucket + organic matter feedback
│   │   └── cost.js         ← capital + running costs
│   └── config/defaults.js  ← every assumption, with units + source notes
├── data/                   ← generated, committed (small) or gitignored (large)
│   ├── aoi.geojson
│   ├── contours_1m.geojson / contours_5m.geojson
│   ├── dem_hillshade.png (+ bounds json)
│   ├── flowacc.png      (+ bounds json, optional visual)
│   ├── parcels.geojson
│   ├── watercourses_wim.geojson
│   ├── roads.geojson, rail.geojson
│   ├── landuse.geojson
│   ├── candidates.geojson  ← site-finder output
│   └── climate_silo.json   ← daily series
├── scripts/                ← Python data prep (run in Claude Code, not in browser)
│   ├── fetch_dem.py
│   ├── fetch_vectors.py
│   ├── fetch_climate.py
│   ├── make_contours.py
│   ├── find_sites.py
│   └── requirements.txt    ← rasterio, numpy, shapely, geopandas, pysheds (or whitebox), requests
└── tests/
    └── sim.test.js         ← engine unit tests (node --test)
```

Hosting: GitHub Pages straight from the repo root. No build step.

Map library: **MapLibre GL JS** (preferred, smooth heat map and raster overlays) or Leaflet. Pin an exact version from a CDN.

---

## 5. User interface

Three-panel layout, full viewport height.

### Left panel: map layers
Toggle each layer on or off, with an opacity slider for rasters:
- Satellite imagery (basemap on/off)
- Hillshade
- Contours (1 m / 5 m interval switch)
- Property boundaries (with lot/plan label on hover)
- Mapped watercourses (regulatory) and their buffer zone (shaded "no-go" band)
- Watercourses and water bodies (topographic)
- Roads, rail
- Land use (colour by class; grazing highlighted)
- Flow accumulation (where water gathers)
- Site-finder candidates (coloured by score)
- Soil organic matter heat map (simulation output)
- Irrigated area footprints

Below the layers, add **site-finder settings**: watercourse buffer (m), maximum distance to road or rail (m), minimum catchment area, "grazing land only" checkbox, "within selected property only" checkbox, and score weights.

### Centre: map
- Click a candidate to inspect its score breakdown; click "Place pond here" to create a pond.
- Or click anywhere in "Place pond" mode. Show a warning (not a block) if the spot is inside a watercourse buffer or on a mapped watercourse.
- The irrigated area is drawn as a circle or polygon next to the pond and can be dragged and resized.
- **Timeline control** docked at the bottom of the map: play/pause, speed (day/week/month per tick), a scrubber across the simulated years, and the current date with rainfall shown for that day.
- Small status badge per pond: pond % full, tank % full, pasture state (green / stressed / dormant).

### Right panel: pond designer
This panel is for the selected pond.
- **Pond:** surface area (m²), depth (m), batter slope (1:3 default), resulting capacity (ML) with a warning above 5 ML. Catchment area and runoff type (road seal, gravel road, rail ballast, pasture), auto-filled from the site-finder and editable.
- **Tank:** capacity (kL), overflow destination (drop-down: none / dry patch / back to pond is *disallowed*, see §2 connection rule).
- **Transfer pump:** flow rate (L/min), head (m), efficiency.
- **Pressure pump and sprinklers:** flow rate, operating pressure, irrigated area (ha).
- **Power:** PV array (W), battery (kWh), inverter or controller efficiency.
- **Control logic:** "Simple" (irrigate whenever the tank has water) or "Smart" (irrigate only when soil water drops below a trigger, default 50% of plant-available water; also skip if more than 5 mm of rain fell in the last 2 days).
- **Results card:** a pass/fail badge for the year-round survival target (§8) with reliability %, feed or agistment saved per year and payback years (§8.1), then capital cost, litres delivered per day (average and in a dry spell), extra green days per year compared with no irrigation, days the system ran dry, ML captured per year, ML lost to evaporation, and soil organic matter now vs. start.
- **Compare:** run the same pond against a "no system" baseline on the same climate record, and show a small chart of soil water and pasture state over time.

---

## 5A. Visual design: make it look as good as it works

This is a pragmatic tool, but how it looks matters: a beautiful time-lapse of a paddock turning green is what makes the idea land with anyone you show it to. The design direction is **"night-time land survey"**: a dark, quiet landscape where water and living soil are the only things that glow.

### 5A.1 Principles
1. **The land is the hero.** The map fills the screen; the panels float over it and stay out of the way.
2. **Colour means something.** Only three things get strong colour: **water** (cyan), **living soil and pasture** (green), and **dry or dead ground** (ochre). Everything else is muted grey or neutral.
3. **A few big numbers, not walls of data.** Each panel leads with 2–3 large headline figures; detail opens on demand.
4. **Motion tells the story.** Movement shows water and time passing, and never just decorates.

### 5A.2 Colour tokens
Define these as CSS custom properties on `:root`, with a light theme override (`[data-theme="light"]`) for daytime or printing. Dark is the default.

| Token | Dark | Purpose |
|---|---|---|
| `--bg` | `#0d1110` | App background behind panels |
| `--panel` | `rgba(18, 24, 22, 0.72)` | Glass panel fill (with `backdrop-filter: blur(14px)`) |
| `--panel-border` | `rgba(255,255,255,0.08)` | Hairline panel edges |
| `--text` | `#e8ece9` | Primary text |
| `--text-dim` | `#8d9a94` | Labels, secondary text |
| `--water` | `#4fd1e8` | Ponds, tanks, flow lines, rain (with a soft glow) |
| `--soil-dry` | `#b8833f` | Dry or dormant ground (ochre) |
| `--soil-mid` | `#8a9a3c` | Recovering ground (olive) |
| `--soil-live` | `#3fbf6a` | Living pasture and high organic matter (eucalypt green) |
| `--warn` | `#f2b84b` | Buffer warnings, 5 ML limit approaching |
| `--danger` | `#e5604f` | Rule broken (on a watercourse, connected ponds) |
| `--contour` | `rgba(220, 230, 225, 0.22)` | Contour lines (index contours at 0.4) |

**Soil heat map ramp:** `--soil-dry` → `--soil-mid` → `--soil-live`, with perceptually even steps. Check it against colour-blind simulation (deuteranopia) and add a brightness change as well as hue, so the gradient reads even without colour.

### 5A.3 Typography
Load from Google Fonts:
- **Headings and big numbers:** *Space Grotesk* (600). Technical and modern, a touch of character.
- **Body and labels:** *Inter* (400/500).
- **Figures in tables and readouts:** Inter with `font-variant-numeric: tabular-nums`, so numbers don't jiggle while the timeline plays.

Headline figures are 32–40 px; labels are 11–12 px uppercase with letter-spacing 0.06em in `--text-dim`.

### 5A.4 The map
- **Basemap:** satellite imagery desaturated to about 30% and darkened (MapLibre raster `saturation -0.7`, `brightness-max 0.55`), with the hillshade blended over it, so the terrain reads in 3D without competing with the data.
- **3D terrain (optional toggle):** MapLibre terrain from the DEM with a slight exaggeration (1.5×) and a tilted camera. Very striking for showing how water funnels into the pond sites.
- **Contours:** thin, low-contrast lines; every fifth (index) contour slightly brighter, with elevation labels that appear only when zoomed in.
- **Watercourses:** `--water` at low opacity; the buffer is a soft red-hatched band, so "no-go" is obvious at a glance.
- **Roads and rail:** pale grey; rail dashed. Road drainage points are small cyan dots.
- **Site-finder candidates:** pulsing rings sized by score; the top five get a numbered badge. Hovering shows a mini score card.
- **Ponds:** cyan shapes whose fill level animates with the simulated volume; tanks are small cylinder icons with a fill bar.
- **Irrigated zones:** outlined in green; the heat map sits inside them.

### 5A.5 Panels
- Floating glass cards, 16 px from the screen edges, 14 px corner radius, collapsible to an icon rail so the map can go full-screen.
- **Left (layers):** each layer row has a small colour swatch, a toggle, and an opacity slider that appears on hover.
- **Right (designer):** a small **live schematic** at the top (pond → pump → tank → pump → sprinklers, drawn in SVG). Pipes animate with flowing dashes when a pump runs that day; the battery icon shows its charge; the sun icon dims on cloudy days. This makes the system's logic visible at a glance.
- Under the schematic: three headline figures, **"ML held"**, **"Hectares kept green"** and **"Extra green days / yr"**, then collapsible sections for inputs and costs.

### 5A.6 Timeline: the "money shot"
- Docked at the bottom of the map as a slim glass bar.
- Behind the scrubber, a **rainfall sparkline** (cyan bars) and a **green-days band** (ochre-to-green strip) for the whole record, so you can see droughts and recoveries before you press play.
- When it plays:
  - **Rain days:** a brief, subtle rain-streak overlay on the map and ripples on the ponds.
  - **Pond and tank levels** animate smoothly between days.
  - **The heat map cross-fades** from ochre towards green as soil organic matter builds over the years.
  - **Headline numbers count up** smoothly.
- **Before/after split view:** a draggable vertical slider on the map comparing "no ponds" (left) with "with ponds" (right) for the same date. This is the single most persuasive view in the app.
- Speed presets: 1 day/tick, 1 week/tick, 1 month/tick; keyboard space to play/pause, arrow keys to step.

### 5A.7 Charts
- Small, clean line and area charts (for example, pond volume, soil water and baseline vs. system), with no heavy gridlines and direct labels instead of legends.
- Use the same colour meanings as the map: water cyan, living green, dry ochre.
- A vertical cursor syncs with the timeline position.

### 5A.8 Motion rules
- Easing `cubic-bezier(0.2, 0.8, 0.2, 1)`, 200–400 ms for UI changes; slower (600–900 ms) for fills and cross-fades.
- Respect `prefers-reduced-motion`: turn off rain streaks, pulsing and count-ups; keep instant updates.
- Keep it smooth: aim for 60 fps while playing. Precompute the daily simulation before playback, so the timeline only reads results and never recalculates during animation.

### 5A.9 Nice extras
- **Share snapshot:** export the current map view, with the headline numbers and date overlaid, as a PNG.
- **Story mode:** a short guided tour (5–6 steps) that flies the camera through finding a site, designing a pond and playing 10 years forward. Good for showing people the idea in under a minute.
- **Empty states with personality:** for example, "No ponds yet. Click a glowing site to start."

### 5A.10 Responsive
- Desktop first (three panels). On tablets, the panels become drawers. On phones, the map is full-screen with a bottom sheet for the selected pond, and the timeline stays docked. No horizontal scroll.

### 5A.11 Design acceptance
- Screenshots of the default view, a playing timeline and the before/after split each look like they could go on a project landing page.
- All text meets WCAG AA contrast on the glass panels in both themes.
- The heat map ramp reads correctly in a colour-blind simulation.

---

## 6. Site-finder (offline script, `scripts/find_sites.py`)

Goal: find places where the land naturally funnels water (where contours meet) that are off watercourses and close to existing road or rail drainage.

1. **Prepare the DEM:** reproject to EPSG:7856, resample to 2 m (1 m LiDAR is overkill for 4 × 4 km), and fill depressions.
2. **Flow direction and accumulation:** use D8 (pysheds or WhiteboxTools). Accumulation × cell area = upstream catchment area (m²) per cell.
3. **Expected fill per year** for each cell: catchment × median annual rainfall × runoff coefficient. Runoff coefficient is higher if the catchment contains road or rail surface (rasterise roads with a typical width of 6–8 m sealed or 5 m gravel; rail corridor 10 m).
4. **Candidate cells:** catchment between `min_catchment` (enough to fill a 1 ML pond in a median year) and `max_catchment` (above this it's effectively a stream; it also guards against unmapped watercourses). Local slope ≤ 8%.
5. **Exclusions:** on or within the buffer of a mapped watercourse (WIM layer), inside the road reserve itself, or on non-rural land use (residential, conservation, etc., configurable).
6. **Road drainage points:** find where flow lines with catchment above a threshold cross a road or rail line. These approximate culverts and table drain outlets. Add a bonus for candidates within 20–100 m downslope of one.
7. **Score (0–100)** as a weighted sum, with weights adjustable in the UI:
   - Catchment fit (does the expected yield fill the pond 1–3 times per year?)
   - Distance to road or rail (closer is better, beyond `max_road_dist` scores zero)
   - Near a road drainage point (bonus)
   - Land use is grazing or pasture
   - Gentle slope (cheaper digging, larger pond per m³ moved)
   - Inside the selected property
8. **De-duplicate:** keep the best cell within each 50 m radius (non-maximum suppression).
9. **Output** `candidates.geojson` with properties: `score`, `catchment_m2`, `expected_ML_per_yr`, `dist_road_m`, `dist_watercourse_m`, `near_drain_point`, `landuse`, `slope_pct`, `parcel_id`.

The browser re-scores candidates live when the weights change, so the raw factors must be stored, not just the score.

---

## 7. Simulation engine (`js/sim/`)

This is a daily time step, driven by the SILO climate record (1990 to present), all in plain JavaScript functions with no DOM access so it's testable in Node.

### 7.1 Pond water balance (per day)
```
inflow_m3   = rain_mm/1000 × catchment_m2 × runoff_coef(rain_mm, surface)
evap_m3     = evap_pan_mm/1000 × pan_coef × surface_area_at(volume)
seepage_m3  = seep_mm_per_day/1000 × wetted_area_at(volume)
transfer_m3 = min(pump capacity today, energy allows, volume available, tank space)
volume      = clamp(volume + inflow − evap − seepage − transfer, 0, capacity)   // excess spills
```
- `runoff_coef`: simple threshold model. Below an initial loss (sealed road 1 mm, gravel 5 mm, pasture 15–25 mm depending on soil wetness) nothing runs off; above it a continuing fraction runs off (sealed 0.85, gravel 0.5, pasture 0.15–0.35).
- Pond geometry: a truncated pyramid from surface area, depth and batter slope, so surface area shrinks as the pond drains (this matters a lot for evaporation).
- Defaults: `pan_coef` 0.8; seepage 1 mm/day (heavy clay; Aaron's dug ponds hold water well).

### 7.2 Energy
```
pv_kWh_today = pv_kW × (radiation_MJ_m2 / 3.6) × performance_ratio(0.75)
pump_kWh_per_m3 = 9.81 × total_head_m / (3600 × pump_eff)
```
The battery state of charge carries over between days. The transfer pump runs first (to fill the tank while there's sun), then the pressure pump. Both are limited by energy, rated flow × max run hours, and the water available.

### 7.3 Tank
Capacity in kL. The transfer pump fills it. When it's full, inflow stops; if the "overflow to dry patch" option is chosen, the transfer pump keeps going and the extra is applied to a separate small zone. The overflow never returns to the pond or another storage, to respect the connection rule.

### 7.4 Pasture soil water (bucket model)
For each irrigated zone, plus a non-irrigated baseline zone:
```
PAW_capacity_mm = root_depth_mm × available_water_fraction + SOM_bonus_mm
soil_water += effective_rain + irrigation − ET − drainage
ET = evap_pan × crop_factor(season, 0.6–0.9) × stress_factor(soil_water / PAW_capacity)
```
**Pasture state per day:** green (above 50% PAW), stressed (20–50%), dormant (below 20% for more than N days). Also cold dormancy when `min_temp` falls below about 2 °C for several days (frost). Irrigation can't fix frost, so count frost days separately and don't penalise the system for them.

### 7.5 Soil feedback loop (the core idea)
Keep these deliberately simple and transparent, with every rate an adjustable assumption:
- **Soil organic matter (SOM %)** starts at a baseline (default 2.0%). Each year it rises by `som_gain_rate × (green_days / 365)` and falls by a small decay rate if the pasture is mostly dormant. Default gain at 365 green days is 0.1 %/yr. Cap it at a plausible maximum (default 6%).
- **Water-holding bonus:** each +1% SOM adds `mm_per_pct_som` to PAW capacity. Default 10 mm (≈100,000 L/ha), a widely quoted but debated figure; range 4–20 mm in settings.
- **Root depth** grows from 300 mm towards 800 mm with consecutive green seasons, and shrinks slowly after long dormancy.
- **Infiltration:** higher SOM and ground cover reduce pasture runoff (lower runoff coefficient), so more rain soaks in. This also slightly reduces pond inflow from pasture catchments, which is an honest trade-off the model should show.

**Heat map:** divide each irrigated zone (and a ring around it, where overflow and runoff spread) into a 10 m grid. Each cell carries SOM. Cells near sprinkler heads or in the overflow patch receive more water. Render as a MapLibre heat map or raster layer that updates with the timeline.

### 7.6 Outputs per run
Daily series (pond volume, tank volume, battery state, soil water, pasture state, SOM) and annual summaries (ML captured, ML evaporated, ML applied, green days, dry-spell days carried, system-dry days, SOM %). The baseline (no system) runs alongside on the same weather.

### 7.7 Validation against Aaron's real ponds
Aaron has two hand-dug ponds on heavy clay of roughly 30 kL and 20 kL, made by deepening an existing eroded gully. His observations:

- **Fill:** about **10 mm of rain in 24 hours fills a pond from empty to full**, but only when it falls hard enough to get the ground flowing. Light, drawn-out rain doesn't do it.
- **Drawdown:** with no rain, a pond **holds water for about a month** before evaporation takes it down.

What this means for the model:
- **Implied catchment.** Filling 20–30 m³ from 10 mm needs about 2,000–3,000 m² of fully effective catchment, or roughly 1–1.5 ha at a pasture runoff fraction of 0.2. The site-finder's catchment for that gully should land in that range; if not, check the flow analysis or the runoff settings.
- **Rain intensity matters.** Daily totals alone can't tell a downpour from drizzle, so add a simple intensity rule: runoff only after a wetness-dependent initial loss, with a higher loss on dry soil, and optionally an "intense day" boost when daily rain is at least 10 mm. Calibrate so that 10 mm on wet-ish clay roughly fills a 30 kL pond from that catchment.
- **Possible subsurface flow.** "Getting the ground flowing" may include shallow flow through the soil into the gully, not just surface runoff. Model it as a small delayed inflow: a fraction of the infiltrated rain released over the next 1–3 days.
- **Drawdown check.** About a month to drain matches roughly 120–180 mm of combined evaporation and seepage, given summer pan evaporation around 6 mm/day × 0.8. If the model drains a pond of the real depth much faster or slower than a month in a typical dry spell, adjust the seepage default (start at 1 mm/day).
- Still useful to get: approximate depth and surface area of each pond, and whether the month was in summer or winter.

Then check that the pond module, with matching size and catchment, gives similar fill and drawdown times. **Note:** those existing ponds sit in a gully line that may be a watercourse; the model only *validates* against them, and it doesn't treat them as compliant examples.

---

## 8. Cost model (`js/sim/cost.js`)

All prices are in AUD with an "as at" date. They are **placeholders until researched**, so stage 3 includes a quick price check from Australian suppliers, with a source link stored next to each value in `defaults.js`.

| Item | Unit | Placeholder |
|---|---|---|
| Excavation (hired excavator or contractor) | $/m³ moved | 8 |
| Mobilisation | $ per site | 600 |
| Poly tank | $/kL | 120 (sliding scale; bigger tanks are cheaper per kL) |
| Tank pad | $ | 400 |
| Solar panels | $/W | 0.9 |
| Battery (LiFePO4) | $/kWh | 450 |
| Solar transfer pump | $ | 900 |
| Pressure pump | $ | 700 |
| Controller, sensors (soil moisture), wiring | $ | 500 |
| Poly pipe and fittings | $/m | 4 |
| Sprinklers | $/head | 30 |
| Maintenance | % of capital per year | 3 |

Outputs: capital cost; cost per ML captured per year; cost per extra green hectare-day; and simple payback using the value model below.

### 8.1 Value of a green hectare-day (feed and agistment)
A green day on irrigated pasture is worth the feed you don't have to buy, or the extra land you don't have to rent. All of the following are adjustable settings; prices are **placeholders to research** in stage 3 (current Darling Downs and Southern Downs hay and agistment prices, with source links and an "as at" date).

| Setting | Default | Notes |
|---|---|---|
| Stocking rate | 1 head per 5 acres (≈0.49 head/ha) | Generous to the cattle. Property size is a user setting; none is stored in the repo. |
| Cow size | 500 kg | |
| Dry-matter intake | 13 kg/head/day (range 12–15) | About 2.5–3% of body weight |
| Hay price, normal year | $350/t (range 300–400) | Placeholder |
| Hay price, drought | $750/t (range 600–1,000+) | Placeholder; prices often double or more in drought |
| Hay wastage | 15% | Feeding losses |
| Agistment rate | $10/head/week (placeholder) | Paying for extra land instead of buying feed; rates vary widely and need researching |
| Value basis | "Lower of feed or agistment" | Options: feed only, agistment only, lower of the two |

Calculation:
```
feed_cost_per_head_day = intake_kg × (1 + wastage) × hay_price_per_kg
agist_cost_per_head_day = agistment_per_head_week / 7
value_per_head_day     = per chosen basis
value_per_ha_day       = value_per_head_day × stocking_rate_head_per_ha
```
Rough check with the defaults: 13 kg × 1.15 × $0.35 ≈ $5.20/head/day normal, ≈ $11/head/day in drought. At ≈0.49 head/ha that's about **$2.50/ha/day normal and $5.50/ha/day in drought**.

**Drought pricing switch:** use the drought hay price on days inside a dry spell (for example, when the baseline paddock has been dormant more than 30 days), and the normal price otherwise. This is where ponds pay off most, because the green days they add fall exactly when feed is dearest.

Results show: dollars of feed or agistment saved per year (average and in the worst year), and simple payback in years on the capital cost.

**Design target (Aaron's goal): year-round survival.** No dry period that kills the grass, anywhere within the irrigated area. Define it precisely:
- A **drought-kill day** is a day the irrigated pasture is *dormant from lack of water* (soil water below the dormancy threshold for more than N days, default N = 14). Frost dormancy doesn't count, since water can't fix it.
- A design **meets the target** if it has **zero drought-kill days across the whole climate record** (1990 to present, including the 2017–2019 drought). Also report **reliability**: the percentage of years with zero drought-kill days, so a design that fails only in the worst drought is visible as such.
- The aim is survival, not lush growth: irrigation only needs to keep soil water above the survival threshold, which is why "Smart" control logic is the default.

**Optimiser (stage 4)** answers the target in both directions:
1. **"How much land can this keep alive?"** For a placed pond (or set of ponds) and a chosen system, find the **largest irrigated area that meets the target**. Show it as a headline figure, such as "Keeps 0.8 ha alive year-round".
2. **"What does it take to keep this area alive?"** For an area the user sets, sweep pond size (up to 5 ML), number of unconnected ponds, tank size and battery size, and find the **cheapest design that meets the target**. Show a chart of cost vs. reliability, highlighting the cheapest design that reaches 100%.
3. If no design under the rules meets the target for that area, say so plainly and show the best reliability achievable and which droughts break it.

---

## 9. Default assumptions file

`js/config/defaults.js` holds every number above as `{ value, unit, min, max, note, source }`. The UI's "Assumptions" drawer lists them all for editing, plus a "reset to defaults" button. Nothing is hard-coded elsewhere.

---

## 10. Build stages and acceptance criteria

### Stage 1: The map
- Scripts fetch the DEM, parcels, watercourses (both layers), roads, rail and land use for the area of interest, plus contours (1 m and 5 m) and a hillshade.
- `index.html` shows the three-panel layout with working layer toggles on a satellite basemap, with the colour tokens, fonts, glass panels and map styling from §5A in place from the start.
- **Done when:** Aaron can open the GitHub Pages site, see the Cunningham area, and switch contours, boundaries, watercourses, roads, rail and land use on and off.

### Stage 2: The site-finder
- `find_sites.py` produces `candidates.geojson` as in §6.
- Candidates are shown coloured by score. Settings in the left panel re-score live. Clicking a candidate shows the factor breakdown.
- **Done when:** the top-scoring spots in the Cunningham area make sense to Aaron from local knowledge, and none sit on a mapped watercourse or inside the buffer.

### Stage 3: Pond designer and single-pond simulation
- SILO daily climate for the site, 1990 to present.
- Engine modules from §7.1–7.4, plus the cost model with researched prices.
- Right panel works for one pond and shows the results card and a baseline comparison chart.
- Unit tests: mass balance closes (inflow − outflow − Δstorage = 0 each day); energy never goes negative; the pond never exceeds capacity; a pond with zero catchment never fills.
- **Done when:** a 1 ML pond with a sensible tank and battery shows a believable number of extra green days, and the validation in §7.7 roughly matches Aaron's real ponds.

### Stage 4: Time, soil and multiple ponds
- Timeline control with the playback effects from §5A.6 (rain, animated fills, heat map cross-fade, before/after split), soil feedback (§7.5) and the soil organic matter heat map.
- Multiple ponds, each with its own system; the connection-rule check flags shared pipes or overflow paths, and the 5 ML-per-pond check runs for each.
- Design optimiser (§8).
- Optional: council zoning and soils layers; save/load scenarios as JSON (download/upload, plus localStorage for the last session).
- **Done when:** Aaron can place several ponds, press play, and watch green days and soil organic matter build over 10+ years against the baseline.

### Stage 5: Regional view (the economic case)
The bigger point of the project: in a drought, the whole region buys hay at the same time, prices spike, and money flows *out* of the Southern Downs. If enough pasture stays alive, the region buys far less hay and might even sell some to other regions at drought prices, so money flows *in*. Stage 5 scales the single-pond results up to the whole region to test that.

**Inputs (all adjustable, with sources):**
| Input | Source / default |
|---|---|
| Regional cattle herd (head) | ABS *Agricultural Commodities, Australia* by local government area (2020–21 Agricultural Census is the latest with LGA detail; meat cattle + dairy cattle for Southern Downs LGA). **Not yet looked up**: fetch it in this stage and store with source and year. |
| Grazing area (ha) | Sum of grazing land-use classes in the QLUMP layer for the LGA |
| Intake per head | 13 kg DM/day (from §8.1) |
| Pasture growth on a green irrigated day | kg DM/ha/day by season, placeholder: summer 30, autumn 20, winter 5, spring 25. Research typical Darling Downs improved and native pasture rates. |
| Grazing utilisation | 50% of growth eaten (the rest stays as cover and builds soil) |
| Representative pond | Results from the single-pond engine: hectares kept alive year-round per pond, run at several climate points (Warwick, Stanthorpe, Killarney, Allora) to capture rainfall differences across the region |
| Pond count | Slider, from 0 up to the number of candidate sites the site-finder finds region-wide (see "Region-wide site-finder" below) |
| Hay prices | Normal and drought prices from §8.1 |

**Calculations, day by day over the climate record:**
```
herd_demand_kgDM        = herd × intake
pond_feed_kgDM          = ponds × ha_kept_alive_per_pond × growth(season) × utilisation   (on dry-spell days only, counted as extra over baseline)
drought_gap_kgDM        = herd_demand − baseline pasture supply   (on dry-spell days)
share_of_herd_fed_by_ponds = pond_feed / herd_demand
hay_avoided_t           = min(pond_feed, drought_gap) / 1000 / (1 − wastage)
dollars_kept_in_region  = hay_avoided_t × hay_price(day)          (drought price on dry-spell days)
surplus_t               = max(0, pond_feed − drought_gap) / 1000 → potential hay export
dollars_from_exports    = surplus_t × hay_price(day) × export_net_fraction (default 0.7, after cutting, baling, freight)
```

**Headline outputs:**
- **% of the regional herd that ponds could carry through a drought** without bought-in hay
- **Ponds needed** to carry 25%, 50%, 75% and 100% of the herd through the worst drought on record (or "not reachable with the available sites" if so)
- **Hay imports avoided** (tonnes and $) per drought year, and over the full record
- **Net money flow for the region**: avoided hay purchases + potential exports − capital and running cost of the ponds, shown as a running total over the years
- Total capital cost for the region and cost per head carried

**Visuals:** a regional map with the candidate sites glowing; a "money flow" chart showing dollars leaving the region for hay in each drought year, with and without ponds; and a herd gauge showing the share fed from grass vs. hay.

**Honest checks the regional view must show:**
- **Water taken from downstream.** Sum the ML captured by all ponds and compare it with estimated catchment runoff and with inflows to Leslie Dam, Storm King Dam and Connolly Dam where they're downstream. Show this as a percentage, and warn if it gets large. This is the most likely objection to scaling up, so face it head-on.
- **Herds shrink in droughts.** Destocking means real demand drops; include an optional destocking curve and show results both ways.
- **Prices respond.** If the region buys less hay, drought prices locally may rise less; this is a second-order effect, so note it and don't model it in version one.

### Region-wide site-finder
Run the site-finder (§6) across the whole Southern Downs LGA at a coarser resolution (5 m DEM where available, otherwise the 1-second national DEM) and in tiles, to count and rank candidate sites near roads and rail. This sets the realistic maximum pond count for stage 5 and finds the best road and rail corridors. Do the processing offline; ship only the candidate points and summary tiles to the browser.

### Later ideas (not scoped)
- **Statewide extension.** The data layers (cadastre, watercourses, roads, rail, land use, elevation) cover all of Queensland, and SILO covers all of Australia, so the tool could test other regions. What changes is the rules: the 5 ML limit belongs to the Condamine–Balonne and Border Rivers plans. Add a rules table keyed by water plan area (looked up from the water plan boundaries layer), with each area's overland flow limits and sources, and fall back to "rules unknown here" when not yet researched. Elevation detail is also coarser in some western areas.
- The local-spending rates-discount policy model (parked).

---

## 11. Known limitations to show in the app

- The soil feedback rates are illustrative, not calibrated. Research on how fast pasture builds organic matter varies widely.
- The 5 ML limit and the buffer distance are unconfirmed for current rules; check with the department before digging.
- Catching road runoff may raise road reserve, council or Transport and Main Roads questions (access, drain modification). Ponds should sit on private land beside the drain outlet, not in the road reserve.
- Road runoff can carry sediment, hydrocarbons and tyre-wear particles; a sediment trap or grassed swale before the pond is good practice.
- The DEM's flow paths miss culverts unless they're modelled; the "road drainage point" step is an approximation and needs on-ground checking.

---

## 12. Open questions for Aaron

1. ~~Area to centre on~~ **Answered:** the Cunningham area in general (see §3, area of interest).
2. ~~Pond behaviour~~ **Answered:** about 10 mm of heavy rain fills one from empty, and it holds water for about a month without rain (see §7.7). Still useful: depth, surface area, and the season of that month.
3. ~~Target~~ **Answered:** year-round survival, with no dry period that kills the grass within the irrigated area (see §8).
4. ~~Value of a green day~~ **Answered:** use a stocking rate of 1 head per 5 acres, valued at feed (hay) or agistment cost, with drought pricing (see §8.1). Real local prices still need researching.
