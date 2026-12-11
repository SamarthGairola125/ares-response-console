/* v9 optimality: greedy vs the LP bound and the exact (MIP) optimum on the run's own coverage table, and the `exact` switch
   (adopts the exact plan when smaller). Usage: node tests/v9_bound.mjs [preset] [mipSeconds] [scenarios] → tests/results/v9_bound_<preset>.json */
import fs from 'fs'; import path from 'path'; import { root, runOne, PRESETS, SCEN, A } from './v9_lib.mjs';
const preset = process.argv[2] || 'baseline', mipTime = +(process.argv[3] || 60), only = process.argv[4] ? process.argv[4].split(',') : SCEN, rows = [];
await A.v9.solver();
for (const id of only) {
  const o = await runOne(id, Object.assign(PRESETS[preset](), { bound: true }), 7), b = await A.v9.bound(o, { mipTime, lpTime: 60 });
  const t = Date.now(), oe = await runOne(id, Object.assign(PRESETS[preset](), { exact: true }), 7), ex = oe.steps.optimise;
  const r = { id, preset, kind: b.kind, greedy: b.greedy, budget: b.budget, met: b.met, lp: b.lp != null ? +b.lp.toFixed(3) : null, lb: b.lb, provenOptimal: b.exact, optimum: b.mipN ?? null, mipStatus: b.mipStatus, mipMs: b.mipMs, cols: b.cols, rows: b.rows,
    budgetBest: b.budgetBest ? { modules: b.budgetBest.modules, cov: +b.budgetBest.timeWeightedCov.toFixed(4), share: +b.budgetBest.share.toFixed(3), optimal: b.budgetBest.optimal, greedyCov: +b.budgetBest.greedyCov.toFixed(4) } : null,
    exactSwitch: { status: ex.exact.status, adopted: ex.exact.adopted, preModules: oe.preNodes, sense: ex.sol.length, cov: +ex.cov.toFixed(4), met: ex.met, share: ex.shareOfTimeMet, ms: Date.now() - t }, greedyPlan: { preModules: o.preNodes, cov: +o.steps.optimise.cov.toFixed(4), share: o.steps.optimise.shareOfTimeMet }, note: b.note };
  rows.push(r); console.log(JSON.stringify(r));
}
fs.writeFileSync(path.join(root, `tests/results/v9_bound_${preset}.json`), JSON.stringify(rows, null, 1));
