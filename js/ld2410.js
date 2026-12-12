/* ARES v9 — HLK-LD2410 (B/C) 24 GHz radar over Bluetooth LE: frame parser, commands and calibration maths.
   Protocol from Hi-Link "HLK-LD2410 Serial Communication Protocol" (v1.02+), cross-checked with the open-source ld2410-ble
   (Home Assistant) and ESPHome ld2410 drivers:
   - BLE service 0000fff0-…, notify 0000fff1-…, write 0000fff2-…; Bluetooth password command 0x00A8 (default "HiLink")
   - report frame  F4 F3 F2 F1 | len (2, LE) | type (01 engineering / 02 basic) | AA | state | move dist (2) | move energy | still dist (2)
                   | still energy | detect dist (2) | [engineering: max move gate | max still gate | move energy × (N+1) | still energy × (N+1) | extra] | 55 00 | F8 F7 F6 F5
   - command frame FD FC FB FA | len (2, LE) | command (2, LE) | value | 04 03 02 01;   ACK command = command | 0x0100
   Gate size 0.75 m (default resolution), gates 0–8. Works in the browser and in Node (tests/v9_radar.mjs). */
(function (root, factory) { const m = factory(); if (typeof module === 'object' && module.exports) module.exports = m; else root.LD2410 = m; })(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const SERVICE = '0000fff0-0000-1000-8000-00805f9b34fb', NOTIFY = '0000fff1-0000-1000-8000-00805f9b34fb', WRITE = '0000fff2-0000-1000-8000-00805f9b34fb';
const RH = [0xF4, 0xF3, 0xF2, 0xF1], RT = [0xF8, 0xF7, 0xF6, 0xF5], CH = [0xFD, 0xFC, 0xFB, 0xFA], CT = [0x04, 0x03, 0x02, 0x01], GATE_M = 0.75, GATES = 9;
const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const STATE = ['none', 'moving', 'still', 'moving + still'];

function command(cmd, value = []) { const len = 2 + value.length; return Uint8Array.from([...CH, len & 255, len >> 8, cmd & 255, cmd >> 8, ...value, ...CT]); }
const CMD = {
  password: (pw = 'HiLink') => command(0x00A8, Array.from(pw, c => c.charCodeAt(0) & 255)),
  enableConfig: () => command(0x00FF, [0x01, 0x00]),
  disableConfig: () => command(0x00FE),
  engineeringOn: () => command(0x0062),
  engineeringOff: () => command(0x0063),
  readParams: () => command(0x0061),
  firmware: () => command(0x00A0),
  /* gate thresholds (0–100) for one gate; 0xFFFF = all gates */
  gateSens: (gate, move, still) => command(0x0064, [0x00, 0x00, gate & 255, gate >> 8, 0, 0, 0x01, 0x00, move & 255, 0, 0, 0, 0x02, 0x00, still & 255, 0, 0, 0]),
};

/* incremental parser: push(bytes) → array of decoded frames (reports and ACKs); keeps partial frames between pushes */
function Parser() { this.buf = []; this.bad = 0; this.reports = 0; }
Parser.prototype.push = function (bytes) {
  for (const b of bytes) this.buf.push(b);
  const out = [], B = this.buf;
  for (;;) {
    const iR = find(B, RH), iC = find(B, CH), i = iR < 0 ? iC : iC < 0 ? iR : Math.min(iR, iC);
    if (i < 0) { if (B.length > 3) B.splice(0, B.length - 3); break; }
    if (i > 0) { B.splice(0, i); }
    if (B.length < 6) break;
    const len = u16(B, 4), total = 4 + 2 + len + 4; if (len > 256) { B.splice(0, 4); this.bad++; continue; }
    if (B.length < total) break;
    const isR = B[0] === 0xF4, tail = isR ? RT : CT, ok = tail.every((v, k) => B[6 + len + k] === v);
    if (!ok) { B.splice(0, 4); this.bad++; continue; }
    const body = B.slice(6, 6 + len); B.splice(0, total);
    const f = isR ? report(body) : ack(body); if (f) { if (f.kind === 'report') this.reports++; out.push(f); } else this.bad++;
  }
  return out;
};
function find(B, h) { for (let i = 0; i + 3 < B.length; i++) if (B[i] === h[0] && B[i + 1] === h[1] && B[i + 2] === h[2] && B[i + 3] === h[3]) return i; return -1; }
function report(b) {
  if (b.length < 11 || b[1] !== 0xAA) return null;
  const type = b[0], f = { kind: 'report', engineering: type === 0x01, state: b[2], stateName: STATE[b[2]] || '?', moveDist: u16(b, 3), moveEnergy: b[5], stillDist: u16(b, 6), stillEnergy: b[8], detectDist: u16(b, 9) };
  f.presence = f.state > 0;
  if (f.engineering && b.length >= 13) { const nm = b[11] + 1, ns = b[12] + 1, i0 = 13; if (b.length >= i0 + nm + ns) { f.maxMoveGate = b[11]; f.maxStillGate = b[12]; f.move = b.slice(i0, i0 + nm); f.still = b.slice(i0 + nm, i0 + nm + ns); const x = i0 + nm + ns; if (b.length >= x + 2 && b[b.length - 2] === 0x55) { f.light = b[x]; f.outPin = b[x + 1]; } } }
  return f;
}
function ack(b) {
  if (b.length < 4) return null; const cmd = u16(b, 0), status = u16(b, 2), f = { kind: 'ack', command: cmd & 0xFEFF, ok: status === 0, raw: b };
  if ((cmd & 0xFEFF) === 0x0061 && b.length >= 4 + 1 + 3 + 18 + 2 && b[4] === 0xAA) { const N = b[5]; f.params = { maxGate: N, maxMoveGate: b[6], maxStillGate: b[7], move: b.slice(8, 8 + N + 1), still: b.slice(8 + N + 1, 8 + 2 * (N + 1)), noOneS: u16(b, 8 + 2 * (N + 1)) }; }
  if ((cmd & 0xFEFF) === 0x00A0 && b.length >= 12) f.firmware = `V${b[7].toString(16)}.${b[6].toString(16).padStart(2, '0')}.${[b[11], b[10], b[9], b[8]].map(x => x.toString(16).padStart(2, '0')).join('')}`;
  return f;
}

/* encoder for tests and the demo stream */
function encodeReport(r) {
  const eng = !!r.move, body = [eng ? 0x01 : 0x02, 0xAA, r.state, r.moveDist & 255, r.moveDist >> 8, r.moveEnergy, r.stillDist & 255, r.stillDist >> 8, r.stillEnergy, r.detectDist & 255, r.detectDist >> 8];
  if (eng) body.push(r.move.length - 1, r.still.length - 1, ...r.move, ...r.still, r.light || 0, r.outPin || 0);
  body.push(0x55, 0x00); return Uint8Array.from([...RH, body.length & 255, body.length >> 8, ...body, ...RT]);
}

/* ---------- calibration ----------
   Sessions: empty scene, one person still, one person walking (each a list of engineering frames). Per gate, the recommended threshold is
   the empty scene's 99th-percentile energy + a margin. A person is in one gate only part of the time, so per gate the person's level is
   their 95th-percentile energy in that session: "separable" when it clears the threshold, "not visited" when it never rose above the
   empty scene's noise (the person did not go there).
   Frame-level detection with a threshold set T: a frame counts as "someone" when any gate's moving (or still) energy exceeds its threshold. */
const q = (a, f) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };
function gateStats(frames, key) { const out = []; for (let g = 0; g < GATES; g++) { const v = frames.filter(f => f[key] && f[key].length > g).map(f => f[key][g]); out.push({ n: v.length, p50: q(v, 0.5), p95: q(v, 0.95), p99: q(v, 0.99), max: v.length ? Math.max(...v) : null }); } return out; }
function detects(f, thrM, thrS, maxGate = GATES - 1) { if (!f.move) return f.presence; for (let g = 0; g <= maxGate; g++) { if (f.move[g] > thrM[g]) return true; if (f.still[g] > thrS[g]) return true; } return false; }
function rate(frames, thrM, thrS, maxGate) { if (!frames.length) return null; return frames.filter(f => detects(f, thrM, thrS, maxGate)).length / frames.length; }
function calibrate({ empty = [], still = [], walk = [], factory = null, margin = 5, maxGate = GATES - 1 }) {
  const e = { move: gateStats(empty, 'move'), still: gateStats(empty, 'still') }, ps = gateStats(still, 'still'), pw = gateStats(walk, 'move');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const thrM = e.move.map(s => clamp(Math.ceil((s.p99 ?? 0) + margin), 10, 95)), thrS = e.still.map(s => clamp(Math.ceil((s.p99 ?? 0) + margin), 10, 95));
  const gates = thrM.map((_, g) => ({ gate: g, from_m: +(g * GATE_M).toFixed(2), to_m: +((g + 1) * GATE_M).toFixed(2), emptyMoveP99: e.move[g].p99, emptyStillP99: e.still[g].p99, walkMoveP95: pw[g].p95, stillStillP95: ps[g].p95, move: thrM[g], still: thrS[g],
    moveVisited: pw[g].p95 != null && e.move[g].p99 != null ? pw[g].p95 > e.move[g].p99 : null, stillVisited: ps[g].p95 != null && e.still[g].p99 != null ? ps[g].p95 > e.still[g].p99 : null }));
  gates.forEach(g => { g.moveSeparable = g.moveVisited ? g.walkMoveP95 > g.move : null; g.stillSeparable = g.stillVisited ? g.stillStillP95 > g.still : null; });
  const m = th => ({ specificity: empty.length ? 1 - rate(empty, th.move, th.still, maxGate) : null, sensitivityWalking: rate(walk, th.move, th.still, maxGate), sensitivityStill: rate(still, th.move, th.still, maxGate) });
  const rec = { move: thrM, still: thrS }, res = { gates, recommended: Object.assign({}, rec, m(rec)), frames: { empty: empty.length, still: still.length, walk: walk.length }, margin, rule: `threshold = empty-scene P99 + ${margin}, kept within 10–95` };
  if (factory) res.factory = Object.assign({ move: factory.move, still: factory.still }, m(factory));
  return res;
}

