/* ARES v9 — Phase 1: measured fixes on top of the v8 planner and the v7 sensing stages.
   Loads after core.js, model.js, datapack.js, pipeline.js, live.js (all unchanged) and adds A.v9.
   Rule (as in v8): every v9 feature is a separate switch, off by default; with every switch off, results are byte-identical
   to v8 (tests/v9_regression.mjs re-runs the v7/v8 fingerprint harness).

   Switches added to the Inputs tab:
   - occlusion  (stage 10) Detection probability per cell and per module is sampled at many points inside the cell
                (homes, weighted by residents, and open land), each with its own line of sight, camera range and canopy /
                debris attenuation, instead of one clear view of the cell centre. Fixes the low-biased estimate.
   - conformal  (stage 10) The ±90 % range of the people estimate is re-sized from calibration runs so that it holds
                90 % of the time against the simulated truth (split conformal prediction). Calibration table: core/v9_calib.js.
   - bound      (stage 7)  A linear-programming lower bound on the number of modules any plan needs to reach the same target,
                and an exact integer-programming solve where it finishes in time (HiGHS solver). Reported, never applied.

   Honesty notes, also shown in the console:
   - Visibility, canopy and camera values are ASSUMPTIONS (provenance tier "assumption"), as in v4–v8.
   - The conformal range is calibrated against the SIMULATED truth. It says the estimator's error is honestly stated for
     the simulator; it is not a field calibration. Real events must recalibrate it.
   - The bound is a property of the model's coverage table, not of the real world. */
