/* v9 estimator study: stage-10 people estimate (after replanning, gp2) against the simulated truth, v8 estimator vs v9 occlusion-aware,
   over many seeds, for the baseline (v7) inputs and the v8 recommended inputs.
   Usage: node tests/v9_estimator.mjs [seedFrom] [seedTo] [preset] → tests/results/v9_estimator_<preset>_<from>-<to>.json */
import fs from 'fs'; import path from 'path'; import { root, runOne, PRESETS, SCEN } from './v9_lib.mjs';
const s0 = +(process.argv[2] || 1), s1 = +(process.argv[3] || 20), preset = process.argv[4] || 'baseline', only = process.argv[5] ? process.argv[5].split(',') : SCEN;
const CFG = { v8: {}, occlusion: { occlusion: true }, sos: { sosmemory: true }, sos_trav: { sosmemory: true, travellers: true }, all3: { sosmemory: true, travellers: true, occlusion: true } };
const rows = [];
for (const id of only) for (let seed = s0; seed <= s1; seed++) for (const [cfg, ex] of Object.entries(CFG)) {
  const use = Object.assign(PRESETS[preset](), ex), occ = cfg, t = Date.now(), o = await runOne(id, use, seed), g = o.steps.update.gp2;
  rows.push({ id, seed, cfg: occ, seenErr: g.split ? (g.split.seen.est - g.split.seen.truth) / Math.max(1, g.split.seen.truth) : null, unseenEst: g.split ? g.split.unseen.est : null, unseenTruth: g.split ? g.split.unseen.truth : null, est: g.estTotal, sd: g.estSd, truth: g.trueTotal, confirmed: g.confirmed, err: (g.estTotal - g.trueTotal) / g.trueTotal, z: (g.trueTotal - g.estTotal) / g.estSd, modules: o.nodes.length, meanPd: g.occlusion ? g.occlusion.meanPd : null, ms: Date.now() - t });
  process.stdout.write('.');
}
const file = path.join(root, `tests/results/v9_estimator_${preset}_${s0}-${s1}.json`); fs.writeFileSync(file, JSON.stringify(rows));
const sum = {}; for (const r of rows) { const k = r.id + ' ' + r.cfg; (sum[k] = sum[k] || []).push(r); }
console.log('\nscenario            mean err   median err   |z|≤1.64 share   mean ms');
for (const k in sum) { const a = sum[k], e = a.map(r => r.err).sort((x, y) => x - y), cov = a.filter(r => Math.abs(r.z) <= 1.64).length / a.length;
  console.log(k.padEnd(19), (100 * e.reduce((x, y) => x + y, 0) / e.length).toFixed(1).padStart(8) + ' %', (100 * e[Math.floor(e.length / 2)]).toFixed(1).padStart(9) + ' %', (100 * cov).toFixed(0).padStart(12) + ' %', (a.reduce((x, r) => x + r.ms, 0) / a.length).toFixed(0).padStart(9)); }
