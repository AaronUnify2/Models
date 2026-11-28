// WCAG AA contrast for panel text in both themes (SPEC §5A.11). Panels are
// translucent glass, so test against the worst-case map showing through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { DISPLAY } from '../js/config/defaults.js';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../css/app.css'), 'utf8');
const block = (sel) => css.slice(css.indexOf(sel)).split('}')[0];
const tokens = (sel) => Object.fromEntries([...block(sel).matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const dark = tokens(':root {');
const light = { ...dark, ...tokens("[data-theme='light'] {") };

function parse(c) {
  if (c.startsWith('#')) {
    const h = c.slice(1);
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  const [r, g, b, a = 1] = m[1].split(',').map(Number);
  return [r, g, b, a];
}
const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Worst-case backdrops come from the imagery settings: in the dark theme the
// brightest imagery pixel is capped by brightnessMax; in the light theme the
// darkest is lifted by brightnessMin.
const grey = (f) => [255 * f, 255 * f, 255 * f];
const cases = [
  ['dark', dark, grey(DISPLAY.imagery.dark.brightnessMax)],
  ['light', light, grey(DISPLAY.imagery.light.brightnessMin)],
];

for (const [name, t, backdrop] of cases) {
  const panel = over(parse(t.panel), backdrop);
  test(`${name}: body text and dim labels meet AA (4.5:1) on glass panels`, () => {
    for (const key of ['text', 'text-dim']) {
      const r = ratio(parse(t[key]), panel);
      assert.ok(r >= 4.5, `${name} --${key} is ${r.toFixed(2)}:1`);
    }
  });
  test(`${name}: meaning colours used for text meet AA on glass panels`, () => {
    for (const key of ['water', 'soil-live', 'warn', 'danger']) {
      const r = ratio(parse(t[key]), panel);
      assert.ok(r >= 4.5, `${name} --${key} is ${r.toFixed(2)}:1`);
    }
  });
}
