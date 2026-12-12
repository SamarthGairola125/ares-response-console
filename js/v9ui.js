/* ARES v9 — console additions that are not stage content: the real radar module badge (readings from radar.html in the same browser,
   through BroadcastChannel 'ares-radar'; nothing leaves the browser) and a link to the radar page. */
(function (A) {
'use strict';
const css = `.v9radar{display:inline-flex;align-items:center;gap:8px;margin-right:8px;padding:3px 10px;border:1px solid var(--line);border-radius:999px;background:var(--panel);font:12px var(--f-ui);color:var(--muted);white-space:nowrap;max-width:420px;overflow:hidden;text-overflow:ellipsis}
.v9radar span{overflow:hidden;text-overflow:ellipsis}@media (max-width:1100px){.v9radar{display:none}}
.v9radar a{color:inherit}.v9radar i{width:9px;height:9px;border-radius:50%;background:var(--faint);flex:none}.v9radar.on i{background:var(--comm)}.v9radar.hit i{background:var(--accent)}.v9radar.sim i{outline:2px solid var(--amber);outline-offset:1px}
.v9radar b{font-weight:600}.v9radar small{color:var(--muted)}`;
const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
const el = document.createElement('div'); el.className = 'v9radar'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
el.innerHTML = '<i></i><span><a href="radar.html" target="_blank" rel="noopener">Radar module</a> not connected</span>';
const place = () => { const chip = document.getElementById('runChip'); if (chip && chip.parentNode && !el.isConnected) chip.parentNode.insertBefore(el, chip); }; place(); document.addEventListener('DOMContentLoaded', place);
let last = 0;
if ('BroadcastChannel' in window) {
  const bc = new BroadcastChannel('ares-radar');
  bc.onmessage = e => { const m = e.data || {}; last = Date.now(); A.v9radar = m;
    el.className = 'v9radar ' + (m.presence ? 'hit' : 'on') + (m.simulated ? ' sim' : '');
    const d = m.detectDist ? (m.detectDist / 100).toFixed(2) + ' m' : '—';
    el.innerHTML = `<i></i><span><b>${m.simulated ? 'Radar demo (simulated)' : 'Real radar module'}</b> · ${m.presence ? 'someone present at ' + d : 'nobody detected'} <small>${m.calibrated ? 'calibrated' : 'module thresholds'}</small></span>`; el.title = 'Readings from radar.html in this browser' + (m.fw ? ' · firmware ' + m.fw : ''); };
}
setInterval(() => { if (last && Date.now() - last > 5000) { last = 0; el.className = 'v9radar'; el.innerHTML = '<i></i><span><a href="radar.html" target="_blank" rel="noopener">Radar module</a> readings stopped</span>'; } }, 1000);
})(window.ARES);

/* ---------- shared v9 wording for Results, the briefing and tiles (one source, so every page says the same thing) ---------- */
(function (A) {
const f0 = v => v == null || isNaN(v) ? '—' : Math.round(v).toLocaleString('en-IN'), pc = v => v == null || isNaN(v) ? '—' : (100 * v).toFixed(1) + '%', f1 = v => v == null || isNaN(v) ? '—' : (+v).toFixed(1);
const T = A.v9text = {
  /* proof of placement quality: exact plan, greedy proven optimal, or the LP bound */
  proof(o) { const op = o.steps.optimise, x = op.exact, b = op.bound, n = op.sol.filter(s => !s.fair).length;
    if (x && x.adopted && x.proven) return { short: 'proven optimal', text: `${n} modules is the proven minimum for this target (exact integer programming, HiGHS)${x.greedyN ? `; greedy needed ${x.greedyN}` : '; greedy could not meet it within the fleet'}.` };
    if (x && /already optimal/.test(x.status)) return { short: 'proven optimal', text: `${n} modules is the proven minimum: the exact solver confirms the greedy plan.` };
    if (x && x.needed) return { short: `needs ≥ ${x.needed}`, text: `The target needs ${x.neededProven ? 'exactly' : 'at least'} ${x.needed} modules, more than the fleet of ${o.p.Kmax}. ${x.adopted ? `With ${o.p.Kmax}, the ${x.budgetOptimal ? 'exact best' : 'best found'} plan is used (${x.budgetGain ? pc(x.budgetGain[1]) + ' vs greedy ' + pc(x.budgetGain[0]) : ''}).` : ''}` };
    if (b && b.lb != null) return { short: `≥ ${b.lb} possible`, text: b.note };
    return null; },
  /* the ±90 % range: calibrated or the v7 normal rule */
  range(o) { const g = o.steps.update.gp2, ci = g.ci; if (ci && ci.lo != null) return { text: `${f0(ci.lo)}–${f0(ci.hi)} people (90 %, split conformal; held in ${pc(ci.testCoverage)} of ${ci.nTest} held-out simulated runs)`, calibrated: true };
    return { text: `${f0(g.estTotal - 1.64 * g.estSd)}–${f0(g.estTotal + 1.64 * g.estSd)} people (±1.64 sd, not calibrated)`, calibrated: false }; },
  /* where the estimate comes from */
  split(o) { const sp = o.steps.update.gp2.split; return sp ? `${f0(sp.seen.est)} in cells the modules see (counted) · ${f0(sp.unseen.est)} outside every view (prior only, least certain)` : null; },
  hazard(o) { const h = A.v9 && A.v9.hazardSummary(o.hazardEvidence); if (!h) return []; const out = [];
    if (h.river && h.river.signal) out.push(`River (GloFAS v4): ${h.river.signal}, ${f0(h.river.peakQ)} m³/s on ${h.river.peakDay}, percentile ${(100 * h.river.percentile).toFixed(1)} of this river's 1984–2022 days.`);
    if (h.rain && h.rain.signal) out.push(`Rain (${h.rain.source.split(' (')[0]}): ${f1(h.rain.sum72mm)} mm in 72 h, ${h.rain.signal}. ${h.rain.caveat}`);
    return out; },
};
})(window.ARES);
