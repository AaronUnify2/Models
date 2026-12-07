# Bushfire Watchtowers 3D

Live Queensland fire incidents and NASA satellite hotspots on a 3D terrain
map, with your own watchtowers, wind arrows, ember cones and warnings. It uses
the same 3D view and "night-time land survey" look as the
[Southern Downs Ponds](../southern-downs-ponds/) model.

One self-contained page: [`index.html`](index.html). No build step.

On GitHub Pages (served from `main`) it is at
`https://<user>.github.io/Models/bushfire-watchtowers/`.

## What it shows

- **QFD incidents** (Queensland Fire Department ESCAD feed, refreshed every
  5 minutes) as flickering flames standing on the land, with a heat glow
  draped over the terrain. Going fires are bigger and brighter than patrolled
  ones or permitted burns. Crashes and rescues are plain pins.
- **Incident list** in the right panel, nearest to your watchtowers first
  (or Going first). Pick one and the camera flies to a low 3D view of it.
- **NASA FIRMS hotspots** (last 48 h). It tries NOAA-21, then NOAA-20,
  Suomi-NPP and MODIS, and uses the first that has data.
- **Wind and ember cones** from Open-Meteo, for QFD fires and hotspot areas.
  A cone reaches as far as the wind travels in an hour, 25° either side of
  downwind, plus 3 km either side of its centre line.
- **Watchtowers** you place (tap the map or use your location). Warnings
  appear when a fire is within 10 km or a tower is inside an ember cone.
  Towers and notes are kept in this browser only.
- **3D terrain** from the free Mapzen terrain tiles on AWS (1.5× height),
  over dimmed Queensland aerial photos (Esri imagery fills their gaps), Esri
  imagery, or a dark street map.

The page opens flat; the mountain button tilts it into 3D.

## Differences from the 2D page

Based on `Maps/Bushfire/Watchtowers.html` in UnifyVersion1, with these
changes besides the 3D view:

- Distances, cones and ember checks use true distances on the globe. The 2D
  page measured in Web Mercator units, which at Warwick's latitude made a
  "1 km" cone about 0.88 km long.
- NASA hotspots try the NOAA satellites first (Suomi-NPP returns nothing as
  of December 2026), and MODIS confidence percentages are read properly.
- Watchtowers are saved separately from the 2D page.

This map is a guide only. In an emergency call 000 and follow official warnings.
