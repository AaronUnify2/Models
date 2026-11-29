// Every assumption the model uses, in one place, with units, a plausible
// range and a source note. The Assumptions drawer lists these for editing.
// Nothing numeric that affects results is hard-coded elsewhere.
//
// placeholder: true marks values that are unconfirmed (rules and prices);
// the UI labels them as such.
//
// Stage 1 only needs the rules shown on the map. Later stages add pond,
// energy, soil and cost assumptions here (SPEC §7–§9).

export const ASSUMPTIONS = {
  watercourse_buffer_m: {
    value: 50,
    unit: 'm',
    min: 0,
    max: 500,
    step: 10,
    label: 'Watercourse buffer',
    group: 'Water rules',
    placeholder: true,
    note: 'Distance from a mapped (WIM) watercourse treated as no-go for ponds. ' +
      'No official setback distance was found, so this is a placeholder.',
    source: 'SPEC §2, from research chats (Feb and Oct 2026). Not legal advice.',
  },
  max_pond_capacity_ML: {
    value: 5,
    unit: 'ML',
    min: 0.5,
    max: 20,
    step: 0.5,
    label: 'Max pond capacity',
    group: 'Water rules',
    placeholder: true,
    note: 'Limited-capacity overland flow works (accepted development), per pond, in the ' +
      'Condamine–Balonne and Border Rivers plan areas. The 5 ML figure comes from an older ' +
      'water plan definition and needs checking against Water Regulation 2016 Sch 9 and WSS/2022/6191.',
    source: 'Business Queensland, Overland flow; Water Regulation 2016 Sch 9 (to confirm).',
  },

  // ---------------------------------------------------------------- site-finder (live)
  sf_max_road_dist_m: {
    value: 200, unit: 'm', min: 0, max: 500, step: 10,
    label: 'Max distance to road or rail', group: 'Site-finder',
    note: 'Sites further than this from a road or rail surface are left out, and closeness scores ' +
      'fall to zero at this distance. The idea is to catch runoff from existing road and rail drainage.',
    source: 'SPEC §6 (max_road_dist); default chosen for Stage 2.',
  },
  sf_road_setback_m: {
    value: 5, unit: 'm', min: 0, max: 50, step: 1, placeholder: true,
    label: 'Setback from road reserve', group: 'Site-finder',
    note: 'The pond\'s whole footprint must sit on private land at least this far outside the road reserve or rail corridor, ' +
      'beside the drain outlet rather than in it. Council or Transport and Main Roads may want more.',
    source: 'SPEC §11 (ponds belong on private land beside the drain outlet, not in the road reserve); distance unconfirmed.',
  },
  sf_min_fills_per_yr: {
    value: 1, unit: 'fills/yr', min: 0, max: 3, step: 0.1,
    label: 'Min fills per median year', group: 'Site-finder',
    note: 'Smallest catchment worth considering: its expected median-year runoff must fill the ' +
      'reference pond at least this many times (SPEC: "enough to fill a 1 ML pond in a median year").',
    source: 'SPEC §6 step 4 (min_catchment).',
  },
  sf_max_catchment_ha: {
    value: 50, unit: 'ha', min: 5, max: 300, step: 5,
    label: 'Max catchment', group: 'Site-finder',
    note: 'Above this a flow line is effectively a stream (and may be an unmapped watercourse), ' +
      'so it is left out.',
    source: 'SPEC §6 step 4 (max_catchment); default is a judgement for Southern Downs gullies.',
  },
  sf_max_slope_pct: {
    value: 8, unit: '%', min: 1, max: 15, step: 0.5,
    label: 'Max ground slope', group: 'Site-finder',
    note: 'Slope across a pond-sized footprint (about 20 m). Steeper ground means more digging for ' +
      'less storage; the gentle-slope score falls to zero here.',
    source: 'SPEC §6 step 4 (local slope ≤ 8%).',
  },
  sf_reference_pond_ML: {
    value: 2.5, unit: 'ML', min: 0.1, max: 5, step: 0.1,
    label: 'Reference pond size', group: 'Site-finder',
    note: 'Pond size used to judge catchment fit (does the yield fill it 1–3 times a year?) and ' +
      'the footprint kept clear of the watercourse buffer.',
    source: 'Owner\'s default pond size (2.5 ML), Nov 2026; SPEC §6 step 4 used 1 ML.',
  },
  sf_pond_avg_depth_m: {
    value: 1.5, unit: 'm', min: 0.5, max: 3, step: 0.1,
    label: 'Pond average depth', group: 'Site-finder',
    note: 'Footprint ≈ volume ÷ average depth (a 2.5 ML pond at 1.5 m is about 1,670 m²; at 2:1 that is roughly 58 × 29 m). ' +
      'Average depth is below the maximum because of the battered sides. The buffer and road-reserve checks keep half the footprint\'s diagonal clear.',
    source: 'Judgement; refined by the pond geometry in Stage 3.',
  },
  sf_drain_min_m: {
    value: 20, unit: 'm', min: 0, max: 100, step: 5,
    label: 'Drain bonus from', group: 'Site-finder',
    note: 'Sites at least this far downslope of a road drainage point (along the flow path) get the ' +
      'drain bonus. Too close and the pond would sit in the road drain itself.',
    source: 'SPEC §6 step 6 (20–100 m downslope).',
  },
  sf_drain_max_m: {
    value: 100, unit: 'm', min: 20, max: 100, step: 5,
    label: 'Drain bonus to', group: 'Site-finder',
    note: 'Sites up to this far downslope of a road drainage point get the drain bonus. ' +
      'Flow paths are traced 100 m downslope offline, so 100 m is the maximum.',
    source: 'SPEC §6 step 6 (20–100 m downslope).',
  },

  // ---------------------------------------------------------------- score weights
  w_catchment: { value: 30, unit: 'pts', min: 0, max: 100, step: 5, label: 'Catchment fit', group: 'Score weights',
    note: 'Expected yield fills the reference pond 1–3 times a year (full marks), tapering to zero at half a fill and at 6 fills.',
    source: 'SPEC §6 step 7; weight is a judgement.' },
  w_road: { value: 25, unit: 'pts', min: 0, max: 100, step: 5, label: 'Close to road or rail', group: 'Score weights',
    note: 'Full marks beside a road or rail surface, falling to zero at the max distance.',
    source: 'SPEC §6 step 7; weight is a judgement.' },
  w_drain: { value: 15, unit: 'pts', min: 0, max: 100, step: 5, label: 'Near a drain point', group: 'Score weights',
    note: 'Bonus for sites in the downslope window below an approximate culvert or table-drain outlet.',
    source: 'SPEC §6 steps 6–7; weight is a judgement.' },
  w_landuse: { value: 15, unit: 'pts', min: 0, max: 100, step: 5, label: 'Grazing land', group: 'Score weights',
    note: 'Land use mapped as grazing (native vegetation, modified or irrigated pastures).',
    source: 'SPEC §6 step 7; weight is a judgement.' },
  w_slope: { value: 15, unit: 'pts', min: 0, max: 100, step: 5, label: 'Gentle slope', group: 'Score weights',
    note: 'Full marks on flat ground, falling to zero at the max slope.',
    source: 'SPEC §6 step 7; weight is a judgement.' },
  w_property: { value: 10, unit: 'pts', min: 0, max: 100, step: 5, label: 'Inside selected property', group: 'Score weights',
    note: 'Only counts once you select a property by clicking it on the map.',
    source: 'SPEC §6 step 7; weight is a judgement.' },

  // ---------------------------------------------------------------- runoff (annual screening)
  median_annual_rain_mm: {
    value: 597, unit: 'mm', min: 300, max: 1200, step: 1,
    label: 'Median annual rainfall', group: 'Runoff (yearly estimate)',
    note: 'Median of complete calendar years 1990–2025 at the SILO grid point nearest the area centre ' +
      '(10th–90th percentile 406–944 mm; 2019 had 167 mm).',
    source: 'SILO DataDrill, -28.15, 151.80 (data/climate_summary.json).',
  },
  runoff_pasture: {
    value: 0.025, unit: 'fraction', min: 0.01, max: 0.3, step: 0.005,
    label: 'Pasture runoff (yearly)', group: 'Runoff (yearly estimate)',
    note: 'Share of a year\'s rain that runs off grazed clay pasture. The calibrated daily runoff model gives 2.4% over 1990–2026 here, ' +
      'because pasture only runs off in intense bursts on wet ground (as the owner observes). It leans on the burst-share assumptions, so treat it as approximate; ' +
      'catchment-scale figures for the Condamine are a few percent.',
    source: 'Calibrated daily model, Stage 3 (js/sim/calibration.js); SPEC §7.7.',
  },
  runoff_sealed: {
    value: 0.8, unit: 'fraction', min: 0.5, max: 0.95, step: 0.01,
    label: 'Sealed road runoff (yearly)', group: 'Runoff (yearly estimate)',
    note: 'Share of rain on sealed road that runs off over a year (initial losses ~1 mm per storm).',
    source: 'SPEC §7.1 (continuing fraction 0.85, less initial losses).',
  },
  runoff_gravel: {
    value: 0.45, unit: 'fraction', min: 0.2, max: 0.7, step: 0.01,
    label: 'Gravel road runoff (yearly)', group: 'Runoff (yearly estimate)',
    note: 'Share of rain on gravel road that runs off over a year.',
    source: 'SPEC §7.1 (continuing fraction 0.5, less initial losses).',
  },
  runoff_rail: {
    value: 0.35, unit: 'fraction', min: 0.1, max: 0.7, step: 0.01,
    label: 'Rail corridor runoff (yearly)', group: 'Runoff (yearly estimate)',
    note: 'Ballast is porous, but the formation beneath sheds water to the corridor drains.',
    source: 'Judgement; SPEC §7.1 lists rail ballast as a surface type.',
  },

  // ---------------------------------------------------------------- site-finder data prep (offline)
  road_width_sealed_m: {
    value: 7, unit: 'm', min: 5, max: 10, step: 0.5, offline: true,
    label: 'Sealed road width', group: 'Data prep (re-run scripts to change)',
    note: 'Width used to draw sealed roads when working out how much of a catchment is road surface. ' +
      'Highways get 1.5 m extra.',
    source: 'SPEC §6 step 3 (6–8 m sealed).',
  },
  road_width_unsealed_m: {
    value: 5, unit: 'm', min: 3, max: 8, step: 0.5, offline: true,
    label: 'Gravel road width', group: 'Data prep (re-run scripts to change)',
    note: 'Width used to draw unsealed roads.', source: 'SPEC §6 step 3 (5 m gravel).',
  },
  rail_corridor_m: {
    value: 10, unit: 'm', min: 5, max: 30, step: 1, offline: true,
    label: 'Rail corridor width', group: 'Data prep (re-run scripts to change)',
    note: 'Width of the rail formation and ballast that sheds water.', source: 'SPEC §6 step 3 (10 m).',
  },
  rail_reserve_width_m: {
    value: 30, unit: 'm', min: 10, max: 100, step: 5, offline: true,
    label: 'Rail corridor reserve width', group: 'Data prep (re-run scripts to change)',
    note: 'Width of land treated as rail reserve for the pond setback. Corridor parcels are not identified in the cadastre data, so the line is widened to a typical corridor.',
    source: 'Judgement; QLD rail corridors are commonly 20–40 m wide.',
  },
  drain_point_merge_m: {
    value: 40, unit: 'm', min: 0, max: 100, step: 5, offline: true,
    label: 'Merge drain points within', group: 'Data prep (re-run scripts to change)',
    note: 'Crossings closer than this are treated as one drainage point (the one with the biggest ' +
      'catchment), so a flow line weaving along a road is not counted as several culverts.',
    source: 'Implementation detail.',
  },
  drain_point_min_catchment_ha: {
    value: 0.5, unit: 'ha', min: 0.1, max: 5, step: 0.1, offline: true,
    label: 'Drain point min catchment', group: 'Data prep (re-run scripts to change)',
    note: 'A flow line crossing a road or rail line counts as a drainage point (approximate culvert or ' +
      'table-drain outlet) once its catchment reaches this size.',
    source: 'SPEC §6 step 6; threshold is a judgement.',
  },
  candidate_min_catchment_ha: {
    value: 0.5, unit: 'ha', min: 0.05, max: 2, step: 0.05, offline: true,
    label: 'Candidate pre-filter: min catchment', group: 'Data prep (re-run scripts to change)',
    note: 'Generous pre-filter so the live settings have room to work. Must stay below what the ' +
      'smallest live settings could ask for.',
    source: 'Implementation detail.',
  },
  candidate_max_catchment_ha: {
    value: 300, unit: 'ha', min: 50, max: 2000, step: 10, offline: true,
    label: 'Candidate pre-filter: max catchment', group: 'Data prep (re-run scripts to change)',
    note: 'Generous pre-filter; must be at least the top of the live Max catchment slider.',
    source: 'Implementation detail.',
  },
  candidate_spacing_m: {
    value: 40, unit: 'm', min: 10, max: 50, step: 2, offline: true,
    label: 'Candidate spacing', group: 'Data prep (re-run scripts to change)',
    note: 'Flow lines are sampled about this often (largest catchment per block), plus every 25 m below ' +
      'drainage points. The browser then keeps the best site within 50 m.',
    source: 'Implementation detail.',
  },
  // ================================================================ STAGE 3: one pond and its system
  // ---------------------------------------------------------------- pond
  pond_size_ML: { value: 2.5, unit: 'ML', min: 0.25, max: 10, step: 0.25, label: 'Pond size', group: 'Pond',
    note: 'How much the pond holds when full. The surface area follows from this, the depth, the batter slope and the shape.',
    source: 'Owner\'s default pond size (2.5 ML), Nov 2026.' },
  pond_surface_area_m2: { value: 1520, unit: 'm²', min: 50, max: 6000, step: 10, label: 'Pond surface area (full)', group: 'Pond', derived: true,
    note: 'Water surface when full. Worked out from the pond size, depth, batter and shape; shown for reference.',
    source: 'Derived from pond size.' },
  pond_depth_m: { value: 2.5, unit: 'm', min: 0.5, max: 5, step: 0.1, label: 'Pond depth', group: 'Pond',
    note: 'Maximum water depth. Deeper ponds lose less to evaporation per ML stored.', source: 'Judgement for a dug off-stream pond.' },
  pond_batter: { value: 3, unit: 'H:1V', min: 0, max: 5, step: 0.25, label: 'Batter slope', group: 'Pond',
    note: 'Side slope, horizontal per vertical (3 = 1:3). Flatter batters are safer for stock but hold less.', source: 'SPEC §5 (1:3 default).' },
  pond_aspect: { value: 2, unit: 'L:W', min: 1, max: 8, step: 0.5, label: 'Pond length ÷ width', group: 'Pond',
    note: 'Shape of the pond at the surface. Long narrow ponds have more wetted side wall for the same volume.', source: 'Judgement.' },
  pan_coef: { value: 0.8, unit: '×pan', min: 0.6, max: 0.95, step: 0.01, label: 'Pond evaporation factor', group: 'Pond',
    note: 'Open-water evaporation as a share of Class A pan evaporation.', source: 'SPEC §7.1 (0.8).' },
  seepage_mm_day: { value: 1, unit: 'mm/day', min: 0, max: 40, step: 0.5, label: 'Seepage', group: 'Pond',
    note: 'Loss through the bed and sides, applied over the wetted area (floor and batters). Heavy clay holds well (~1 mm/day); ' +
      'gully ponds with cracked or sandy walls can lose far more. See the calibration note.',
    source: 'SPEC §7.1 (1 mm/day on heavy clay); confirmed by the owner (Nov 2026) for a properly built pond with a compacted clay floor and batters.' },
  stock_head: { value: 0, unit: 'head', min: 0, max: 100, step: 1, label: 'Stock drinking from the pond', group: 'Pond',
    note: 'Cattle watering directly from the pond. Each head takes the daily amount below.', source: 'Off by default.' },
  stock_L_per_head_day: { value: 50, unit: 'L/head/day', min: 20, max: 120, step: 5, label: 'Water per head', group: 'Pond',
    note: 'Drinking water for a 500 kg cow; more in hot weather.', source: 'Typical beef cattle water needs (40–70 L/day).' },

  // ---------------------------------------------------------------- daily runoff
  il_sealed_mm: { value: 1, unit: 'mm', min: 0, max: 5, step: 0.5, label: 'Sealed road initial loss', group: 'Runoff (daily model)',
    note: 'Rain needed before a sealed surface starts running off.', source: 'SPEC §7.1.' },
  cf_sealed: { value: 0.85, unit: 'fraction', min: 0.5, max: 0.95, step: 0.01, label: 'Sealed road runoff fraction', group: 'Runoff (daily model)',
    note: 'Share of rain beyond the initial loss that runs off.', source: 'SPEC §7.1.' },
  il_gravel_mm: { value: 5, unit: 'mm', min: 0, max: 15, step: 0.5, label: 'Gravel road initial loss', group: 'Runoff (daily model)',
    note: 'Rain needed before a gravel road starts running off.', source: 'SPEC §7.1.' },
  cf_gravel: { value: 0.5, unit: 'fraction', min: 0.2, max: 0.8, step: 0.01, label: 'Gravel road runoff fraction', group: 'Runoff (daily model)',
    note: 'Share of rain beyond the initial loss that runs off.', source: 'SPEC §7.1.' },
  il_rail_mm: { value: 5, unit: 'mm', min: 0, max: 20, step: 0.5, label: 'Rail corridor initial loss', group: 'Runoff (daily model)',
    note: 'Ballast soaks up the first few millimetres.', source: 'Judgement.' },
  cf_rail: { value: 0.4, unit: 'fraction', min: 0.1, max: 0.8, step: 0.01, label: 'Rail corridor runoff fraction', group: 'Runoff (daily model)',
    note: 'Share of rain beyond the initial loss that reaches the corridor drains.', source: 'Judgement.' },
  il_pasture_wet_mm: { value: 2, unit: 'mm', min: 0, max: 15, step: 0.5, label: 'Pasture initial loss (wet soil)', group: 'Runoff (daily model)',
    note: 'On clay that is already wet, little rain is needed before it runs off. Calibrated so 10 mm on wet ground roughly fills the owner\'s 30 kL gully pond from ~1.25 ha.',
    source: 'Calibrated to the owner\'s ponds (SPEC §7.7).' },
  il_pasture_dry_mm: { value: 20, unit: 'mm', min: 5, max: 50, step: 1, label: 'Pasture initial loss (dry soil)', group: 'Runoff (daily model)',
    note: 'Dry, cracked clay soaks up a lot before any runoff. Between wet and dry, the loss scales with soil wetness.', source: 'SPEC §7.1 (15–25 mm); calibrated with the wet value (SPEC §7.7).' },
  cf_pasture_wet: { value: 0.3, unit: 'fraction', min: 0.1, max: 0.5, step: 0.01, label: 'Pasture runoff fraction (wet)', group: 'Runoff (daily model)',
    note: 'Share of rain beyond the initial loss that runs off wet pasture.', source: 'SPEC §7.1 (0.15–0.35); calibrated (SPEC §7.7).' },
  cf_pasture_dry: { value: 0.15, unit: 'fraction', min: 0.05, max: 0.35, step: 0.01, label: 'Pasture runoff fraction (dry)', group: 'Runoff (daily model)',
    note: 'Share of rain beyond the initial loss that runs off dry pasture.', source: 'SPEC §7.1 (0.15).' },
  burst_frac_summer: { value: 0.6, unit: 'fraction', min: 0.2, max: 1, step: 0.05, label: 'Heaviest burst share (summer)', group: 'Runoff (daily model)',
    note: 'SILO rain is daily only, but pasture runs off only when rain comes hard. This is the share of a summer day\'s rain assumed to fall in its heaviest ' +
      'couple of hours (summer storms are short and convective). Pasture runoff is worked out on that burst.',
    source: 'Judgement; calibrated with the owner\'s observation (SPEC §7.7): ~10 mm within a couple of hours fills the gully ponds, 10 mm over a day doesn\'t.' },
  burst_frac_winter: { value: 0.3, unit: 'fraction', min: 0.1, max: 1, step: 0.05, label: 'Heaviest burst share (winter)', group: 'Runoff (daily model)',
    note: 'The same for mid-winter, when rain is frontal and drawn out. Varies smoothly between summer and winter.',
    source: 'Judgement; see summer value.' },
  intense_day_mm: { value: 10, unit: 'mm', min: 5, max: 50, step: 1, label: 'Intense burst threshold', group: 'Runoff (daily model)',
    note: 'Bursts of at least this much rain get the boost below: the ground is flowing.', source: 'SPEC §7.7 (owner: ~10 mm within a couple of hours).' },
  intense_boost: { value: 1.15, unit: '×', min: 1, max: 2, step: 0.05, label: 'Intense burst boost', group: 'Runoff (daily model)',
    note: 'Multiplies the pasture runoff fraction for intense bursts (capped at 0.95).', source: 'SPEC §7.7; calibrated.' },
  subsurface_fraction: { value: 0.3, unit: 'fraction', min: 0, max: 1, step: 0.05, label: 'Delayed seepage into the gully', group: 'Runoff (daily model)',
    note: 'Share of the catchment\'s deep drainage (rain the soil can\'t hold, so only after wet spells) that seeps out into the gully over the next few days ("getting the ground flowing").',
    source: 'SPEC §7.7; placeholder.' },
  subsurface_days: { value: 3, unit: 'days', min: 1, max: 7, step: 1, label: 'Delayed seepage spread over', group: 'Runoff (daily model)',
    note: 'Days the delayed seepage is released over.', source: 'SPEC §7.7 (1–3 days).' },

  // ---------------------------------------------------------------- tank and pumps
  tank_kL: { value: 27, unit: 'kL', min: 1, max: 200, step: 0.5, label: 'Tank capacity', group: 'Tank and pumps',
    note: 'Poly tank filled by the transfer pump. 27 kL is a common size around Warwick.', source: 'Owner, Nov 2026.' },
  dry_patch_m2: { value: 200, unit: 'm²', min: 20, max: 2000, step: 10, label: 'Dry patch area', group: 'Tank and pumps',
    note: 'Small zone watered by tank overflow when "overflow to dry patch" is chosen.', source: 'Judgement.' },
  transfer_flow_Lmin: { value: 40, unit: 'L/min', min: 5, max: 200, step: 5, label: 'Transfer pump flow', group: 'Tank and pumps',
    note: 'Rated flow of the solar pump lifting pond water to the tank.', source: 'Typical small DC solar transfer pump.' },
  transfer_head_m: { value: 8, unit: 'm', min: 1, max: 40, step: 1, label: 'Transfer pump head', group: 'Tank and pumps',
    note: 'Total head: lift from pond to tank top plus pipe friction.', source: 'Judgement.' },
  transfer_eff: { value: 0.35, unit: 'fraction', min: 0.15, max: 0.7, step: 0.01, label: 'Transfer pump efficiency', group: 'Tank and pumps',
    note: 'Wire-to-water efficiency of a small solar pump.', source: 'Typical small DC pumps 30–45%.' },
  transfer_max_hours: { value: 6, unit: 'h/day', min: 1, max: 12, step: 0.5, label: 'Transfer pump max hours', group: 'Tank and pumps',
    note: 'Hours a day the transfer pump can run (sun hours).', source: 'Judgement.' },
  pressure_flow_Lmin: { value: 60, unit: 'L/min', min: 10, max: 300, step: 5, label: 'Sprinkler pump flow', group: 'Tank and pumps',
    note: 'Flow of the pressure pump feeding the sprinklers.', source: 'Typical small pressure pump.' },
  pressure_kPa: { value: 250, unit: 'kPa', min: 100, max: 600, step: 10, label: 'Sprinkler pressure', group: 'Tank and pumps',
    note: 'Operating pressure at the sprinklers (100 kPa ≈ 10 m of head).', source: 'Typical impact sprinklers 200–350 kPa.' },
  pressure_extra_head_m: { value: 3, unit: 'm', min: 0, max: 30, step: 1, label: 'Extra head to the paddock', group: 'Tank and pumps',
    note: 'Lift and pipe friction between the tank and the sprinklers.', source: 'Judgement.' },
  pressure_eff: { value: 0.45, unit: 'fraction', min: 0.2, max: 0.75, step: 0.01, label: 'Sprinkler pump efficiency', group: 'Tank and pumps',
    note: 'Wire-to-water efficiency of the pressure pump.', source: 'Typical small pumps.' },
  pressure_max_hours: { value: 6, unit: 'h/day', min: 1, max: 24, step: 0.5, label: 'Sprinkler pump max hours', group: 'Tank and pumps',
    note: 'Hours a day the sprinklers can run.', source: 'Judgement.' },
  irrigated_area_ha: { value: 0.5, unit: 'ha', min: 0.05, max: 5, step: 0.05, label: 'Irrigated area', group: 'Tank and pumps',
    note: 'A small rotation paddock that cattle move on and off.', source: 'Owner, Nov 2026.' },
  irrigation_efficiency: { value: 0.8, unit: 'fraction', min: 0.5, max: 0.95, step: 0.01, label: 'Sprinkler efficiency', group: 'Tank and pumps',
    note: 'Share of pumped water that reaches the soil (the rest is lost to wind drift and evaporation).', source: 'Typical sprinklers 70–85%.' },

  // ---------------------------------------------------------------- power
  pv_W: { value: 1000, unit: 'W', min: 0, max: 10000, step: 50, label: 'Solar panels', group: 'Power',
    note: 'Peak rating of the PV array.', source: 'Owner, Nov 2026 (1 kW).' },
  battery_kWh: { value: 5, unit: 'kWh', min: 0, max: 50, step: 0.5, label: 'Battery', group: 'Power',
    note: 'Usable LiFePO4 storage carried between days.', source: 'Owner, Nov 2026 (5 kWh).' },
  battery_min_soc: { value: 0.1, unit: 'fraction', min: 0, max: 0.5, step: 0.05, label: 'Battery reserve', group: 'Power',
    note: 'Charge kept in reserve (not used for pumping).', source: 'Judgement.' },
  performance_ratio: { value: 0.75, unit: 'fraction', min: 0.5, max: 0.9, step: 0.01, label: 'Solar performance ratio', group: 'Power',
    note: 'Real output ÷ rated output (heat, dust, wiring and controller losses).', source: 'SPEC §7.2 (0.75).' },
  controller_eff: { value: 0.92, unit: 'fraction', min: 0.7, max: 0.99, step: 0.01, label: 'Controller / inverter efficiency', group: 'Power',
    note: 'Losses between the battery or panels and the pump motors.', source: 'Judgement.' },

  // ---------------------------------------------------------------- control
  smart_trigger: { value: 0.5, unit: '× PAW', min: 0.2, max: 0.9, step: 0.05, label: 'Smart: irrigate below', group: 'Control',
    note: 'Smart control irrigates when soil water drops below this share of plant-available water (PAW).', source: 'SPEC §5 (50% of PAW).' },
  smart_target: { value: 0.8, unit: '× PAW', min: 0.4, max: 1, step: 0.05, label: 'Smart: top up to', group: 'Control',
    note: 'When it irrigates, smart control aims to bring soil water up to this share of PAW.', source: 'Judgement.' },
  smart_reserve_frac: { value: 0.5, unit: 'fraction', min: 0, max: 0.9, step: 0.05, label: 'Smart: drought reserve below', group: 'Control',
    note: 'When pond and tank together fall below this share of their capacity, smart control switches to survival watering (below), holding water back for the drought ahead. 0 turns it off.',
    source: 'Judgement; SPEC §8 (the aim is survival, not lush growth). At 50%, bigger tanks raise reliability as expected; without it, a bigger tank keeps grass greener but spends the drought water.' },
  smart_survival_trigger: { value: 0.25, unit: '× PAW', min: 0.1, max: 0.5, step: 0.05, label: 'Smart: survival watering below', group: 'Control',
    note: 'In drought-reserve mode, irrigate only when soil water falls below this share of PAW (just above the dormant line), topping up by 10%.',
    source: 'Judgement; SPEC §7.4 (dormant below 20%).' },
  smart_skip_rain_mm: { value: 5, unit: 'mm', min: 0, max: 30, step: 1, label: 'Smart: skip after rain of', group: 'Control',
    note: 'Smart control skips irrigating if more than this fell over the recent days below.', source: 'SPEC §5 (5 mm in 2 days).' },
  smart_skip_days: { value: 2, unit: 'days', min: 1, max: 7, step: 1, label: 'Smart: rain look-back', group: 'Control',
    note: 'Days of recent rain checked before irrigating.', source: 'SPEC §5 (2 days).' },

  // ---------------------------------------------------------------- soil and pasture
  root_depth_mm: { value: 500, unit: 'mm', min: 200, max: 1200, step: 50, label: 'Root depth (soil feedback off)', group: 'Soil and pasture',
    note: 'Fixed root depth used only when soil feedback is switched off. With feedback on, roots start shallower and grow with green seasons.',
    source: 'Judgement for established pasture on clay.' },
  awc_fraction: { value: 0.15, unit: 'mm/mm', min: 0.08, max: 0.22, step: 0.01, label: 'Available water per mm of soil', group: 'Soil and pasture',
    note: 'Plant-available water held per mm of root zone. Heavy clays are about 0.12–0.18.', source: 'Typical Darling Downs clays.' },
  et_stress_point: { value: 0.5, unit: '× PAW', min: 0.2, max: 0.8, step: 0.05, label: 'Water stress begins below', group: 'Soil and pasture',
    note: 'Below this share of PAW, pasture water use slows in proportion.', source: 'Common bucket-model choice.' },
  crop_factor_summer: { value: 0.9, unit: '× pan', min: 0.5, max: 1.1, step: 0.05, label: 'Pasture water use, mid-summer', group: 'Soil and pasture',
    note: 'Pasture water use as a share of pan evaporation in January; varies smoothly through the year.', source: 'SPEC §7.4 (0.6–0.9).' },
  crop_factor_winter: { value: 0.6, unit: '× pan', min: 0.3, max: 0.9, step: 0.05, label: 'Pasture water use, mid-winter', group: 'Soil and pasture',
    note: 'Pasture water use as a share of pan evaporation in July.', source: 'SPEC §7.4 (0.6–0.9).' },
  green_threshold: { value: 0.5, unit: '× PAW', min: 0.3, max: 0.8, step: 0.05, label: 'Green above', group: 'Soil and pasture',
    note: 'Pasture counts as green when soil water is above this share of PAW.', source: 'SPEC §7.4 (50%).' },
  dormant_threshold: { value: 0.2, unit: '× PAW', min: 0.05, max: 0.4, step: 0.05, label: 'Dormant below', group: 'Soil and pasture',
    note: 'Below this share of PAW for longer than the days below, pasture is dormant from lack of water.', source: 'SPEC §7.4 (20%).' },
  kill_days: { value: 14, unit: 'days', min: 3, max: 60, step: 1, label: 'Days to drought dormancy', group: 'Soil and pasture',
    note: 'A drought-kill day is a day dormant from lack of water after this many days below the dormant line.', source: 'SPEC §8 (N = 14).' },
  frost_temp_c: { value: 2, unit: '°C', min: -2, max: 5, step: 0.5, label: 'Frost below', group: 'Soil and pasture',
    note: 'Minimum temperature counted as a frost.', source: 'SPEC §7.4 (about 2 °C).' },
  frost_days: { value: 3, unit: 'of 7 days', min: 1, max: 7, step: 1, label: 'Frost dormancy after', group: 'Soil and pasture',
    note: 'Pasture is frost-dormant when at least this many of the last 7 days had a frost. Irrigation cannot fix frost, so these days never count against the system.',
    source: 'SPEC §7.4 ("several days").' },
  som_start_pct: { value: 2, unit: '%', min: 0.5, max: 6, step: 0.1, label: 'Soil organic matter (start)', group: 'Soil feedback',
    note: 'Starting soil organic matter for both paddocks.', source: 'SPEC §7.5 (2.0%).' },
  som_gain_rate: { value: 0.1, unit: '%/yr', min: 0, max: 0.5, step: 0.01, label: 'Organic matter gain (all year green)', group: 'Soil feedback', placeholder: true,
    note: 'Yearly rise in soil organic matter if pasture is green all year; scaled by the share of green days. Research on how fast pasture builds organic matter varies widely: illustrative, not calibrated.',
    source: 'SPEC §7.5 (0.1 %/yr at 365 green days).' },
  som_decay_rate: { value: 0.05, unit: '%/yr', min: 0, max: 0.3, step: 0.01, label: 'Organic matter decay (mostly dormant)', group: 'Soil feedback', placeholder: true,
    note: 'Yearly loss, scaled by the share of dormant days, in years when pasture is dormant more than half the time.',
    source: 'SPEC §7.5 ("a small decay rate"); illustrative.' },
  som_max_pct: { value: 6, unit: '%', min: 2, max: 10, step: 0.5, label: 'Organic matter ceiling', group: 'Soil feedback',
    note: 'A plausible maximum for these soils.', source: 'SPEC §7.5 (6%).' },
  som_min_pct: { value: 0.5, unit: '%', min: 0, max: 2, step: 0.1, label: 'Organic matter floor', group: 'Soil feedback',
    note: 'Lowest value decay can reach.', source: 'Judgement.' },
  mm_per_pct_som: { value: 10, unit: 'mm per 1%', min: 4, max: 20, step: 1, label: 'Water held per 1% organic matter', group: 'Soil feedback', placeholder: true,
    note: 'Extra plant-available water for each 1% rise in organic matter (10 mm ≈ 100,000 L/ha). A widely quoted but debated figure.',
    source: 'SPEC §7.5 (10 mm, range 4–20).' },
  root_start_mm: { value: 300, unit: 'mm', min: 150, max: 800, step: 50, label: 'Root depth, start', group: 'Soil feedback',
    note: 'Root depth at the start of the run, and the shallowest roots shrink back to after long dormancy.', source: 'SPEC §7.5 (300 mm).' },
  root_max_mm: { value: 800, unit: 'mm', min: 300, max: 1500, step: 50, label: 'Root depth, maximum', group: 'Soil feedback',
    note: 'Deepest roots grow after consecutive green seasons.', source: 'SPEC §7.5 (800 mm).' },
  root_grow_mm: { value: 50, unit: 'mm/season', min: 0, max: 200, step: 10, label: 'Root growth per green season', group: 'Soil feedback', placeholder: true,
    note: 'Added each three-month season that is mostly green (see the share below).', source: 'Illustrative.' },
  root_shrink_mm: { value: 25, unit: 'mm/season', min: 0, max: 200, step: 5, label: 'Root loss per dormant season', group: 'Soil feedback', placeholder: true,
    note: 'Lost each season that is dormant at least half the time.', source: 'Illustrative ("shrinks slowly", SPEC §7.5).' },
  root_green_share: { value: 0.6, unit: 'fraction', min: 0.3, max: 1, step: 0.05, label: 'Green season means at least', group: 'Soil feedback',
    note: 'Share of green days for a season to count as green.', source: 'Judgement.' },
  infil_per_pct_som: { value: 0.1, unit: 'per 1%', min: 0, max: 0.3, step: 0.01, label: 'Runoff reduction per 1% organic matter', group: 'Soil feedback', placeholder: true,
    note: 'Each 1% rise in organic matter (and the cover that comes with it) cuts that paddock\'s runoff fraction by this share, so more rain soaks in.',
    source: 'SPEC §7.5 (infiltration); illustrative.' },

  // ---------------------------------------------------------------- value of a green day
  stocking_head_per_ha: { value: 0.49, unit: 'head/ha', min: 0.1, max: 2, step: 0.01, label: 'Stocking rate', group: 'Value of a green day',
    note: '1 head per 5 acres, generous to the cattle.', source: 'SPEC §8.1 (owner).' },
  intake_kg_day: { value: 13, unit: 'kg DM/head/day', min: 10, max: 16, step: 0.5, label: 'Dry-matter intake', group: 'Value of a green day',
    note: 'About 2.5–3% of body weight for a 500 kg cow.', source: 'SPEC §8.1 (12–15).' },
  hay_wastage: { value: 0.15, unit: 'fraction', min: 0, max: 0.4, step: 0.01, label: 'Hay wastage', group: 'Value of a green day',
    note: 'Hay lost in feeding.', source: 'SPEC §8.1 (15%).' },
  hay_price_normal: { value: 300, unit: '$/t', min: 150, max: 700, step: 10, label: 'Hay price, normal year', group: 'Value of a green day', placeholder: true, as_at: '2026-11',
    note: 'Darling Downs pasture hay ~$220–310/t and cereal hay ~$300–400/t in 2025–26 (lucerne $400–700). Prices may be higher now: the Southern Downs was drought-declared in mid-2026.',
    source: 'Dairy Australia / AFIA weekly hay reports, Darling Downs (Nov 2025 – Aug 2026, via search extracts); Mecardo.' },
  hay_price_drought: { value: 650, unit: '$/t', min: 300, max: 1500, step: 10, label: 'Hay price, drought', group: 'Value of a green day', placeholder: true, as_at: '2026-11',
    note: 'In the 2018–19 drought Downs cereal and lucerne hay reached ~$550–600/t (dairy farmers averaged $563/t to Apr 2019); northern NSW lucerne ~$750–800.',
    source: 'USDA GAIN Grain & Feed Update (Oct 2018, citing Dairy Australia); NSW Farmers (Nov 2018).' },
  agistment_head_week: { value: 8, unit: '$/head/week', min: 2, max: 40, step: 0.5, label: 'Agistment rate', group: 'Value of a green day', placeholder: true, as_at: '2026-11',
    note: 'Southern QLD: weaners and dry stock ~$5–8, cow-calf units $8–10+ per head per week; rates rise when agistment is scarce in drought.',
    source: 'Beef Central (May 2025); NSW Local Land Services (Jun 2022); farm agistment guides.' },
  growth_summer: { value: 30, unit: 'kg DM/ha/day', min: 0, max: 120, step: 1, label: 'Pasture growth, summer', group: 'Value of a green day', placeholder: true,
    note: 'Growth on a green irrigated day, December–February. Valued as the hay it replaces. Irrigated improved pastures can grow far more; native pasture less.',
    source: 'SPEC Stage 5 placeholder; Darling Downs rates still to research.' },
  growth_autumn: { value: 20, unit: 'kg DM/ha/day', min: 0, max: 120, step: 1, label: 'Pasture growth, autumn', group: 'Value of a green day', placeholder: true,
    note: 'March–May.', source: 'SPEC Stage 5 placeholder.' },
  growth_winter: { value: 5, unit: 'kg DM/ha/day', min: 0, max: 120, step: 1, label: 'Pasture growth, winter', group: 'Value of a green day', placeholder: true,
    note: 'June–August (summer-growing pastures are mostly cold-dormant).', source: 'SPEC Stage 5 placeholder.' },
  growth_spring: { value: 25, unit: 'kg DM/ha/day', min: 0, max: 120, step: 1, label: 'Pasture growth, spring', group: 'Value of a green day', placeholder: true,
    note: 'September–November.', source: 'SPEC Stage 5 placeholder.' },
  grazing_utilisation: { value: 0.5, unit: 'fraction', min: 0.2, max: 0.8, step: 0.05, label: 'Grazing utilisation', group: 'Value of a green day',
    note: 'Share of growth eaten; the rest stays as cover and builds soil.', source: 'SPEC Stage 5 (50%).' },
  hay_dm_fraction: { value: 0.88, unit: 'fraction', min: 0.8, max: 0.95, step: 0.01, label: 'Hay dry-matter content', group: 'Value of a green day',
    note: 'Hay is about 85–90% dry matter, so replacing 1 kg of grazed dry matter takes a little more than 1 kg of hay.', source: 'Typical baled hay.' },
  drought_trigger_days: { value: 30, unit: 'days', min: 7, max: 120, step: 1, label: 'Drought pricing after', group: 'Value of a green day',
    note: 'Drought hay prices apply once the unirrigated paddock has been dormant this many days.', source: 'SPEC §8.1 (30 days).' },

  // ---------------------------------------------------------------- costs (all prices unconfirmed)
  cost_excavation_m3: { value: 8, unit: '$/m³', min: 3, max: 30, step: 0.5, label: 'Excavation', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Earth moved by hired excavator or contractor. Downs hire (20–30 t, ~$205–235/h wet) at 40–80 m³/h is ~$3–6/m³ before the float; ' +
      'farm-dam guides quote $8–12/m³ inland QLD. Rock or poor clay can multiply this several times.',
    source: 'bigditch.com.au farm dam cost guides (2025–26); iseekplant Toowoomba excavator hire rates; CSIRO NAWRA farm dam costs (2018).',
    url: 'https://bigditch.com.au/farm-dam-cost-australia/' },
  cost_mobilisation: { value: 1300, unit: '$/site', min: 0, max: 4000, step: 50, label: 'Mobilisation (float)', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Floating a 20 t excavator in and out (~$650+ each way). Shared if several ponds are dug in one booking.',
    source: 'iseekplant excavator hire rates guide.', url: 'https://www.iseekplant.com.au/excavator-hire/qld/toowoomba' },
  cost_tank_kL: { value: 150, unit: '$/kL', min: 60, max: 400, step: 5, label: 'Poly tank (at 22.5 kL)', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: '22.5 kL poly tanks sell for about $2,800–3,650 (≈ $125–160/kL). No 27 kL price was found; the scale exponent extrapolates.',
    source: 'Polymaster tank cost guide; ASC Tanks PolyChoice 22,500 L listing.', url: 'https://www.polymaster.com.au/' },
  cost_tank_scale: { value: 0.8, unit: 'exponent', min: 0.5, max: 1, step: 0.05, label: 'Tank price scale exponent', group: 'Costs',
    note: 'Tank price ∝ size^exponent (below 1 means bigger tanks cost less per kL). Small tanks run $160–400/kL, 22.5–50 kL $125–175/kL.',
    source: 'Fitted loosely to Polymaster price bands.' },
  cost_tank_pad: { value: 500, unit: '$', min: 0, max: 2000, step: 50, label: 'Tank pad', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Sand or crusher-dust base, at least 2 m wider than the tank ($300–1,200).', source: 'Polymaster tank cost guide.' },
  cost_pv_W: { value: 0.65, unit: '$/W', min: 0.25, max: 2, step: 0.05, label: 'Solar panels, mounted', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Panels alone are about $0.35–0.41/W (440 W modules); this adds roughly $0.25/W for the frame, mounting and cabling.',
    source: 'Aussie Solar Tech Jinko Tiger Neo listing (2026); mounting allowance is a judgement.' },
  cost_battery_kWh: { value: 400, unit: '$/kWh', min: 250, max: 900, step: 10, label: 'Battery (LiFePO4)', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: '5 kWh 48 V LiFePO4: budget brands ~$300–400/kWh, established brands ~$520–650/kWh.',
    source: 'LiFePO4oz and Energy Eco 5 kWh listings; Bunnings marketplace (search extracts).', url: 'https://www.lifepo4oz.com/' },
  cost_transfer_pump: { value: 900, unit: '$', min: 400, max: 2500, step: 50, label: 'Solar transfer pump', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'DC solar surface pump, ~40–50 L/min at 30+ m ($599–1,009); panels counted separately.',
    source: 'Scintex solar surface pumps; Water Pumps Now Reefe STP550.', url: 'https://www.scintex.com.au/' },
  cost_pressure_pump: { value: 1200, unit: '$', min: 500, max: 3000, step: 50, label: 'Pressure pump', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Farm-grade 60 L/min multistage pump (e.g. Davey HM60 range, $1,175–1,500). Domestic pumps ($600–900) are not made for daily duty. These are 240 V AC pumps (see inverter).',
    source: 'Just Water Pumps Davey HM60-06T listing; Polymaster guide.', url: 'https://www.justwaterpumps.com.au/' },
  cost_inverter: { value: 900, unit: '$', min: 0, max: 2500, step: 50, label: 'Inverter for the pressure pump', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Farm pressure pumps are 240 V AC, so an off-grid system needs a 1–1.5 kW inverter. No suitable DC pump was found for this duty. Not researched in detail: estimate.',
    source: 'Estimate ($500–1,500); price research found no DC pressure pump at 40–80 L/min and 300 kPa.' },
  cost_controls: { value: 600, unit: '$', min: 0, max: 3000, step: 50, label: 'Controller, sensors, wiring', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Soil moisture sensor, irrigation controller and solenoid, cabling. LoRaWAN gateways and subscriptions are extra. Thin evidence.',
    source: 'NSW DPI AgTech directory prices (search extracts).' },
  cost_pipe_m: { value: 4.5, unit: '$/m', min: 1, max: 20, step: 0.5, label: 'Poly pipe and fittings', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: '40–50 mm rural poly is ~$2–5/m (ex GST to retail), plus 20–30% for fittings.',
    source: 'Matrix Piping price guide (Oct 2023); Bunnings Vinidex 50 mm (search extract).' },
  cost_sprinkler_head: { value: 70, unit: '$/head', min: 20, max: 200, step: 5, label: 'Sprinkler heads', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Brass impact sprinkler for pasture ($50–100), plus riser. Dusty sites need dust-covered heads.',
    source: 'The Irrigation Shop Rain Bird 30H; Bunnings Rain Bird Maxi-Paw (search extract).' },
  maintenance_pct: { value: 3, unit: '% of capital/yr', min: 0, max: 15, step: 0.5, label: 'Maintenance', group: 'Costs', placeholder: true, as_at: '2026-11',
    note: 'Routine upkeep of small solar pumping is ~1%/yr; 3% also covers replacing a pump or controller every 7–10 years. Thin evidence.',
    source: 'PV pumping life-cycle studies (1998, via search); judgement.' },
  pipe_pond_tank_m: { value: 50, unit: 'm', min: 5, max: 500, step: 5, label: 'Pipe: pond to tank', group: 'Costs',
    note: 'Length of pipe from the pond to the tank.', source: 'Judgement.' },
  pipe_tank_field_m: { value: 100, unit: 'm', min: 5, max: 1000, step: 5, label: 'Pipe: tank to paddock', group: 'Costs',
    note: 'Length of pipe from the tank to and around the irrigated paddock.', source: 'Judgement.' },
  sprinkler_spacing_m: { value: 18, unit: 'm', min: 6, max: 40, step: 1, label: 'Sprinkler spacing', group: 'Costs',
    note: 'Heads needed = irrigated area ÷ spacing².', source: 'Typical impact sprinkler layout.' },
};

// ---------------------------------------------------------------- pond score (owner-confirmed weights)
Object.assign(ASSUMPTIONS, {
  score_w_water: { value: 50, unit: 'pts', min: 0, max: 100, step: 5, label: 'Score weight: Water', group: 'Pond score',
    note: 'Share of the pond score from survival reliability (the share of years with no drought-kill days).', source: 'Owner, Nov 2026.' },
  score_w_pasture: { value: 30, unit: 'pts', min: 0, max: 100, step: 5, label: 'Score weight: Pasture', group: 'Pond score',
    note: 'Share of the score from extra green days (75%) and organic matter gained (25%).', source: 'Owner, Nov 2026.' },
  score_w_money: { value: 20, unit: 'pts', min: 0, max: 100, step: 5, label: 'Score weight: Money', group: 'Pond score',
    note: 'Share of the score from value for money: yearly value ÷ yearly cost (capital spread over its life, plus upkeep), full marks at 1.', source: 'Owner, Nov 2026.' },
  score_green_days_full: { value: 150, unit: 'days/yr', min: 30, max: 365, step: 5, label: 'Pasture full marks at', group: 'Pond score',
    note: 'Extra green days a year that earn full marks for the pasture part.', source: 'Judgement.' },
  score_som_gain_full: { value: 1, unit: '% gained', min: 0.1, max: 4, step: 0.1, label: 'Organic matter full marks at', group: 'Pond score',
    note: 'Organic matter gained over the record that earns full marks.', source: 'Judgement.' },
  asset_life_yrs: { value: 20, unit: 'years', min: 5, max: 50, step: 1, label: 'Asset life', group: 'Costs',
    note: 'Years the capital is spread over when comparing it with yearly value.', source: 'Judgement (pumps and panels 10–25 years, earthworks longer).' },
  optimiser_radius_m: { value: 1000, unit: 'm', min: 200, max: 5000, step: 100, label: 'Extra ponds within', group: 'Optimiser',
    note: 'When one pond cannot keep the area alive, the optimiser adds the next-best unconnected candidate sites within this distance of the paddock.',
    source: 'Owner, Nov 2026 (1 km).' },

  // ---------------------------------------------------------------- Stage 5: the regional view
  region_herd_head: { value: 76660, unit: 'head', min: 40000, max: 130000, step: 10, label: 'Regional cattle herd', group: 'Region',
    note: 'Southern Downs cattle (meat and dairy). 2020–21 came straight after the 2019 drought, while herds were rebuilding; 2015–16 counted 81,937.',
    source: 'ABS Agricultural Commodities, Australia, 2020–21 and 2015–16 (LGA data)', url: 'https://www.abs.gov.au/statistics/industry/agriculture/agricultural-commodities-australia' },
  region_destock_frac: { value: 0.3, unit: 'fraction', min: 0, max: 0.8, step: 0.05, label: 'Herd sold off in a long drought', group: 'Region',
    note: 'Share of the herd destocked by the time a drought has run its course (used when destocking is switched on).',
    source: 'Judgement: Southern Downs herds fell sharply in 2018–19; adjust to taste.' },
  region_destock_months: { value: 6, unit: 'months', min: 1, max: 24, step: 1, label: 'Destocking takes', group: 'Region',
    note: 'How long into a drought the herd takes to fall to its low point.', source: 'Judgement.' },
  region_restock_months: { value: 24, unit: 'months', min: 3, max: 60, step: 1, label: 'Rebuilding the herd takes', group: 'Region',
    note: 'How long after a drought the herd takes to return to normal.', source: 'Judgement (breeding herds rebuild over 2–3 years).' },
  export_net_fraction: { value: 0.7, unit: 'fraction', min: 0.3, max: 1, step: 0.05, label: 'Hay export: share kept after costs', group: 'Region',
    note: 'If ponds grew more feed than the region needed, the share of the drought hay price kept after cutting, baling and freight.',
    source: 'SPEC Stage 5 default.' },
  region_water_warn_pct: { value: 10, unit: '% of inflow', min: 1, max: 50, step: 1, label: 'Warn when ponds take more than', group: 'Region',
    note: 'The water check warns when ponds would catch more than this share of a dam\'s inflow or of the region\'s runoff.',
    source: 'Judgement.' },
});

// Progressive disclosure: which assumptions a novice sees. 'basic' are always
// shown, 'more' sit one level down, everything else is 'advanced'.
const LEVELS = {
  basic: ['pond_size_ML', 'irrigated_area_ha', 'tank_kL', 'pv_W', 'battery_kWh', 'watercourse_buffer_m', 'sf_max_road_dist_m'],
  more: ['pond_depth_m', 'pond_batter', 'seepage_mm_day', 'stock_head', 'smart_trigger', 'smart_target', 'transfer_flow_Lmin', 'pressure_flow_Lmin',
    'sf_min_fills_per_yr', 'sf_max_catchment_ha', 'sf_max_slope_pct', 'sf_road_setback_m', 'sf_reference_pond_ML', 'max_pond_capacity_ML',
    'hay_price_normal', 'hay_price_drought', 'growth_summer', 'growth_autumn', 'growth_winter', 'growth_spring',
    'som_gain_rate', 'mm_per_pct_som', 'w_catchment', 'w_road', 'w_drain', 'w_landuse', 'w_slope', 'w_property'],
};
for (const [k, spec] of Object.entries(ASSUMPTIONS)) {
  spec.level = LEVELS.basic.includes(k) ? 'basic' : LEVELS.more.includes(k) ? 'more' : 'advanced';
}

// On/off settings for the site-finder (not numeric assumptions).
export const SITEFINDER_SETTINGS = {
  grazing_only: { value: true, label: 'Grazing land only', note: 'Leave out sites not mapped as grazing land.' },
  within_property: { value: false, label: 'Within selected property only', note: 'Click a property on the map to select it.' },
  show_coarse: { value: true, label: 'Include coarse-elevation sites', note: 'Sites where there is no LiDAR are shown dimmed and marked approximate.' },
};

// Plant-available water per mm of root zone, by Australian Soil Classification
// order. Used with the QLD soils mapping (data/soils.geojson) so each paddock
// gets a value for its soil instead of one clay figure. Typical values only:
// real profiles vary a lot (depth, sodicity, stone).
export const SOIL_AWC_BY_ORDER = {
  source: 'Typical plant-available water capacity by soil order (APSoil and state soil-water guides); approximate.',
  values: {
    Vertosol: 0.17, Dermosol: 0.14, Ferrosol: 0.13, Hydrosol: 0.14, Organosol: 0.2, Chromosol: 0.11, Kurosol: 0.1,
    Sodosol: 0.09, Kandosol: 0.1, Calcarosol: 0.1, Tenosol: 0.07, Rudosol: 0.06, Podosol: 0.06, Anthroposol: 0.1,
  },
};
export const awcForOrder = (order, fallback) => SOIL_AWC_BY_ORDER.values[order] ?? fallback;

// Choices for one pond's system (not numeric assumptions).
export const SYSTEM_SETTINGS = {
  control: { value: 'smart', options: { smart: 'Smart (soil moisture)', simple: 'Simple (whenever the tank has water)' },
    label: 'Control logic', note: 'Smart irrigates only when soil water is low and skips after rain (SPEC §5).' },
  tank_overflow: { value: 'none', options: { none: 'None (transfer pump stops when full)', dry_patch: 'Dry patch' },
    label: 'Tank overflow', note: 'Overflow back to the pond is not allowed: connected storages break the 5 ML rule (SPEC §2).' },
  soil_feedback: { value: 'on', options: { on: 'On: organic matter and roots build with green days', off: 'Off: fixed soil (Stage 3 behaviour)' },
    label: 'Soil feedback', note: 'SPEC §7.5. Rates are illustrative, not calibrated.' },
  catchment_improves: { value: 'off', options: { off: 'Only the irrigated paddock improves', on: 'Catchment pasture improves too' },
    label: 'Catchment pasture', note: 'If the catchment pasture improved as much as the irrigated paddock, more rain would soak in there and the pond would catch less: an honest trade-off (SPEC §7.5).' },
  region_destock: { value: 'off', options: { off: 'Herd stays the same size', on: 'Herd is destocked in droughts' },
    label: 'Regional herd in droughts', note: 'SPEC Stage 5: destocking means real demand falls in a long drought. Results are shown both ways.' },
  value_basis: { value: 'growth',
    options: { growth: 'Pasture grown, priced as hay', lower: 'Stocking rate: lower of feed or agistment', feed: 'Stocking rate: feed (hay)', agistment: 'Stocking rate: agistment' },
    label: 'Value a green day as',
    note: 'Default (as in SPEC Stage 5): what the green paddock grows, valued as the hay it replaces. The stocking-rate options are SPEC §8.1, which values a green hectare at the dryland stocking rate.' },
};

// The site-finder keeps the best site within this radius (non-maximum suppression).
export const SITEFINDER_NMS_RADIUS_M = 50;

// Display settings: not model assumptions, but kept here so nothing is
// scattered through the code.
export const DISPLAY = {
  imagery: {
    default: 'qld',
    sources: {
      qld: {
        label: 'QLD',
        name: 'Queensland state imagery (latest)',
        tiles: ['https://spatial-img.information.qld.gov.au/arcgis/rest/services/Basemaps/LatestStateProgram_AllUsers/ImageServer/tile/{z}/{y}/{x}'],
        maxzoom: 20,
        attribution: 'Imagery © State of Queensland (DNRMMRRD), © Planet Labs',
      },
      esri: {
        label: 'Esri',
        name: 'Esri World Imagery',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        maxzoom: 19,
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      },
    },
    // SPEC §5A.4: desaturated to ~30% and darkened so the data glows
    dark: { saturation: -0.7, brightnessMin: 0, brightnessMax: 0.55, contrast: 0.05 },
    // light: a brightness floor keeps panel text readable over deep shadow
    light: { saturation: -0.45, brightnessMin: 0.12, brightnessMax: 0.95, contrast: 0 },
  },
  contours: {
    oneMetreMinZoom: 14, // 1 m contours take over from 5 m at this zoom
    labelMinZoom: 14.5,
  },
  parcelLabelMinZoom: 13,
  maxZoom: 19,
  terrainExaggeration: 1.5,
};

// Lists every assumption as [key, spec] in display order, grouped.
export function assumptionGroups(assumptions = ASSUMPTIONS) {
  const groups = new Map();
  for (const [key, spec] of Object.entries(assumptions)) {
    if (!groups.has(spec.group)) groups.set(spec.group, []);
    groups.get(spec.group).push([key, spec]);
  }
  return groups;
}
