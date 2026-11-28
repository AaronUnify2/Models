// Read the CSS colour tokens so map styling follows the same design system
// (and the light/dark theme) as the panels.

const NAMES = [
  'bg', 'text', 'text-dim', 'water', 'soil-dry', 'soil-mid', 'soil-live', 'warn', 'danger',
  'contour', 'contour-index', 'road', 'rail', 'parcel', 'outline', 'label-halo', 'panel-solid',
];

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

export function readTokens(el = document.documentElement) {
  const cs = getComputedStyle(el);
  const tok = {};
  for (const n of NAMES) tok[camel(n)] = cs.getPropertyValue(`--${n}`).trim();
  tok.theme = el.dataset.theme || 'dark';
  return tok;
}
