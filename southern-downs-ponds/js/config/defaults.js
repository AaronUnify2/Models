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
};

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
