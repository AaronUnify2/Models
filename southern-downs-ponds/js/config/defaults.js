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
    value: 1, unit: 'ML', min: 0.1, max: 5, step: 0.1,
    label: 'Reference pond size', group: 'Site-finder',
    note: 'Pond size used to judge catchment fit (does the yield fill it 1–3 times a year?) and ' +
      'the footprint kept clear of the watercourse buffer.',
    source: 'SPEC §6 step 4 (1 ML pond).',
  },
  sf_pond_avg_depth_m: {
    value: 1.5, unit: 'm', min: 0.5, max: 3, step: 0.1,
    label: 'Pond average depth', group: 'Site-finder',
    note: 'Footprint ≈ volume ÷ average depth (a 1 ML pond at 1.5 m is about 670 m², roughly 29 m ' +
      'across). Average depth is below the maximum because of the battered sides.',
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
    value: 0.08, unit: 'fraction', min: 0.02, max: 0.3, step: 0.01,
    label: 'Pasture runoff (yearly)', group: 'Runoff (yearly estimate)', placeholder: true,
    note: 'Share of a year\'s rain that runs off grazed clay pasture. Annual figures for Darling Downs ' +
      'grazing country are commonly a few percent to ~15%. A screening value only: Stage 3 replaces it ' +
      'with the daily runoff model calibrated against the real ponds (SPEC §7.7).',
    source: 'Placeholder; to calibrate in Stage 3.',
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
};

// On/off settings for the site-finder (not numeric assumptions).
export const SITEFINDER_SETTINGS = {
  grazing_only: { value: true, label: 'Grazing land only', note: 'Leave out sites not mapped as grazing land.' },
  within_property: { value: false, label: 'Within selected property only', note: 'Click a property on the map to select it.' },
  show_coarse: { value: true, label: 'Include coarse-elevation sites', note: 'Sites where there is no LiDAR are shown dimmed and marked approximate.' },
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
