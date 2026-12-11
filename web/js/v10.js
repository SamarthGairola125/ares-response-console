/* ARES v10 — Phase 2: planning model. Loads after v9.js. Every switch is off by default; with all of them off the run is v9 exactly
   (tests/v10_regression.mjs). Each switch is measured on its own (tests/v10_phase2.mjs).

   order     (stage 8)  Deployment order that reaches the most people alive soonest: the real team schedule (roads, terrain routes,
                        set-up time, list scheduling, as stage 8 does it) × survival over time × who each module covers.
   scan      (6–7, 9–10) Each module steps a zoom camera across tiles around its hover point. Reach is limited by camera resolution
                        (Johnson criteria at the zoom field of view), line of sight, the radio link and a revisit budget
                        (tiles × dwell ≤ revisit time). Planning, sensing and the estimator all use the same scanned cells.
   dynamics  (stage 4)  In the hours before modules go up, people in and next to the hazard move toward safety (higher dry ground in floods,
                        stable ground away from debris, open ground after an earthquake). The planning belief and the simulated truth
                        move by the same rule, so the simulation stays consistent.
   anchors   (stage 7)  For each weather condition the planner is re-run on its own; a module whose area is chosen in ≥ 80 % of the
                        weighted conditions is an anchor (right whatever the weather does) and is raised before the flex modules.

   Survival curves: earthquake entrapment from Noji's data for the 1990 Philippine earthquake (88 % day 1, 35 % day 2, 9 % day 3,
   0 % from day 4; cited in the Pitt Supercourse disaster lectures). Macintyre et al. (2006, 2011) warn that survival time varies widely
   between incidents, so the curve sets ORDER, not a promise of lives. Debris and flood curves are ASSUMPTIONS (no comparable data found):
   exponential half-life 24 h (debris) and 48 h (flood) for people in the hazard, three times slower for everyone else. */
