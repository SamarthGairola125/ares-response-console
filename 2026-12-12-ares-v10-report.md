# ARES v10 report — planning model, engine and field loop

2026-12-12 · builds on v9 (Phase 1) · roadmap: "ARES Engine — ideas and roadmap beyond the MVP" (2026-12-11)

## What v10 is

v10 covers Phases 2–4 of the roadmap as far as they can be built and tested here. The console, map and look are unchanged. New planning ideas are switches that are off by default, and with all of them off v10 gives the same results as v9 on every scenario (40/40 fingerprints). Modules stay stationary and the fleet stays under 30.

## Status of the four parts asked for

| Part | Status |
|---|---|
| 1. Finish v9 in the Results page, briefing and exports | Done. The decision summary, briefing sections 5, 6, 8, 10 and 12, the "Balloons needed" tile and `results.json` now show the exact plan, the proof, the calibrated range, the seen/unseen split and the hazard evidence |
| 2. Phase 2 planning model | Built and measured: order, anchors, scan, dynamics, backups, red team. Recommended set: order + anchors |
| 3. Phase 3 engine on screen | Built and tested: event log, mission state machine, replay, live stream, watcher (off/shadow/auto), opening book, mission panel, crew app, real radar into a module |
| 4. Phase 4 scale and proof | Partly. Proof is done: one command, `npm test`, runs 6 check groups (all pass). Scale is not built: India-wide data cube, GPU geometry, planning off the server's main thread |

## Phase 2 — planning model

| Switch | Provenance of its numbers | Recommended |
|---|---|---|
| order (lives-in-time deployment order) | Earthquake survival: Noji 1990, published. Debris 24 h and flood 48 h half-lives: **assumption** | on |
| anchors (weather-stable modules first) | Method on the existing 31-member weather bins; 80 % threshold is a **design choice** | on |
| scan (gimbal zoom tasking) | Camera figures: **assumption** until the gimbal is measured; reach from the Johnson criteria (published method) | off, experimental |
| dynamics (stage 4 exposure forecast) | Mobile shares and time constant: **assumption** | off |

The study used seed 7 on a v8 + v9 recommended base. Full rows are in `tests/results/v10_phase2_<scenario>.json`.

| Scenario | v9 | + scan | + dynamics | People reached alive (index), v9 order → optimised |
|---|---|---|---|---|
| Nepal | 3 modules · 97.0 % | 2 · 99.5 % | 6 · 91.1 % | 351.6 → 351.6 |
| Wayanad | 2 · 95.1 % | 1 · 98.2 % | 2 · 91.2 % | 392.3 → 392.3 |
| Delhi (hyp.) | 9 · 92.8 % · last up 197 min | 4 · 93.8 % · 107 min | 9 · 91.5 % | 475.6 → 475.7 |
| Dehradun | 17 · 83.2 % · 335 min | 5 · 83.3 % · 101 min | 24 · 83.6 % (fleet-limited) | 185.8 → 185.8 |
| Assam | 26 · 51.3 % | 26 · 72.1 % | 26 · 44.7 % | 290.3 → 291.1 |

What the study shows:

- **Order** barely changes people reached alive in these five scenarios. Stage 8 already sends the nearest high-value modules first. With anchors-first, the last Dehradun module goes up 7–13 min later. Order and anchors stay on because crews get the clock and the anchor/flex split, not because the numbers improve. No gain is claimed.
- **Scan** is the biggest lever. It cuts modules sharply in four scenarios and adds 21 coverage points in Assam with the same 26 modules. But in Dehradun the people estimate runs 4–7 % high on five seeds, against about 1 % without scan, and at seed 7 it is +13.1 % and outside the 90 % range. Oblique views in Delhi are checked only to cell centres, so dense-city results are optimistic. It stays off until the conformal calibration is redone with scan on. That is the next measurement.
- **Dynamics** asks for more modules, because people spread out over four hours. That is closer to reality, but the movement figures are assumptions.
- **Backups:** every sensing module has two alternative sites, including modules added after sensing.
- **Red team, Nepal:** losing module A-01 drops coverage from 97.0 % to 49.0 %. One extra module at A-01's backup lifts the worst case to 95.9 %. With every stress at once, coverage is 48.6 %.

## Phase 3 — engine

The server smoke test and `tests/v10_engine.mjs` (22/22) checked:

- **Mission lifecycle:** open → plan → dispatch → first crew report (Deploying) → all modules up (Sensing) → handover → closed.
- **Event log:** it replays after a server restart, and replay at an earlier time returns the earlier state.
- **Bad events:** an event with no module id is ignored. The route accepts nested or flat event fields.
- **Watcher:** it accepts M6.1 Nepal, GDACS orange and Sachet severe. It rejects M4.8 and alerts outside the region.
- **Opening book:** a mission within 10 km of a hotspot gets the book order at once; one 100 km away does not.
- **Shadow mode:** shadow missions are kept in the track record.
- **Live poll:** the poll against the live feeds worked. No qualifying alerts were active.
- **Browser:** the mission panel, scrubber, stress test, imagery, QR link and crew app ran with no page errors.

Fixed during testing:

- **Satellite imagery:** the Suomi-NPP imagery layer no longer has recent dates. It now tries NOAA-20, then NOAA-21, Suomi-NPP and MODIS Aqua.
- **Mission panel:** it covered the map controls; it now docks on the left.
- **Crew app:** open sections closed when a status was tapped; they now stay open.
- **Exact solver:** on the largest Assam problem it ran out of WebAssembly memory and crashed the run. It now fails safely: greedy is kept and the run says so.

## Phase 4 — proof and scale

- `npm test` runs `tests/v10_proof.mjs`: v7, v8, v9 and v10 regression, engine, and radar protocol. Result: 6/6 groups, about 35 s, no network. `npm run study` re-runs the Phase 2 study.
- **Not built:**
  - India-wide pre-built data tiles (D2)
  - GPU line-of-sight (D5)
  - learning from each real disaster (D3; it needs shadow-mode history first)
  - moving live planning into a worker thread
- **Why the worker thread matters:** a live plan for a new place takes about four minutes, and the engine stream and crew reports wait until it finishes. The worker must also hold the run store that the KML and briefing downloads use, which is why it was not rushed.

## Correction to v9

The v9 report says the truth fell inside the 90 % range in 5 of 5 scenarios. Dehradun's truth (256) is 0.4 below the range's lower bound (256.4). The v9 results script compared rounded bounds. **The right figure is 4 of 5.** The script is fixed in v10. The v9 report in this Project has not been edited.

## Next steps

1. Recalibrate the conformal range with scan on, then decide whether scan joins the recommended set.
2. Measure the gimbal (field of view, dwell, revisit) so the scan figures stop being assumptions.
3. Replace the 10 example hotspots with NDMA or state hazard-atlas zones, and run the watcher in shadow mode for three months.
4. Move live planning into a worker thread.