(function (A) {
'use strict';
const C = A.core, Mo = A.model, Pi = A.pipe, L = A.live, { CLS, clamp, idxAt, elevAt, mulberry32 } = C;
const VERSION = '9.0.0';

/* ---------- switches (appended to the v8 list; v8 presets keep their meaning, the recommended preset turns them on) ---------- */
const FACTORS9 = {
  sosmemory: 'Calls for help received during sensing stay in the final people estimate, also where no module sees the callers (stage 10)',
  travellers:'People away from home: share made consistent with the simulation (≈41 %, floods ≈32 %, was 15 %) and placed along roads near the hazard, on the hazard footprint and over land (stage 10)',
  occlusion: 'Detection worked out from each module\'s real hover point (its own height and wind drift), sampled at homes and open land in each cell with its own line of sight and cover (stage 10)',
  conformal: 'The ±90 % range of the people estimate re-sized from calibration runs so it really holds 90 % of the time (stage 10)',
  bound:     'Proof of how close the plan is to optimal: lower bound and exact solve on the same coverage table (stage 7, reported only)',
  exact:     'Use the exact optimum (integer programming, HiGHS) when it reaches the same target with fewer modules than greedy; checked independently (stage 7)',
};
const REC9 = { sosmemory: true, travellers: true, occlusion: true, conformal: true, bound: true, exact: true };
for (const k in FACTORS9) { L.FACTORS[k] = FACTORS9[k]; L.OFF[k] = false; L.ALL[k] = true; L.REC[k] = REC9[k]; }

/* ---------- A4. occlusion-aware visibility ---------- */
const KB = 10, KU = 10; // sample points per cell: at homes (weighted by residents) and uniform over land
function cellSamples(out) {
  if (out._v9samples) return out._v9samples;
  const { T, M, B, p } = out, N = B.N, cs = B.cs, S = T.S, homes = Array.from({ length: N }, () => []);
  for (const b of M.buildings) { const c = B.cellOf(b.x, b.y); const occ = M.real ? b.occ : (b.occ || out.sc.occ || 1); if (occ > 0) homes[c].push([b.x, b.y, occ]); }
  const pts = new Array(N);
  for (let c = 0; c < N; c++) {
    const R = mulberry32((p.seed || 7) * 7349 + c * 31 + 17), x0 = B.cx[c] - cs / 2, y0 = B.cy[c] - cs / 2, H = homes[c], U = [], Bp = [];
    // uniform: stratified jitter on a 4 × 4 lattice, people never stand in open water or on snow (as in genPeople)
    for (let a = 0; a < 16 && U.length < KU; a++) { const i = a % 4, j = (a / 4) | 0, x = clamp(x0 + (i + R()) * cs / 4, -S / 2 + 1, S / 2 - 1), y = clamp(y0 + (j + R()) * cs / 4, -S / 2 + 1, S / 2 - 1), cl = T.cls[idxAt(T, x, y)]; if (cl === CLS.WATER || cl === CLS.SNOW) continue; U.push([x, y, elevAt(T, x, y) + 1, cl]); }
    if (H.length) { let tot = 0; for (const h of H) tot += h[2]; for (let t = 0; t < KB; t++) { let u = R() * tot, h = H[0]; for (const q of H) { u -= q[2]; if (u <= 0) { h = q; break; } } const x = h[0] + (R() - 0.5) * 6, y = h[1] + (R() - 0.5) * 6, cl = T.cls[idxAt(T, x, y)]; Bp.push([x, y, elevAt(T, x, y) + 1, cl]); } }
    pts[c] = { U, B: Bp };
  }
  return (out._v9samples = pts);
}
/* expected detection of one person at (px,py,pz) by a camera at (sx,sy,hz): same tests and order as model.coverPeople (thermal path) */
function pdPoint(T, ph, sx, sy, hz, px, py, pz, cl) {
  const d = Math.hypot(px - sx, py - sy), dz = hz - pz, r = Mo.footR(ph, dz); if (d > r) return 0;
  if (Mo.losObs(T, sx, sy, hz, px, py, pz) > 2) return 0;
  const pr = ph.P0 * (ph.camModel === 'legacy' ? 1 - 0.4 * (d / r) ** 2 : Mo.camPd(ph, Math.hypot(d, dz))) * Mo.attOf(cl, false, ph);
  return pr >= ph.pThr * 0.6 ? pr : 0;
}
/* per node: sparse list of (cell, expected detection probability of a person in that cell) */
function visibility(out) {
  const { T, B, p, nodes, sites } = out, N = B.N, cs = B.cs, CBn = B.CB, x0 = B.cx[0] - cs / 2, y0 = B.cy[0] - cs / 2, S = cellSamples(out), LE = B.lamEst || B.lam, BG = B.bgShare || 0;
  const per = [];
  for (const nd of nodes) {
    const h = nd.hEff != null ? nd.hEff : (nd.h != null ? nd.h : p.h), dx = nd.offset ? nd.offset[0] : 0, dy = nd.offset ? nd.offset[1] : 0, s = sites[nd.site], sx = s.x + dx, sy = s.y + dy, hz = s.z0 + h, ph = Object.assign({}, p, { h });
    const rMax = Mo.footR(ph, h + 400) + cs, i0 = Math.max(0, Math.floor((sx - rMax - x0) / cs)), i1 = Math.min(CBn - 1, Math.ceil((sx + rMax - x0) / cs)), r0 = Math.max(0, Math.floor((sy - rMax - y0) / cs)), r1 = Math.min(CBn - 1, Math.ceil((sy + rMax - y0) / cs));
    const lc = [], lp = [];
    for (let rr = r0; rr <= r1; rr++) for (let ii = i0; ii <= i1; ii++) {
      const c = rr * CBn + ii; if (LE[c] < 1e-4) continue; const sm = S[c];
      let vu = 0; for (const q of sm.U) vu += pdPoint(T, ph, sx, sy, hz, q[0], q[1], q[2], q[3]); vu = sm.U.length ? vu / sm.U.length : 0;
      let vb = vu; if (sm.B.length) { vb = 0; for (const q of sm.B) vb += pdPoint(T, ph, sx, sy, hz, q[0], q[1], q[2], q[3]); vb /= sm.B.length; }
      const res = (1 - BG) * B.lam[c], bg = Math.max(0, LE[c] - res), v = (res + bg) > 0 ? (res * vb + bg * vu) / (res + bg) : vu;
      if (v > 0) { lc.push(c); lp.push(v); }
    }
    if (A.v9.visExtra) A.v9.visExtra(out, nd, { sx, sy, hz, ph, lc, lp }); // v10: scanned cells (none = v9)
    per.push({ c: Int32Array.from(lc), p: Float32Array.from(lp) });
  }
  return per;
}

/* ---------- travellers prior: how many people are away from home, and where ----------
   v7 meant the estimator and the simulated truth to share one assumption about people away from home ("15 % dispersed").
   The truth sampler (datapack.js M.sample) in fact also puts people along roads near the hazard (14 % of draws) and in the open
   hazard footprint (12 % of draws, not in floods), so its away-from-home share is ≈ 41 % (floods ≈ 32 %) while the estimator
   assumed 15 %. That mismatch, not occlusion, was most of the remaining low bias (tests/results/v9_estimator_*.json).
   With this switch the estimator uses the simulation's own design share and places it: one third along roads within reach of the
   hazard, one third over the hazard footprint (floods: roads), one third evenly over land.
   This makes the estimator CONSISTENT WITH THE SIMULATOR. It does not make it right about real disasters: the real away-from-home
   share must come from field data, and is shown as an ASSUMPTION. */
const AWAY = { dispersed: 0.15, pBld: 0.58, pRoad: 0.14, pOpen: 0.12 }; // the sampler's design constants (datapack.js)
function awayShare(out) { const fl = C.isFlood(out.M), road = AWAY.pRoad, open = fl ? 0 : AWAY.pOpen; return AWAY.dispersed + (1 - AWAY.dispersed) * (road + open) / (AWAY.pBld + road + open); }
function travellerShape(out) {
  if (out._v9trav) return out._v9trav;
  const { T, M, B } = out, N = B.N, land = new Float32Array(N), road = new Float32Array(N), haz = new Float32Array(N), flood = C.isFlood(M);
  C.forEachV(T, (i, j, x, y, k) => { const cl = T.cls[k]; if (cl === CLS.WATER || cl === CLS.SNOW) return; const c = B.cellOf(x, y); land[c]++; if (!flood && (M.hazMask ? M.hazMask[k] : M.dmg.includes(cl))) haz[c]++; });
  for (const r of (M.roadsAll || M.roads || [])) { const pts = r.pts || r; if (!pts || pts.length < 2) continue; const Lr = C.plLen(pts); for (let s = 0; s < Lr; s += 20) { const q = C.pointAt(pts, s / Lr), k = idxAt(T, q.x, q.y); if (Math.abs(q.x) > T.S / 2 || Math.abs(q.y) > T.S / 2) continue; if (M.hazNear ? M.hazNear[k] : false) road[B.cellOf(q.x, q.y)] += 20; } }
  const norm = a => { let s = 0; for (const v of a) s += v; return s > 0 ? Float32Array.from(a, v => v / s) : null; };
  const nl = norm(land), nr = norm(road), nh = norm(haz), parts = [nl, nr || nl, flood ? (nr || nl) : (nh || nr || nl)];
  const shape = new Float32Array(N); for (let c = 0; c < N; c++) shape[c] = (parts[0][c] + parts[1][c] + parts[2][c]) / 3;
  return (out._v9trav = { shape, roadCells: nr ? nr.filter(v => v > 0).length : 0, hazCells: nh ? nh.filter(v => v > 0).length : 0 });
}
/* SOS calls received during sensing (stage 10): v7 adds them to the first update, then rebuilds the final estimate from scratch and
   drops them wherever no module sees the caller. v9 keeps them in the prior of every later update (same spatial kernel as v7). */
function sosMass(out) {
  const s = out.steps.update && out.steps.update.sos; if (!s || !s.n) return null; const B = out.B, m = new Float32Array(B.N), sg = 110;
  for (let c = 0; c < B.N; c++) { const d2 = (B.cx[c] - s.x) ** 2 + (B.cy[c] - s.y) ** 2; m[c] = s.n * Math.exp(-d2 / (2 * sg * sg)) * (B.cs * B.cs) / (2 * Math.PI * sg * sg); }
  return m;
}

/* stage-10 estimator, v9. Identical to pipeline.belief except where marked [v9]; each [v9] change has its own switch. */
const PD_FLOOR = 0.3; // v7 floor on the detection probability used to divide counts (kept)
function belief9(out) {
  const u = out.use || {}, { B, P, cc, nodes } = out, N = B.N, obsCnt = new Float32Array(N), pdC = new Float32Array(N), observed = new Uint8Array(N);
  let vis = null;
  if (u.occlusion) { vis = visibility(out); for (const L2 of vis) for (let t = 0; t < L2.c.length; t++) { const c = L2.c[t]; observed[c] = 1; pdC[c] = 1 - (1 - pdC[c]) * (1 - L2.p[t]); } // [v9 occlusion]
    for (const nd of nodes) { const L2 = cc.sp[nd.site]; for (let t = 0; t < L2.c.length; t++) observed[L2.c[t]] = 1; } }
  else for (const nd of nodes) { const L2 = cc.sp[nd.site]; for (let t = 0; t < L2.c.length; t++) { const c = L2.c[t]; observed[c] = 1; pdC[c] = 1 - (1 - pdC[c]) * (1 - L2.p[t]); } }
  for (let i = 0; i < P.n; i++) if (P.detBy[i] >= 0) obsCnt[B.cellOf(P.x[i], P.y[i])]++;
  const pe = new Float32Array(N), cr2 = out.p.commR * out.p.commR;
  for (let c = 0; c < N; c++) { let inC = 0; for (const nd of nodes) { const st = out.sites[nd.site]; if ((st.x - B.cx[c]) ** 2 + (st.y - B.cy[c]) ** 2 < cr2) { inC = 1; break; } } pe[c] = 1 - (1 - pdC[c]) * (1 - out.p.devFrac * 0.85 * inC); if (pe[c] > 0.05) observed[c] = 1; }
  const floor = 0.05, obs = [];
  let LE = B.lamEst || B.lam;
  let away = null;
  if (u.travellers && B.bgShare > 0) { const sh = travellerShape(out).shape; away = awayShare(out); let tl = 0; for (let c = 0; c < N; c++) tl += B.lam[c]; LE = Float32Array.from(B.lam, (v, c) => (1 - away) * v + away * tl * sh[c]); } // [v9 travellers]
  if (u.sosmemory) { const m = sosMass(out); if (m) LE = Float32Array.from(LE, (v, c) => v + m[c]); } // [v9 sosmemory]
  for (let c = 0; c < N; c++) if (observed[c] || obsCnt[c] > 0) { const pdv = Math.max(pe[c], PD_FLOOR), lam = Math.max(LE[c], floor); obs.push({ c, y: Math.log((obsCnt[c] + 0.3) / (pdv * lam + 0.3)) }); }
  const ell = out.S0 / 14, gp = Mo.gpUpdate(B, obs, ell, 0.6, 0.25, out.fastGP ? 6 * ell : 0);
  const est = new Float32Array(N), sd = new Float32Array(N); let tot = 0, totSd = 0;
  for (let c = 0; c < N; c++) {
    const lam = Math.max(LE[c], floor), mult = Math.exp(gp.mean[c]);
    if (observed[c] || obsCnt[c]) { const pdv = Math.max(pe[c], PD_FLOOR); est[c] = obsCnt[c] + LE[c] * mult * (1 - pdv); } else est[c] = LE[c] * mult + (gp.vari[c] < 0.35 ? floor * Math.max(0, mult - 1) : 0);
    sd[c] = est[c] * Math.sqrt(Math.max(0, Math.exp(gp.vari[c]) - 1)); tot += est[c]; totSd += sd[c] * sd[c];
  }
  const wk = Mo.weightsOf(B, out.p, est), covEst = Mo.covOfSet(cc.sp, N, nodes.map(n => n.site), wk.w, wk.kq, wk.W).cov;
  let pdMean = 0, pdN = 0; for (let c = 0; c < N; c++) if (pdC[c] > 0) { pdMean += pdC[c]; pdN++; }
  // [v9] the estimate split into what the modules see and what nobody sees (prior only): the two need very different trust
  const part = { seen: { est: 0, v: 0, cells: 0 }, unseen: { est: 0, v: 0, cells: 0 } };
  for (let c = 0; c < N; c++) { const q = (observed[c] || obsCnt[c]) ? part.seen : part.unseen; q.est += est[c]; q.v += sd[c] * sd[c]; if (est[c] > 0.01) q.cells++; }
  for (const k in part) { part[k].sd = Math.sqrt(part[k].v); delete part[k].v; }
  let tSeen = 0; for (let i = 0; i < P.n; i++) { const c = B.cellOf(P.x[i], P.y[i]); if (observed[c] || obsCnt[c]) tSeen++; } part.seen.truth = tSeen; part.unseen.truth = P.n - tSeen; // simulation only
  out.vis = vis; out.pdC9 = pdC;
  return { est, sd, gp, observed, obsCnt, pdC, covEst, lamEst9: LE, stats: { obs: gp.n, estTotal: tot, estSd: Math.sqrt(totSd), trueTotal: P.n, confirmed: obsCnt.reduce((a, b) => a + b, 0), split: part, v9: { occlusion: !!u.occlusion, travellers: !!u.travellers, sosmemory: !!u.sosmemory, awayShare: away }, occlusion: vis ? { cellsSeen: pdN, meanPd: pdN ? pdMean / pdN : 0, samplesPerCell: KB + KU } : null } };
}

/* ---------- conformal range ---------- */
const Z90 = 1.64; // the v7 console draws the range as ± 1.64 × estSd
function conformalQ(out) {
  const T = A.v9calib || {}, occ = estKey(out.use), id = out.sc.id;
  const e = T[`${id}|${occ}`] || T[`type:${hazardType(out)}|${occ}`] || T[`pooled|${occ}`];
  return e ? Object.assign({ key: e.key }, e) : null;
}
function estKey(u) { u = u || {}; return 'est:' + EST_KEYS.map(k => u[k] ? 1 : 0).join(''); }
function hazardType(out) { const M = out.M; return C.isFlood(M) ? 'flood' : (/earthquake/i.test(out.sc.type || out.sc.name || '') ? 'earthquake' : 'debris'); }
function applyConformal(out) {
  for (const k of ['gp1', 'gp2']) {
    const st = out.steps.update[k]; if (!st) continue; const q = conformalQ(out); if (!q) { st.ci = { method: 'normal (no calibration found)', q: Z90 }; continue; }
    const raw = st.estSdRaw != null ? st.estSdRaw : st.estSd, half = q.q * raw;
    st.estSdRaw = raw; st.estSd = half / Z90; // every console panel draws ± 1.64 × estSd, so they now show the calibrated range
    st.ci = { method: 'split conformal', level: 0.9, q: q.q, half, lo: Math.max(st.confirmed, st.estTotal - half), hi: st.estTotal + half, calibratedOn: q.key, nCal: q.n, testCoverage: q.testCoverage, nTest: q.nTest };
  }
}

/* ---------- B4. optimality bound (HiGHS) ---------- */
let HIGHS = null;
async function solver() {
  if (HIGHS) return HIGHS;
  if (typeof window !== 'undefined' && window.document) { // browser: the published HiGHS WebAssembly build (MIT), from the CDN the console already uses
    const dir = 'vendor/highs/'; // HiGHS 1.16 WebAssembly build (MIT), shipped with the console so it works offline and inside artifact frames
    if (!window.__highsLoader) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = dir + 'highs.js'; s.onload = () => { window.__highsLoader = window.Module; ok(); }; s.onerror = no; document.head.appendChild(s); });
    HIGHS = await window.__highsLoader({ locateFile: f => dir + f });
  } else { HIGHS = await (A.v9._highsLoader || require('highs'))(); }
  return HIGHS;
}
/* One model for every case. Columns i = (height hi, site j); at most one height per site. Bins b = weather conditions with weight wb[b]
   (one bin without weather). y[b][c] = covered share of cell c in bin b, counted as model.greedy does (w_c/kq_c per cover, up to kq_c).
   mode 'min':    minimise Σ x  s.t. bin b meets its target t_b where z_b = 1, and Σ wb z ≥ holdShare · Σ wb (one bin: z fixed to 1)
   mode 'maxcov': maximise Σ_b wb Σ_c w_c y_bc / W  s.t. Σ x ≤ K   (used when the target needs more modules than the fleet allows) */