(function (A) {
'use strict';
const C = A.core, Mo = A.model, Pi = A.pipe, L = A.live, V9 = A.v9, { CLS, clamp, idxAt, elevAt, mulberry32 } = C;
const VERSION = '10.0.0';

const FACTORS10 = {
  order:    'Deployment order that reaches the most people alive soonest: team schedule × survival over time × who each module covers (stage 8)',
  scan:     'Each module steps a zoom camera across tiles: farther reach, limited by resolution, line of sight, radio and a 10-minute revisit (stages 6–7, 9–10). Experimental: needs far fewer modules, but the people estimate runs about 5 % high and dense cities are judged optimistically',
  dynamics: 'People move toward safety in the hours before modules go up; the plan and the simulated truth move by the same rule (stage 4)',
  anchors:  'Modules right under every weather condition are anchors and go up first; the rest are flex (stage 7)',
};
const CFG = {
  survival: {
    earthquake: { pts: [[0, 1], [24, 0.88], [48, 0.35], [72, 0.09], [96, 0]], source: 'Noji, trapped victims of the 1990 Philippine earthquake (Pitt Supercourse disaster lectures); varies widely by incident (Macintyre et al. 2006, 2011)' },
    debris: { halfH: 24, source: 'ASSUMPTION — no comparable survival data found for debris flows; avalanche burial curves (minutes) do not apply at aerostat time scales' },
    flood: { halfH: 48, source: 'ASSUMPTION — no comparable survival data found for people stranded in floods' },
    slowFactor: 3, // priority 1–2 cells (not in the hazard core): survival falls this many times slower — ASSUMPTION
  },
  scan: { fovDeg: 40, px: 1280, dwellS: 3, revisitMin: 10, maxTiltDeg: 75, rMaxM: 3000 }, // ASSUMPTIONS: zoom FOV, native thermal core, step+settle+frame, revisit budget
  dynamics: { hours: 4, tauH: 2, mobile: { flood: 0.5, debris: 0.4, earthquake: 0.3 }, radiusM: { flood: 700, debris: 450, earthquake: 300 }, kappaM: 220 }, // ASSUMPTIONS
  anchorShare: 0.8, anchorRadiusM: 300,
};
const REC10 = { order: true, scan: false, dynamics: false, anchors: true }; // set from tests/v10_phase2.mjs (see the v10 report)
for (const k in FACTORS10) { L.FACTORS[k] = FACTORS10[k]; L.OFF[k] = false; L.ALL[k] = true; L.REC[k] = REC10[k]; }
const hz = out => V9.hazardType(out);

/* ---------- survival ---------- */
function survival(type, prio, tMin) {
  const S = CFG.survival, h = tMin / 60, slow = prio >= 3 ? 1 : S.slowFactor;
  if (type === 'earthquake') { const pts = S.earthquake.pts, x = h / slow; if (x <= 0) return 1; for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [a, va] = pts[i - 1], [b, vb] = pts[i]; return va + (vb - va) * (x - a) / (b - a); } return 0; }
  const half = (type === 'flood' ? S.flood.halfH : S.debris.halfH) * slow; return Math.pow(0.5, h / half);
}

/* ---------- B2: deployment order ---------- */
function travelOf(ctx2, s) { // minutes from the command post, the same rules as stage 8
  const { ctx, use, M, T, sc, F } = ctx2, key = Math.round(s.x) + ',' + Math.round(s.y);
  if (!use.routing || !(ctx.routes || ctx.routesXY)) return { min: Math.hypot(s.x - M.icp[0], s.y - M.icp[1]) * 1.4 / 1000 / sc.teamKmh * 60, setup: 25, mode: 'alternate' };
  const r = (ctx.routesXY ? ctx.routesXY[key] : ctx.routes[ctx2.siteIndex(s)]) || null, straight = Math.hypot(s.x - M.icp[0], s.y - M.icp[1]), offRoad = r && r.ok ? (r.snapEndM || 0) + (r.snapStartM || 0) : 0;
  const roadOK = r && r.ok && !r.crossesHazard && r.distanceM + offRoad >= 0.8 * straight;
  if (roadOK) return { min: r.durationS / 60 * F.slowdown + offRoad / 1000 / sc.teamKmh * 60 * 1.5, setup: F.setupMin, mode: 'list' };
  const rt = Mo.route(T, M, M.icp, [s.x, s.y]); return { min: (rt ? rt.len : straight * 1.4) / 1000 / sc.teamKmh * 60, setup: F.setupMin, mode: 'list' };
}
function schedule(tr, nTeams) { // raise time (min) of each module in the given order, as stage 8 schedules it
  const t = new Array(tr.length); if (!tr.length) return t;
  if (tr[0].mode === 'alternate') { const team = [0, 0]; tr.forEach((x, i) => { team[i % 2] += x.min + x.setup; t[i] = team[i % 2]; }); return t; }
  const free = new Array(nTeams).fill(0); tr.forEach((x, i) => { let k = 0; for (let q = 1; q < nTeams; q++) if (free[q] < free[k]) k = q; free[k] += x.min + x.setup; t[i] = free[k]; }); return t;
}
function orderValue(prob, ord) { // expected people reached alive, and people in view by each clock time
  const { lists, lam, prio, bw, type, tr, nTeams, N } = prob, times = schedule(ord.map(i => tr[i]), nTeams), CLOCK = [60, 180, 360, 720, 1440];
  let val = 0; const clock = CLOCK.map(() => 0), tc = new Float64Array(N);
  for (let b = 0; b < bw.length; b++) { if (!bw[b]) continue; tc.fill(Infinity);
    ord.forEach((i, q) => { const Lb = lists[b][i]; if (!Lb) return; for (let k = 0; k < Lb.length; k++) { const c = Lb[k]; if (times[q] < tc[c]) tc[c] = times[q]; } });
    for (let c = 0; c < N; c++) { if (tc[c] === Infinity || lam[c] <= 0) continue; val += bw[b] * lam[c] * survival(type, prio[c], tc[c]); CLOCK.forEach((T, k) => { if (tc[c] <= T) clock[k] += bw[b] * lam[c]; }); } }
  return { val, clock: Object.fromEntries(CLOCK.map((T, k) => [T, clock[k]])), times };
}
function optimiseOrder(prob, base, groups) { // constructive (people-alive gain per minute of work) + swap/insert local search; groups: anchors before flex
  const evalOrd = o => orderValue(prob, o).val, n = base.length;
  const build = () => { const out = []; for (const g of groups) { const left = g.slice(); while (left.length) { let bi = 0, bs = -Infinity; const cur = evalOrd(out); left.forEach((i, k) => { const v = evalOrd(out.concat([i])) - cur, cost = prob.tr[i].min + prob.tr[i].setup; const sc = v / Math.max(1, cost); if (sc > bs) { bs = sc; bi = k; } }); out.push(left.splice(bi, 1)[0]); } } return out; };
  const groupOf = i => groups.findIndex(g => g.includes(i));
  const improve = o => { let best = o.slice(), bv = evalOrd(best);
    for (let pass = 0; pass < 6; pass++) { let moved = false;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { if (i === j) continue; const c = best.slice(), [x] = c.splice(i, 1); c.splice(j, 0, x);
        if (groups.length > 1 && !c.every((v, k) => k === 0 || groupOf(c[k - 1]) <= groupOf(v))) continue; const v = evalOrd(c); if (v > bv + 1e-9) { best = c; bv = v; moved = true; } }
      if (!moved) break; }
    return best; };
  const keep = base.slice(); if (groups.length > 1) keep.sort((a, b) => groupOf(a) - groupOf(b));
  const cands = [keep, build()].map(improve).map(o => ({ o, v: evalOrd(o) })); cands.sort((a, b) => b.v - a.v); return cands[0].o;
}

/* ---------- B3: anchors ---------- */
function anchorsOf(h, sol) {
  const { spsAll, BINS, SS, B, wk, p } = h, nS = SS.sites.length, live = BINS.map(bn => !bn.hold && bn.w > 0), out = sol.map(() => 0);
  if (BINS.length < 2) return { stab: sol.map(() => 1), bins: 1, note: 'one weather condition: every module is an anchor' };
  let wt = 0; BINS.forEach((bn, b) => { if (!live[b]) return; wt += bn.w;
    const a = new Uint8Array(B.N); for (const S of spsAll[b]) for (let j = 0; j < nS; j++) { const Lj = S[j].c; for (let t = 0; t < Lj.length; t++) a[Lj[t]] = 1; } let r = 0; for (let c = 0; c < B.N; c++) if (a[c]) r += wk.w[c]; const tb = Math.min(p.target, Math.max(0.05, r / wk.W * 0.97));
    const g = L.greedyGroups(spsAll[b], nS, B.N, wk.w, wk.kq, wk.W, tb, p.Kmax);
    const picked = g.steps.map(s => SS.sites[s.site]);
    sol.forEach((s, i) => { const me = SS.sites[s.site]; if (picked.some(q => Math.hypot(q.x - me.x, q.y - me.y) <= CFG.anchorRadiusM)) out[i] += bn.w; }); });
  return { stab: out.map(v => wt ? v / wt : 0), bins: live.filter(Boolean).length };
}

/* ---------- B1: scanning (coverage extension for one coverage table) ---------- */
const zoomMemo = new WeakMap();
function scanP(ph, R, cl, vis) { let zp = zoomMemo.get(ph); if (!zp) { zp = Object.assign({}, ph, { fov: CFG.scan.fovDeg, camPx: CFG.scan.px }); zoomMemo.set(ph, zp); } const tr = vis != null ? Math.exp(-3 * R / Math.max(200, vis)) : 1; return ph.P0 * Mo.camPd(zp, R) * Mo.attOf(cl, 0, ph) * tr; }
const reachMemo = new Map();
function reachOf(p, vis) { // the longest slant range at which the zoom camera still reaches the detection threshold in the open (no canopy)
  const k = [p.P0, p.pThr, p.tgt, p.N50, vis || 0].join('|'); if (reachMemo.has(k)) return reachMemo.get(k);
  let lo = 1, hi = 20000; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (scanP(p, m, CLS.OPEN, vis) >= p.pThr) lo = m; else hi = m; } reachMemo.set(k, lo); return lo; }
