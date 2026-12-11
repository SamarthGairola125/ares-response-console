# ARES Response Console v10 — planning model, engine and field loop

v10 keeps the v8/v9 console, map and look. It adds four planning switches (Inputs tab), a mission engine on the local server,
a mission panel on the map, a phone app for field crews, and one command that re-runs every check.
**With every v10 switch off, results are identical to v9** (`node tests/v10_regression.mjs`: 40/40).
Run everything with `npm test` (`tests/v10_proof.mjs`, 6 check groups, about 35 s, no network).

| Switch | Stage | What it does | Recommended |
|---|---|---|---|
| order | 8 | Deployment order chosen for **people reached while still likely alive**, not just distance. Survival curves: earthquake from Noji (1990, Philippines; 88 % day 1, 35 % day 2, 9 % day 3), debris and flood are assumptions (half-life 24 h / 48 h). Shows a people-reached clock | on |
| anchors | 7–8 | Modules whose area is chosen in ≥ 80 % of the weighted weather bins are marked **anchors** and sent first; the rest are flex modules for the next forecast update | on |
| scan | 6–7, 9–10 | **Experimental.** Each module steps a zoom camera across tiles (40° field of view, 1280 px, 3 s dwell, 10-minute revisit, reach limited by the Johnson criteria to about 900 m slant). Needs far fewer modules, but the people estimate runs about 5 % high (Dehradun, 5 seeds: +4 to +7 %) and oblique views of dense cities are judged to cell centres only | off |
| dynamics | 4 | People move over the 4 h after the alert (flood 50 %, debris 40 %, earthquake 30 % mobile; time constant 2 h). Fills the empty stage 4 as an exposure forecast. Assumption until field data | off |

**Engine** (`server/engine.mjs`, routes under `/api/engine/`): an append-only event log (`data/engine/events.jsonl`) and a mission
state machine — Watching → Alerted → Planning → Dispatched → Deploying → Sensing → Handover → Closed. Any past moment can be replayed
(`GET /api/engine/mission/<id>?at=<time>`). Live updates stream over Server-Sent Events. The watcher (`ARES_WATCH=off|shadow|auto`) polls
USGS (M ≥ 5.5), GDACS (orange/red) and NDMA Sachet (extreme/severe) inside the India–Nepal box; in shadow mode it plans silently and keeps
a track record (`/api/engine/shadow`). The **opening book** (`POST /api/engine/book`) pre-computes plans for the places in
`data/engine/hotspots.json` — currently 10 examples to be replaced with NDMA / state hazard-atlas zones — so a mission within 10 km gets
an order at once while the live plan is built.

**Mission panel** (Mission chip, top bar): mission state, a time scrubber (modules appear at their crew "up" times; 60–600× speed),
people in view over time, crew board, a real LD2410 radar feeding any chosen module, a **stress test** (worst module failure, worst
weather hour, 30 % more people outside every view, longest road twice as long, and the one extra module that best protects the worst
case), backup sites for every sensing module (2 within 1.5 km, at least 150 m away), the latest NASA GIBS VIIRS imagery and
Sentinel-2 scenes for the area, and a QR code for the crew app.

**Crew app** (`web/crew.html`, opens from the QR code, works offline): each team's modules with distance and bearing, navigation link,
one-tap status (travelling, arrived, inflating, up, unusable), backup sites, setup checklist, an SMS text for when there is no data,
and a queue that sends reports to the engine when the network returns.

Phase 2 study (seed 7, v8 + v9 recommended base; `node tests/v10_phase2.mjs`; results in `tests/results/v10_phase2_<scenario>.json`):

| Scenario | v9 modules · coverage · last up | + scan | + dynamics | order: people reached alive (index) |
|---|---|---|---|---|
| Nepal | 3 · 97.0 % · 133 min | 2 · 99.5 % | 6 · 91.1 % | 351.6 → 351.6 |
| Wayanad | 2 · 95.1 % · 33 min | 1 · 98.2 % | 2 · 91.2 % | 392.3 → 392.3 |
| Delhi (hyp.) | 9 · 92.8 % · 197 min | 4 · 93.8 % · 107 min | 9 · 91.5 % | 475.6 → 475.7 |
| Dehradun | 17 · 83.2 % · 335 min | 5 · 83.3 % · 101 min (estimate +13.1 %, outside range) | 24 · 83.6 % (fleet-limited) | 185.8 → 185.8 |
| Assam | 26 · 51.3 % · 623 min | 26 · 72.1 % | 26 · 44.7 % | 290.3 → 291.1 |