function lpModel(prob, integer) {
  const { bins, nS, w, kq, W, mode, K, holdShare } = prob, nB = bins.length, cols = [], colOf = new Map(), groups = Array.from({ length: nS }, () => []);
  bins.forEach(bn => bn.sps.forEach((sp, hi) => { for (let j = 0; j < nS; j++) if (sp[j] && sp[j].c.length && !colOf.has(hi * nS + j)) { colOf.set(hi * nS + j, cols.length); groups[j].push(cols.length); cols.push({ hi, j }); } }));
  const X = i => `x${i}`, Y = (b, c) => `y${b}_${c}`, Z = b => `z${b}`, rows = [], ys = [], live = bins.map(bn => bn.wb > 0);
  const covBy = bins.map(() => new Map());
  bins.forEach((bn, b) => { if (!live[b]) return; bn.sps.forEach((sp, hi) => { for (let j = 0; j < nS; j++) { const L2 = sp[j]; if (!L2 || !L2.c.length) continue; const i = colOf.get(hi * nS + j); for (let q = 0; q < L2.c.length; q++) { const c = L2.c[q]; if (w[c] <= 0) continue; const m = covBy[b]; if (!m.has(c)) m.set(c, []); m.get(c).push(i); } } }); });
  const useZ = mode === 'min' && nB > 1;
  bins.forEach((bn, b) => { if (!live[b]) return; const cells = [...covBy[b].keys()];
    cells.forEach(c => { ys.push(Y(b, c)); rows.push(` l${b}_${c}: ${kq[c]} ${Y(b, c)} - ` + wrap(covBy[b].get(c).map(X), ' - ') + ' <= 0'); });
    if (mode === 'min') rows.push(` t${b}: ` + wrap(cells.map(c => `${(w[c] / W).toPrecision(10)} ${Y(b, c)}`), ' + ') + (useZ ? ` - ${bn.t.toPrecision(10)} ${Z(b)} >= 0` : ` >= ${bn.t.toPrecision(10)}`)); });
  if (useZ) { const wl = bins.reduce((a, bn, b) => a + (live[b] ? bn.wb : 0), 0); rows.push(' share: ' + wrap(bins.map((bn, b) => live[b] ? `${bn.wb.toPrecision(10)} ${Z(b)}` : null).filter(Boolean), ' + ') + ` >= ${(holdShare * wl).toPrecision(10)}`); }
  if (mode === 'maxcov') rows.push(' budget: ' + wrap(cols.map((_, i) => X(i)), ' + ') + ` <= ${K}`);
  groups.forEach((g, gi) => { if (g.length > 1) rows.push(` g${gi}: ` + wrap(g.map(X), ' + ') + ' <= 1'); });
  let obj;
  if (mode === 'min') obj = ['Minimize', ' obj: ' + wrap(cols.map((_, i) => X(i)), ' + ')];
  else { const terms = []; bins.forEach((bn, b) => { if (!live[b]) return; for (const c of covBy[b].keys()) terms.push(`${(bn.wb * w[c] / W).toPrecision(10)} ${Y(b, c)}`); }); obj = ['Maximize', ' obj: ' + wrap(terms, ' + ')]; }
  const zs = useZ ? bins.map((_, b) => live[b] ? Z(b) : null).filter(Boolean) : [];
  const lp = obj.concat(['Subject To'], rows, ['Bounds'], ys.map(v => ` 0 <= ${v} <= 1`), cols.map((_, i) => ` 0 <= ${X(i)} <= 1`), zs.map(v => ` 0 <= ${v} <= 1`), integer ? ['Binary', wrap(cols.map((_, i) => X(i)).concat(zs), ' ')] : [], ['End']).join('\n');
  return { lp, cols, nRows: rows.length, nVars: cols.length + ys.length + zs.length };
}
function wrap(terms, sep) { const lines = []; for (let i = 0; i < terms.length; i += 12) lines.push(terms.slice(i, i + 12).join(sep)); return lines.join('\n  ' + sep.trim() + ' '); }
/* synchronous solve (the solver must already be loaded: await A.v9.solver() first) */
function solveSync(prob, opt = {}) { // a solver failure (e.g. the WebAssembly heap running out on a very large problem) never stops a run: greedy is kept
  try { return solveSyncRaw(prob, opt); } catch (e) { HIGHS = null; solver().catch(() => {}); return { status: 'solver error', error: String(e && e.message || e).slice(0, 120) }; }
}
function solveSyncRaw(prob, opt = {}) {
  if (!HIGHS) return { status: 'solver not loaded' };
  const t0 = Date.now(), M0 = lpModel(prob, false), r0 = HIGHS.solve(M0.lp, { time_limit: opt.lpTime || 30 });
  const res = { mode: prob.mode, lp: r0.Status === 'Optimal' ? r0.ObjectiveValue : null, lpStatus: r0.Status, lpMs: Date.now() - t0, cols: M0.cols.length, rows: M0.nRows, vars: M0.nVars };
  if (opt.mip === false) return res;
  const t1 = Date.now(); let r1; try { r1 = HIGHS.solve(lpModel(prob, true).lp, { time_limit: opt.mipTime || 20, mip_rel_gap: prob.mode === 'min' ? 0 : 1e-4 }); } catch (e) { r1 = { Status: 'error: ' + e.message }; }
  res.mipMs = Date.now() - t1; res.mipStatus = r1.Status; res.optimal = r1.Status === 'Optimal';
  if (r1.Columns) { const plan = M0.cols.filter((_, i) => r1.Columns['x' + i] && r1.Columns['x' + i].Primal > 0.5).map(c => [c.hi, c.j]); if (plan.length) { res.plan = plan; res.obj = r1.ObjectiveValue; } }
  return res;
}
/* independent check of a plan with the v8 coverage code: per-bin coverage, share of weight meeting its target */
function checkPlan(prob, pairs) {
  const per = prob.bins.map(bn => bn.wb > 0 ? L.covOfPairs(bn.sps, prob.w.length, pairs, prob.w, prob.kq, prob.W).cov : 0);
  const wl = prob.bins.reduce((a, bn) => a + bn.wb, 0) || 1, share = prob.bins.reduce((a, bn, b) => a + (bn.wb > 0 && per[b] >= bn.t - 1e-9 ? bn.wb : 0), 0) / wl;
  const tw = prob.bins.reduce((a, bn, b) => a + bn.wb * per[b], 0) / wl;
  return { per, share, timeWeighted: tw, meets: prob.bins.length > 1 ? share >= prob.holdShare - 1e-9 : per[0] >= prob.bins[0].t - 1e-9 };
}
/* order a plan for deployment: each next module is the one adding the most time-weighted cover (as greedy does) */
function orderPlan(prob, pairs) {
  const left = pairs.slice(), done = [], steps = [];
  while (left.length) { let bi = 0, bg = -1; left.forEach((pr, i) => { const g = checkPlan(prob, done.concat([pr])).timeWeighted; if (g > bg) { bg = g; bi = i; } }); const pr = left.splice(bi, 1)[0]; done.push(pr); const ck = checkPlan(prob, done); steps.push({ site: pr[1], hi: pr[0], cov: ck.timeWeighted, per: ck.per, exact: true }); }
  steps.forEach((s, i) => s.gain = s.cov - (i ? steps[i - 1].cov : 0)); return steps;
}
/* the planning problem of a run, rebuilt from what planPre stored (sps, spsAll, BINS, wk, targets) */
function problemOf(out, mode = 'min') {
  const st = out.steps.optimise, bins = out.BINS && out.BINS.length > 1 ? out.BINS.map((bn, b) => ({ sps: out.spsAll[b], wb: bn.hold ? 0 : bn.w, t: st.binTargets[b] })) : [{ sps: out.sps || [out.cc.sp], wb: 1, t: out.tEff }];
  return { bins, nS: out.sites.length, w: out.wk.w, kq: out.wk.kq, W: out.wk.W, mode, K: out.p.Kmax, holdShare: out.F && out.F.holdShare != null ? out.F.holdShare : 0.8 };
}
/* B4: bound + exact optimum for the run's own problem (reported; the `exact` switch is what adopts a better plan) */
async function bound(out, opt = {}) {
  await solver();
  const st = out.steps.optimise, prob = problemOf(out, 'min'), greedyN = st.sol.filter(s => !s.fair).length, t0 = Date.now();
  const r = solveSync(prob, opt), robust = prob.bins.length > 1;
  r.kind = robust ? `time-weighted: target in ≥ ${Math.round(prob.holdShare * 100)} % of hours` : 'single condition';
  r.lb = r.lp != null ? Math.ceil(r.lp - 1e-6) : null;
  if (r.plan) { r.check = checkPlan(prob, r.plan); if (!r.check.meets) { r.planRejected = 'plan failed the independent coverage check'; delete r.plan; r.optimal = false; } else { r.mipN = r.plan.length; if (r.optimal) r.lb = r.mipN; } }
  r.exact = !!r.optimal && !!r.plan;
  r.greedy = st.adoptedExact ? st.greedyN : greedyN; r.planned = greedyN; r.budget = out.p.Kmax; r.met = st.met; r.ms = Date.now() - t0;
  if (!st.met) { const i = robust ? -1 : (st.greedyFull || st.full).steps.findIndex(s => s.cov >= out.tEff - 1e-9); r.greedyUncapped = i >= 0 ? i + 1 : null; }
  if (r.mipN != null && r.mipN > out.p.Kmax) { // target needs more than the fleet: the best the allowed fleet can do, exactly
    const mc = solveSync(problemOf(out, 'maxcov'), opt); if (mc.plan) { const ck = checkPlan(prob, mc.plan); r.budgetBest = { modules: mc.plan.length, timeWeightedCov: ck.timeWeighted, per: ck.per, share: ck.share, optimal: mc.optimal, greedyCov: st.cov }; } }
  r.note = r.exact ? (r.mipN < r.greedy ? `A plan with ${r.mipN} modules reaches the same target (greedy: ${r.greedy}); no plan can use fewer — proven optimal.` : `Proven optimal: no plan reaches the target with fewer than ${r.lb} modules.`) : (r.lb != null ? `No plan can reach the target with fewer than ${r.lb} modules (linear-programming bound).` : 'Bound not available.');
  st.bound = r; return r;
}
/* the `exact` switch: hooks inside stage 7 that try the exact plan first and keep greedy's whenever the exact one is not smaller, not
   proven, not within the fleet, or fails the independent check. Runs synchronously, so the solver must be loaded before the run. */
