/* ARES v9 — stage 2 hazard evidence from open services (D1). Evidence only in Phase 1: shown at stage 2 and written into the deployment
   order; it does not change placement yet (Phase 2 uses it to grow the hazard over time).
   - River: GloFAS v4 river discharge (Copernicus EMS, via the Open-Meteo Flood API, no key). The value on the event day is compared with
     the same river cell's 1984–2022 daily record, so the signal is a percentile of that river's own history, not an absolute number.
     The best river cell is chosen among 3 × 3 points 0.05° apart (GloFAS cells are ~5 km; the point may not sit on the main channel).
   - Rain: hourly precipitation (ERA5 reanalysis for replays, the Open-Meteo forecast for live) over the 72 h before the event, as maximum
     mean intensity over durations of 1–72 h, against two published rainfall thresholds for landslides:
       Caine (1980), global:            I = 14.82 · D^-0.39  (mm/h, D in h)
       Guzzetti et al. (2008), global minimum: I = 2.20 · D^-0.44
     ERA5 is ~31 km and smooths convective cloudbursts, so a cloudburst can stay below both thresholds in ERA5. That is reported.
   - GPM IMERG Early (NASA GES DISC, half-hourly 0.1° satellite rainfall): optional, needs a free Earthdata token (EARTHDATA_TOKEN).
   - Copernicus GFM (Global Flood Monitoring, observed flood extent from every Sentinel-1 pass): optional, needs a free GFM account
     (GFM_USER, GFM_PASSWORD). Products for the area are listed; download is left to Phase 2 (raster to the model grid).
   GFM and IMERG were reachable from the build server but not tested end to end without credentials. */
import { cachedFetch, day } from '../http.mjs';
const FLOOD = 'https://flood-api.open-meteo.com/v1/flood', ARCH = 'https://archive-api.open-meteo.com/v1/archive', FC = 'https://api.open-meteo.com/v1/forecast';
const pct = (sorted, v) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < v) lo = m + 1; else hi = m; } return sorted.length ? lo / sorted.length : null; };
const qtl = (sorted, f) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))] : null;

export async function riverSignal({ lat, lon, time, mode = 'replay' }) {
  const t = new Date(time || Date.now()), d0 = day(new Date(+t - 3 * 864e5)), d1 = day(new Date(+t + 7 * 864e5)), cand = [];
  for (const dy of [-0.05, 0, 0.05]) for (const dx of [-0.05, 0, 0.05]) cand.push([+(lat + dy).toFixed(4), +(lon + dx).toFixed(4)]);
  const lats = cand.map(c => c[0]).join(','), lons = cand.map(c => c[1]).join(',');
  // pick the main river cell from one short request (the largest mean flow over 2015–2022), then fetch that cell's full record
  const pick = await cachedFetch('glofas', `${FLOOD}?latitude=${lats}&longitude=${lons}&daily=river_discharge_mean&start_date=2022-01-01&end_date=2022-12-31`, { forever: true, timeoutMs: 60e3 });
  const parr = Array.isArray(pick.data) ? pick.data : [pick.data]; let best = -1, bm = -1;
  parr.forEach((r, i) => { const v = (r.daily.river_discharge_mean || []).filter(x => x != null); const m = v.length ? v.reduce((a, b) => a + b, 0) / v.length : -1; if (m > bm) { bm = m; best = i; } });
  if (best < 0) return { source: 'GloFAS v4 (Open-Meteo Flood API)', error: 'no river cell found' };
  const [la, lo] = cand[best];
  const clim = await cachedFetch('glofas', `${FLOOD}?latitude=${la}&longitude=${lo}&daily=river_discharge&start_date=1984-01-01&end_date=2022-12-31`, { forever: true, timeoutMs: 90e3 });
  const cl = (clim.data.daily.river_discharge || []).filter(v => v != null).sort((a, b) => a - b);
  const isPast = +t < Date.now() - 2 * 864e5, url = `${FLOOD}?latitude=${la}&longitude=${lo}&daily=river_discharge&start_date=${d0}&end_date=${d1}` + (isPast ? '' : '&ensemble=true');
  const ev = await cachedFetch('glofas', url, { ttlMs: isPast ? 3e10 : 3 * 3600e3, forever: isPast });
  const days = ev.data.daily.time, q = ev.data.daily.river_discharge, i0 = Math.max(0, days.indexOf(day(t)));
  const window = days.map((d, i) => ({ day: d, q: q[i], pct: q[i] != null ? +pct(cl, q[i]).toFixed(4) : null })), peak = window.slice(i0).reduce((m, r) => r.q != null && (!m || r.q > m.q) ? r : m, null);
  const p = peak ? peak.pct : null, cls = p == null ? 'unknown' : p >= 0.99 ? 'extreme (≥ P99 of 1984–2022)' : p >= 0.95 ? 'very high (≥ P95)' : p >= 0.8 ? 'high (≥ P80)' : 'normal';
  return { source: 'GloFAS v4 river discharge, Copernicus EMS (Open-Meteo Flood API)', tier: 'modelled', cell: { lat: la, lon: lo, medianQ: +qtl(cl, 0.5).toFixed(2), p95: +qtl(cl, 0.95).toFixed(2), p99: +qtl(cl, 0.99).toFixed(2), maxQ: +cl[cl.length - 1].toFixed(2), years: '1984–2022', n: cl.length },
    eventDay: window[i0] || null, peak, signal: cls, window, fetchedAt: ev.fetchedAt, via: ev.via, note: 'Percentile of this river cell\'s own 1984–2022 daily record. GloFAS is a ~5 km model; small streams are not resolved.' };
}