function extendTable(res, info) { // res: { sp } from Mo.coverCells / coverCellsW; info: { T, B, sites, p, E, shadow, cond, F }
  const { T, B, sites, p, E, shadow, cond, F, reg } = info, N = B.N, cs = B.cs, CBn = B.CB, x0 = B.cx[0] - cs / 2, y0 = B.cy[0] - cs / 2, S = CFG.scan;
  const budget = S.revisitMin * 60 / S.dwellS - 1, tilt = S.maxTiltDeg * Math.PI / 180, half = S.fovDeg * Math.PI / 360;
  for (let j = 0; j < sites.length; j++) {
    const l = res.sp[j]; if (!l || l.blocked) continue; const s = sites[j], tw = cond ? L.tether(F, cond, s, p.h) : { hEff: p.h, dx: 0, dy: 0, ok: true }; if (!tw.ok) continue;
    const hx = s.x + tw.dx, hy = s.y + tw.dy, hzz = s.z0 + tw.hEff, have = new Set(l.c), cand = [], Rmax = reachOf(p, cond && cond.vis), rM = Math.min(S.rMaxM, Rmax, Math.max(0, Rmax * Math.sin(tilt)) + cs);
    const i0 = Math.max(0, Math.floor((hx - rM - x0) / cs)), i1 = Math.min(CBn - 1, Math.ceil((hx + rM - x0) / cs)), r0 = Math.max(0, Math.floor((hy - rM - y0) / cs)), r1 = Math.min(CBn - 1, Math.ceil((hy + rM - y0) / cs));
    for (let rr = r0; rr <= r1; rr++) for (let ii = i0; ii <= i1; ii++) {
      const c = rr * CBn + ii; if (have.has(c) || B.lam[c] < 1e-4) continue; const dx = B.cx[c] - hx, dy = B.cy[c] - hy, d = Math.hypot(dx, dy); if (d > rM) continue;
      const dz = hzz - B.cz[c]; if (dz <= 5 || Math.atan2(d, dz) > tilt) continue; const R = Math.hypot(d, dz);
      const P = scanP(p, R, B.ccls[c], cond && cond.vis); if (P < p.pThr) continue;
      if (Mo.losObs(T, hx, hy, hzz, B.cx[c], B.cy[c], B.cz[c], 16) > 2) continue;
      if (p.rule === 'joint') { const u = Mo.uplink(T, p, E, hx, hy, hzz, B.cx[c], B.cy[c], B.cz[c], shadow(B.cx[c], B.cy[c]) * p.sigma); if (u.rx - p.sens < p.fade) continue; }
      const tile = (2 * R * Math.tan(half)) ** 2 / Math.max(0.2, Math.cos(Math.atan2(d, dz))); cand.push([c, P, R, cs * cs / tile]);
    }
    cand.sort((a, b) => a[2] - b[2]); let used = 0; const add = [];
    for (const q of cand) { if (used + q[3] > budget) break; used += q[3]; add.push(q); }
    if (!add.length) continue;
    const all = Array.from(l.c, (c, t) => [c, l.p ? l.p[t] : 1]).concat(add.map(q => [q[0], q[1]])).sort((a, b) => a[0] - b[0]);
    res.sp[j] = Object.assign({}, l, { c: Int32Array.from(all.map(a => a[0])), p: Float32Array.from(all.map(a => a[1])), scanned: add.length, tiles: +used.toFixed(1) });
    if (reg) reg(j, p.h, tw, add);
    if (res.cov && res.dense) { for (const q of add) { res.cov[j * N + q[0]] = 1; res.pd[j * N + q[0]] = q[1]; } }
  }
  return res;
}

