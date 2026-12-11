# ARES v9 — Phase 1 report: measured fixes

**Date:** 11 Dec 2026
**Built on:** ARES Planner v8 (`SamarthGairola125/ares-response-console`, commit 4a60647). v8 is unchanged; v9 is a separate package.
**Package:** `2026-12-11-ares-v9-phase1.zip`

## 1. Summary

Phase 1 of the roadmap ("fix what we measured") is built and checked.

- **Fewer modules, proven.** An exact solver (integer programming, HiGHS) now runs on the planner's own coverage table. Under the recommended inputs, Dehradun needs **17 modules, not 24**, and with 17 it holds the target in **84 % of hours** (v8's 24 held it in 72 %, a miss). The last module goes up at **335 min instead of 455**. The 17 is proven to be the minimum.
- **Every plan carries a proof of quality.** Wayanad (2) and Nepal (3) are proven optimal as planned. Assam is proven to need at least 56 modules for its time-weighted target; within its fleet of 26, the exact plan covers 51.3 % against greedy's 50.8 %.
- **The people estimate is right, and its range is honest.** Across the five scenarios, v8's errors were −5.1 %, +26.6 %, +9.6 %, +2.3 % and −7.4 %; v9's are +4.4 %, −6.1 %, +3.5 %, +0.1 % and +0.2 %. The simulated truth falls inside the 90 % range in **5 of 5** scenarios (v8: 1 of 5).
- **Two corrections to what the project believed.**
  1. **Stage 4 is not missing.** It is the Koopman search-effort step (`steps.koopman`); the project documents never described it.
  2. **Occlusion of the cell centre was not the cause of the low estimate.** The causes were a dropped-evidence bug and two inconsistencies, set out in section 2.
- **New inputs.** Stage-2 hazard evidence comes from GloFAS river discharge and from rainfall against published landslide thresholds.
- **Radar module page.** It works over Web Bluetooth with the HLK-LD2410: live readings, guided calibration, and thresholds written back to the module.
- **v8 is reproduced exactly when the v9 switches are off.** 40/40 fingerprints match on the console path with the recommended inputs. The v7 harnesses still give 20/20, 95/95 and 70/70.

## 2. Findings that change the project's own record

### 2.1 Stage 4 exists
In `core/pipeline.js`, stage 4 is "Search effort (Koopman)". It works out the optimal search-effort density per cell from the Belief State for the module budget (`Mo.koopman`). The software-context document (section 8, section 20) lists it as undescribed. That entry can be closed.

### 2.2 Why the estimate was low (and in some settings high)
The estimate was split into the cells the modules see and the cells they don't (Dehradun, seed 7, v7 inputs):

| Part | Simulated truth | v8 estimate |
|---|---|---|
| Cells the modules see | 201 | 201 |
| Cells no module sees | 57 | 17 |

Inside the view the estimate was already right. The error sat outside it, and came from three things:

1. **Calls for help were dropped** (`sosmemory`). Stage 10 adds the SOS cluster to the first update. It then rebuilds the final estimate from scratch and loses the callers wherever no module sees them. In Dehradun all 28 SOS people were outside every view. This is a bug.
2. **The away-from-home share disagreed with the simulation** (`travellers`). The estimator assumes 15 % of people are away from home. The truth sampler (`datapack.js`) also puts 14 % of its draws on roads near the hazard and 12 % in the open hazard footprint (none in floods). Its real away share is therefore about 41 % (floods about 32 %). v7 meant the two to share one assumption and miscounted.
3. **Per-module heights were ignored** (`occlusion`). With v8 heights and tether drift on, the estimator still worked out detection from the default height at the un-drifted site. That made Wayanad **+30 %** too high and Assam +10 % under the recommended inputs.

Effect of each fix, mean over 20 seeds, v7 inputs:

| Scenario | v8 | + sosmemory | + travellers | + occlusion (all three) |
|---|---|---|---|---|
| Dehradun | −15.4 % | −6.7 % | +2.0 % | +1.7 % |
| Wayanad | −9.7 % | −7.0 % | +0.3 % | −2.2 % |
| Assam | +4.5 % | +4.8 % | +4.1 % | +4.2 % |
| Delhi | −1.6 % | −1.2 % | −0.7 % | −0.7 % |
| Nepal | −7.3 % | −6.9 % | +1.6 % | +0.9 % |

On v7 inputs, occlusion alone changes little (−15.7 % in Dehradun). It matters once heights and drift are on: Wayanad goes from +30.4 % to −4.9 % and Assam from +10.4 % to +2.9 % (10 seeds, recommended inputs).

**What `travellers` does and does not mean.** It makes the estimator consistent with the simulator. It does not make ARES more right about real disasters. The real away-from-home share must come from field data, so the console shows it as an assumption.