const caine = D => 14.82 * Math.pow(D, -0.39), guzzetti = D => 2.20 * Math.pow(D, -0.44), DUR = [1, 3, 6, 12, 24, 48, 72];
export async function rainSignal({ lat, lon, time, mode = 'replay' }) {
  const t = new Date(time || Date.now()), isPast = +t < Date.now() - 5 * 864e5;
  const url = isPast ? `${ARCH}?latitude=${lat}&longitude=${lon}&start_date=${day(new Date(+t - 4 * 864e5))}&end_date=${day(t)}&hourly=precipitation&models=era5`
                     : `${FC}?latitude=${lat}&longitude=${lon}&past_days=3&forecast_days=2&hourly=precipitation`;
  const r = await cachedFetch(isPast ? 'era5rain' : 'fcrain', url, { forever: isPast, ttlMs: 3600e3 });
  const tt = r.data.hourly.time.map(s => Date.parse(s + 'Z')), pr = r.data.hourly.precipitation, end = tt.findIndex(x => x > +t), iEnd = end < 0 ? tt.length : end;
  const rows = DUR.map(D => { let best = 0; for (let i = D; i <= iEnd; i++) { let s = 0; for (let k = i - D; k < i; k++) s += pr[k] || 0; best = Math.max(best, s / D); } return { D, intensity: +best.toFixed(2), total: +(best * D).toFixed(1), caine: +caine(D).toFixed(2), guzzetti: +guzzetti(D).toFixed(2), overCaine: +(best / caine(D)).toFixed(2), overGuzzetti: +(best / guzzetti(D)).toFixed(2) }; });
  const maxC = Math.max(...rows.map(x => x.overCaine)), maxG = Math.max(...rows.map(x => x.overGuzzetti)), sum72 = rows.find(x => x.D === 72).total;
  return { source: isPast ? 'ERA5 reanalysis hourly precipitation (Open-Meteo archive)' : 'Open-Meteo forecast hourly precipitation (past 3 days + now)', tier: 'modelled', rows, sum72mm: sum72, maxOverCaine: maxC, maxOverGuzzetti: maxG,
    signal: maxC >= 1 ? 'above the Caine (1980) landslide threshold' : maxG >= 1 ? 'above the Guzzetti (2008) global minimum, below Caine' : 'below both landslide rainfall thresholds',
    caveat: 'ERA5 cells are ~31 km: a local cloudburst can be far heavier than this record shows.', fetchedAt: r.fetchedAt, via: r.via };
}

