/* v9: archives the stage-2 hazard evidence for the five events into data/packs/<id>/v9/hazard.json (v8 inputs.json is left unchanged). */
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { hazardEvidence } from '../server/feeds/hazard.mjs';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv[2] ? process.argv[2].split(',') : ['dehradun', 'wayanad', 'assam', 'delhi', 'nepal'];
for (const id of only) { await new Promise(r => setTimeout(r, 4000)); const aoi = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/packs', id, 'v8/inputs.json'), 'utf8')); const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/packs', id, 'metadata/aoi.json'), 'utf8'));
  const a = man.aoi || man; const lat = a.lat ?? a.center?.[0], lon = a.lon ?? a.center?.[1];
  const ev = await hazardEvidence({ lat, lon, time: aoi.eventTime || a.event || '2026-02-17T06:00:00Z', mode: 'replay', hazard: a.hazard });
  fs.mkdirSync(path.join(ROOT, 'data/packs', id, 'v9'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'data/packs', id, 'v9/hazard.json'), JSON.stringify(ev));
  console.log(id, lat, lon, aoi.eventTime, '| river:', ev.river.signal, ev.river.peak && ev.river.peak.q, 'p', ev.river.peak && ev.river.peak.pct, '| rain:', ev.rain.signal, ev.rain.sum72mm, 'mm/72h, ×Caine', ev.rain.maxOverCaine, '| imerg:', ev.imerg.unavailable ? 'no token' : ev.imerg.total24mm); }
