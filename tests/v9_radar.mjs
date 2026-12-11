/* v9 radar library checks: frames encoded per the Hi-Link protocol are decoded exactly, also when split across BLE notifications and
   mixed with noise and ACKs; commands have the documented bytes; calibration finds the thresholds and the factory-setting specificity. */
import fs from 'fs'; import path from 'path'; import vm from 'vm'; import { root } from './v9_lib.mjs';
const box = { module: { exports: {} } }; vm.runInNewContext(fs.readFileSync(path.join(root, 'web/js/ld2410.js'), 'utf8'), box); const R = box.module.exports; // a browser script, loaded as the page loads it
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL', m); } };
const hex = a => Array.from(a, b => b.toString(16).padStart(2, '0')).join(' ');
// 1 commands (bytes from ld2410-ble const.py and ESPHome)
ok(hex(R.CMD.enableConfig()) === 'fd fc fb fa 04 00 ff 00 01 00 04 03 02 01', 'enable config');
ok(hex(R.CMD.engineeringOn()) === 'fd fc fb fa 02 00 62 00 04 03 02 01', 'engineering on');
ok(hex(R.CMD.disableConfig()) === 'fd fc fb fa 02 00 fe 00 04 03 02 01', 'disable config');
ok(hex(R.CMD.password()) === 'fd fc fb fa 08 00 a8 00 48 69 4c 69 6e 6b 04 03 02 01', 'password HiLink');
ok(hex(R.CMD.gateSens(3, 40, 40)) === 'fd fc fb fa 14 00 64 00 00 00 03 00 00 00 01 00 28 00 00 00 02 00 28 00 00 00 04 03 02 01', 'gate 3 sens 40/40');
// 2 a real basic frame from a public log (Home Assistant forum, LD2410: f4 f3 f2 f1 0d 00 02 aa 03 4f 00 64 4c 00 64 32 00 55 00 f8 f7 f6 f5)
{ const p = new R.Parser(), f = p.push([0xf4, 0xf3, 0xf2, 0xf1, 0x0d, 0x00, 0x02, 0xaa, 0x03, 0x4f, 0x00, 0x64, 0x4c, 0x00, 0x64, 0x32, 0x00, 0x55, 0x00, 0xf8, 0xf7, 0xf6, 0xf5]);
  ok(f.length === 1 && f[0].state === 3 && f[0].moveDist === 79 && f[0].moveEnergy === 100 && f[0].stillDist === 76 && f[0].stillEnergy === 100 && f[0].detectDist === 50, 'public basic frame ' + JSON.stringify(f[0])); }
// 3 engineering frames round trip, split at every byte, with noise and an ACK between
{ const d = new R.Demo(3), frames = []; for (let i = 0; i < 50; i++) frames.push(d.next());
  const bytes = []; frames.forEach((r, i) => { bytes.push(...R.encodeReport(r)); if (i % 7 === 0) bytes.push(0x12, 0xf4, 0x00, 0x99); if (i === 20) bytes.push(...[0xfd, 0xfc, 0xfb, 0xfa, 0x04, 0x00, 0xff, 0x01, 0x00, 0x00, 0x04, 0x03, 0x02, 0x01]); });
  const p = new R.Parser(), got = []; for (let i = 0; i < bytes.length; i += 1 + (i % 19)) got.push(...p.push(bytes.slice(i, i + 1 + (i % 19))));
  const reps = got.filter(f => f.kind === 'report'), acks = got.filter(f => f.kind === 'ack');
  ok(reps.length === 50, 'all 50 engineering frames decoded (' + reps.length + ')'); ok(acks.length === 1 && acks[0].command === 0x00ff && acks[0].ok, 'ACK decoded');
  ok(reps.every((f, i) => f.engineering && f.state === frames[i].state && f.move.join() === frames[i].move.join() && f.still.join() === frames[i].still.join() && f.detectDist === frames[i].detectDist), 'engineering fields exact'); }
// 4 calibration on simulated sessions: factory thresholds (all gates 50/50 here, an example) vs recommended
{ const sess = scene => { const d = new R.Demo(scene.length); d.scene = scene; return Array.from({ length: 400 }, () => d.next()); };
  const empty = sess('empty'), still = sess('still'), walk = sess('walk'), fac = { move: Array(9).fill(15), still: Array(9).fill(15) };
  const c = R.calibrate({ empty, still, walk, factory: fac });
  ok(c.recommended.specificity >= 0.99, 'recommended thresholds: no false detection on the empty scene (' + c.recommended.specificity + ')');
  ok(c.recommended.sensitivityWalking >= 0.95, 'walking person detected (' + c.recommended.sensitivityWalking + ')');
  ok(c.factory.specificity < 0.5, 'too-low thresholds give poor specificity (' + c.factory.specificity + ')');
  fs.writeFileSync(path.join(root, 'tests/results/v9_radar_calibration_demo.json'), JSON.stringify(c, null, 1)); }
console.log(`radar library: ${pass}/${pass + fail} checks pass`); if (fail) process.exit(1);