Reading it honestly: re-ordering adds almost nothing on these five scenarios (stage 8 already sends the nearest high-value modules
first) and anchors-first makes the Dehradun last module 7–13 min later; both stay on because the clock and the anchor/flex split are
useful to crews, not because they raise the numbers. `scan` is the biggest lever (Assam +21 points with the same 26 modules) and stays
off until the estimate is recalibrated with it on. `dynamics` asks for more modules because people spread out; it is closer to reality,
but its movement shares are assumptions.

**Correction to v9:** the v9 report said the truth fell inside the 90 % range in 5 of 5 scenarios. Dehradun's truth (256) is 0.4 below
the lower bound (256.4); `tests/v9_results.mjs` compared rounded bounds. The right figure is **4 of 5**. Fixed in v10.

**Known limits:** a live plan for a new place builds a data pack and runs on the server's main thread for several minutes, during which
the engine stream and crew reports wait (planned fix: a worker thread that also holds the run store used by the downloads). The exact
solver can run out of memory on the largest problems (Assam with every switch on); the run then keeps the greedy plan and says so.
India-wide pre-built data and GPU geometry (roadmap D2, D5) are not built.

---

# ARES Planner v9 — Phase 1: measured fixes

v9 keeps the v8 console, map and look, and adds six switches (Inputs tab), stage-2 hazard evidence and a radar module page.
**With every v9 switch off, results are byte-identical to v8** (`node tests/v9_regression.mjs`: 40/40 with the v8 recommended inputs;
`tests/regression.mjs` 20/20 + 95/95 and `tests/regression_full.mjs` 70/70 for the all-off case).

| Switch | Stage | What it does | Recommended |
|---|---|---|---|
| exact | 7 | Integer-programming optimum (HiGHS) on the same coverage table; used only when it reaches the same target with fewer modules, or covers more with the same fleet when the fleet limit binds. Every plan is re-checked with the v8 coverage code. The five published scenarios ship pre-computed plans (`core/v9_plans.js`); the local server solves new cases live | on |
| bound | 7 | Linear-programming lower bound on the modules any plan needs; "proven optimal" when the exact solve finishes | on |
| sosmemory | 10 | Calls for help received during sensing stay in the final people estimate (v7 dropped them where no module sees the callers) | on |
| travellers | 10 | Away-from-home share made consistent with the simulation's own design (≈41 %, floods ≈32 %; the estimator assumed 15 %) and placed along roads near the hazard, on the hazard footprint and over land. An assumption until field data | on |
| occlusion | 10 | Detection from each module's real hover point (own height and wind drift), sampled at homes and open land in each cell | on |
| conformal | 10 | The ±90 % range re-sized by split conformal calibration (`core/v9_calib.js`, seeds 101–120, checked on 201–220) | on |

Stage 2 now shows **hazard evidence** (evidence only, no effect on placement yet): GloFAS v4 river discharge as a percentile of that river's
1984–2022 record, and ERA5 / forecast rainfall against the Caine (1980) and Guzzetti (2008) landslide thresholds. Optional: GPM IMERG
(`EARTHDATA_TOKEN`) and Copernicus GFM observed flood products (`GFM_USER`, `GFM_PASSWORD`). Archived for the five events in `data/packs/<id>/v9/hazard.json` (`node tools/snapshot_v9.mjs`).

**Radar module page** (`web/radar.html`): connects to the HLK-LD2410 over Web Bluetooth (Chrome / Edge, desktop and Android), shows live
readings on a range-gate fan, records three calibration scenes (empty, still, walking), works out per-gate thresholds, reports false-alarm
and detection rates against the factory settings, exports the report and frames, and can write the thresholds back (with confirmation).
A demo stream (clearly labelled simulated) and recordings work without the module. Readings appear in the console's top bar.

Results (console path, seed 7, replay inputs; `node tests/v9_results.mjs`):

| Scenario | v8 modules · hours held · last up | v9 modules · hours held · last up | People estimate error v8 → v9 | Truth inside the 90 % range v8 → v9 |
|---|---|---|---|---|
| Dehradun | 24 · 72 % (target missed) · 455 min | **17 · 84 % (met) · 335 min**, proven optimal | −5.1 % → +4.4 % | no → yes |
| Wayanad | 2 · 100 % · 33 min | 2 (proven optimal) | +26.6 % → −6.1 % | no → yes |
| Assam | 26 · 0 % · 672 min | 26 · 0 % · 623 min; target needs ≥ 56 (LP bound); exact best-26 covers 51.3 % vs 50.8 % | +9.6 % → +3.5 % | no → yes |
| Delhi (hyp.) | 9 (8 sensing) · 100 % · 152 min | 9 (7 sensing + 2 fairness) · 100 % · 197 min, proven optimal | +2.3 % → +0.1 % | yes → yes |
| Nepal | 3 · 100 % · 133 min | 3 (proven optimal) | −7.4 % → +0.2 % | no → yes |