/* fingerprint of a planning problem: the coverage table, weights, targets and fleet size (FNV-1a over the numbers) */
function problemKey(prob, K) {
  let h = 0x811c9dc5; const mix = v => { const f = new Float32Array([v]), u = new Uint8Array(f.buffer); for (let i = 0; i < 4; i++) { h ^= u[i]; h = Math.imul(h, 0x01000193) >>> 0; } };
  mix(prob.nS); mix(K); mix(prob.holdShare); for (let c = 0; c < prob.w.length; c++) { mix(prob.w[c]); mix(prob.kq[c]); }
  prob.bins.forEach(bn => { mix(bn.wb); mix(bn.t); bn.sps.forEach(sp => { for (let j = 0; j < prob.nS; j++) { const l = sp[j]; mix(l ? l.c.length : -1); if (l) for (let t = 0; t < l.c.length; t++) mix(l.c[t]); } }); });
  return h.toString(16).padStart(8, '0') + '-' + prob.bins.length + '-' + prob.nS;
}
function exactHooks(meta) {
  const tryExact = (bins, nS, w, kq, W, Kmax) => {
    const prob = { bins, nS, w, kq, W, mode: 'min', K: Kmax, holdShare: meta.holdShare }, key = problemKey(prob, Kmax - 10); meta.key = key;
    const cached = (A.v9plans || {})[key];
    if (cached) { // pre-computed exact plan for exactly this problem (core/v9_plans.js); verified again here before use
      meta.source = 'pre-computed'; meta.solve = { cached: true, optimal: cached.optimal, mode: cached.mode, solvedMs: cached.ms };
      if (cached.mode === 'greedy-optimal') { meta.status = `greedy is already optimal: ${cached.n} modules proven to be the fewest · pre-computed`; meta.greedyOptimal = true; return null; }
      const ck0 = checkPlan(prob, cached.plan);
      if (cached.mode === 'min' && ck0.meets) return { prob, steps: orderPlan(prob, cached.plan), proven: cached.optimal };
      if (cached.mode === 'maxcov') { meta.needed = cached.needed; meta.neededProven = !!cached.neededProven; meta.budgetOptimal = !!cached.optimal; return { prob, steps: orderPlan(prob, cached.plan), budget: true, check: ck0, optimal: cached.optimal }; }
      meta.status = 'pre-computed plan failed the check'; return null; }
    if (!HIGHS || meta.noSolve) { meta.status = meta.noSolve ? 'no pre-computed exact plan for these settings (the local app solves it live): greedy kept' : 'solver not loaded: greedy kept'; return null; }
    meta.source = 'solved now';
    const r = solveSync(prob, { mipTime: meta.mipTime, lpTime: meta.mipTime });
    meta.solve = { lp: r.lp, mipStatus: r.mipStatus, mipMs: r.mipMs, lpMs: r.lpMs, n: r.plan ? r.plan.length : null, optimal: !!r.optimal };
    if (r.status === 'solver error') { meta.status = 'exact solver failed on this problem (' + r.error + '): greedy kept'; return null; }
    const lbNeeded = r.lp != null ? Math.ceil(r.lp - 1e-6) : null;
    if ((!r.plan || !r.optimal) && !(lbNeeded != null && lbNeeded > Kmax - 10)) {
      if (r.plan) { const ck1 = checkPlan(prob, r.plan); if (ck1.meets && r.plan.length <= Kmax - 10) return { prob, steps: orderPlan(prob, r.plan), proven: false }; }
      meta.status = 'exact solve did not finish in time: greedy kept'; return null; }
    if (r.plan && r.optimal) { const ck = checkPlan(prob, r.plan); if (!ck.meets) { meta.status = 'exact plan failed the check: greedy kept'; return null; } }
    const needN = r.optimal && r.plan ? r.plan.length : lbNeeded;
    if (needN > Kmax - 10) { // the target needs more modules than the fleet allows: the best the allowed fleet can do, exactly
      meta.needed = needN; meta.neededProven = !!r.optimal; const K = Kmax - 10, mc = solveSync(Object.assign({}, prob, { mode: 'maxcov', K }), { mipTime: meta.mipTime, lpTime: meta.mipTime });
      if (!mc.plan) { meta.status = `target needs ${needN}${r.optimal ? '' : '+'} modules, above the fleet limit; best-coverage solve did not finish: greedy kept`; return null; }
      const ck2 = checkPlan(prob, mc.plan); meta.budgetOptimal = !!mc.optimal; return { prob, steps: orderPlan(prob, mc.plan), budget: true, check: ck2, optimal: mc.optimal }; }
    return { prob, steps: orderPlan(prob, r.plan), proven: true };
  };
  const reachT = (sps, w, W) => { const a = new Uint8Array(w.length); for (const sp of sps) for (const l of sp) if (l) for (let t = 0; t < l.c.length; t++) a[l.c[t]] = 1; let r = 0; for (let c = 0; c < w.length; c++) if (a[c]) r += w[c]; return r / W; };
  return {
    greedy(sp, nS, N, w, kq, W, target, Kmax, preset = [], exclude = []) {
      const g = Mo.greedy(sp, nS, N, w, kq, W, target, Kmax, preset, exclude); if (meta.used || preset.length || exclude.length) return g; meta.used = true;
      const tEff = Math.min(meta.target, Math.max(0.05, reachT([sp], w, W) * 0.97)), ex = tryExact([{ sps: [sp], wb: 1, t: tEff }], nS, w, kq, W, Kmax);
      meta.greedyN = g.steps.findIndex(s => s.cov >= tEff - 1e-9) + 1; meta.greedyFull = g;
      if (ex && ex.budget) { const K = Kmax - 10, gc = (g.steps[Math.min(K, g.steps.length) - 1] || { cov: 0 }).cov; if (ex.check.timeWeighted <= gc + 1e-9) { meta.status = `target needs ${meta.needed} modules (fleet ${K}); greedy's ${K} already cover the most`; return g; }
        meta.status = `fleet-limited: target needs ${meta.needed}${meta.neededProven ? '' : '+'} modules; ${ex.optimal ? 'exact' : 'better'} best ${K}-module plan adopted (covers ${(100 * ex.check.timeWeighted).toFixed(1)} % vs greedy ${(100 * gc).toFixed(1)} %)`; meta.adopted = true; meta.budgetGain = [gc, ex.check.timeWeighted];
        const cont = Mo.greedy(sp, nS, N, w, kq, W, target, Kmax, ex.steps.map(s => s.site)); return { steps: ex.steps.map(s => ({ site: s.site, gain: s.gain, cov: s.cov, exact: true })).concat(cont.steps), cov: cont.cov, cnt: cont.cnt, cands: (g.cands || []).slice(0, ex.steps.length) }; }
      if (meta.greedyN <= 0) meta.greedyN = Infinity;
      if (!ex || ex.steps.length >= meta.greedyN) { if (ex) meta.status = 'greedy is already optimal'; return g; }
      meta.status = `${ex.proven ? 'exact (proven optimal)' : 'better (not proven optimal)'} plan adopted: ${ex.steps.length} modules ${meta.greedyN === Infinity ? `meet the target; greedy did not meet it with ${Kmax - 10}` : `instead of ${meta.greedyN}`}${meta.source === 'pre-computed' ? ' · pre-computed' : ''}`; meta.adopted = true; meta.proven = !!ex.proven;
      const cont = Mo.greedy(sp, nS, N, w, kq, W, target, Kmax, ex.steps.map(s => s.site)); // continue greedily after the exact plan (for the curve and replanning)
      return { steps: ex.steps.map(s => ({ site: s.site, gain: s.gain, cov: s.cov, exact: true })).concat(cont.steps), cov: cont.cov, cnt: cont.cnt, cands: (g.cands || []).slice(0, ex.steps.length) };
    },
    greedyMulti(spsAll, wb, nS, N, w, kq, W, target, Kmax) {
      const g = L.greedyMulti(spsAll, wb, nS, N, w, kq, W, target, Kmax); if (meta.used) return g; meta.used = true;
      const bins = spsAll.map((sps, b) => ({ sps, wb: wb[b], t: Math.min(meta.target, Math.max(0.05, reachT(sps, w, W) * 0.97)) }));
      const prob0 = { bins, holdShare: meta.holdShare }, shareOf = per => { const wl = bins.reduce((a, bn) => a + bn.wb, 0) || 1; return bins.reduce((a, bn, b) => a + (bn.wb > 0 && per[b] >= bn.t - 1e-9 ? bn.wb : 0), 0) / wl; };
      meta.greedyN = g.steps.findIndex(s => bins.length > 1 ? shareOf(s.per) >= meta.holdShare - 1e-9 : s.per[0] >= bins[0].t - 1e-9) + 1; meta.greedyFull = g;
      const ex = tryExact(bins, nS, w, kq, W, Kmax);
      if (ex && ex.budget) { const K = Kmax - 10, gs = g.steps[Math.min(K, g.steps.length) - 1], gSh = gs ? shareOf(gs.per) : 0, gc = gs ? gs.cov : 0, eSh = ex.check.share, ec = ex.check.timeWeighted;
        if (eSh < gSh - 1e-9 || (eSh <= gSh + 1e-9 && ec <= gc + 1e-9)) { meta.status = `target needs ${meta.needed} modules (fleet ${K}); greedy's ${K} already do best`; return g; }
        meta.status = `fleet-limited: target needs ${meta.needed}${meta.neededProven ? '' : '+'} modules; ${ex.optimal ? 'exact' : 'better'} best ${K}-module plan adopted (time-weighted cover ${(100 * ec).toFixed(1)} % vs greedy ${(100 * gc).toFixed(1)} %, hours met ${(100 * eSh).toFixed(0)} % vs ${(100 * gSh).toFixed(0)} %)`; meta.adopted = true; meta.budgetGain = [gc, ec];
        return { steps: ex.steps.concat(g.steps.filter(s => !ex.steps.some(e => e.site === s.site)).slice(0, 10)), cov: g.cov }; }
      if (meta.greedyN <= 0) meta.greedyN = Infinity; // greedy never meets the target within its curve
      if (!ex || ex.steps.length >= meta.greedyN) { if (ex) meta.status = 'greedy is already optimal'; return g; }
      meta.status = `${ex.proven ? 'exact (proven optimal)' : 'better (not proven optimal)'} plan adopted: ${ex.steps.length} modules ${meta.greedyN === Infinity ? `meet the target; greedy did not meet it with ${Kmax - 10}` : `instead of ${meta.greedyN}`}${meta.source === 'pre-computed' ? ' · pre-computed' : ''}`; meta.adopted = true; meta.proven = !!ex.proven;
      return { steps: ex.steps.concat(g.steps.filter(s => !ex.steps.some(e => e.site === s.site)).slice(0, Math.max(0, Kmax + 10 - ex.steps.length))), cov: g.cov };
    },
  };
}

