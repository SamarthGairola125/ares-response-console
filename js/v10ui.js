/* ARES v10 — the mission panel: the engine on screen.
   Mission state · time scrubber (modules go up on the 3D map at their real times) · people in view over time · crew board ·
   stress test (red team) · real radar module → one module · latest satellite imagery · crew app link and QR code.
   Opened from the "Mission" chip in the top bar. Works on the published console; the engine controls need the local app (npm start). */
(function (A) {
'use strict';
const app = A.app, $ = s => document.querySelector(s), esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f0 = v => v == null || isNaN(v) ? '—' : Math.round(v).toLocaleString('en-IN'), pc = v => v == null || isNaN(v) ? '—' : (100 * v).toFixed(1) + ' %';
const hm = m => { if (m == null || isNaN(m)) return '—'; const s = m < 0 ? '−' : '+', a = Math.abs(Math.round(m)); return `T${s}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`; };
const MS = A.mission = { open: false, t: null, playing: false, speed: 120, timer: null, radarModule: null, engine: null, lastPost: 0 };

/* ---------- styles (console tokens) ---------- */
const st = document.createElement('style'); st.textContent = `
.v10chip{display:inline-flex;align-items:center;gap:6px;margin-right:8px;padding:3px 11px;border:1px solid var(--line);border-radius:999px;background:var(--panel);font:12px var(--f-ui);color:var(--ink);cursor:pointer}
.v10chip[aria-pressed=true]{border-color:var(--ink)}.v10chip i{width:8px;height:8px;border-radius:50%;background:var(--faint)}.v10chip.live i{background:var(--comm)}
#v10m{position:fixed;top:58px;left:12px;width:min(400px,calc(100vw - 24px));max-height:calc(100vh - 72px);overflow:auto;z-index:30;background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:var(--e2);font:13px/1.45 var(--f-ui);color:var(--ink)}
#v10m[hidden]{display:none}#v10m section{padding:12px 14px;border-top:1px solid var(--line-2)}#v10m section:first-child{border-top:0}
#v10m h3{margin:0 0 6px;font-size:13px;font-weight:600}#v10m .sub{color:var(--muted);font-size:12px}
.v10states{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}.v10states span{font-size:11.5px;padding:2px 8px;border-radius:999px;border:1px solid var(--line-2);color:var(--muted)}
.v10states span.done{color:var(--ink);border-color:var(--line)}.v10states span.cur{background:var(--accent-soft);color:var(--ink);border-color:var(--accent)}
.v10row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.v10row input[type=range]{flex:1;min-width:160px;accent-color:var(--accent)}
.v10btn{border:1px solid var(--line);background:var(--panel);border-radius:8px;padding:5px 10px;font:12.5px var(--f-ui);color:var(--ink);cursor:pointer}.v10btn:hover{background:var(--panel-2)}.v10btn.pri{background:var(--primary,var(--ink));color:var(--on-primary,#fff);border-color:transparent}
.v10now{font-variant-numeric:tabular-nums;margin-top:6px}.v10now b{font-size:15px}
.v10crew{width:100%;border-collapse:collapse;font-size:12.5px}.v10crew td{padding:4px 0;border-bottom:1px solid var(--line-2);vertical-align:top}.v10crew td:first-child{width:62px;color:var(--muted)}
.v10kv{display:grid;grid-template-columns:auto 1fr;gap:3px 10px;font-size:12.5px}.v10kv dt{color:var(--muted)}.v10kv dd{margin:0}
.v10warn{color:var(--crit)}.v10ok{color:var(--ok)}
#v10modal{position:fixed;inset:0;z-index:80;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center}#v10modal[hidden]{display:none}
#v10modal .box{background:var(--panel);color:var(--ink);border-radius:14px;max-width:min(760px,94vw);max-height:90vh;overflow:auto;padding:18px 20px;font:13px/1.5 var(--f-ui)}
.v10tiles{display:grid;grid-template-columns:repeat(3,1fr);position:relative;width:min(540px,80vw);aspect-ratio:1}.v10tiles img{width:100%;height:100%;display:block}
.v10tiles .sq{position:absolute;border:2px solid var(--accent)}.v10s2{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.v10s2 figure{margin:0}.v10s2 img{width:100%;border-radius:6px;display:block}.v10s2 figcaption{font-size:11.5px;color:var(--muted)}
@media (prefers-reduced-motion:reduce){#v10m *{transition:none!important}}`;
document.head.appendChild(st);

/* ---------- chip + panel ---------- */
const chip = document.createElement('button'); chip.className = 'v10chip'; chip.type = 'button'; chip.setAttribute('aria-pressed', 'false'); chip.innerHTML = '<i></i>Mission';
const panel = document.createElement('div'); panel.id = 'v10m'; panel.hidden = true; panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', 'Mission panel');
const modal = document.createElement('div'); modal.id = 'v10modal'; modal.hidden = true; modal.innerHTML = '<div class="box" role="dialog" aria-modal="true"></div>';
const place = () => { const rc = document.getElementById('runChip'); if (rc && !chip.isConnected) rc.parentNode.insertBefore(chip, rc); if (document.body && !panel.isConnected) document.body.appendChild(panel); if (document.body && !modal.isConnected) document.body.appendChild(modal); };
place(); document.addEventListener('DOMContentLoaded', place);
chip.onclick = () => { MS.open = !MS.open; chip.setAttribute('aria-pressed', String(MS.open)); panel.hidden = !MS.open; if (MS.open) { if (MS.t == null) MS.t = endTime(); if (app.step < 8) app.go(8, false); render(); probeEngine(); } else { stop(); MS.t = null; redraw(); } };
modal.addEventListener('click', e => { if (e.target === modal || e.target.dataset.close != null) modal.hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden) modal.hidden = true; });

/* ---------- time model from the current run ---------- */
const nodesPre = () => { const o = app.out; return o ? o.nodes.map((n, i) => ({ n, i })).filter(x => !x.n.replan) : []; };
const upAt = n => n.etaHeld != null ? n.etaHeld : n.eta;
function endTime() { const ns = nodesPre(); return ns.length ? Math.max(...ns.map(x => upAt(x.n))) + 60 : 120; }
function inView(t) { const o = app.out, B = o.B, sp = o.cc.sp, seen = new Uint8Array(B.N); let tot = 0, v = 0; for (const { n } of nodesPre()) { if (upAt(n) > t || n.role !== 'sense') continue; const l = sp[n.site]; if (l) for (let k = 0; k < l.c.length; k++) seen[l.c[k]] = 1; } for (let c = 0; c < B.N; c++) { tot += B.lam[c]; if (seen[c]) v += B.lam[c]; } return { v, tot }; }
function phase(t) { const ns = nodesPre(), up = ns.filter(x => upAt(x.n) <= t).length; if (t < 0) return 'Planning'; if (up === 0) return 'Dispatched'; if (up < ns.length) return 'Deploying'; return t > endTime() - 20 ? 'Handover' : 'Sensing'; }

/* 3D: while the panel is open, only modules raised by the scrubber time are drawn */
const vis0 = app.visibleNodes;
app.visibleNodes = () => { const out = vis0(); if (!MS.open || MS.t == null || !app.out) return out; return out.filter(i => { const n = app.out.nodes[i]; return n.replan ? MS.t >= endTime() - 20 && app.step >= 10 : upAt(n) <= MS.t; }); };
let rq = 0; function redraw() { if (rq) return; rq = requestAnimationFrame(() => { rq = 0; try { app.go(app.step, false); } catch (e) {} }); }

/* ---------- render ---------- */
function render() {
  const o = app.out; if (!o || !MS.open) return; const T = endTime(), t = MS.t ?? T, ns = nodesPre(), up = ns.filter(x => upAt(x.n) <= t), iv = inView(t), ph = phase(t), states = ['Alerted', 'Planning', 'Dispatched', 'Deploying', 'Sensing', 'Handover'], ci = states.indexOf(ph);
  const v10 = o.v10 || {}, ord = v10.order, chart = clockSvg(T, t);
  const teams = {}; ns.forEach(({ n }) => { (teams[n.team || 'A'] = teams[n.team || 'A'] || []).push(n); });
  const crew = Object.entries(teams).sort().map(([tm, list]) => { list.sort((a, b) => upAt(a) - upAt(b)); let prev = 0, txt = 'done — all its modules are up';
    for (const n of list) { const u = upAt(n), setup = 25, start = n.wait ? u - n.wait - setup : u - setup; if (t < u) { txt = t < start ? `travelling to <b>${esc(n.id)}</b> · arrives ${hm(start)}` : (n.wait && t < u - setup ? `waiting at <b>${esc(n.id)}</b> for safe weather · raise ${hm(u - setup)}` : `raising <b>${esc(n.id)}</b> · up ${hm(u)}`); break; } prev = u; }
    return `<tr><td>Team ${esc(tm)}</td><td>${txt}</td></tr>`; }).join('');
  const radar = A.v9radar && Date.now() - (A.v9radar.t || 0) < 6000 ? A.v9radar : null;
  panel.innerHTML = `
  <section><h3>Mission · ${esc(o.sc.name)}</h3><div class="sub">${esc(o.sc.code || '')} · replay of this plan${MS.engine && MS.engine.ok ? ' · engine connected' : ''}</div>
    <div class="v10states">${states.map((s, i) => `<span class="${i < ci ? 'done' : i === ci ? 'cur' : ''}">${s}</span>`).join('')}</div></section>
  <section><h3>Time since dispatch</h3>
    <div class="v10row"><button class="v10btn" data-a="play" aria-label="${MS.playing ? 'Pause' : 'Play'}">${MS.playing ? 'Pause' : 'Play'}</button><input type="range" min="-30" max="${Math.ceil(T)}" step="1" value="${Math.round(t)}" aria-label="Time since dispatch, minutes" data-a="scrub"><select data-a="speed" aria-label="Playback speed" class="v10btn">${[60, 120, 600].map(s => `<option value="${s}" ${s === MS.speed ? 'selected' : ''}>${s}×</option>`).join('')}</select></div>
    <div class="v10now"><b>${hm(t)}</b> · ${up.length} of ${ns.length} modules up · ≈ ${f0(iv.v)} of ${f0(iv.tot)} expected people in view</div>${chart}
    ${ord ? `<div class="sub">Order: ${esc(ord.method)} · ≈ ${f0(ord.alive.chosen)} people reached alive (plan order ${f0(ord.alive.planOrder)})${ord.type !== 'earthquake' ? ' · survival curve is an assumption' : ''}</div>` : '<div class="sub">Switch on <b>order</b> in Inputs to sequence modules by people reached alive.</div>'}</section>
  <section><h3>Crew board</h3><table class="v10crew">${crew}</table><div class="v10row" style="margin-top:8px"><button class="v10btn pri" data-a="crew">Crew app and QR code</button>${MS.engine && MS.engine.ok ? '<button class="v10btn" data-a="open">Open this as a live mission</button>' : ''}</div></section>
  <section><h3>Real radar module</h3>${radar ? `<div class="v10row"><label class="sub" for="v10rm">Feeds module</label><select id="v10rm" class="v10btn" data-a="rmod"><option value="">none</option>${ns.filter(x => x.n.role === 'sense').map(({ n }) => `<option ${MS.radarModule === n.id ? 'selected' : ''}>${esc(n.id)}</option>`).join('')}</select></div>
      <div class="v10now">${MS.radarModule ? `<b>${esc(MS.radarModule)}</b>: ` : ''}${radar.presence ? `<span class="v10warn">someone at ${(radar.detectDist / 100).toFixed(2)} m</span>` : 'nobody detected'} <span class="sub">${radar.simulated ? '(demo stream, simulated)' : '(real module)'}${radar.calibrated ? ' · calibrated' : ''}</span></div>`
    : `<div class="sub">Open the <a href="radar.html" target="_blank" rel="noopener">radar page</a> in this browser and connect the module (or run its demo). Its readings then feed one module here.</div>`}</section>
  <section><h3>Checks</h3><div class="v10row"><button class="v10btn" data-a="red">Stress test this plan</button><button class="v10btn" data-a="img">Latest satellite imagery</button></div><div id="v10red"></div></section>`;
  bind();
}
function clockSvg(T, t) {
  const o = app.out, W = 370, H = 90, pad = 24, xs = m => pad + (W - pad - 6) * (m + 30) / (T + 30), pts = []; let mx = 1;
  for (let m = -30; m <= T; m += Math.max(1, Math.round(T / 80))) { const v = inView(m).v; mx = Math.max(mx, v); pts.push([m, v]); }
  const tot = inView(T).tot || 1, ys = v => H - 16 - (H - 26) * v / tot, d = pts.map((p, i) => `${i ? 'L' : 'M'}${xs(p[0]).toFixed(1)} ${ys(p[1]).toFixed(1)}`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Expected people in view over time" style="margin-top:6px"><line x1="${pad}" x2="${W - 6}" y1="${H - 16}" y2="${H - 16}" stroke="var(--line)"/><path d="${d}" fill="none" stroke="var(--comm)" stroke-width="1.8"/><line x1="${xs(t)}" x2="${xs(t)}" y1="6" y2="${H - 16}" stroke="var(--accent)" stroke-width="1.5"/><text x="${pad}" y="${H - 3}" font-size="10" fill="var(--muted)">dispatch</text><text x="${W - 6}" y="${H - 3}" font-size="10" fill="var(--muted)" text-anchor="end">${hm(T)}</text><text x="${pad}" y="12" font-size="10" fill="var(--muted)">people in view (of ${f0(tot)} expected)</text></svg>`;
}
function bind() {
  panel.querySelectorAll('[data-a]').forEach(el => { const a = el.dataset.a;
    if (a === 'scrub') el.oninput = () => { MS.t = +el.value; render(); redraw(); };
    else if (a === 'speed') el.onchange = () => { MS.speed = +el.value; };
    else if (a === 'rmod') el.onchange = () => { MS.radarModule = el.value || null; render(); };
    else el.onclick = () => ({ play: () => MS.playing ? stop() : play(), crew: crewModal, red: redTeam, img: imagery, open: openMission }[a] || (() => {}))(); });
}
function play() { if (MS.t >= endTime()) MS.t = -30; MS.playing = true; let last = performance.now(); MS.timer = setInterval(() => { const now = performance.now(), dm = (now - last) / 1000 * MS.speed / 60; last = now; MS.t = Math.min(endTime(), MS.t + dm); if (MS.t >= endTime()) stop(); render(); redraw(); }, 250); render(); }
function stop() { MS.playing = false; if (MS.timer) clearInterval(MS.timer); MS.timer = null; if (MS.open) render(); }

/* ---------- stress test ---------- */
function redTeam() {
  const box = $('#v10red'); if (!A.v10 || !app.out.pairs) { box.innerHTML = '<div class="sub">Stress test needs a v8/v10 plan (Inputs on).</div>'; return; }
  const r = A.v10.redTeam(app.out); if (!r) { box.innerHTML = '<div class="sub">Not available for this run.</div>'; return; }
  box.innerHTML = `<dl class="v10kv" style="margin-top:8px"><dt>Plan</dt><dd>${pc(r.base.cov)} coverage${r.base.share != null ? ` · target held in ${pc(r.base.share)} of hours` : ''}</dd>
    <dt>Worst module lost</dt><dd>${esc(r.worstFailure.module)} → ${pc(r.worstFailure.cov)}${r.worstFailure.share != null ? ` · ${pc(r.worstFailure.share)} of hours` : ''}</dd>
    ${r.worstWeather ? `<dt>Worst weather</dt><dd>${pc(r.worstWeather.cov)}${r.worstWeather.cond ? ` (wind ${r.worstWeather.cond.v100 != null ? r.worstWeather.cond.v100.toFixed(1) + ' m/s' : '—'}, cloud base ${r.worstWeather.cond.cloudBase != null ? f0(r.worstWeather.cond.cloudBase) + ' m' : '—'})` : ''}</dd>` : ''}
    <dt>All three + ${Math.round((r.surprise.factor - 1) * 100)} % more people where nobody looks</dt><dd class="${r.combined.cov < 0.6 ? 'v10warn' : ''}">${pc(r.combined.cov)}</dd>
    ${r.roadBlocked ? `<dt>Longest route blocked</dt><dd>${esc(r.roadBlocked.module)}: last module up ${hm(r.roadBlocked.lastUpIfDoubled)} instead of ${hm(r.roadBlocked.lastUp)}</dd>` : ''}
    <dt>Harden with one module</dt><dd>${r.harden ? `at ${r.harden.lat.toFixed(5)}, ${r.harden.lon.toFixed(5)} (${r.harden.height_m} m): worst case ${pc(r.harden.worstCaseCov)} (+${(100 * r.harden.gain).toFixed(1)} points)` : 'no room left in the fleet'}</dd></dl><div class="sub">Stress values are from the model's coverage table; people are simulated.</div>`;
}

/* ---------- crew app link and QR ---------- */
const b64u = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function crewPayload(full = true, mission = null) {
  const o = app.out, ord = o.order; if (!ord) return null;
  const m = ord.modules.map(x => { const r = [x.id, +x.tether_point.lat.toFixed(5), +x.tether_point.lon.toFixed(5), x.height_m, x.team, x.eta_min, x.sequence, x.role === 'relay' ? 1 : 0]; if (full && x.backups) r.push(x.backups.map(b => [+b.lat.toFixed(5), +b.lon.toFixed(5), b.coverage_loss_pct])); return r; });
  return { v: 1, i: ord.incident.id, n: ord.incident.name || o.sc.name, cp: [+ord.command_post.lat.toFixed(5), +ord.command_post.lon.toFixed(5)], t0: ord.incident.event_time || null, mi: mission, m };
}
function crewLink(mission) { const base = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '') + 'crew.html'; let p = crewPayload(true, mission), s = b64u(JSON.stringify(p)); if (s.length > 2200) { p = crewPayload(false, mission); s = b64u(JSON.stringify(p)); } return base + '#o=' + s; }
function crewModal() {
  const link = crewLink(MS.missionId || null), box = modal.querySelector('.box');
  box.innerHTML = `<h3 style="margin:0 0 6px">Crew app</h3><p class="sub" style="max-width:60ch">Each crew opens this on a phone: their modules, the way there, a checklist, status buttons and backup sites. Status reaches the engine when the local app is running; otherwise it is kept on the phone and can be sent by SMS.</p>
    <div class="v10row" style="align-items:flex-start;gap:16px"><div id="v10qr" style="background:#fff;padding:10px;border-radius:8px"></div><div style="flex:1;min-width:220px"><p><a href="${esc(link)}" target="_blank" rel="noopener">Open the crew app</a></p><p class="sub">Link length ${link.length} characters${link.length > 2500 ? ' (backup sites left out to fit the QR code)' : ''}.</p><button class="v10btn" data-copy>Copy link</button></div></div><p style="margin-top:12px"><button class="v10btn" data-close>Close</button></p>`;
  modal.hidden = false; box.querySelector('[data-copy]').onclick = () => { try { navigator.clipboard.writeText(link); box.querySelector('[data-copy]').textContent = 'Link copied'; } catch (e) {} };
  const draw = () => { try { new window.QRCode(document.getElementById('v10qr'), { text: link, width: 220, height: 220, correctLevel: window.QRCode.CorrectLevel.L }); } catch (e) { document.getElementById('v10qr').textContent = 'QR code unavailable here; use the link.'; } };
  if (window.QRCode) draw(); else { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'; s.onload = draw; s.onerror = draw; document.head.appendChild(s); }
}

/* ---------- latest imagery (NASA GIBS daily VIIRS true colour; Sentinel-2 L2A catalogue, Earth Search) ---------- */
function tileXY(lat, lon, z) { const n = 2 ** z, x = (lon + 180) / 360 * n, r = lat * Math.PI / 180, y = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n; return [x, y]; }
function imagery() {
  const o = app.out, sc = o.sc, box = modal.querySelector('.box'), d0 = new Date(Date.now() - 864e5).toISOString().slice(0, 10), ev = (o.M && o.M.pack && o.M.pack.aoi && o.M.pack.aoi.event || '').slice(0, 10);
  box.innerHTML = `<h3 style="margin:0 0 4px">Latest satellite imagery · ${esc(sc.name)}</h3><p class="sub">Real images of the area, not the model. Daily: NASA GIBS VIIRS true colour (~375 m a pixel; clouds as they were). Sharper: the latest Sentinel-2 scenes (10 m, every few days; preview shown).</p>
    <div class="v10row" style="margin:8px 0"><label class="sub" for="v10d">Day</label><input id="v10d" type="date" value="${d0}" class="v10btn"><button class="v10btn" data-d="${d0}">Yesterday</button>${ev ? `<button class="v10btn" data-d="${ev}">Event day ${ev}</button>` : ''}<button class="v10btn" data-close>Close</button></div>
    <div id="v10gibs"></div><h3 style="margin:14px 0 6px">Sentinel-2, most recent first</h3><div id="v10s2" class="v10s2"><span class="sub">Searching the catalogue…</span></div>`;
  modal.hidden = false;
  const show = day => { const z = 9, [fx, fy] = tileXY(sc.lat, sc.lon, z), cx = Math.floor(fx), cy = Math.floor(fy), imgs = [];
    const LAYERS = ['VIIRS_NOAA20_CorrectedReflectance_TrueColor', 'VIIRS_NOAA21_CorrectedReflectance_TrueColor', 'VIIRS_SNPP_CorrectedReflectance_TrueColor', 'MODIS_Aqua_CorrectedReflectance_TrueColor'], url = (L, y, x) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${L}/default/${day}/GoogleMapsCompatible_Level9/${z}/${y}/${x}.jpg`;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) imgs.push(`<img alt="" loading="lazy" data-y="${cy + dy}" data-x="${cx + dx}" data-l="0" src="${url(LAYERS[0], cy + dy, cx + dx)}">`);
    setTimeout(() => document.querySelectorAll('#v10gibs img').forEach(im => im.onerror = () => { const k = +im.dataset.l + 1; if (k < LAYERS.length) { im.dataset.l = k; im.src = url(LAYERS[k], im.dataset.y, im.dataset.x); } else im.style.visibility = 'hidden'; }), 0);
    const S = o.T.S, kmPerTile = 40075 * Math.cos(sc.lat * Math.PI / 180) / 2 ** z, frac = S / 1000 / kmPerTile / 3, left = ((fx - cx + 1) / 3 - frac / 2) * 100, top = ((fy - cy + 1) / 3 - frac / 2) * 100;
    document.getElementById('v10gibs').innerHTML = `<div class="v10tiles">${imgs.join('')}<div class="sq" style="left:${left}%;top:${top}%;width:${frac * 100}%;height:${frac * 100}%" title="ARES model area"></div></div><div class="sub">${day} · orange square: the model area (${(S / 1000).toFixed(0)} × ${(S / 1000).toFixed(0)} km) · VIIRS (NOAA-20, else NOAA-21, Suomi-NPP or MODIS Aqua) from NASA GIBS / EOSDIS</div>`; };
  show(d0); box.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { box.querySelector('#v10d').value = b.dataset.d; show(b.dataset.d); }); box.querySelector('#v10d').onchange = e => show(e.target.value);
  const d = 0.03, bbox = [sc.lon - d, sc.lat - d, sc.lon + d, sc.lat + d].map(v => v.toFixed(4)).join(',');
  fetch(`https://earth-search.aws.element84.com/v1/search?collections=sentinel-2-l2a&bbox=${bbox}&limit=6&sortby=-properties.datetime`).then(r => r.json()).then(j => {
    const f = (j.features || []).map(x => ({ t: x.properties.datetime, cloud: x.properties['eo:cloud_cover'], id: x.id, th: x.assets.thumbnail && x.assets.thumbnail.href }));
    document.getElementById('v10s2').innerHTML = f.length ? f.map(x => `<figure>${x.th ? `<img alt="Sentinel-2 preview ${esc(x.t.slice(0, 10))}" loading="lazy" src="${esc(x.th)}">` : ''}<figcaption>${esc(x.t.slice(0, 16).replace('T', ' '))} UTC · cloud ${x.cloud != null ? x.cloud.toFixed(0) + ' %' : '—'}<br>${esc(x.id)}</figcaption></figure>`).join('') : '<span class="sub">No scenes found.</span>';
  }).catch(e => { document.getElementById('v10s2').innerHTML = `<span class="sub">The catalogue could not be reached (${esc(e.message)}).</span>`; });
}

/* ---------- engine (local app) ---------- */
async function probeEngine() { try { const r = await fetch('/api/engine/state', { cache: 'no-store' }); MS.engine = r.ok ? Object.assign({ ok: true }, await r.json()) : { ok: false }; } catch (e) { MS.engine = { ok: false }; } chip.className = 'v10chip' + (MS.engine.ok ? ' live' : ''); if (MS.open) render(); }
async function openMission() { const o = app.out; try { const r = await fetch('/api/engine/mission', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: o.sc.name, source: 'operator (console)', lat: o.sc.lat, lon: o.sc.lon, scenario: o.sc.id, hazard: A.v9 ? A.v9.hazardType(o) : 'flood' }) }); const j = await r.json(); MS.job = j.job;
  const poll = async () => { const s = await (await fetch('/api/job/' + MS.job)).json(); if (s.state === 'running') return setTimeout(poll, 1500); if (s.result && s.result.id) { MS.missionId = s.result.id; app.toast && app.toast('Mission ' + s.result.id + ' opened in the engine'); } render(); }; poll(); } catch (e) { app.toast && app.toast('Engine not reachable: ' + e.message); } }
setInterval(() => { // real radar → engine event, at most every 2 s, when a mission and a module are chosen
  const r = A.v9radar; if (!r || !MS.radarModule || !MS.missionId || !MS.engine || !MS.engine.ok || Date.now() - MS.lastPost < 2000) return; MS.lastPost = Date.now();
  fetch('/api/engine/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'module.reading', mission: MS.missionId, data: Object.assign({ module: MS.radarModule }, r) }) }).catch(() => {}); }, 1000);
setInterval(() => { if (MS.open && !MS.playing && A.v9radar && Date.now() - (A.v9radar.t || 0) < 6000) render(); }, 1500);
probeEngine();
A.v10ui = { render, crewPayload, crewLink, inView, endTime };
})(window.ARES);
