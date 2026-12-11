/* v9 split-conformal calibration of the stage-10 ±90 % range.
   For each scenario and estimator setting: calibration seeds 101–120 give scores s = |truth − estimate| / sd; the range half-width
   is q × sd with q = the ⌈(n+1)·0.9⌉-th smallest score. Held-out seeds 201–220 measure how often the range really holds.
   Inputs: the console's recommended set (v8 recommended + the v9 estimator switches under test). Truth = simulated people.
   Usage: node tests/v9_calibrate.mjs <scenario> <estKey: occlusion,travellers,sosmemory as 0/1, e.g. 111 or 000> → tests/results/v9_calib_<scenario>_<key>.json */
import fs from 'fs'; import path from 'path'; import { root, runOne, PRESETS, A } from './v9_lib.mjs';
const id = process.argv[2], key = process.argv[3] || '111', [occ, trav, sos] = key.split('').map(Number);
const use = Object.assign(PRESETS.rec8(), { occlusion: !!occ, travellers: !!trav, sosmemory: !!sos, conformal: false, exact: false, bound: false }); // plans: greedy (exact plans are pre-computed for seed 7 only)
const rec = []; for (const seed of [...Array(20)].map((_, i) => 101 + i).concat([...Array(20)].map((_, i) => 201 + i))) { const o = await runOne(id, use, seed), g = o.steps.update.gp2; rec.push({ seed, est: g.estTotal, sd: g.estSd, truth: g.trueTotal, s: Math.abs(g.trueTotal - g.estTotal) / g.estSd }); }
fs.writeFileSync(path.join(root, `tests/results/v9_calib_${id}_${key}.json`), JSON.stringify(rec)); console.log(id, key, 'done');
