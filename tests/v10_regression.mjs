/* v10 regression: with every v10 switch off, the console path with the v8 + v9 recommended switches gives byte-identical results to the
   v9 package (reference fingerprints made from v9: tests/v9_rec_fingerprints.json). Earlier layers: tests/v9_regression.mjs, tests/regression*.mjs. */
import fs from 'fs'; import path from 'path'; import { root, runOne, PRESETS, SCEN, scenario, A, H, L } from './v9_lib.mjs';
const ref = JSON.parse(fs.readFileSync(path.join(root, 'tests/v9_rec_fingerprints.json'), 'utf8')); let same = 0, tot = 0;
for (const id of SCEN) {
  const use = Object.assign(PRESETS.rec8(), { sosmemory: true, travellers: true, occlusion: true, conformal: true, bound: false, exact: true }); for (const k in A.v10.FACTORS10) use[k] = false;
  const o = await runOne(id, use, 7), g = o.steps.update.gp2;
  const f = { nodes: H(o.nodes.map(n => [n.site, n.role, n.id, n.eta, n.h, n.hEff, n.team, n.hop])), opt: H(o.steps.optimise.sol.map(s => [s.site, s.hi, +s.cov.toFixed(9)])), share: o.steps.optimise.shareOfTimeMet, gp2: H(o.gp2.est), est: +g.estTotal.toFixed(6), ci: g.ci ? [+g.ci.lo.toFixed(6), +g.ci.hi.toFixed(6)] : null, detBy: H(o.P.detBy), sectors: H(o.sectors.map(r => [r.id, +r.est.toFixed(6), r.truth, r.rank])) };
  for (const k in ref[id]) { tot++; if (JSON.stringify(ref[id][k]) === JSON.stringify(f[k])) same++; else console.log('  DIFF', id, k); } }
console.log(`v10 (v10 switches off, v8 + v9 recommended) vs v9 console path: ${same}/${tot} identical`);
fs.writeFileSync(path.join(root, 'tests/results/v10_regression.json'), JSON.stringify({ same, tot })); if (same !== tot) process.exit(1);
