/* ARES v10 — the engine: an always-on service on the local server.
   - Event log: every alert, plan, crew report and module reading is one line in data/engine/events.jsonl (append-only). The state of a
     mission is whatever its events add up to, so any past moment can be rebuilt (replay) and nothing is overwritten.
   - Mission state machine: Watching → Alerted → Planning → Dispatched → Deploying → Sensing → Handover → Closed.
   - Watcher (off / shadow / auto): polls NDMA Sachet, GDACS and USGS every 10 minutes for India and Nepal. Shadow mode plans every
     qualifying alert and logs the plan without dispatching anyone (a track record for the paper); auto opens a mission as well.
   - Opening book: plans pre-computed for listed high-risk places (data/engine/hotspots.json) so the first order for an alert near
     one of them is out in seconds; the live plan then refines it.
   - Live stream (Server-Sent Events) for the console's mission board and the crew app. */
import fs from 'fs'; import path from 'path'; import crypto from 'crypto'; import { fileURLToPath } from 'url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), DIR = process.env.ARES_ENGINE_DIR || path.join(ROOT, 'data/engine');
fs.mkdirSync(DIR, { recursive: true }); fs.mkdirSync(path.join(DIR, 'book'), { recursive: true });
const LOG = path.join(DIR, 'events.jsonl'), STATES = ['Watching', 'Alerted', 'Planning', 'Dispatched', 'Deploying', 'Sensing', 'Handover', 'Closed'];
const listeners = new Set();
export const engine = { mode: 'off', timer: null, lastPoll: null, seen: new Set(), planFn: null, alertsFn: null };

/* ---------- event log ---------- */
export function append(type, mission, data = {}) {
  const e = { id: crypto.randomBytes(6).toString('hex'), t: new Date().toISOString(), type, mission: mission || null, data };
  fs.appendFileSync(LOG, JSON.stringify(e) + '\n'); for (const l of listeners) { try { l(e); } catch (er) {} } return e;
}
export function events({ since = null, mission = null } = {}) {
  if (!fs.existsSync(LOG)) return []; const out = [];
  for (const line of fs.readFileSync(LOG, 'utf8').split('\n')) { if (!line) continue; let e; try { e = JSON.parse(line); } catch (er) { continue; } if (since && e.t <= since) continue; if (mission && e.mission !== mission) continue; out.push(e); }
  return out;
}
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/* ---------- state (a pure function of the events: the same events always give the same state) ---------- */
export function reduce(evs, at = null) {
  const ms = {};
  for (const e of evs) { if (at && e.t > at) break; if (!e.mission) continue; const m = ms[e.mission] = ms[e.mission] || { id: e.mission, state: 'Alerted', opened: e.t, modules: {}, log: [], shadow: false };
    m.log.push({ t: e.t, type: e.type, summary: summary(e) }); m.updated = e.t;
    switch (e.type) {
      case 'mission.open': Object.assign(m, { state: 'Alerted', title: e.data.title, source: e.data.source, lat: e.data.lat, lon: e.data.lon, hazard: e.data.hazard, shadow: !!e.data.shadow }); break;
      case 'plan.start': m.state = 'Planning'; break;
      case 'plan.book': m.book = e.data; if (m.state === 'Alerted') m.state = 'Planning'; break;
      case 'plan.done': m.plan = e.data; m.state = m.shadow ? 'Planning' : 'Planning'; for (const x of e.data.modules || []) m.modules[x.id] = m.modules[x.id] || { id: x.id, status: 'planned', team: x.team, eta: x.eta_min, lat: x.lat, lon: x.lon, height: x.height_m, backups: x.backups || [] }; break;
      case 'dispatch': m.state = 'Dispatched'; m.dispatched = e.t; break;
      case 'crew.status': { if (!e.data || !e.data.module) break; const x = m.modules[e.data.module] = m.modules[e.data.module] || { id: e.data.module }; x.status = e.data.status; x.at = e.t; if (e.data.status === 'unusable' && e.data.backup != null) x.backupUsed = e.data.backup;
        if (['travelling', 'arrived', 'inflating'].includes(e.data.status) && ['Dispatched', 'Planning'].includes(m.state)) m.state = 'Deploying';
        const all = Object.values(m.modules); if (all.length && all.every(y => y.status === 'up' || y.status === 'abandoned')) m.state = 'Sensing'; break; }
      case 'module.reading': { if (!e.data || !e.data.module) break; const x = m.modules[e.data.module] = m.modules[e.data.module] || { id: e.data.module }; x.reading = e.data; x.readingAt = e.t; if (m.state === 'Deploying' && x.status === 'up') m.state = 'Sensing'; break; }
      case 'handover': m.state = 'Handover'; m.handover = e.data; break;
      case 'mission.close': m.state = 'Closed'; break;
    } }
  return ms;
}
function summary(e) { const d = e.data || {}; switch (e.type) {
  case 'mission.open': return `${d.title || 'Incident'} (${d.source || 'operator'})`; case 'plan.done': return `${(d.modules || []).length} modules · coverage ${d.coverage != null ? (100 * d.coverage).toFixed(1) + ' %' : '—'} · order in ${Math.round((d.ms || 0) / 1000)} s${d.shadow ? ' · shadow' : ''}`;
  case 'plan.book': return `opening-book order: ${(d.modules || []).length} modules (pre-computed ${String(d.built || '').slice(0, 10)})`; case 'crew.status': return `${d.module}: ${d.status}${d.note ? ' — ' + d.note : ''}`;
  case 'module.reading': return `${d.module}: ${d.presence ? 'someone at ' + ((d.detectDist || 0) / 100).toFixed(2) + ' m' : 'nobody'}${d.simulated ? ' (simulated)' : ''}`; default: return e.type; } }