/* ---------- A1: people move toward safety ---------- */
function moveModel(T, M, B, type) {
  const D = CFG.dynamics, N = B.N, cs = B.cs, CBn = B.CB, Rm = D.radiusM[type], rc = Math.ceil(Rm / cs), open = new Float32Array(N), cnt = new Float32Array(N), slope = new Float32Array(N), elev = new Float32Array(N);
  C.forEachV(T, (i, j, x, y, k) => { const c = B.cellOf(x, y), cl = T.cls[k]; cnt[c]++; if (cl === CLS.OPEN || cl === CLS.FARM || cl === CLS.ROAD) open[c]++; slope[c] += T.slope[k]; elev[c] += T.elev[k]; });
  for (let c = 0; c < N; c++) if (cnt[c]) { open[c] /= cnt[c]; slope[c] /= cnt[c]; elev[c] /= cnt[c]; }
  const exposedC = c => B.dfrac[c] > 0 || B.sev[c] > 0.3, dest = new Array(N);
  for (let c = 0; c < N; c++) { if (!exposedC(c) || !cnt[c]) continue; const i = c % CBn, j = (c / CBn) | 0, w = [];
    for (let q = -rc; q <= rc; q++) for (let r = -rc; r <= rc; r++) { const ii = i + r, jj = j + q; if (ii < 0 || jj < 0 || ii >= CBn || jj >= CBn) continue; const d = Math.hypot(r, q) * cs; if (d > Rm || (!r && !q)) continue; const c2 = jj * CBn + ii; if (!cnt[c2] || B.dfrac[c2] > 0.05) continue;
      let safe = 0; if (type === 'flood') safe = elev[c2] > elev[c] + 1 ? 1 + Math.min(3, (elev[c2] - elev[c]) / 5) : 0; else if (type === 'debris') safe = slope[c2] < 0.6 ? 1 : 0.2; else safe = open[c2] > 0.3 ? open[c2] : 0;
      if (safe > 0) w.push([c2, safe * Math.exp(-d / D.kappaM)]); }
    const tot = w.reduce((a, x) => a + x[1], 0); if (tot > 0) dest[c] = w.map(([c2, v]) => [c2, v / tot]); }
  const mob = D.mobile[type] * (1 - Math.exp(-D.hours / D.tauH));
  return { dest, mob, hours: D.hours, type };
}
function moveBelief(B, mm) {
  const N = B.N, mv = a => { if (!a) return a; const o = Float32Array.from(a); for (let c = 0; c < N; c++) { const ds = mm.dest[c]; if (!ds || a[c] <= 0) continue; const m = a[c] * mm.mob; o[c] -= m; for (const [c2, f] of ds) o[c2] += m * f; } return o; };
  let moved = 0; for (let c = 0; c < N; c++) if (mm.dest[c]) moved += B.lam[c] * mm.mob;
  const lam0 = B.lam; B.lam = mv(B.lam); if (B.lamEst && B.lamEst !== lam0) B.lamEst = mv(B.lamEst); else if (B.lamEst === lam0) B.lamEst = B.lam;
  B.moved = { people: moved, hours: mm.hours, share: mm.mob, type: mm.type }; return B;
}
function movePeople(T, M, B, P, mm, seed) {
  const R = mulberry32(seed * 6151 + 29), cs = B.cs; let n = 0;
  for (let i = 0; i < P.n; i++) { if (P.roofH[i] > 0) continue; const c = B.cellOf(P.x[i], P.y[i]), ds = mm.dest[c]; if (!ds || R() >= mm.mob) continue;
    let u = R(), c2 = ds[0][0]; for (const [cc, f] of ds) { u -= f; if (u <= 0) { c2 = cc; break; } }
    for (let t = 0; t < 8; t++) { const x = B.cx[c2] + (R() - 0.5) * cs, y = B.cy[c2] + (R() - 0.5) * cs, k = idxAt(T, x, y); if (T.cls[k] === CLS.WATER || Math.abs(x) > T.S / 2 - 15 || Math.abs(y) > T.S / 2 - 15) continue; const g = elevAt(T, x, y); P.x[i] = x; P.y[i] = y; P.g[i] = g; P.z[i] = g + 1; P.cls[i] = T.cls[k]; n++; break; } }
  P.moved = n; return P;
}

