/* ARES v10 · one command that re-runs every offline check and writes a single proof summary.
   Usage: node tests/v10_proof.mjs [--study]   (--study also re-runs the Phase 2 study, about 15 minutes)
   Writes tests/results/v10_proof.json. Needs no network: the feeds test is left out on purpose (it calls live services). */
import { spawnSync } from 'child_process'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECKS = [
  ['v7 spot fingerprints and v8 vs v7 (stages 1–8)', 'tests/regression.mjs'],
  ['v8 vs v7 full pipeline (stages 1–11)', 'tests/regression_full.mjs'],
  ['v9 switches off = v8 console path', 'tests/v9_regression.mjs'],
  ['v10 switches off = v9 console path', 'tests/v10_regression.mjs'],
  ['engine, opening book, watcher, backups, red team', 'tests/v10_engine.mjs'],
  ['radar protocol (LD2410 frames)', 'tests/v9_radar.mjs']];
if (process.argv.includes('--study')) CHECKS.push(['Phase 2 study, five scenarios', 'tests/v10_phase2.mjs']);
const rows = [];
for (const [name, file] of CHECKS) {
  if (!fs.existsSync(path.join(root, file))) { rows.push({ name, file, pass: false, line: 'missing' }); continue; }
  const t0 = Date.now(), r = spawnSync(process.execPath, [file], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const lines = (r.stdout || '').trim().split('\n').filter(l => /\d+\/\d+|PASS|FAIL|identical/.test(l));
  rows.push({ name, file, pass: r.status === 0, seconds: Math.round((Date.now() - t0) / 1000), line: (lines.slice(-2).join(' · ') || (r.stderr || '').trim().split('\n').pop() || '').slice(0, 200) });
  console.log(`${r.status === 0 ? 'PASS' : 'FAIL'}  ${name}  (${rows.at(-1).seconds} s)  ${rows.at(-1).line}`);
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const out = { version: pkg.version, node: process.version, ran: new Date().toISOString(), passed: rows.filter(r => r.pass).length, of: rows.length, rows };
fs.mkdirSync(path.join(root, 'tests/results'), { recursive: true }); fs.writeFileSync(path.join(root, 'tests/results/v10_proof.json'), JSON.stringify(out, null, 1));
console.log(`ARES ${out.version} proof: ${out.passed}/${out.of} checks pass`); process.exit(out.passed === out.of ? 0 : 1);