/* ---------- missions ---------- */
export async function openMission({ title, source = 'operator', lat, lon, hazard = 'flood', scenario = null, time = null, shadow = false, use = null }) {
  const id = 'M-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex');
  append('mission.open', id, { title, source, lat, lon, hazard, scenario, time, shadow });
  // opening book: a pre-computed order for a listed place within 10 km is issued at once
  const book = nearestBook(lat, lon, hazard); if (book) append('plan.book', id, { modules: book.modules, built: book.built, place: book.place, distanceKm: book.distanceKm, note: 'pre-computed; the live plan follows' });
  if (!engine.planFn) return { id, note: 'planner not attached' };
  append('plan.start', id, {}); const t0 = Date.now();
  try { const r = await engine.planFn({ scenario, live: scenario ? null : { lat, lon, hazard, time, name: title }, use, time });
    const o = r.order; append('plan.done', id, { run: r.id, ms: Date.now() - t0, shadow, coverage: r.stages && r.stages.optimise ? r.stages.optimise.cov : null, incident: o.incident, command_post: o.command_post, v9: o.v9 || null, v10: o.v10 || null,
      modules: o.modules.map(m => ({ id: m.id, role: m.role, lat: m.tether_point.lat, lon: m.tether_point.lon, height_m: m.height_m, team: m.team, eta_min: m.eta_min, sequence: m.sequence, backups: m.backups || [] })) });
    return { id, run: r.id }; }
  catch (e) { append('plan.error', id, { error: e.message }); return { id, error: e.message }; }
}

/* ---------- watcher (shadow / auto) ---------- */
const qualifies = a => { if (a.lat == null || a.lon == null) return false; if (a.lat < 6 || a.lat > 37.5 || a.lon < 68 || a.lon > 97.5) return false;
  if (a.feed === 'USGS') return parseFloat(String(a.title).replace(/^M/, '')) >= 5.5; if (a.feed === 'GDACS') return /orange|red/i.test(a.severity || ''); return /extreme|severe/i.test(a.severity || ''); };