All stage 9–11 figures come from the simulation (synthetic people). Full study: `tests/v9_estimator.mjs`, `tests/v9_calibrate.mjs`, `tests/v9_bound.mjs`; report `2026-12-11-ares-v9-phase1-report.md`.

---

# ARES Planner v8 — from alert to raised modules

ARES Planner is the pre-sensing half of the ARES software. It takes a disaster from the first alert up to the moment every aerostat module is raised and powered (stages 1–8), using live online data for any place in India and Nepal.

Stages 9–11 (sensing, belief update, handover) are unchanged from v7. They run on the hardware and ground station; this software stops at the **deployment order**, the file handed to the field teams and the ground station.

**The console is the v7 ARES Response Console** (same map, 3D scene, 11-stage timeline and pages). v8 adds an **Inputs** tab, a "Real-world inputs at this stage" box on every stage, a **Live & tracking** layer group, per-module heights in 3D, and the deployment order in the Rescue briefing.

It reuses the architecture of [gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view) (MIT):

- a local Node server that proxies and caches public feeds, with keys kept on your machine
- a browser console
- a draw tool
- share and export of results
- an AI analyst
- an MCP server

All of it is rebuilt around the ARES model and Indian data sources.

## View it online (no install)

The console is published with GitHub Pages: **https://samarthgairola125.github.io/ares-response-console/**

It runs entirely in the browser on the saved inputs for each event date. Live mode, aircraft, radar and the Analyst need the local server (below). Every push to `main` republishes the site through `.github/workflows/pages.yml`.

## Run it

Requirements: Node 20 or newer (22 or 24 recommended) and an internet connection.

```
npm ci                 # first time only (node_modules is already included in the zip)
npm start              # → http://localhost:4180
```

- **Replay a scenario:** pick one of the five events. The software runs on that date with archived inputs:
  - weather: ERA5
  - satellite passes: Sentinel-1 and Sentinel-2 catalogue
  - alerts: GDACS and USGS
  - routes: OSRM
  - airspace: OurAirports
- **Live incident (anywhere in India):** click the map or pick an alert from the live board (NDMA Sachet, GDACS, USGS). Choose the hazard type and press **Plan deployment**. ARES builds the area's data on demand:
  - terrain: Copernicus DEM
  - land cover: ESA WorldCover
  - population: Meta HRSL
  - roads and buildings: OpenStreetMap
  
  It then plans with the live forecast and its ensemble.
- **Operator zones:** draw no-go zones, must-cover zones and (live mode) the affected area, and set the command post. The planner obeys all of them.
- **Saved inputs:** `node tools/snapshot.mjs` refreshes `data/packs/<id>/v8/inputs.json`, which the console uses when no server is present (the published artifact).
- **Exports:** the deployment order as JSON (for the ground station), GeoJSON, KML (for field phones) and CSV.

Optional keys go in **Settings** or `.env` (see `.env.example`). All are free:

- `FIRMS_MAP_KEY`: NASA fires.
- `ANTHROPIC_API_KEY`: the Analyst panel.

## What each input does (stages 1–8)

| Switch | Stage | What changes in the model | Source |
|---|---|---|---|
| alerts | 1 | Opens and times the incident from real feeds | NDMA Sachet CAP (live), GDACS, USGS, NASA FIRMS |
| weather | 5–6 | Wind at hover height (shear plus a ridge speed-up from terrain), tether blow-down (lower and displaced camera), cloud base (camera blind inside cloud), visibility (contrast loss) and lightning hold-down | Open-Meteo forecast and ensemble (live), ERA5 (replay) |
| robust | 6–7 | Plans across every hour of the 24 h window. Fewest modules such that each hour's target holds in at least 80 % of the window (`holdShare`). Reports a modules-vs-reliability curve | as above |
| heights | 6–7 | Chooses each module's height (100–400 m) together with its site | — |
| occupancy | 3 | People at home at night; at schools, markets and offices by day (total conserved) | OSM building types, event hour |
| facilities | 3 | Hospitals, schools and colleges near the hazard get top priority | OSM |
| fairness | 7 | Every named settlement with people at risk gets at least 50 % of its need covered | OSM places |
| airspace | 5 | No launch inside airport or heliport clearance radii | OurAirports (radii are assumptions, see config) |
| routing | 8 | Real road travel times, list-scheduled across teams. Routes through mapped debris or water are re-routed over terrain | OSRM |
| imaging | 2, 8 | Next Sentinel-1 (radar) and Sentinel-2 (optical) pass, as the re-assessment time | Earth Search STAC |
| popfusion | 3 | WorldPop and Meta HRSL combined; their disagreement is reported. **Sensitivity setting, off by default** | Meta HRSL (AWS) |
| aircraft | 5 | Low-level aircraft (< 600 m AGL; helicopters < 1,000 m) define corridors; launch sites within 400 m (600 m for helicopters) are removed. **Live only** | ADSB.lol, ADSB.fi |
| gnss | 5 | GPS interference share near the incident (≥ 10 % → +30 m drift, ≥ 2 % → +10 m) and geomagnetic Kp (≥ 7 → +15 m, ≥ 5 → +5 m) | gpsjam.org, NOAA SWPC, GFZ Kp archive |
| radar | 5–6 | Echo within ~6 km now forces rain into the first 2 h of the weather window. **Live only** | RainViewer |
| constraints | 3, 5 | Operator no-go and must-cover zones, command-post override | console |

