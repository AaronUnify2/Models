// Panel tools: Advanced mode, save/load a design, share snapshot (SPEC §5A.9)
// and story mode, a short guided tour that also teaches the layers of detail.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export function createExtras({ map, store, farm, climate, timeline, expandPanel, toast, aoi }) {
  const tools = document.getElementById('panel-tools');
  tools.innerHTML = `
    <label class="adv-toggle" title="Show every setting"><span class="switch"><input type="checkbox" data-adv ${store.get().advanced ? 'checked' : ''}><span class="switch__track"></span></span>Advanced</label>
    <button class="btn btn--small" data-save title="Download this design as a file">Save</button>
    <label class="btn btn--small" title="Open a saved design">Load<input type="file" accept="application/json,.json" data-load hidden></label>
    <button class="btn btn--small" data-snap title="Save the map view as a picture">Snapshot</button>
    <button class="btn btn--small" data-tour title="A one-minute guided tour">Tour</button>`;
  document.body.classList.toggle('advanced', store.get().advanced);
  tools.querySelector('[data-adv]').onchange = (e) => store.set({ advanced: e.target.checked });

  // ---------------------------------------------------------------- save / load (files stay on your device)
  tools.querySelector('[data-save]').onclick = () => {
    const blob = new Blob([JSON.stringify(farm.scenario(), null, 1)], { type: 'application/json' });
    download(blob, `pond-design-${new Date().toISOString().slice(0, 10)}.json`);
  };
  tools.querySelector('[data-load]').onchange = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { farm.applyScenario(JSON.parse(await f.text())); toast('Design loaded.'); } catch (err) { toast(`Couldn't load that file: ${err.message}`); }
    e.target.value = '';
  };
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------------------------------------------------------------- share snapshot
  tools.querySelector('[data-snap]').onclick = () => snapshot();
  function snapshot() {
    map.once('render', () => {
      const src = map.getCanvas();
      const out = document.createElement('canvas');
      out.width = src.width; out.height = src.height;
      const ctx = out.getContext('2d');
      ctx.drawImage(src, 0, 0);
      const k = src.width / src.clientWidth;
      const st = store.get();
      const results = farm.results();
      const sel = results.get(st.selectedPond) || results.values().next().value;
      const day = farm.getDay() ?? climate.n - 1;
      const date = new Date(Date.parse(`${climate.start}T00:00:00Z`) + day * 86400000).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      // headline card
      const pad = 18 * k;
      ctx.fillStyle = 'rgba(13,17,16,0.78)';
      roundRect(ctx, pad, pad, 360 * k, sel ? 150 * k : 70 * k, 14 * k);
      ctx.fill();
      ctx.fillStyle = '#e8ece9';
      ctx.font = `600 ${20 * k}px "Space Grotesk", sans-serif`;
      ctx.fillText('Southern Downs Ponds', pad + 16 * k, pad + 32 * k);
      ctx.fillStyle = '#929f99';
      ctx.font = `500 ${12 * k}px Inter, sans-serif`;
      ctx.fillText(`${aoi.label} area · ${date}`, pad + 16 * k, pad + 52 * k);
      if (sel) {
        const figs = [[`${Math.round(sel.score.score)}`, 'pond score', '#e8ece9'], [`${Math.round(sel.sum.extraGreenPerYr)}`, 'extra green days / yr', css('--soil-live')],
          [`${(sel.run.somI[day] ?? sel.sum.somEndI).toFixed(1)}%`, 'soil organic matter', css('--water')]];
        figs.forEach(([v, l, c], i) => {
          const x = pad + 16 * k + i * 112 * k;
          ctx.fillStyle = c; ctx.font = `600 ${32 * k}px "Space Grotesk", sans-serif`; ctx.fillText(v, x, pad + 100 * k);
          ctx.fillStyle = '#929f99'; ctx.font = `500 ${10 * k}px Inter, sans-serif`; ctx.fillText(l.toUpperCase(), x, pad + 120 * k);
        });
      }
      ctx.fillStyle = 'rgba(232,236,233,0.7)';
      ctx.font = `400 ${10 * k}px Inter, sans-serif`;
      ctx.fillText('Model results, not advice. Imagery © State of Queensland; data CC BY 4.0. Rules and prices unconfirmed.', pad, src.height - pad);
      out.toBlob((b) => download(b, `pond-snapshot-${new Date().toISOString().slice(0, 10)}.png`), 'image/png');
    });
    map.triggerRepaint();
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // ---------------------------------------------------------------- story mode
  const card = document.createElement('div');
  card.className = 'tour card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Guided tour');
  card.hidden = true;
  document.body.appendChild(card);

  const bestSite = () => {
    const el = document.getElementById('sf-summary');
    return el && store.get().ponds.length === 0;
  };
  const setVisible = (patch) => store.set((s) => ({ visible: { ...s.visible, ...patch } }));
  const steps = [
    { title: 'Cunningham, west of Warwick', text: 'Rain that falls on roads and rail is shed fast through drains and culverts. This model looks for places to catch some of it in small ponds and keep a paddock green through dry spells.',
      go: () => { map.fitBounds(aoi.bbox, { padding: 60, duration: 1600, bearing: 0, pitch: 0 }); } },
    { title: 'Where water gathers', text: 'Cyan lines show where flow concentrates, traced from 1 m LiDAR. Small dots mark where those lines cross roads and rail: roughly where culverts are.',
      go: () => { setVisible({ flowacc: true }); } },
    { title: 'Glowing sites', text: 'Each ring is a candidate pond site, brighter for a better score: near road drainage, off the watercourses and their buffer, on grazing land, clear of the road reserve.',
      go: () => { setVisible({ flowacc: false }); const s = topSite(); if (s) map.flyTo({ center: s.coord, zoom: 15.2, duration: 1600 }); } },
    { title: 'Place a pond', text: 'Placing a pond traces its real catchment and simulates every day since 1990: pond, tank, pumps, battery and a small irrigated paddock.',
      go: () => { if (!store.get().ponds.length) { const s = topSite(); if (s) farm.addPond(s.coord[0], s.coord[1]); } expandPanel('right'); } },
    { title: 'One score, then the detail', text: 'Start with the score and its verdict. Open Water, Pasture or Money to see what drives it and the few settings that matter. Advanced shows everything else.',
      go: () => { expandPanel('right'); } },
    { title: 'Ten years forward', text: 'Press play. Ponds fill after storms and drain in dry spells; the paddock stays green longer and its soil slowly builds organic matter.',
      go: () => { timeline.setDay(dayOf(2010, 0)); farm.setDay(dayOf(2010, 0)); timeline.play(); } },
    { title: 'Before and after', text: 'Drag the divider: left is the same paddock with no pond, right is with it, on the same day.',
      go: () => { timeline.pause(); timeline.toggleSplit(true); } },
  ];
  function topSite() {
    const r = farm.sites?.() || [];
    return r.find((x) => x.props.dem === 'lidar') || r[0];
  }
  function dayOf(year, doy) {
    for (let i = 0; i < climate.n; i++) if (climate.year[i] === year && climate.doy[i] === doy) return i;
    return 0;
  }
  let at = 0;
  function show(i) {
    at = i;
    const s = steps[i];
    if (store.get().mode === 'region') store.set({ mode: 'farm' }); // the tour is about placing ponds
    card.hidden = false;
    card.innerHTML = `<div class="eyebrow">Tour · ${i + 1} of ${steps.length}</div><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p>
      <div class="tour__nav"><button class="btn btn--small" data-close>Close</button><span style="flex:1"></span>
      ${i ? '<button class="btn btn--small" data-back>Back</button>' : ''}
      <button class="btn btn--small btn--primary" data-next>${i === steps.length - 1 ? 'Done' : 'Next'}</button></div>`;
    card.querySelector('[data-close]').onclick = close;
    card.querySelector('[data-back]')?.addEventListener('click', () => show(i - 1));
    card.querySelector('[data-next]').onclick = () => (i === steps.length - 1 ? close() : show(i + 1));
    s.go();
  }
  function close() { card.hidden = true; try { localStorage.setItem('sdp-toured', '1'); } catch (e) { /* ignore */ } }
  tools.querySelector('[data-tour]').onclick = () => show(0);
  let toured = false;
  try { toured = localStorage.getItem('sdp-toured') === '1'; } catch (e) { toured = true; }
  if (!toured && !store.get().ponds.length) {
    card.hidden = false;
    card.innerHTML = `<h3>New here?</h3><p>Take the one-minute tour: find a site, place a pond and play ten years forward.</p>
      <div class="tour__nav"><button class="btn btn--small" data-close>No thanks</button><span style="flex:1"></span><button class="btn btn--small btn--primary" data-start>Start the tour</button></div>`;
    card.querySelector('[data-close]').onclick = close;
    card.querySelector('[data-start]').onclick = () => show(0);
  }
  return { tour: show, snapshot, bestSite };
}
