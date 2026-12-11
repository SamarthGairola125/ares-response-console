/* v9 headline results: the console path (seed 7, replay inputs) with the v8 recommended set vs the v9 recommended set, per scenario. */
import fs from 'fs'; import path from 'path'; import { root, runOne, PRESETS, SCEN, A } from './v9_lib.mjs';
const rows = [];
for (const id of SCEN) { const r = {};
  for (const [k, use] of [['v8', PRESETS.rec8()], ['v9', Object.assign(PRESETS.rec8(), A.v9.REC9)]]) {
    const o = await runOne(id, use, 7), st = o.steps.optimise, g = o.steps.update.gp2, pre = o.nodes.slice(0, o.preNodes);
    r[k] = { modules: o.preNodes, sensing: st.sol.filter(s => !s.fair).length, coverage: +(100 * st.cov).toFixed(1), hoursHeld: st.shareOfTimeMet != null ? +(100 * st.shareOfTimeMet).toFixed(0) : null, met: st.met, lastUpMin: Math.max(...pre.map(n => n.etaHeld ?? n.eta)),
      estimate: Math.round(g.estTotal), truth: g.trueTotal, errPct: +(100 * (g.estTotal - g.trueTotal) / g.trueTotal).toFixed(1), range90: g.ci ? [Math.round(g.ci.lo), Math.round(g.ci.hi)] : [Math.round(g.estTotal - 1.64 * g.estSd), Math.round(g.estTotal + 1.64 * g.estSd)],
      method: st.exact ? st.exact.status : 'greedy' };
    const lo = g.ci ? g.ci.lo : g.estTotal - 1.64 * g.estSd, hi = g.ci ? g.ci.hi : g.estTotal + 1.64 * g.estSd; // v10: compare unrounded bounds (v9 compared the rounded ones)
    r[k].truthInRange = g.trueTotal >= lo && g.trueTotal <= hi; }
  rows.push(Object.assign({ id }, r)); console.log(id, JSON.stringify(r)); }
fs.writeFileSync(path.join(root, 'tests/results/v9_results.json'), JSON.stringify(rows, null, 1));