const hazardOf = a => /quake|EQ/i.test(a.type || '') ? 'quake' : /flood|FL|rain|cloudburst/i.test((a.type || '') + ' ' + (a.title || '')) ? 'flood' : 'debris';
export async function poll() {
  if (!engine.alertsFn) return { error: 'alerts not attached' }; engine.lastPoll = new Date().toISOString(); const a = await engine.alertsFn(), fresh = [];
  for (const it of a.items || []) { const key = (it.feed + '|' + (it.title || '') + '|' + it.time).slice(0, 300); if (engine.seen.has(key)) continue; engine.seen.add(key); if (!qualifies(it)) continue; fresh.push(it); }
  append('watch.poll', null, { mode: engine.mode, items: (a.items || []).length, qualifying: fresh.length, feeds: a.feeds });
  for (const it of fresh.slice(0, 3)) await openMission({ title: it.title, source: it.feed, lat: it.lat, lon: it.lon, hazard: hazardOf(it), time: it.time, shadow: engine.mode === 'shadow', use: null });
  return { qualifying: fresh.length };
}
export function setWatch(mode) {
  engine.mode = ['off', 'shadow', 'auto'].includes(mode) ? mode : 'off'; if (engine.timer) clearInterval(engine.timer); engine.timer = null;
  if (engine.mode !== 'off') { // remember alerts already seen in the log, so a restart does not re-plan them
    for (const e of events()) if (e.type === 'mission.open' && e.data) engine.seen.add(((e.data.source || '') + '|' + (e.data.title || '') + '|' + (e.data.time || '')).slice(0, 300));
    engine.timer = setInterval(() => poll().catch(er => append('watch.error', null, { error: er.message })), +(process.env.ARES_WATCH_MIN || 10) * 60e3); setTimeout(() => poll().catch(() => {}), 2000); }
  append('watch.mode', null, { mode: engine.mode }); return engine.mode;
}
export function shadowReport() { // the track record: every plan made in shadow mode, with its timing and size
  const ms = reduce(events()), rows = Object.values(ms).filter(m => m.shadow && m.plan).map(m => ({ mission: m.id, title: m.title, source: m.source, hazard: m.hazard, opened: m.opened, modules: (m.plan.modules || []).length, coverage: m.plan.coverage, orderSeconds: Math.round((m.plan.ms || 0) / 1000) }));
  const sec = rows.map(r => r.orderSeconds).sort((a, b) => a - b); return { missions: rows.length, medianOrderSeconds: sec.length ? sec[Math.floor(sec.length / 2)] : null, rows };
}

/* ---------- opening book ---------- */
export function hotspots() { const f = path.join(DIR, 'hotspots.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []; }
export function bookEntries() { return fs.readdirSync(path.join(DIR, 'book')).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(DIR, 'book', f), 'utf8'))); }
function nearestBook(lat, lon, hazard) { let best = null;
  for (const b of bookEntries()) { const d = hav(lat, lon, b.lat, b.lon) / 1000; if (d <= 10 && (!hazard || b.hazard === hazard || hazard === 'debris' && b.hazard === 'flood') && (!best || d < best.distanceKm)) best = Object.assign({}, b, { distanceKm: +d.toFixed(1) }); }
  return best; }
export async function buildBook({ only = null, log = () => {} } = {}) {
  if (!engine.planFn) throw new Error('planner not attached'); const done = [];
  for (const h of hotspots()) { if (only && !only.includes(h.id)) continue; log(`Opening book: ${h.name}…`); const t0 = Date.now();
    try { const r = await engine.planFn({ live: { lat: h.lat, lon: h.lon, hazard: h.hazard, time: new Date().toISOString(), name: h.name }, use: null });
      const entry = { id: h.id, place: h.name, lat: h.lat, lon: h.lon, hazard: h.hazard, why: h.why, built: new Date().toISOString(), ms: Date.now() - t0, forecastBased: true,
        modules: r.order.modules.map(m => ({ id: m.id, lat: m.tether_point.lat, lon: m.tether_point.lon, height_m: m.height_m, team: m.team, eta_min: m.eta_min, sequence: m.sequence })) };
      fs.writeFileSync(path.join(DIR, 'book', h.id + '.json'), JSON.stringify(entry)); done.push({ id: h.id, modules: entry.modules.length, ms: entry.ms }); append('book.entry', null, { id: h.id, modules: entry.modules.length }); }
    catch (e) { done.push({ id: h.id, error: e.message }); } }
  return done;
}
const hav = (a, b, c, d) => { const R = 6371e3, r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
export const STATE_NAMES = STATES;
export const qualifiesAlert = qualifies; // exported for tests/v10_engine.mjs