/* ---------- run wrapper: install hooks and temporary patches for the switches that are on ---------- */
function withV10(sc, pIn, built, ctx, fn) {
  const use = Object.assign({}, L.OFF, ctx.use || {}), on = Object.keys(FACTORS10).filter(k => use[k]); if (!on.length) return fn();
  const prevHooks = L.hooks, saved = {}, v10 = { on, notes: [] };
  const patch = (obj, k, f) => { saved[k] = [obj, obj[k]]; obj[k] = f; };
  const hooks = Object.assign({}, prevHooks || {});
  if (use.scan) {
    const cc0 = Mo.coverCells, bbS = Mo.buildBelief, cp0 = Mo.coverPeople;
    patch(Mo, 'coverCells', function (T, B, sites, p, E, shadow) { return extendTable(cc0(T, B, sites, p, E, shadow), { T, B, sites, p, E, shadow, cond: null, F: L.FLEET }); });
    hooks.coverOne = (res, info) => extendTable(res, info);
    if (!use.dynamics) patch(Mo, 'buildBelief', function (T, M, sc2, opt) { const B = bbS(T, M, sc2, opt); if (!opt || !Object.keys(opt).length) v10.B = B; return B; });
    /* the scanned cells of one module at its actual hover point (same rule as planning, no weather loss at sensing time) */
    const scanCells = (T, B, site, p, E, shadow) => { const r = cc0(T, B, [site], p, E, shadow), l0 = new Set(r.sp[0].c); extendTable(r, { T, B, sites: [site], p, E, shadow, cond: null, F: L.FLEET }); const l = r.sp[0], add = []; for (let t = 0; t < l.c.length; t++) if (!l0.has(l.c[t])) add.push([l.c[t], l.p[t]]); return add; };
    v10.scanCells = scanCells;
    patch(Mo, 'coverPeople', function (T, P, sites, p, E, shadow, list) { // sensing sees the scanned cells too, with the zoom camera
      const r = cp0(T, P, sites, p, E, shadow, list), n = P.n, js = list || sites.map((_, i) => i), Bq = v10.B; if (!Bq) return r;
      for (const j of js) { const s = sites[j], add = scanCells(T, Bq, s, p, E, shadow); if (!add.length) continue; const cells = new Set(add.map(a => a[0])), hzz = s.z0 + p.h;
        for (let i = 0; i < n; i++) { if (r.pdv[j * n + i] > 0) continue; const c = Bq.cellOf(P.x[i], P.y[i]); if (!cells.has(c)) continue; const d = Math.hypot(P.x[i] - s.x, P.y[i] - s.y), dz = hzz - P.z[i]; if (dz <= 5) continue;
          const roof = P.roofH[i] > 0; if (!roof && Mo.losObs(T, s.x, s.y, hzz, P.x[i], P.y[i], P.z[i]) > 2) continue;
          const zp = Object.assign({}, p, { fov: CFG.scan.fovDeg, camPx: CFG.scan.px }), pr = p.P0 * Mo.camPd(zp, Math.hypot(d, dz)) * Mo.attOf(P.cls[i], roof, p); r.pdv[j * n + i] = pr; if (pr >= p.pThr * 0.6) r.det[j * n + i] = 1; } }
      return r; });
    V9.visExtra = (out, nd, g) => { const s = out.sites[nd.site], site = { x: g.sx, y: g.sy, z0: g.hz - g.ph.h }, add = scanCells(out.T, out.B, site, g.ph, out.E, out.shadow); if (!add.length) return; const have = new Set(g.lc), S = V9.cellSamples(out), zp = Object.assign({}, g.ph, { fov: CFG.scan.fovDeg, camPx: CFG.scan.px });
      for (const [c] of add) { if (have.has(c)) continue; const sm = S[c], pts = sm.U.concat(sm.B); let v = 0; for (const q of pts) { const d = Math.hypot(q[0] - g.sx, q[1] - g.sy), dz = g.hz - q[2]; if (dz <= 5 || Mo.losObs(out.T, g.sx, g.sy, g.hz, q[0], q[1], q[2]) > 2) continue; const pr = g.ph.P0 * Mo.camPd(zp, Math.hypot(d, dz)) * Mo.attOf(q[3], false, g.ph); v += pr >= g.ph.pThr * 0.6 ? pr : 0; } if (pts.length && v > 0) { g.lc.push(c); g.lp.push(v / pts.length); } } };
  }
  if (use.dynamics) {
    const bb0 = Mo.buildBelief, gp0 = Mo.genPeople, type = (() => { const M = built.M; return C.isFlood(M) ? 'flood' : (/earthquake/i.test(sc.type || sc.name || '') ? 'earthquake' : 'debris'); })(); let mm = null;
    patch(Mo, 'buildBelief', function (T, M, sc2, opt) { const B = bb0(T, M, sc2, opt); if (opt && Object.keys(opt).length) return B; mm = moveModel(T, M, B, type); v10.B = B; return moveBelief(B, mm); });
    patch(Mo, 'genPeople', function (T, M, sc2, n, devFrac, seed) { const P = gp0(T, M, sc2, n, devFrac, seed); const B = bb0(T, M, sc2); const m2 = mm || moveModel(T, M, B, type); return movePeople(T, M, B, P, m2, seed); });
  }
  if (use.order || use.anchors) hooks.order = h => {
    const { out, sol, SS, T, M, sc: sc2, F, ctx: cx, spsAll, BINS, B, p } = h; if (!sol.length) return null;
    const an = use.anchors ? anchorsOf(h, sol) : null; if (an) sol.forEach((s, i) => { s.anchor = an.stab[i] >= CFG.anchorShare; s.stability = an.stab[i]; });
    const type = hz(out), lists = BINS.map((bn, b) => sol.map(s => spsAll[b][s.hi || 0] && spsAll[b][s.hi || 0][s.site] ? spsAll[b][s.hi || 0][s.site].c : null)), bw = BINS.map(bn => bn.hold ? 0 : bn.w);
    const c2 = { ctx: cx, use: out.use, M, T, sc: sc2, F, siteIndex: st => SS.sites.indexOf(st) }, tr = sol.map(s => travelOf(c2, SS.sites[s.site]));
    const prob = { lists, lam: B.lam, prio: B.prio, bw, type, tr, nTeams: Math.max(1, cx.teams || 2), N: B.N }, base = sol.map((_, i) => i);
    const v8 = orderValue(prob, base); let ord = base, method = 'plan order (v9)';
    const groups = an ? [base.filter(i => sol[i].anchor), base.filter(i => !sol[i].anchor)].filter(g => g.length) : [base];
    if (use.order) { ord = optimiseOrder(prob, base, groups); method = an ? 'anchors first, then most people alive soonest' : 'most people alive soonest'; }
    else if (an) { ord = groups.flat(); method = 'anchors first'; }
    const v = orderValue(prob, ord), newSol = ord.map(i => sol[i]);
    // keep gain / cov consistent with the new sequence (time-weighted coverage of each prefix)
    newSol.forEach((s, q) => { const pr = newSol.slice(0, q + 1).map(x => [x.hi || 0, x.site]); let cv = 0, wl = 0; BINS.forEach((bn, b) => { if (bn.hold) return; wl += bn.w; cv += bn.w * L.covOfPairs(spsAll[b], B.N, pr, h.wk.w, h.wk.kq, h.wk.W).cov; }); s.cov = wl ? cv / wl : cv; s.gain = s.cov - (q ? newSol[q - 1].cov : 0); });
    out.v10order = { method, survivalSource: CFG.survival[type].source, type, alive: { planOrder: v8.val, chosen: v.val }, clock: { planOrder: v8.clock, chosen: v.clock }, anchors: an ? { count: newSol.filter(s => s.anchor).length, of: newSol.length, bins: an.bins, note: an.note || null } : null };
    return newSol;
  };
  L.hooks = hooks;
  let out; try { out = fn(); } finally { L.hooks = prevHooks; for (const k in saved) saved[k][0][k] = saved[k][1]; delete V9.visExtra; }
  out.v10 = Object.assign(v10, { version: VERSION, dynamics: out.B && out.B.moved ? Object.assign({}, out.B.moved, { truthMoved: out.P0 ? null : null }) : null, scan: use.scan ? scanSummary(out) : null, order: out.v10order || null });
  delete v10.B; delete v10.scanCells;
  return out;
}
function scanSummary(out) { const sp = out.cc && out.cc.sp; if (!sp) return null; const used = out.nodes.filter(n => n.role === 'sense' && !n.replan).map(n => sp[n.site]).filter(Boolean); return { modulesScanning: used.filter(l => l.scanned).length, extraCellsPerModule: used.length ? +(used.reduce((a, l) => a + (l.scanned || 0), 0) / used.length).toFixed(1) : 0, cfg: CFG.scan }; }