## 3. Results

### 3.1 Console path (seed 7, replay inputs, recommended set)

| Scenario | v8: modules · hours target held · last up | v9 | Estimate error v8 → v9 | Truth in 90 % range v8 → v9 |
|---|---|---|---|---|
| Dehradun | 24 · 72 % (missed) · 455 min | **17 · 84 % (met) · 335 min**, proven optimal | −5.1 % → +4.4 % | no → yes |
| Wayanad | 2 · 100 % · 33 min | 2, proven optimal | +26.6 % → −6.1 % | no → yes |
| Assam | 26 · 0 % · 672 min | 26 · 0 % · 623 min; needs ≥ 56 for the target; best-26 covers 51.3 % (greedy 50.8 %) | +9.6 % → +3.5 % | no → yes |
| Delhi (hyp.) | 9 (8 sensing) · 100 % · 152 min | 9 (7 sensing + 2 fairness) · 100 % · 197 min | +2.3 % → +0.1 % | yes → yes |
| Nepal | 3 · 100 % · 133 min | 3, proven optimal | −7.4 % → +0.2 % | no → yes |

**Delhi trade-off.** v9 uses one fewer sensing module, but the fairness rule then adds two, so the total is unchanged. The last module goes up 45 min later because the optimal sites are farther from the command post. The exact solver minimises module count, not setup time; Phase 2's lives-in-time objective (B2) will weigh both.

### 3.2 Exact optimum vs greedy (seed 7)

| Scenario | v7 inputs: greedy → proven optimum | Recommended inputs: greedy → proven optimum | Solve time (recommended) |
|---|---|---|---|
| Dehradun | 9 → **8** | 24 (target missed) → **17** (met) | 35 s |
| Wayanad | 1 → 1 | 2 → 2 | 0.7 s |
| Assam | 26 → target needs exactly **38**; best-26 covers 83.8 % vs 81.8 % | target needs **≥ 56** (LP bound; exact solve did not finish in 46 s); best-26 51.3 % vs 50.8 % (optimal) | 70 s |
| Delhi | 6 → **5** | 8 → **7** | 7 s |
| Nepal | 3 → 3 | 3 → 3 | 0.5 s |

**Assam.** Until now the only figure was greedy's 42 modules (v7 inputs). It is now proven that exactly 38 are needed: the gap to the fleet of 26 is real, not a weakness of greedy.

**Dehradun.** The time-weighted greedy picks the module that adds the most average coverage. The planning rule is different: the target must hold in at least 80 % of hours. The exact model solves that rule directly. This is why it finds a plan that greedy cannot reach even with 7 more modules.

### 3.3 The ±90 % range, calibrated

Split conformal prediction was calibrated on seeds 101–120 and tested on held-out seeds 201–220, with the recommended inputs.

| Scenario | v8 estimator: half-width for 90 % · held-out coverage | v9 estimator: half-width · held-out coverage | v7 rule (±1.64 sd) with the v9 estimator |
|---|---|---|---|
| Dehradun | ±20.3 % · 85 % | **±4.6 % · 90 %** | 90 % |
| Wayanad | ±36.9 % · 90 % | **±11.9 % · 100 %** | 55 % |
| Assam | ±13.5 % · 95 % | **±7.0 % · 95 %** | 30 % |
| Delhi | ±3.8 % · 100 % | **±2.3 % · 95 %** | 100 % |
| Nepal | ±9.7 % · 90 % | **±3.3 % · 80 %** | 100 % |

With 20 test seeds, a coverage figure has about ±7 points of sampling noise (binomial at 90 %), so Nepal's 80 % is within noise of 90 %. The calibration is against the simulated truth; real events must recalibrate it. Live areas use the pooled table for their hazard type (debris, flood or earthquake).

### 3.4 Stage-2 hazard evidence (archived for the event dates)

| Event | River: GloFAS v4 vs the same cell's 1984–2022 days | Rain: ERA5 72 h vs landslide thresholds |
|---|---|---|
| Dehradun | 29 m³/s, P96.2, very high | 35.5 mm; 0.33 × Caine; above Guzzetti's global minimum |
| Wayanad | 104 m³/s, **P99.2, extreme** | 67.4 mm; 0.45 × Caine |
| Assam | 53,702 m³/s (Brahmaputra cell), **P99.5, extreme** | 67.2 mm; 0.41 × Caine |
| Delhi (hyp.) | 134 m³/s, P31, normal | 0 mm |
| Nepal | 287 m³/s, P98.2, very high | 27.7 mm; 0.23 × Caine |