/* ---------- run wrapper ----------
   The v8 runFull calls A.pipe.belief(out) by property, so the estimator switch is applied there; with the switch off the v7 function
   runs unchanged. The conformal range is applied to the finished stats. The bound is asynchronous (WebAssembly solver). */
const belief7 = Pi.belief;
const EST_KEYS = ['occlusion', 'travellers', 'sosmemory'];
Pi.belief = function (out) { return out && out.use && EST_KEYS.some(k => out.use[k]) ? belief9(out) : belief7(out); };
const runFull8 = L.runFull;
function withExact(sc, pIn, ctx, fn) {
  const use = Object.assign({}, L.OFF, ctx.use || {}); let meta = null;
  const prevHooks = L.hooks; // v10: hooks from later layers are merged, not replaced
  if (use.exact && !(prevHooks && prevHooks.greedy)) { const p0 = Pi.prep(sc, pIn), F = Object.assign({}, L.FLEET, ctx.fleet || {}); meta = { target: p0.target, holdShare: F.holdShare != null ? F.holdShare : 0.8, mipTime: ctx.mipTime || (typeof window !== 'undefined' && window.document ? 8 : 90), noSolve: !!ctx.noLiveSolve }; L.hooks = Object.assign({}, prevHooks || {}, exactHooks(meta)); }
  let out; try { out = fn(); } finally { if (meta) L.hooks = prevHooks; }
  if (meta) { const st = out.steps.optimise; st.exact = { status: meta.status || 'not run', adopted: !!meta.adopted, proven: !!meta.proven, greedyN: meta.greedyN === Infinity ? null : meta.greedyN, needed: meta.needed || null, neededProven: !!meta.neededProven, budgetGain: meta.budgetGain || null, budgetOptimal: meta.budgetOptimal ?? null, source: meta.source || null, key: meta.key || null, solve: meta.solve || null }; if (meta.adopted) { st.adoptedExact = true; st.greedyN = meta.greedyN; } }
  out.v9 = { version: VERSION, on: Object.keys(FACTORS9).filter(k => out.use && out.use[k]) };
  return out;
}
const planPre8 = L.planPre;
function planPre(sc, pIn, built, ctx = {}) { return withExact(sc, pIn, ctx, () => planPre8(sc, pIn, built, ctx)); }
function runFull(sc, pIn, built, ctx = {}) { const out = withExact(sc, pIn, ctx, () => runFull8(sc, pIn, built, ctx)); if (out.use && out.use.conformal) applyConformal(out); return out; }
L.runFull = runFull; L.planPre = planPre; // the console (js/liveui.js) and the server call A.live.runFull / A.live.planPre