/* ---------- B7: backup sites for every module (crews who find a site flooded, blocked or unsafe) ---------- */
function twCov(out, pairs) { const B = out.B, wk = out.wk, bins = out.BINS || [{ w: 1 }], sps = out.spsAll || [[out.cc.sp]]; let cv = 0, wl = 0; bins.forEach((bn, b) => { if (bn.hold) return; wl += bn.w; cv += bn.w * L.covOfPairs(sps[b], B.N, pairs, wk.w, wk.kq, wk.W).cov; }); return wl ? cv / wl : 0; }
function shareOf(out, pairs) { const bins = out.BINS || [{ w: 1 }], st = out.steps.optimise, tB = st.binTargets || [out.tEff], sps = out.spsAll || [[out.cc.sp]]; if (bins.length < 2) return null; let ok = 0, wl = 0;
  bins.forEach((bn, b) => { if (bn.hold) return; wl += bn.w; if (L.covOfPairs(sps[b], out.B.N, pairs, out.wk.w, out.wk.kq, out.wk.W).cov >= tB[b] - 1e-9) ok += bn.w; }); return wl ? ok / wl : null; }
function backups(out, k = 2, radiusM = 1500, minM = 150) {
  if (!out.pairs || !out.wk) return {};
  // first-plan modules plus the ones added after sensing (stage 10 replan); losses are judged on the pre-sensing coverage tables
  const extra = (out.nodes || []).filter(n => n.role === 'sense' && n.replan && !out.pairs.some(p => p[1] === n.site)).map(n => { const hi = (out.H || []).indexOf(n.h); return hi >= 0 ? [hi, n.site] : null; }).filter(Boolean);
  const pairs = out.pairs.concat(extra), used = new Set(pairs.map(p => p[1])), base = twCov(out, pairs), sites = out.sites, res = {};
  pairs.forEach((pr, i) => { const s0 = sites[pr[1]], cands = [];
    sites.forEach((s, j) => { if (used.has(j)) return; const d = Math.hypot(s.x - s0.x, s.y - s0.y); if (d > radiusM || d < minM) return; const alt = pairs.slice(); alt[i] = [pr[0], j]; const c = twCov(out, alt); cands.push({ j, d, loss: base - c }); });
    cands.sort((a, b) => a.loss - b.loss); res[pr[1]] = cands.slice(0, k).map(c => { const [la, lo] = L.toLL(out.sc, sites[c.j].x, sites[c.j].y); return { lat: +la.toFixed(6), lon: +lo.toFixed(6), distance_m: Math.round(c.d), coverage_loss_pct: +(100 * Math.max(0, c.loss)).toFixed(2) }; }); });
  return res;
}

