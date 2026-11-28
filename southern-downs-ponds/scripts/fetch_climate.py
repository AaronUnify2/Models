"""Fetch the SILO daily climate record for the area and summarise it.

Source: SILO DataDrill (Queensland Government), gridded daily data at the
grid point nearest the area's centre (0.05° grid). SILO asks for an email
address as the username; it is read from config.local.json (gitignored) and
never written to data/.

Writes:
  data/climate_silo.json     daily series, 1990 to yesterday, as columns
  data/climate_summary.json  annual totals and the medians used by the
                             site-finder (e.g. median annual rainfall)

Usage:
  python scripts/fetch_climate.py [--start 19900101] [--lat -28.15 --lon 151.80]
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import statistics

import common as c

SILO = "https://www.longpaddock.qld.gov.au/cgi-bin/silo/DataDrillDataset.php"
# SILO comment codes → our names and units
VARIABLES = {
    "R": ("daily_rain", "rain", "mm"),
    "X": ("max_temp", "tmax", "°C"),
    "N": ("min_temp", "tmin", "°C"),
    "J": ("radiation", "radiation", "MJ/m²"),
    "E": ("evap_pan", "evap_pan", "mm"),
    "L": ("evap_morton_lake", "evap_lake", "mm"),
}


def snap(v: float, step: float = 0.05) -> float:
    return round(round(v / step) * step, 2)


def silo_email() -> str:
    local = c.PROJECT_DIR / "config.local.json"
    email = json.loads(local.read_text()).get("silo_username_email", "") if local.exists() else ""
    if "@" not in email:
        raise SystemExit("Set silo_username_email in config.local.json (gitignored); SILO needs it as the username.")
    return email


def fetch_silo(lat: float, lon: float, start: str = "19900101"):
    """Daily SILO DataDrill series at the grid point nearest (lat, lon).
    Returns (record for JSON, list of ISO dates, {short name: values})."""
    email = silo_email()
    lat, lon = snap(lat), snap(lon)
    finish = (dt.date.today() - dt.timedelta(days=1)).strftime("%Y%m%d")

    print(f"  requesting SILO DataDrill at {lat}, {lon}, {start}–{finish} ...", flush=True)
    r = c.get(SILO, {
        "lat": lat, "lon": lon, "start": start, "finish": finish, "format": "csv",
        "comment": "".join(VARIABLES), "username": email, "password": "apirequest",
    }, timeout=300)
    text = r.text
    if not text.startswith("latitude"):
        raise RuntimeError(f"unexpected SILO response: {text[:200]!r}")

    rows = list(csv.DictReader(io.StringIO(text), skipinitialspace=True))
    meta = {}
    days = []
    for row in rows:
        m = (row.get("metadata") or "").strip()
        if "=" in m:
            k, v = m.split("=", 1)
            meta[k.strip()] = v.strip()
        if row.get("YYYY-MM-DD"):
            days.append(row)

    series = {short: [] for _, short, _ in VARIABLES.values()}
    for row in days:
        for name, short, _ in VARIABLES.values():
            v = row.get(name, "").strip()
            series[short].append(round(float(v), 1) if v else None)
    dates = [row["YYYY-MM-DD"] for row in days]
    # SILO dates are contiguous; store the first date and the columns only
    first = dt.date.fromisoformat(dates[0])
    assert dates[-1] == (first + dt.timedelta(days=len(dates) - 1)).isoformat(), "SILO dates not contiguous"

    out = {
        "source": "SILO DataDrill, Queensland Government (gridded daily climate)",
        "licence": "CC BY 4.0",
        "lat": lat, "lon": lon,
        "elevation_m": float(meta["elevation"].split()[0]) if "elevation" in meta else None,
        "dataset": meta.get("dataset"),
        "extracted": meta.get("extracted"),
        "start": dates[0], "end": dates[-1], "days": len(dates),
        "units": {short: unit for _, short, unit in VARIABLES.values()},
        "notes": "Class A pan evaporation in SILO point data is shifted to the previous day.",
        "series": series,
    }
    text_out = json.dumps(out, separators=(",", ":"))
    if "@" in text_out:
        raise RuntimeError("refusing to write climate data containing '@' (possible email)")
    return out, dates, series


def main() -> None:
    p = c.arg_parser(__doc__)
    p.add_argument("--start", default="19900101")
    p.add_argument("--lat", type=float)
    p.add_argument("--lon", type=float)
    args = p.parse_args()

    if args.lat is None or args.lon is None:
        aoi = json.loads((c.DATA_DIR / "aoi.json").read_text())
        lon, lat = aoi["centre"]
    else:
        lat, lon = args.lat, args.lon
    out, dates, series = fetch_silo(lat, lon, args.start)
    lat, lon = out["lat"], out["lon"]
    (c.DATA_DIR / "climate_silo.json").write_text(json.dumps(out, separators=(",", ":")))

    # annual summary (complete calendar years only)
    years = {}
    for i, d in enumerate(dates):
        y = int(d[:4])
        a = years.setdefault(y, {"days": 0, "rain": 0.0, "evap_pan": 0.0})
        a["days"] += 1
        a["rain"] += series["rain"][i] or 0
        a["evap_pan"] += series["evap_pan"][i] or 0
    full = {y: a for y, a in years.items() if a["days"] >= 365}
    rains = [a["rain"] for a in full.values()]
    summary = {
        "lat": lat, "lon": lon, "years": f"{min(full)}–{max(full)}", "n_years": len(full),
        "median_annual_rain_mm": round(statistics.median(rains)),
        "mean_annual_rain_mm": round(statistics.mean(rains)),
        "p10_annual_rain_mm": round(sorted(rains)[max(0, int(0.1 * len(rains)) - 1)]),
        "p90_annual_rain_mm": round(sorted(rains)[min(len(rains) - 1, int(0.9 * len(rains)))]),
        "mean_annual_evap_pan_mm": round(statistics.mean(a["evap_pan"] for a in full.values())),
        "annual": {str(y): {"rain_mm": round(a["rain"]), "evap_pan_mm": round(a["evap_pan"])} for y, a in sorted(full.items())},
    }
    (c.DATA_DIR / "climate_summary.json").write_text(json.dumps(summary, indent=1) + "\n")
    for name in ("climate_silo.json", "climate_summary.json"):
        c.record_source(name, title="Daily climate (SILO)" if name == "climate_silo.json" else "Climate summary",
                        source=f"SILO DataDrill grid point {lat}, {lon}", url="https://www.longpaddock.qld.gov.au/silo/",
                        licence="CC BY 4.0, © State of Queensland",
                        notes=f"{dates[0]} to {dates[-1]}; rain, temperature, radiation, pan and Morton lake evaporation.")
    size = (c.DATA_DIR / "climate_silo.json").stat().st_size
    print(f"  climate_silo.json   {len(dates)} days  {size / 1024:.0f} KB")
    print(f"  median annual rain {summary['median_annual_rain_mm']} mm over {summary['n_years']} complete years "
          f"(p10 {summary['p10_annual_rain_mm']}, p90 {summary['p90_annual_rain_mm']}); "
          f"mean pan evap {summary['mean_annual_evap_pan_mm']} mm/yr")


if __name__ == "__main__":
    main()