/* ---------- hazard evidence (stage 2, from server/feeds/hazard.mjs or data/packs/<id>/v9/hazard.json) ---------- */
function hazardSummary(ev) {
  if (!ev) return null; const r = ev.river && !ev.river.error ? ev.river : null, rn = ev.rain && !ev.rain.error ? ev.rain : null;
  return { river: r ? { signal: r.signal, peakQ: r.peak && r.peak.q, peakDay: r.peak && r.peak.day, percentile: r.peak && r.peak.pct, cell: r.cell, source: r.source } : (ev.river ? { error: ev.river.error } : null),
    rain: rn ? { signal: rn.signal, sum72mm: rn.sum72mm, maxOverCaine: rn.maxOverCaine, maxOverGuzzetti: rn.maxOverGuzzetti, source: rn.source, caveat: rn.caveat } : (ev.rain ? { error: ev.rain.error } : null),
    satelliteRain: ev.imerg ? (ev.imerg.unavailable ? { unavailable: ev.imerg.unavailable } : { total24mm: ev.imerg.total24mm, maxMmh: ev.imerg.maxMmh }) : null,
    observedFlood: ev.gfm ? (ev.gfm.unavailable ? { unavailable: ev.gfm.unavailable } : { products: (ev.gfm.products || []).length }) : null, archived: ev.built, effect: 'evidence only in v9 Phase 1: shown at stage 2, not used for placement' };
}
/* ---------- deployment order: a v9 block next to the v8 fields ---------- */
const order8 = L.deploymentOrder;
L.deploymentOrder = function (out, meta = {}) {
  const o = order8(out, meta), st = out.steps.optimise, u = out.steps.update || {}, g = u.gp2 && u.gp2.estTotal != null ? u.gp2 : null;
  o.v9 = { version: VERSION, switches_on: Object.keys(FACTORS9).filter(k => out.use && out.use[k]),
    placement: st.exact ? { method: st.exact.adopted ? (st.exact.proven ? 'exact optimum (integer programming), proven' : 'exact solver, best found') : (/already optimal/.test(st.exact.status) ? 'greedy set cover, proven optimal by the exact solver' : 'greedy set cover'), status: st.exact.status, greedy_modules: st.exact.greedyN, needed_for_target: st.exact.needed } : { method: 'greedy set cover' },
    bound: st.bound ? { lower_bound: st.bound.lb, proven_optimal: st.bound.exact, note: st.bound.note } : null,
    hazard_evidence: hazardSummary(out.hazardEvidence) };
  if (g && g.split) o.v9.people_estimate_simulated = { total: Math.round(g.estTotal), range90: g.ci ? [Math.round(g.ci.lo), Math.round(g.ci.hi)] : null, range_method: g.ci ? g.ci.method : 'normal', seen_by_modules: Math.round(g.split.seen.est), outside_view_prior_only: Math.round(g.split.unseen.est), note: 'Stage 9–11 figures come from the simulation (synthetic people).' };
  return o;
};

A.v9 = { VERSION, REC9, AWAY, awayShare, EST_KEYS, estKey, travellerShape, sosMass, FACTORS9, visibility, belief9, belief7, cellSamples, pdPoint, conformalQ, applyConformal, hazardType, bound, lpModel, solveSync, checkPlan, orderPlan, problemOf, problemKey, exactHooks, solver, runFull, runFull8, planPre, planPre8, withExact, hazardSummary, PD_FLOOR, Z90 };
})(window.ARES);