/* GPM IMERG Early run, half-hourly, 0.1° — optional (EARTHDATA_TOKEN). Reads the cell's precipitation for the 24 h before `time` via OPeNDAP. */
export async function imergSignal({ lat, lon, time }) {
  const tok = process.env.EARTHDATA_TOKEN; if (!tok) return { source: 'GPM IMERG Early (NASA GES DISC)', unavailable: 'set EARTHDATA_TOKEN (free NASA Earthdata account) to use satellite rainfall' };
  const t = new Date(time || Date.now()), li = Math.round((lon + 180) / 0.1 - 0.5), la = Math.round((lat + 90) / 0.1 - 0.5), out = [];
  for (let h = 0; h < 48; h++) { const s = new Date(+t - (48 - h) * 1800e3); s.setUTCMinutes(s.getUTCMinutes() < 30 ? 0 : 30, 0, 0); const e = new Date(+s + 1799e3), doy = String(Math.floor((s - Date.UTC(s.getUTCFullYear(), 0, 0)) / 864e5)).padStart(3, '0');
    const hh = x => x.toISOString().slice(11, 19).replace(/:/g, ''), mins = String(s.getUTCHours() * 60 + s.getUTCMinutes()).padStart(4, '0');
    const f = `3B-HHR-E.MS.MRG.3IMERG.${s.toISOString().slice(0, 10).replace(/-/g, '')}-S${hh(s)}-E${hh(e)}.${mins}.V07B.HDF5`;
    const url = `https://gpm1.gesdisc.eosdis.nasa.gov/opendap/GPM_L3/GPM_3IMERGHHE.07/${s.getUTCFullYear()}/${doy}/${f}.ascii?precipitation[0][${li}][${la}]`;
    try { const r = await cachedFetch('imerg', url, { as: 'text', forever: true, headers: { Authorization: 'Bearer ' + tok } }); const m = r.data.match(/\[0\]\[0\],\s*([-\d.eE]+)/); out.push({ start: s.toISOString(), mmh: m ? +m[1] : null }); } catch (e) { out.push({ start: s.toISOString(), error: e.message }); } }
  const ok = out.filter(o => o.mmh != null && o.mmh >= 0); return { source: 'GPM IMERG Early V07 (NASA GES DISC)', tier: 'verified', halfHours: out, total24mm: +(ok.reduce((a, o) => a + o.mmh * 0.5, 0)).toFixed(1), maxMmh: ok.length ? Math.max(...ok.map(o => o.mmh)) : null, missing: out.length - ok.length };
}

/* Copernicus GFM — optional (GFM_USER, GFM_PASSWORD). Lists observed-flood products for a box around the incident. */
export async function gfmProducts({ lat, lon, time, halfKm = 5 }) {
  const u = process.env.GFM_USER, pw = process.env.GFM_PASSWORD, API = 'https://api.gfm.eodc.eu/v2';
  if (!u || !pw) return { source: 'Copernicus Global Flood Monitoring (GFM)', unavailable: 'set GFM_USER and GFM_PASSWORD (free account at portal.gfm.eodc.eu) to list observed flood extents' };
  const login = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u, password: pw }) }).then(r => r.json());
  const tok = login.access_token, uid = login.client_id || login.user_id; if (!tok) return { source: 'GFM', error: 'login failed' };
  const d = halfKm / 111, dl = d / Math.cos(lat * Math.PI / 180), ring = [[lon - dl, lat - d], [lon + dl, lat - d], [lon + dl, lat + d], [lon - dl, lat + d], [lon - dl, lat - d]];
  const H = { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' };
  const aoi = await fetch(`${API}/aoi/create`, { method: 'POST', headers: H, body: JSON.stringify({ aoi_name: `ARES ${lat.toFixed(3)},${lon.toFixed(3)}`, description: 'ARES v9 incident', user_id: uid, geoJSON: { type: 'Polygon', coordinates: [ring] } }) }).then(r => r.json());
  const id = aoi.aoi_id || (aoi.aoi && aoi.aoi.aoi_id); if (!id) return { source: 'GFM', error: 'AOI not created', detail: aoi };
  const t = new Date(time || Date.now()), from = new Date(+t - 2 * 864e5).toISOString(), to = new Date(+t + 6 * 864e5).toISOString();
  const pr = await fetch(`${API}/aoi/${id}/products?time=range&from=${from}&to=${to}`, { headers: H }).then(r => r.json());
  return { source: 'Copernicus Global Flood Monitoring (GFM)', tier: 'verified', aoi: id, products: (pr.products || []).map(p => ({ id: p.product_id, time: p.product_time, scene: p.sentinel1_scene_id })) };
}

export async function hazardEvidence({ lat, lon, time, mode = 'replay', hazard }) {
  const out = { built: new Date().toISOString(), time, mode };
  const safe = async (k, f) => { try { out[k] = await f(); } catch (e) { out[k] = { error: e.message }; } };
  await safe('river', () => riverSignal({ lat, lon, time, mode }));
  await safe('rain', () => rainSignal({ lat, lon, time, mode }));
  await safe('imerg', () => imergSignal({ lat, lon, time }));
  if (!hazard || /flood/i.test(hazard)) await safe('gfm', () => gfmProducts({ lat, lon, time }));
  return out;
}
