/* v10 Phase 2 study: each new switch alone and combined, on top of the v8 + v9 recommended set, seed 7, replay inputs.
   Usage: node tests/v10_phase2.mjs [scenarios] [configs] → tests/results/v10_phase2_<scenarios>.json */
import fs from 'fs'; import path from 'path'; import { root, runOne, PRESETS, SCEN, A } from './v9_lib.mjs';
const only = process.argv[2] ? process.argv[2].split(',') : SCEN, V9R = { sosmemory: true, travellers: true, occlusion: true, conformal: true, bound: false, exact: true };
const CFGS = { v9: {}, order: { order: true }, anchors: { anchors: true }, scan: { scan: true }, dynamics: { dynamics: true }, rec10: { order: true, scan: true, anchors: true }, all10: { order: true, scan: true, anchors: true, dynamics: true } };
const pick = process.argv[3] ? process.argv[3].split(',') : Object.keys(CFGS);
await A.v9.solver(); const rows = [];
for (const id of only) for (const k of pick) {
  const use = Object.assign(PRESETS.rec8(), V9R, { order: false, scan: false, anchors: false, dynamics: false }, CFGS[k]), t = Date.now();
  const o = await runOne(id, use, 7), st = o.steps.optimise, g = o.steps.update.gp2, pre = o.nodes.slice(0, o.preNodes), v = o.v10 || {};
  const r = { id, cfg: k, modules: o.preNodes, sensing: st.sol.filter(s => !s.fair).length, cov: +(100 * st.cov).toFixed(1), hoursHeld: st.shareOfTimeMet != null ? +(100 * st.shareOfTimeMet).toFixed(0) : null, met: st.met, lastUp: Math.max(...pre.map(n => n.etaHeld ?? n.eta)),
    exact: st.exact && st.exact.status, alive: v.order ? { plan: +v.order.alive.planOrder.toFixed(1), chosen: +v.order.alive.chosen.toFixed(1) } : null, clock: v.order ? { plan: Object.fromEntries(Object.entries(v.order.clock.planOrder).map(([a, b]) => [a, +b.toFixed(1)])), chosen: Object.fromEntries(Object.entries(v.order.clock.chosen).map(([a, b]) => [a, +b.toFixed(1)])) } : null,
    anchors: v.order && v.order.anchors, scan: v.scan, dynamics: v.dynamics, truthMoved: o.P.moved ?? null,
    est: Math.round(g.estTotal), truth: g.trueTotal, errPct: +(100 * (g.estTotal - g.trueTotal) / g.trueTotal).toFixed(1), inRange: g.ci ? g.trueTotal >= g.ci.lo && g.trueTotal <= g.ci.hi : null, found: g.confirmed, ms: Date.now() - t };
  rows.push(r); console.log(JSON.stringify(r));
}
fs.writeFileSync(path.join(root, `tests/results/v10_phase2_${only.join('-')}.json`), JSON.stringify(rows, null, 1));