/* simulated stream for demonstrations without the module (clearly labelled SIMULATED in the page) */
function Demo(seed = 1) { this.t = 0; this.s = seed; this.walker = { d: 2.5, v: 0.6 }; this.scene = 'walk'; }
Demo.prototype.rnd = function () { this.s = (this.s * 1664525 + 1013904223) >>> 0; return this.s / 4294967296; };
Demo.prototype.next = function (dt = 0.1) {
  this.t += dt; const w = this.walker; if (this.scene === 'walk') { w.d += w.v * dt; if (w.d > 5.5 || w.d < 0.8) w.v = -w.v; }
  const gate = Math.min(GATES - 1, Math.floor(w.d / GATE_M)), move = [], still = [];
  for (let g = 0; g < GATES; g++) { const bg = 8 + 10 * Math.exp(-g / 2) + this.rnd() * 6; move.push(Math.round(Math.min(100, bg + (this.scene === 'walk' && g === gate ? 45 + this.rnd() * 20 : 0)))); still.push(Math.round(Math.min(100, bg + 4 + (this.scene !== 'empty' && Math.abs(g - gate) <= 0 ? (this.scene === 'still' ? 50 : 18) + this.rnd() * 10 : 0)))); }
  const present = this.scene !== 'empty', st = present ? (this.scene === 'walk' ? 3 : 2) : 0, cm = Math.round(w.d * 100);
  return { state: st, moveDist: present && this.scene === 'walk' ? cm : 0, moveEnergy: present && this.scene === 'walk' ? Math.max(...move) : 0, stillDist: present ? cm : 0, stillEnergy: present ? Math.max(...still) : 0, detectDist: present ? cm : 0, move, still, light: 0, outPin: present ? 1 : 0 };
};

return { SERVICE, NOTIFY, WRITE, GATE_M, GATES, STATE, CMD, command, Parser, encodeReport, calibrate, gateStats, detects, Demo };
});
