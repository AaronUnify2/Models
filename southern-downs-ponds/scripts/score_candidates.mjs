// Adds reference values to data/candidates.geojson using the same scoring
// code as the browser (js/sitefinder.js) and the default assumptions:
//   expected_ML_per_yr  median-year runoff estimate
//   score               0–100 with default weights, before filters and
//                       de-duplication (the app recomputes both live)
// Run by find_sites.py; can also be run on its own: node scripts/score_candidates.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { ASSUMPTIONS } from '../js/config/defaults.js';
import { expectedML, scoreSite } from '../js/sitefinder.js';

const path = new URL('../data/candidates.geojson', import.meta.url);
const v = Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, a]) => [k, a.value]));
const fc = JSON.parse(readFileSync(path, 'utf8'));
for (const f of fc.features) {
  const p = f.properties;
  delete p.expected_ML_per_yr; delete p.score;
  p.expected_ML_per_yr = Math.round(expectedML(p, v) * 100) / 100;
  p.score = Math.round(scoreSite(p, v, {}).score * 10) / 10;
}
writeFileSync(path, JSON.stringify(fc));
const scores = fc.features.map((f) => f.properties.score).sort((a, b) => b - a);
console.log(`  scored ${scores.length} candidates (default weights): best ${scores[0]}, median ${scores[Math.floor(scores.length / 2)]}`);
