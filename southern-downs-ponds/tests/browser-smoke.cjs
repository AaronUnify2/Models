// Browser smoke test (not part of `node --test`; needs Playwright + Chromium).
//
//   python3 -m http.server 8765        # from southern-downs-ponds/
//   node tests/browser-smoke.cjs http://localhost:8765/
//
// Loads the app, checks there are no console errors, toggles every layer
// off and on and checks the map follows, switches contours and imagery,
// moves the buffer slider, flips the theme and checks phone width.

const { chromium, devices } = require('playwright');

const URL = process.argv[2] || 'http://localhost:8765/';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const IGNORE = /GL Driver|GPU stall|WebGL/;

function check(cond, msg, failures) {
  console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
  if (!cond) failures.push(msg);
}

async function openPage(browser, contextOpts, { fresh = false } = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true, ...contextOpts });
  if (!fresh) await ctx.addInitScript(() => { try { localStorage.setItem('sdp-toured', '1'); localStorage.removeItem('sdp-scenario-v1'); if (!sessionStorage.getItem('sdp-test')) { localStorage.setItem('sdp-mode', 'farm'); sessionStorage.setItem('sdp-test', '1'); } } catch (e) {} });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('requestfailed', (r) => {
    // MapLibre cancels in-flight tiles when the view or imagery changes: not an error
    if (r.failure()?.errorText === 'net::ERR_ABORTED') return;
    errors.push(`request failed: ${r.url()} (${r.failure()?.errorText})`);
  });
  await page.goto(URL);
  await page.waitForSelector('body.map-ready', { timeout: 30000 });
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}

