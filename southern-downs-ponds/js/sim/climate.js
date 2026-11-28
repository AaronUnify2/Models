// Turn data/climate_silo.json (columns) into typed arrays the engine reads.
// No DOM.

export function prepareClimate(silo) {
  const n = silo.days;
  const toArr = (col) => Float32Array.from(silo.series[col], (v) => (v == null ? 0 : v));
  const start = new Date(`${silo.start}T00:00:00Z`);
  const year = new Int16Array(n);
  const doy = new Int16Array(n); // 0-based day of year
  for (let i = 0; i < n; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    year[i] = d.getUTCFullYear();
    doy[i] = Math.floor((d - Date.UTC(year[i], 0, 1)) / 86400000);
  }
  return {
    n, start: silo.start, end: silo.end, year, doy,
    rain: toArr('rain'), pan: toArr('evap_pan'), radiation: toArr('radiation'), tmin: toArr('tmin'), tmax: toArr('tmax'),
  };
}

export function dateOf(climate, i) {
  return new Date(Date.parse(`${climate.start}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
}
