/* v9 regression: with every v9 switch off, the console path (runFull with the v8 recommended inputs, seed 7) gives byte-identical results
   to v8 (reference fingerprints made from the unchanged v8 repository: tests/v8_rec_fingerprints.json). The v7 harnesses
   (tests/regression.mjs, tests/regression_full.mjs) cover the all-off case. */
import fs from 'fs'; import path from 'path'; import { root, runOne, PRESETS, SCEN, ctxFor, scenario, A, H, L } from './v9_lib.mjs';
const ref = JSON.parse(fs.readFileSync(path.join(root, 'tests/v8_rec_fingerprints.json'), 'utf8'));
let same = 0, tot = 0;
for (const id of SCEN) {
  const { sc, sn } = await scenario(id), use = Object.assign(PRESETS.rec8()); for (const k in A.v9.FACTORS9) use[k] = false; use.popfusion = false;
  const o = await runOne(id, use, 7), ord = L.deploymentOrder(o, { mode: 'replay', eventTime: sn.eventTime }); delete ord.v9; delete ord.generated_at; delete ord.generated;
  const f = { nodes: H(o.nodes.map(n => [n.site, n.role, n.id, n.eta, n.h, n.hEff, n.team, n.hop])), opt: H(o.steps.optimise.sol.map(s => [s.site, s.hi, s.gain, s.cov])), share: o.steps.optimise.shareOfTimeMet, gp2: H(o.gp2.est), shap: H(o.shap), sectors: H(o.sectors.map(r => [r.id, r.est, r.truth, r.rank])), detBy: H(o.P.detBy), order: H(ord.modules) };
  for (const k in ref[id]) { tot++; if (JSON.stringify(ref[id][k]) === JSON.stringify(f[k])) same++; else console.log('  DIFF', id, k); }
}
console.log(`v9 (v9 switches off, v8 recommended inputs) vs v8 console path: ${same}/${tot} identical`);
fs.writeFileSync(path.join(root, 'tests/results/v9_regression.json'), JSON.stringify({ same, tot }));
if (same !== tot) process.exit(1);