**ERA5 misses cloudbursts.** Its ~31 km cells smooth them out. Wayanad shows 67 mm in 72 h in ERA5, while IMD reported 204.5 mm in 24 h. So "below the Caine threshold" in ERA5 does not mean there was no landslide trigger. The console says so, and IMERG (with a token) will give satellite rainfall.

In Phase 1 the hazard evidence is evidence only: it does not change placement.

### 3.5 Radar page (simulated calibration demo)
The library decodes a real LD2410 frame taken from a public log. It also decodes 50 engineering frames split at every byte, with noise and ACKs mixed in. The command bytes match the Home Assistant and ESPHome drivers. On simulated scenes, the recommended thresholds give no false alarms on the empty scene and detect the walking person in every frame. Thresholds that are too low (15 on every gate) false-alarm on every empty frame (specificity 0), the same failure the Phase-2 trial found with the factory settings. **Real numbers need the module: the calibration session takes about 3 minutes.**

## 4. What was built

| Part | Files |
|---|---|
| v9 model (switches, estimator, conformal, exact solver, bound, hazard summary, order block) | `core/v9.js` (+ copy `web/js/v9.js`) |
| Calibration table, pre-computed exact plans | `core/v9_calib.js`, `core/v9_plans.js` (+ `web/js/` copies) |
| Two hooks in stage 7 (no hook = v8) | `core/live.js`, `web/js/live.js` (two lines + export) |
| Hazard feeds | `server/feeds/hazard.mjs`; server step in `server/planner.mjs`; archive tool `tools/snapshot_v9.mjs`; data `data/packs/<id>/v9/hazard.json` |
| Console | `web/index.html` (scripts), `web/js/liveui.js` (switch groups, status lines, stage 2 / 7 / 10 boxes, browser bound), `web/js/v9ui.js` (radar badge) |
| Radar | `web/radar.html`, `web/js/ld2410.js` |
| Tests | `tests/v9_regression.mjs`, `v9_estimator.mjs`, `v9_calibrate.mjs`, `v9_calib_build.mjs`, `v9_bound.mjs`, `v9_precompute.mjs`, `v9_results.mjs`, `v9_radar.mjs`, `v9_lib.mjs`, `v8_rec_fingerprints.json`; results in `tests/results/v9_*.json` |

**How the exact plan reaches the browser.** Solving takes 0.5–70 s, too long to block a page. The planner fingerprints each planning problem (coverage table, weights, targets, fleet) and looks the fingerprint up in `core/v9_plans.js`. Every pre-computed plan is checked again with the v8 coverage code before use. Anything else falls back to greedy in the browser; the local server (`npm start`) solves new cases live with a 90 s limit. The bound's linear programme runs in the browser from the HiGHS WebAssembly build (MIT), shipped with the console in `web/vendor/highs/` so it also works offline.

## 5. Checks

| Check | Result |
|---|---|
| `tests/regression.mjs` (v7 harness; v8 stages 1–8 all off) | 20/20, 95/95 |
| `tests/regression_full.mjs` (stages 1–11 all off) | 70/70 |
| `tests/v9_regression.mjs` (v9 switches off, v8 recommended inputs, vs the v8 repository) | 40/40 |
| `tests/v9_radar.mjs` | 12/12 |
| Every exact plan re-checked with `live.covOfPairs` and the v8 hold-share rule | all pass |
| Browser: console loads, the pre-computed plan is matched and adopted, the bound is computed, stages 2 / 7 / 10 show v9 lines, radar badge receives readings | no page errors (two expected 404s: `/api/meta` without the server, favicon) |
| Server: `plan()` for Nepal with the recommended set incl. hazard feeds and the bound | 9.6 s, order carries the v9 block |

## 6. Limits

- Every stage 9–11 figure (people, detections, estimates, ranges) comes from the simulation.
- The exact optimum is optimal for the model's coverage table, which rests on assumed camera, radio and detection values (`config/fleet.json`).
- Pre-computed plans cover the five published scenarios at seed 7 only. Monte Carlo seeds, other settings and live areas use greedy in the browser and the live solve on the server.
- Assam's exact minimum under the recommended inputs did not finish in 46 s; only the bound (≥ 56) is proven.
- GFM and IMERG feeds were reachable but not tested end to end, because no accounts were available here.
- Hazard evidence does not change placement in Phase 1.
- The radar calibration is tested on a simulated stream. A session with the real module is the next step.
- Conformal coverage rests on 20 test seeds per scenario.

## 7. Next (Phase 2)

1. Run the radar calibration on the real module and replace the "radar specificity 0" result in the Phase-2 report.
2. Lives-in-time objective (B2): exact deployment order, and the setup-time trade-off seen in Delhi.
3. Sensor tasking (B1) for Assam, the remaining fleet gap.
4. 4D belief and hazard growth (A1, A2), using the GloFAS evidence already archived.