/* ---------- B5: red team — the worst case for this plan, and one module that would harden it ---------- */
function redTeam(out, { surprise = 0.3 } = {}) {
  if (!out.pairs || !out.wk) return null; const pairs = out.pairs, bins = out.BINS || [{ w: 1 }], sps = out.spsAll || [[out.cc.sp]], B = out.B, wk = out.wk, N = B.N, st = out.steps.optimise;
  const covBin = (pr, b, w = wk.w, W = wk.W) => L.covOfPairs(sps[b], N, pr, w, wk.kq, W).cov, live = bins.map(bn => !bn.hold);
  const base = { cov: twCov(out, pairs), share: shareOf(out, pairs) };
  const fails = pairs.map((pr, i) => { const pr2 = pairs.filter((_, q) => q !== i); return { i, cov: twCov(out, pr2), share: shareOf(out, pr2) }; }).sort((a, b) => a.cov - b.cov);
  const binCov = bins.map((bn, b) => live[b] ? covBin(pairs, b) : null), worstBin = binCov.reduce((m, v, b) => v != null && (m < 0 || v < binCov[m]) ? b : m, -1);
  // population surprise: people outside every view are (1 + surprise) times the map's figure; coverage of the true need falls
  const cnt = new Uint8Array(N); for (const pr of pairs) { const l = sps[worstBin >= 0 ? worstBin : 0][pr[0]][pr[1]]; for (let t = 0; t < l.c.length; t++) cnt[l.c[t]] = 1; }
  const w2 = Float32Array.from(wk.w, (v, c) => cnt[c] ? v : v * (1 + surprise)); let W2 = 0; for (const v of w2) W2 += v;
  const worstFail = fails[0], prW = pairs.filter((_, q) => q !== worstFail.i), b0 = worstBin >= 0 ? worstBin : 0;
  const combined = covBin(prW, b0, w2, W2);
  const nodes = out.nodes.filter(n => !n.replan), road = nodes.filter(n => n.travelMin != null).sort((a, b) => b.travelMin - a.travelMin)[0], lastUp = Math.max(...nodes.map(n => n.etaHeld ?? n.eta));
  // hardening: the one extra module (any free site and height) that most raises the combined worst case, if the fleet has room
  let hard = null; const room = (out.p.fleetMax || 29) - 3 - pairs.length;
  if (room > 0) { const used = new Set(pairs.map(p => p[1])); let best = null; for (let hi = 0; hi < sps[b0].length; hi++) for (let j = 0; j < out.sites.length; j++) { if (used.has(j) || !sps[b0][hi][j].c.length) continue; const c = covBin(prW.concat([[hi, j]]), b0, w2, W2); if (!best || c > best.c) best = { hi, j, c }; }
    if (best) { const [la, lo] = L.toLL(out.sc, out.sites[best.j].x, out.sites[best.j].y); hard = { lat: +la.toFixed(6), lon: +lo.toFixed(6), height_m: (out.H || [out.p.h])[best.hi], worstCaseCov: best.c, gain: best.c - combined }; } }
  return { base, worstFailure: { module: nodes[worstFail.i] ? nodes[worstFail.i].id : null, cov: worstFail.cov, share: worstFail.share }, worstWeather: worstBin >= 0 ? { bin: worstBin, cov: binCov[worstBin], cond: bins[worstBin].cond ? { v100: bins[worstBin].cond.v100, cloudBase: bins[worstBin].cond.cloudBase, vis: bins[worstBin].cond.vis } : null, weight: bins[worstBin].w } : null,
    surprise: { factor: 1 + surprise, note: `people outside every view ${Math.round(surprise * 100)} % more than mapped` }, combined: { cov: combined, what: 'worst module lost + worst weather condition + population surprise' },
    roadBlocked: road ? { module: road.id, travelMin: Math.round(road.travelMin), lastUpIfDoubled: Math.round(lastUp + road.travelMin), lastUp } : null, harden: hard, room };
}

