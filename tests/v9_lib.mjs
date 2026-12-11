/* shared helpers for the v9 tests: load ARES in Node, build the console's replay context, run one scenario */
import { createRequire } from 'module'; import fs from 'fs'; import path from 'path'; import crypto from 'crypto'; import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadARES, useLocalData } = require(path.join(root, 'core/load.cjs'));
useLocalData(path.join(root, 'data/packs'));
export const A = loadARES(), C = A.core, PK = A.pack, L = A.live;
export const H = x => { const h = crypto.createHash('sha256'); if (ArrayBuffer.isView(x)) h.update(Buffer.from(x.buffer, x.byteOffset, x.byteLength)); else h.update(JSON.stringify(x)); return h.digest('hex').slice(0, 16); };
const packs = {};
export async function scenario(id) {
  const sc = C.SCENARIOS.find(s => s.id === id); if (!packs[id]) packs[id] = await PK.load(id); const P = packs[id];
  sc.lat = P.aoi.lat; sc.lon = P.aoi.lon; sc.S = P.aoi.S;
  const snp = path.join(root, 'data/packs', id, 'v8/inputs.json'), sn = fs.existsSync(snp) ? JSON.parse(fs.readFileSync(snp, 'utf8')) : {};
  return { sc, P, sn };
}
/* the replay context exactly as js/liveui.js builds it in the published console (no HRSL fusion, no zones) */
export function ctxFor(sn, use) {
  return { use, eventTime: sn.eventTime, alerts: sn.alerts, weather: sn.weather && !sn.weather.error ? sn.weather : null, imaging: sn.imaging, imagery: sn.imaging, airports: sn.airports && sn.airports.items, gnss: sn.gnss, aircraft: sn.aircraft, radar: sn.radar, routesXY: sn.routes ? sn.routes.byXY : null, zones: [], teams: 2 };
}
export const V8KEYS = ['alerts', 'weather', 'robust', 'heights', 'occupancy', 'facilities', 'fairness', 'airspace', 'routing', 'imaging', 'popfusion', 'constraints', 'aircraft', 'gnss', 'radar'];
export const PRESETS = {
  baseline: () => Object.assign({}, L.OFF),                                   // v7 behaviour
  rec8: () => Object.assign({}, L.OFF, Object.fromEntries(V8KEYS.map(k => [k, k !== 'popfusion']))), // the v8 recommended set
};
export async function runOne(id, use, seed = 7) {
  const { sc, P, sn } = await scenario(id);
  return L.runFull(sc, { seed }, PK.build(sc, P), ctxFor(sn, use));
}
export const SCEN = ['dehradun', 'wayanad', 'assam', 'delhi', 'nepal'];