## Checks

- `node tests/regression.mjs`:
  - The v7 harness on the v8 core gives 100/100 identical fingerprints, so stages 9–11 are untouched.
  - With every switch off, v8 stages 1–8 reproduce v7 (95/95).
- `node tests/regression_full.mjs`: full 11-stage run with every input off equals v7 (70/70).
- `node tests/console_path.mjs`: the console's code path with the recommended inputs on all five scenarios.
- `node tests/ablation.mjs`: effect of each input on the five scenarios (`tests/results/ablation.md`).
- `node tests/rasters_check.mjs`: compares the live raster readers with the v7 packs.
- `node tests/feeds.mjs`: one live request per source.

## MCP (Claude Desktop)

```json
{ "mcpServers": { "ares": { "command": "node", "args": ["<folder>/server/mcp.mjs"] } } }
```

Tools: `ares_list_scenarios`, `ares_india_alerts`, `ares_plan_scenario`, `ares_plan_location`, `ares_deployment_order`.

## Folders

```
core/       ARES model (v7 core.js, model.js, datapack.js, pipeline.js; two small marked v8 patches) + live.js (stages 1–8 with live inputs)
server/     index.mjs (console + API), planner.mjs, packbuilder.mjs, mcp.mjs, http.mjs (cache), feeds/*.mjs
web/        operator console (Leaflet)
config/     fleet.json — operating assumptions (replace with your hardware's numbers)
data/packs  five scenario packs (v7) + HRSL layers + packs built for live incidents
data/evidence  Bhote Koshi 2026 evidence points (from gods-eye-view / GeoPera, CC BY-NC 4.0)
cache/      every feed response with its fetch time (works offline on the last good copy)
tests/      regression, ablation, raster and feed checks + results
```

## Assumptions and limits (read before using the numbers)

- **Operating limits.** `config/fleet.json` holds assumptions, not measured values: 15 m/s operating wind, 30° blow-down at 15 m/s, setup time, crew, helium, cost and clearance radii. Replace them with your hardware's figures.
- **Cloud base.** ARES uses the model's own cloud-base height when the feed provides it. Otherwise it uses the lifting condensation level, in dry hours only; in rain it applies a rain-rate visibility relation. Treat the cloud limits as indicative.
- **Live packs.**
  - If you don't draw the affected area, the hazard is a *modelled* terrain prior (height above drainage), labelled as such.
  - "People needing help" defaults to 10 % of exposed residents. Enter the real figure when it is known.
- **Public servers.** Some feeds use public servers (OSRM demo, Overpass, Open-Meteo free tier) that have rate limits; for real operations, point `OSRM_URL` / `OVERPASS_URLS` at your own instances.
- **Unreachable sources.** IMD, CWC and NCS have no open live API reachable from here, so ARES uses GDACS, USGS and ERA5/Open-Meteo instead.
- **Airspace.** Clearance radii are planning assumptions. Check DGCA / Digital Sky before flying.

## Credits and licences

- **ARES code:** this project. Patterns from gods-eye-view (MIT, © Bilawal Sidhu).
- **Nepal evidence points:** GeoPera reconstruction and public witness records as packaged by gods-eye-view, **CC BY-NC 4.0, non-commercial use only**.
- **Data:**
  - Copernicus DEM GLO-30 (© ESA/Airbus, free licence)
  - ESA WorldCover (CC BY 4.0)
  - Meta/CIESIN HRSL (CC BY 4.0)
  - WorldPop (CC BY 4.0)
  - OpenStreetMap (ODbL)
  - Open-Meteo / ERA5 (CC BY 4.0)
  - GDACS
  - USGS
  - NDMA Sachet
  - NASA FIRMS
  - OurAirports (public domain)
  - OSRM
  - Esri imagery (display only)