/* ---------- deployment order: v10 block (order, lives clock, anchors, scan, dynamics, backups, red team) ---------- */
const order9 = L.deploymentOrder;
L.deploymentOrder = function (out, meta = {}) {
  const o = order9(out, meta); const on = out.v10 && out.v10.on || []; if (!on.length) return o;
  const bk = backups(out), bySite = {}; out.nodes.forEach(n => bySite[n.id] = n);
  o.modules.forEach(m => { const n = bySite[m.id]; if (!n) return; if (n.role === 'sense' && bk[n.site]) m.backups = bk[n.site]; const s = (out.steps.optimise.sol || []).find(x => x.site === n.site); if (s && s.anchor != null) { m.anchor = s.anchor; m.anchor_stability = +s.stability.toFixed(2); } });
  const v = out.v10; o.v10 = { version: VERSION, switches_on: on, order: v.order ? { method: v.order.method, expected_people_reached_alive: { plan_order: +v.order.alive.planOrder.toFixed(1), chosen: +v.order.alive.chosen.toFixed(1) }, people_in_view_by_minute: v.order.clock, survival_curve: v.order.survivalSource, anchors: v.order.anchors } : null,
    scan: v.scan, dynamics: v.dynamics ? { people_moved: Math.round(v.dynamics.people), hours: v.dynamics.hours, share_mobile: +v.dynamics.share.toFixed(2), type: v.dynamics.type } : null, backups: 'per module: 2 alternative tether points within 1.5 km with the coverage each would lose' };
  return o;
};

const planPre9 = L.planPre, runFull9 = L.runFull;
L.planPre = (sc, pIn, built, ctx = {}) => withV10(sc, pIn, built, ctx, () => planPre9(sc, pIn, built, ctx));
L.runFull = (sc, pIn, built, ctx = {}) => withV10(sc, pIn, built, ctx, () => runFull9(sc, pIn, built, ctx));
A.v10 = { VERSION, FACTORS10, REC10, CFG, backups, redTeam, twCov, shareOf, survival, schedule, orderValue, optimiseOrder, anchorsOf, extendTable, moveModel, moveBelief, movePeople, withV10 };
})(window.ARES);
