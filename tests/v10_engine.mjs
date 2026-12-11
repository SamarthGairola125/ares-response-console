/* ARES v10 · engine, red team and backups — offline checks (no network).
   Uses a temporary event log, a stub planner fed by a real Nepal run, and the shipped hotspot list.
   Usage: node tests/v10_engine.mjs  → tests/results/v10_engine.json */
import fs from 'fs'; import os from 'os'; import path from 'path';
import { runOne, PRESETS, A, root } from './v9_lib.mjs';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ares-engine-')); process.env.ARES_ENGINE_DIR = tmp;
const EN = await import('../server/engine.mjs');
const checks = []; const ok = (name, pass, info = '') => { checks.push({ name, pass: !!pass, info }); console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };

const use = Object.assign(PRESETS.rec8(), A.v9.REC9, A.v10.REC10, { bound: false });
const out = await runOne('nepal', use, 7), order = A.live.deploymentOrder(out);
// stub planner: what server/index.mjs planAny returns, without building a live pack
EN.engine.planFn = async () => ({ id: 'test-run', order, stages: { optimise: { cov: out.cc } } });

// 1. mission lifecycle through the reducer
const r = await EN.openMission({ title: 'test mission', lat: 28.17, lon: 85.33, hazard: 'debris' });
const id = r.id, st = () => EN.reduce(EN.events({ mission: id }))[0] || EN.reduce(EN.events())[0];
const get = () => EN.reduce(EN.events()).find ? EN.reduce(EN.events()).find(m => m.id === id) : EN.reduce(EN.events())[id];
let m = get(); ok('mission opens and plans', m && m.state === 'Planning' && Object.keys(m.modules).length === order.modules.length, `${m && m.state}, ${m && Object.keys(m.modules).length} modules`);
EN.append('dispatch', id, {}); m = get(); ok('dispatch → Dispatched', m.state === 'Dispatched', m.state);
const ids = order.modules.map(x => x.id);
EN.append('crew.status', id, { module: ids[0], status: 'travelling' }); m = get(); ok('first crew report → Deploying', m.state === 'Deploying', m.state);
const tMid = new Date().toISOString(); await new Promise(z => setTimeout(z, 5));
for (const x of ids) EN.append('crew.status', id, { module: x, status: 'up' }); m = get(); ok('all modules up → Sensing', m.state === 'Sensing', m.state);
EN.append('crew.status', id, {}); m = get(); ok('event without a module id is ignored', !m.modules.undefined && Object.keys(m.modules).length === ids.length);
const past = EN.reduce(EN.events(), tMid); const mp = past.find ? past.find(z => z.id === id) : past[id];
ok('replay at an earlier time', mp && mp.state === 'Deploying', mp && mp.state);
EN.append('handover', id, {}); EN.append('mission.close', id, {}); m = get(); ok('handover and close → Closed', m.state === 'Closed', m.state);
const lines = fs.readFileSync(path.join(tmp, 'events.jsonl'), 'utf8').trim().split('\n').length;
ok('event log is append-only JSON lines', lines === EN.events().length, `${lines} lines`);

// 2. watcher filter: only significant alerts inside the India/Nepal box
const q = EN.qualifiesAlert;
ok('watcher: M6.1 Nepal qualifies', q({ feed: 'USGS', title: 'M 6.1 - Nepal', lat: 28.2, lon: 84.7 }));
ok('watcher: M4.8 is ignored', !q({ feed: 'USGS', title: 'M 4.8 - Nepal', lat: 28.2, lon: 84.7 }));
ok('watcher: outside the region is ignored', !q({ feed: 'GDACS', severity: 'Red', lat: 35.7, lon: 139.7 }));
ok('watcher: GDACS orange qualifies', q({ feed: 'GDACS', severity: 'Orange', lat: 26.1, lon: 91.7 }));
ok('watcher: Sachet severe qualifies', q({ feed: 'SACHET', severity: 'Severe', lat: 30.3, lon: 78.0 }));

// 3. opening book: entries are written, and a mission within 10 km gets the book order at once
fs.copyFileSync(path.join(root, 'data/engine/hotspots.json'), path.join(tmp, 'hotspots.json'));
const hs = EN.hotspots(), built = await EN.buildBook({ only: [hs[0].id] });
ok('opening book entry built', built.length === 1 && !built[0].error && fs.existsSync(path.join(tmp, 'book', hs[0].id + '.json')), JSON.stringify(built[0]));
const r2 = await EN.openMission({ title: 'near hotspot', lat: hs[0].lat + 0.02, lon: hs[0].lon, hazard: hs[0].hazard });
const book = EN.events({ mission: r2.id }).find(e => e.type === 'plan.book');
ok('mission near a hotspot gets the opening-book order first', book && book.data.modules.length === order.modules.length, book ? `${book.data.distanceKm} km away` : 'none');
const r3 = await EN.openMission({ title: 'far away', lat: hs[0].lat + 1, lon: hs[0].lon, hazard: hs[0].hazard });
ok('mission far from every hotspot gets no book order', !EN.events({ mission: r3.id }).some(e => e.type === 'plan.book'));

// 4. shadow mode record
const r4 = await EN.openMission({ title: 'shadow', lat: 28.1, lon: 85.3, hazard: 'debris', shadow: true });
const sr = EN.shadowReport(); ok('shadow plans are kept in the track record', sr.missions >= 1 && sr.rows.some(x => x.mission === r4.id), `${sr.missions} shadow missions`);

// 5. backups and red team on the real Nepal plan
const sensing = order.modules.filter(x => !/relay/i.test(x.role || '')), bk = sensing.map(x => (x.backups || []).length);
ok('every sensing module has backup sites (relays are placed by the link plan)', bk.length && bk.every(n => n >= 1), `${order.modules.length - sensing.length} relays · backups per sensing module: ${bk.join(', ')}`);
const far = sensing.every(x => (x.backups || []).every(b => b.distance_m >= 150 && b.distance_m <= 1500));
ok('backups lie 150 m – 1.5 km from their module', far);
const rt = A.v10.redTeam(out);
ok('red team names a worst failure', rt && rt.worstFailure && rt.worstFailure.module, rt && rt.worstFailure ? `losing ${rt.worstFailure.module}: ${(100 * rt.base.cov).toFixed(1)} % → ${(100 * rt.worstFailure.cov).toFixed(1)} %` : '');
ok('red team hardening module raises the worst case', !rt.harden || rt.harden.worstCaseCov > rt.worstFailure.cov, rt.harden ? `worst case ${(100 * rt.worstFailure.cov).toFixed(1)} % → ${(100 * rt.harden.worstCaseCov).toFixed(1)} % with one module at ${rt.harden.lat}, ${rt.harden.lon}` : 'none needed');
ok('combined stress case is no better than any single stress', rt.combined.cov <= rt.worstFailure.cov + 1e-9 && rt.combined.cov <= rt.worstWeather.cov + 1e-9, `${(100 * rt.combined.cov).toFixed(1)} %`);

fs.mkdirSync(path.join(root, 'tests/results'), { recursive: true });
fs.writeFileSync(path.join(root, 'tests/results/v10_engine.json'), JSON.stringify({ checks, redTeam: rt }, null, 1));
fs.rmSync(tmp, { recursive: true, force: true });
const passed = checks.filter(c => c.pass).length; console.log(`v10 engine checks: ${passed}/${checks.length}`); process.exit(passed === checks.length ? 0 : 1);