(async () => {
  const failures = [];
  const browser = await chromium.launch({ args: ARGS });

  console.log('Desktop');
  const { ctx, page, errors } = await openPage(browser, { viewport: { width: 1440, height: 900 } });
  const ids = await page.$$eval('input[data-toggle]', (els) => els.map((e) => e.dataset.toggle));
  check(ids.length >= 12, `${ids.length} layer toggles rendered`, failures);

  // site-finder: sites render, the summary updates, a slider re-scores live
  const siteCount = () => page.evaluate(() => new Set(window.__map.querySourceFeatures('sites').map((f) => f.properties.id)).size);
  const n0 = await siteCount();
  check(n0 > 10, `site-finder shows ${n0} sites`, failures);
  check(/sites/.test(await page.textContent('#sf-summary')), 'site-finder summary filled in', failures);
  await page.$eval('#sf-sf_max_road_dist_m', (el) => { el.value = 50; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction((n) => new Set(window.__map.querySourceFeatures('sites').map((f) => f.properties.id)).size < n, n0, { timeout: 10000 }).catch(() => {});
  const n1 = await siteCount();
  check(n1 < n0, `tightening road distance re-scores live (${n0} → ${n1} sites)`, failures);
  const synced = await page.$eval('#a-sf_max_road_dist_m', (el) => el.value);
  check(synced === '50', 'assumption drawer slider stays in sync', failures);
  await page.$eval('#sf-sf_max_road_dist_m', (el) => { el.value = 200; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction((n) => new Set(window.__map.querySourceFeatures('sites').map((f) => f.properties.id)).size >= n, n0, { timeout: 10000 }).catch(() => {});
  const pt = await page.evaluate(() => {
    // the best-ranked site that is on screen and not under a panel
    const m = window.__map;
    const visible = m.querySourceFeatures('sites').map((f) => ({ r: f.properties.rank, p: m.project(f.geometry.coordinates) }))
      .filter(({ p }) => p.x > 360 && p.x < innerWidth - 380 && p.y > 40 && p.y < innerHeight - 60)
      .sort((a, b) => a.r - b.r)[0];
    return [visible.p.x, visible.p.y];
  });
  await page.mouse.click(pt[0], pt[1]);
  await page.waitForTimeout(500);
  check(await page.$('.site-card') !== null, 'clicking a top site opens its breakdown', failures);

  // Stage 3–4: place a pond from the site card; score, essentials and rules appear
  await page.click('.site-card [data-place]');
  await page.waitForSelector('.designer .score', { timeout: 30000 });
  check(await page.$$eval('.designer .essentials input[type=range]', (els) => els.length) === 5, 'five essential controls shown', failures);
  check(await page.$('.designer .rules li') !== null, 'rules checklist shown', failures);
  const scoreBefore = await page.textContent('.score__num');
  const tankInput = await page.$('.designer .essentials input[data-pp="tank_kL"]');
  await tankInput.evaluate((el) => { el.value = 150; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction((before) => {
    const t = document.querySelector('.part__pts')?.textContent; return t && document.querySelector('.score__num')?.textContent && window.__lastScore !== before;
  }, scoreBefore, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const tankNow = await page.$eval('.designer .essentials input[data-pp="tank_kL"]', (el) => el.value);
  check(tankNow === '150', 'per-pond tank setting kept after re-simulating', failures);
  check(await page.evaluate(() => window.__map.querySourceFeatures('irrigated').length > 0), 'irrigated paddock drawn on the map', failures);
  check(await page.evaluate(() => !!window.__map.getLayer('catchment')), 'catchment overlay drawn', failures);
  check(!/road reserve \(setback/.test(await page.textContent('.rules')), 'a pond from a ranked site clears the road reserve', failures);

  // timeline plays and the split view opens
  const d0 = await page.textContent('[data-date]');
  await page.click('[data-play]'); await page.waitForTimeout(1500); await page.click('[data-play]');
  check(d0 !== await page.textContent('[data-date]'), 'timeline plays', failures);
  await page.click('[data-split]'); await page.waitForTimeout(800);
  check(await page.$eval('.split', (el) => !el.hidden), 'before/after split opens', failures);
  await page.click('[data-split]');

  // a second pond, dropped on a road: farm card and a road-reserve warning
  await page.click('#place-pond');
  const roadPt = await page.evaluate(() => {
    const m = window.__map;
    for (const f of m.querySourceFeatures('roads')) {
      const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const c of lines.flat()) {
        const q = m.project(c);
        if (q.x > 380 && q.x < innerWidth - 400 && q.y > 60 && q.y < innerHeight - 120) return [q.x, q.y];
      }
    }
    return null;
  });
  await page.mouse.click(roadPt[0], roadPt[1]);
  await page.waitForFunction(() => document.querySelectorAll('.pond-chip:not(.pond-chip--add)').length === 2 && document.querySelector('.farm-card'), null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  check(true, 'second pond gives a farm summary', failures);
  check(/road reserve/.test(await page.textContent('.rules')), 'a pond dropped on a road warns about the road reserve', failures);

  // optimiser: largest area that survives
  await page.click('details[data-open="optimise"] > summary');
  await page.click('[data-opt="area"]');
  await page.waitForSelector('.opt-head', { timeout: 90000 });
  check(/alive|No area/.test(await page.textContent('.opt-head')), 'optimiser answers "how much land"', failures);

  // save a design and a snapshot
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-save]')]);
  check(/\.json$/.test(dl.suggestedFilename()), 'design saves as a file', failures);
  const [snap] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-snap]')]);
  check(/\.png$/.test(snap.suggestedFilename()), 'snapshot saves as a picture', failures);
  await page.click('[data-tour]');
  check(await page.$eval('.tour', (el) => !el.hidden), 'tour opens', failures);
  await page.click('.tour [data-close]');

  // grass colour follows the day (paddock heat map repaints with the timeline)
  const heatPx = () => page.evaluate(() => {
    const id = window.__map.getStyle().layers.find((l) => l.id.startsWith('heat-'))?.id;
    const cv = id && window.__map.getSource(id)?.canvas;
    if (!cv) return null;
    return [...cv.getContext('2d').getImageData(cv.width / 2, cv.height / 2, 1, 1).data.slice(0, 3)].join(',');
  });
  const seen = new Set();
  for (const f of [0.1, 0.35, 0.55, 0.75, 0.9]) {
    await page.$eval('[data-range]', (el, f) => { el.value = Math.round(el.max * f); el.dispatchEvent(new Event('input', { bubbles: true })); }, f);
    await page.waitForTimeout(300);
    seen.add(await heatPx());
  }
  check(seen.size >= 3, `paddock colour changes over time (${seen.size} colours on 5 dates)`, failures);

  // after placing ponds, the region switch still zooms out (a flyTo with padding used to block every later fit)
  await page.click('[data-layer="region"] .switch'); await page.waitForTimeout(2500);
  check(await page.evaluate(() => window.__map.getZoom() < 10), 'region switch zooms out to the whole council area after placing ponds', failures);
  await page.click('[data-layer="region"] .switch'); await page.waitForTimeout(2000);
  check(await page.evaluate(() => window.__map.getZoom() > 11), 'switching it off returns to Cunningham', failures);

  // remove a pond, undo it, then remove both
  await page.click('.designer [data-remove]'); await page.waitForTimeout(600);
  await page.click('.toast__action'); await page.waitForTimeout(1200);
  check(await page.$$eval('.pond-chip:not(.pond-chip--add)', (e) => e.length) === 2, 'undo brings a removed pond back', failures);
  for (let k = 0; k < 2; k++) { await page.click('.designer [data-remove]'); await page.waitForTimeout(600); }
  check(await page.$('.designer') === null, 'removing the ponds clears the designer', failures);

  // zooming out shows the whole Southern Downs; zooming back in returns to Cunningham detail
  await page.evaluate(() => window.__map.zoomTo(8.5, { duration: 0 })); await page.waitForTimeout(3000);
  check(await page.evaluate(() => window.__map.getZoom() < 9) && await page.isChecked('input[data-toggle="region"]'), 'zooming out shows region-wide sites', failures);
  await page.click('#reset-view'); await page.waitForTimeout(1500);
  check(!(await page.isChecked('input[data-toggle="region"]')), 'zooming back in hides them again', failures);

  // collapsing a panel never scrolls the page (the map would shift)
  await page.click('[data-collapse="right"]'); await page.waitForTimeout(500);
  check(await page.evaluate(() => window.scrollX === 0 && document.documentElement.scrollLeft === 0), 'collapsing the right panel leaves the map in place', failures);
  await page.click('[data-expand="right"]'); await page.waitForTimeout(400);

  // Stage 5: the Region view
  await page.click('.mode-switch [data-mode="region"]');
  await page.waitForSelector('.rv-hero', { timeout: 60000 });
  check(await page.evaluate(() => window.__map.getZoom() < 10), 'Region view zooms out to the council area', failures);
  check(/drought days/.test(await page.textContent('.rv-hero')), 'Region headline shows the drought-feed share', failures);
  const capital = async () => (await page.textContent('.rv-facts li:nth-child(3) b')).trim();
  const cap1000 = await capital();
  await page.$eval('#rv-n', (el) => { el.value = 2000; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction((c) => document.querySelector('.rv-facts li:nth-child(3) b')?.textContent.trim() !== c, cap1000, { timeout: 30000 }).catch(() => {});
  check(cap1000 !== await capital(), `pond-count slider re-runs the region (${cap1000} → ${await capital()})`, failures);
  for (const k of ['money', 'needed', 'takes', 'water']) await page.click(`details[data-open="${k}"] > summary`);
  await page.waitForTimeout(600);
  check(await page.$('[data-chart="bars"] svg') !== null && await page.$('[data-chart="net"] svg') !== null, 'money-flow charts drawn', failures);
  check(await page.$$eval('details[data-open="water"] tbody tr', (r) => r.length) === 4, 'water check lists the three dams and the whole region', failures);
  check(await page.$$eval('details[data-open="takes"] tbody tr', (r) => r.length) === 4, '"What would it take?" table filled in', failures);
  await page.click('.mode-switch [data-mode="farm"]'); await page.waitForTimeout(1500);
  check(await page.evaluate(() => window.__map.getZoom() > 11) && await page.isVisible('#timeline'), 'Farm view returns to Cunningham with the timeline', failures);

  // a pond anywhere in the region: placed from a region-wide site near Killarney
  await page.click('.mode-switch [data-mode="region"]'); await page.waitForSelector('.rv-hero', { timeout: 60000 });
  await page.evaluate(() => window.__map.jumpTo({ center: [152.30, -28.33], zoom: 13 })); await page.waitForTimeout(3500);
  const kpt = await page.evaluate(() => {
    const m = window.__map;
    const f = m.queryRenderedFeatures({ layers: ['region-sites-circle'] }).sort((a, b) => b.properties.score - a.properties.score)
      .find((x) => { const q = m.project(x.geometry.coordinates); return q.x > 400 && q.x < innerWidth - 450 && q.y > 80 && q.y < innerHeight - 150; });
    if (!f) return null;
    const q = m.project(f.geometry.coordinates); return [q.x, q.y];
  });
  if (kpt) {
    await page.mouse.click(kpt[0], kpt[1]); await page.waitForTimeout(800);
    await page.click('[data-action="place-pond"]');
    await page.waitForSelector('.designer .score', { timeout: 60000 }); await page.waitForTimeout(3000);
    const txt = (await page.textContent('.designer')).replace(/\s+/g, ' ');
    const ha = Number((txt.match(/Catchment\s*([\d.]+) ha/) || [])[1]);
    check(ha > 0 && await page.evaluate(() => !!window.__map.getLayer('catchment')), `a pond near Killarney gets a traced catchment (${ha} ha)`, failures);
    check(/Climate\s*Killarney/.test(txt), 'and Killarney\'s climate', failures);
    await page.click('.designer [data-remove]'); await page.waitForTimeout(600);
  } else check(false, 'found a region-wide site near Killarney to place a pond on', failures);

  const visibleLayers = (id) => page.evaluate((layerId) => {
    const m = window.__map;
    return m.getStyle().layers.filter((l) => l.id.startsWith(layerId) && m.getLayoutProperty(l.id, 'visibility') !== 'none').length;
  }, id);
  const firstLayer = { design: 'irrigated-', sites: 'sites-circle', 'drain-points': 'drain-points', flowacc: 'flowacc', soils: 'soils-', region: 'region-', imagery: 'imagery-', hillshade: 'hillshade', landuse: 'landuse-', coarse: 'coarse-', contours: 'contours-5m',
    'topo-water': 'topo-water', 'wim-unmapped': 'wim-unmapped', 'wim-drainage': 'wim-drainage', wim: 'wim-line', parcels: 'parcels-',
    roads: 'roads', rail: 'rail', aoi: 'aoi-' };
  await page.$eval('details.more-layers', (el) => { el.open = true; });
  for (const id of ids) {
    await page.$eval(`[data-layer="${id}"]`, (el) => el.scrollIntoView({ block: 'center' }));
    const sel = `[data-layer="${id}"] .switch`;
    const before = await visibleLayers(firstLayer[id]);
    await page.click(sel);
    await page.waitForTimeout(150);
    const mid = await visibleLayers(firstLayer[id]);
    await page.click(sel);
    await page.waitForTimeout(150);
    const after = await visibleLayers(firstLayer[id]);
    check((before > 0) !== (mid > 0) && (after > 0) === (before > 0), `toggle ${id} (${before} → ${mid} → ${after})`, failures);
  }

  await page.hover('[data-layer="contours"]');
  await page.click('button[data-seg="contours:1"]');
  await page.waitForTimeout(1500);
  const oneM = await page.evaluate(() => window.__map.querySourceFeatures('contours-1m').length > 0
    || window.__map.getSource('contours-1m')._data !== undefined);
  check(oneM, '1 m contours requested', failures);

  await page.hover('[data-layer="imagery"]');
  await page.click('button[data-seg="imagery:esri"]');
  const esri = await page.evaluate(() => window.__map.getLayoutProperty('imagery-esri', 'visibility'));
  check(esri === 'visible', 'imagery switches to Esri', failures);

  await page.click('#assumptions summary');
  await page.$eval('#a-watercourse_buffer_m', (el) => { el.value = 150; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(800);
  const sub = await page.textContent('[data-sub="wim"]');
  check(/150 m/.test(sub), 'buffer slider updates the layer label', failures);

  await page.click('#theme-toggle');
  await page.waitForTimeout(500);
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'theme toggles to light', failures);

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`, failures);
  await ctx.close();

  // a first visit opens in the Region view; switching to Farm is remembered next time
  console.log('First visit');
  const first = await openPage(browser, { viewport: { width: 1440, height: 900 } }, { fresh: true });
  await first.page.waitForSelector('.rv-hero', { timeout: 60000 }).catch(() => {});
  await first.page.waitForFunction(() => window.__map.querySourceFeatures('region-sites').length > 0, null, { timeout: 30000 }).catch(() => {});
  check(await first.page.evaluate(() => document.body.classList.contains('mode-region') && window.__map.getZoom() < 10
    && window.__map.getLayoutProperty('region-heat', 'visibility') === 'visible' && window.__map.querySourceFeatures('region-sites').length > 0),
  'first visit opens in the Region view over the whole council area, sites showing', failures);
  await first.page.click('.tour [data-close]').catch(() => {});
  await first.page.click('.mode-switch [data-mode="farm"]'); await first.page.waitForTimeout(800);
  await first.page.reload(); await first.page.waitForSelector('body.map-ready'); await first.page.waitForTimeout(1500);
  check(await first.page.evaluate(() => !document.body.classList.contains('mode-region') && window.__map.getZoom() > 11), 'the Farm view is remembered after a reload', failures);
  check(first.errors.length === 0, `no console errors on first visit${first.errors.length ? `: ${first.errors.join(' | ')}` : ''}`, failures);
  await first.ctx.close();

  console.log('Phone');
  const phone = await openPage(browser, { ...devices['iPhone 13'] }, { fresh: true });
  check(await phone.page.$eval('.tour', (el) => !el.hidden), 'first visit offers the tour', failures);
  const hscroll = await phone.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check(!hscroll, 'no horizontal scroll at phone width', failures);
  check(phone.errors.length === 0, 'no console errors on phone', failures);
  await phone.ctx.close();

  // Android tablet: collapsing a panel must not widen the page (Chrome would zoom the whole app out)
  console.log('Tablet');
  const tab = await openPage(browser, { ...devices['Galaxy Tab S4 landscape'] });
  const width0 = await tab.page.evaluate(() => innerWidth);
  for (const side of ['right', 'left']) {
    await tab.page.click(`[data-collapse="${side}"]`); await tab.page.waitForTimeout(700);
  }
  const width1 = await tab.page.evaluate(() => innerWidth);
  check(width1 === width0, `collapsing both panels keeps the page at screen width (${width0} → ${width1} px)`, failures);
  check(await tab.page.isVisible('#rail-right') && !(await tab.page.isVisible('#panel-right .panel__body')), 'collapsed panel is hidden and its rail shown', failures);
  await tab.page.click('#rail-right [data-expand="right"]'); await tab.page.waitForTimeout(700);
  check(await tab.page.isVisible('#panel-right .mode-switch'), 'the right panel opens again from its rail', failures);
  check(tab.errors.length === 0, 'no console errors on tablet', failures);
  await tab.ctx.close();

  await browser.close();
  console.log(failures.length ? `\n${failures.length} failed` : '\nAll browser checks passed.');
  process.exit(failures.length ? 1 : 0);
})();
