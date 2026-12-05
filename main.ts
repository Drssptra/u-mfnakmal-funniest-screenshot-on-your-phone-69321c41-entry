// "Snack Delivery" — a phone screenshot, drawn entirely in code.
//
// The funniest screenshot on this phone is a WhatsApp chat with Mom:
// Dad is locked in the bathroom, and the rescue effort escalates from
// "call a locksmith" to passing snacks under the door. The punchline
// lands in the last bubble: he is still in there, but he has snacks now.
//
// Everything is deterministic, offline, Node 22 standard library only:
// a supersampled software rasteriser (signed-distance shapes), a small
// stroke font defined below, and a hand-rolled PNG encoder (zlib
// deflate + CRC32). Output is 640x1024, inside the gate's 1024x1024
// and 1 MiB caps, and the program self-checks before writing.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

// ---------------------------------------------------------------- canvas

const W = 640;
const H = 1024;
const SS = 2; // supersampling, box-averaged down at the end
const RW = W * SS;
const RH = H * SS;
const buf = new Float32Array(RW * RH * 3);

type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function blendPx(rx: number, ry: number, c: RGB, a: number): void {
  if (a <= 0 || rx < 0 || ry < 0 || rx >= RW || ry >= RH) return;
  const i = (ry * RW + rx) * 3;
  buf[i] += (c[0] - buf[i]) * a;
  buf[i + 1] += (c[1] - buf[i + 1]) * a;
  buf[i + 2] += (c[2] - buf[i + 2]) * a;
}

// Fill wherever sdf(x, y) <= 0 (final-image coordinates), with a soft
// one-pixel edge. The caller gives a bounding box.
function fillSdf(
  x0: number, y0: number, x1: number, y1: number, c: RGB,
  sdf: (x: number, y: number) => number, alpha = 1,
): void {
  const rx0 = Math.max(0, Math.floor(x0 * SS));
  const ry0 = Math.max(0, Math.floor(y0 * SS));
  const rx1 = Math.min(RW - 1, Math.ceil(x1 * SS));
  const ry1 = Math.min(RH - 1, Math.ceil(y1 * SS));
  for (let ry = ry0; ry <= ry1; ry++) {
    const fy = (ry + 0.5) / SS;
    for (let rx = rx0; rx <= rx1; rx++) {
      const d = sdf((rx + 0.5) / SS, fy);
      const cov = Math.min(1, Math.max(0, 0.5 - d * SS * 0.7));
      if (cov > 0) blendPx(rx, ry, c, cov * alpha);
    }
  }
}

const rect = (x: number, y: number, w: number, h: number, c: RGB, a = 1): void =>
  fillSdf(x, y, x + w, y + h, c,
    (px, py) => Math.max(x - px, px - (x + w), y - py, py - (y + h)), a);

function rrect(x: number, y: number, w: number, h: number, r: number, c: RGB, a = 1): void {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const hx = w / 2 - r;
  const hy = h / 2 - r;
  fillSdf(x, y, x + w, y + h, c, (px, py) => {
    const qx = Math.abs(px - cx) - hx;
    const qy = Math.abs(py - cy) - hy;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
      Math.min(Math.max(qx, qy), 0) - r;
  }, a);
}

const circle = (x: number, y: number, r: number, c: RGB, a = 1): void =>
  fillSdf(x - r, y - r, x + r, y + r, c,
    (px, py) => Math.hypot(px - x, py - y) - r, a);

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Thick round-capped polyline through pts ([x, y] pairs, final coords).
function stroke(pts: number[][], width: number, c: RGB, a = 1): void {
  const r = width / 2;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    fillSdf(Math.min(ax, bx) - r - 1, Math.min(ay, by) - r - 1,
      Math.max(ax, bx) + r + 1, Math.max(ay, by) + r + 1, c,
      (px, py) => segDist(px, py, ax, ay, bx, by) - r, a);
  }
  if (pts.length === 1) circle(pts[0][0], pts[0][1], r, c, a);
}

// Filled triangle (bubble tails, camera wedge).
function tri(a: number[], b: number[], d: number[], c: RGB): void {
  const edge = (p: number[], q: number[], px: number, py: number): number =>
    ((px - p[0]) * (q[1] - p[1]) - (py - p[1]) * (q[0] - p[0])) /
    Math.hypot(q[0] - p[0], q[1] - p[1]);
  const s = Math.sign(edge(a, b, d[0], d[1])) || 1;
  fillSdf(Math.min(a[0], b[0], d[0]) - 1, Math.min(a[1], b[1], d[1]) - 1,
    Math.max(a[0], b[0], d[0]) + 1, Math.max(a[1], b[1], d[1]) + 1, c,
    (px, py) => -Math.min(s * edge(a, b, px, py), s * edge(b, d, px, py), s * edge(d, a, px, py)));
}

// ------------------------------------------------------------------- font
// A clean stroke sans defined in code. Glyphs live on a grid where the
// baseline is y=3, cap height y=13, x-height y=10, descenders reach y=0.
// Each glyph: [ink width, strokes]; a stroke is ';'-separated runs of
// point pairs "xy" with x a digit and y 0-9 then a=10, b=11, c=12, d=13.

const GLYPHS: Record<string, [number, string]> = {
  A: [6, '033d63;1555'], B: [6, '030d4d6b6947074769654303'],
  C: [6, '6c4d2d0906244365'], D: [6, '030d3d5b68553303'],
  E: [6, '63030d6d;0848'], F: [6, '030d6d;0848'],
  G: [6, '6c4d2d09062443636838'], H: [6, '030d;636d;0868'],
  I: [2, '131d'], J: [4, '4d44331304'], K: [6, '030d;6d0863'],
  L: [5, '0d0353'], M: [7, '030d3a6d63'], N: [6, '030d636d'],
  O: [6, '3d5c6a66543314060a1c3d'], P: [6, '030d4d6b694808'],
  Q: [6, '3d5c6a66543314060a1c3d;4663'], R: [6, '030d4d6b694808;3863'],
  S: [6, '6c4d2d0b19385866543313'], T: [6, '0d6d;333d'],
  U: [6, '0d06143352666d'], V: [6, '0d336d'], W: [7, '0d133a536d'],
  X: [6, '036d;0d63'], Y: [6, '0d386d;3833'], Z: [6, '0d6d0363'],
  a: [6, '55432406082a4a595a53'], b: [6, '030d;0a2a4a56443303'],
  c: [5, '593a1a0805133354'], d: [6, '5a3a1a080513335a;5d53'],
  e: [6, '08584a2a0805133354'], f: [4, '4c2d1b13;0939'],
  g: [6, '55432406082a4a595a51402001'], h: [6, '030d;03092a4a5953'],
  i: [2, '1a13;1c1c'], j: [3, '2c2c;2a211001'],
  k: [6, '030d;5a172853'], l: [2, '1d13'],
  m: [8, '030a;092a4943;496a8983'], n: [6, '030a;092a4a5953'],
  o: [6, '3a59676554331405071a3a'], p: [6, '000a;0a2a4a56443303'],
  q: [6, '5a3a1a080513335a;5a5140'], r: [4, '030a;092a39'],
  s: [5, '593a19173655441304'], t: [4, '2d243344;0949'],
  u: [6, '0a051333545a53'], v: [6, '0a336a'], w: [8, '0a234a638a'],
  x: [5, '035a;0a53'], y: [6, '0a356a;35211001'], z: [5, '0a5a0353'],
  '0': [6, '3d5c6a66543314060a1c3d'], '1': [4, '1b2d23'],
  '2': [6, '0b2d4d6b690363'], '3': [6, '0c3d5c4928;284866543303'],
  '4': [6, '434d0666'], '5': [6, '6d0d094967543303'],
  '6': [6, '6c3d1a0614335466583908'], '7': [6, '0d6d33'],
  '8': [6, '3d5c5a381a1c3d;38665433140638'],
  '9': [6, '0433566a5c3d1c0a183768'],
  '.': [2, '1313'], ',': [2, '1301'], '?': [6, '0c2d4d6b593736;3333'],
  '!': [2, '1d16;1313'], "'": [2, '1d1b'], ':': [2, '1818;1313'],
  '-': [4, '0848'], '/': [4, '034d'], '+': [5, '2a26;0848'],
  '(': [3, '2d1a081523'], ')': [3, '0d1a281503'],
  '%': [8, '2d3c3a291a1c2d;7d13;67767463545667'],
  ' ': [3, ''],
};

const yOf = (ch: string): number =>
  ch >= '0' && ch <= '9' ? ch.charCodeAt(0) - 48 : 10 + ch.charCodeAt(0) - 97;

function glyphStrokes(ch: string): number[][][] {
  const g = GLYPHS[ch] ?? GLYPHS[' '];
  if (!g[1]) return [];
  return g[1].split(';').map((run) => {
    const pts: number[][] = [];
    for (let i = 0; i + 1 < run.length; i += 2) {
      pts.push([run.charCodeAt(i) - 48, yOf(run[i + 1])]);
    }
    return pts;
  });
}

// Chaikin corner-cutting: turns the angular glyph polylines into the
// rounded joins of a real phone sans.
function smooth(pts: number[][]): number[][] {
  let cur = pts;
  for (let pass = 0; pass < 1 && cur.length > 2; pass++) {
    const next: number[][] = [cur[0]];
    for (let i = 0; i + 1 < cur.length; i++) {
      const [ax, ay] = cur[i];
      const [bx, by] = cur[i + 1];
      next.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25]);
      next.push([ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    next.push(cur[cur.length - 1]);
    cur = next;
  }
  return cur;
}

// size = cap-height-ish font size in px; scale maps grid units to px.
function textWidth(s: string, size: number): number {
  const k = size / 10;
  let w = 0;
  for (const ch of s) w += ((GLYPHS[ch] ?? GLYPHS[' '])[0] * 0.82 + 1.35) * k;
  return w - 1.35 * k;
}

// Draw text with its baseline at y. weight ~0.11 normal, ~0.15 bold.
function text(s: string, x: number, y: number, size: number, c: RGB, weight = 0.132): void {
  const k = size / 10;
  let cx = x;
  for (const ch of s) {
    const g = GLYPHS[ch] ?? GLYPHS[' '];
    for (const run of glyphStrokes(ch)) {
      const pts = smooth(run.map(([gx, gy]) => [cx + gx * k * 0.82, y - (gy - 3) * k]));
      stroke(pts, Math.max(1.4, size * weight), c);
    }
    cx += (g[0] * 0.82 + 1.35) * k;
  }
}

const textC = (s: string, cx: number, y: number, size: number, c: RGB, wgt = 0.132): void =>
  text(s, cx - textWidth(s, size) / 2, y, size, c, wgt);

// ------------------------------------------------------------------ scene

const WHITE = hex('#ffffff');
const INK = hex('#111b21');
const GRAY = hex('#667781');
const TEAL = hex('#008069');
const TEAL_DARK = hex('#005c4b');
const CHAT_BG = hex('#ece5dd');
const SENT = hex('#d9fdd3');
const TICK = hex('#53bdeb');
const GREEN_BTN = hex('#00a884');

// Chat wallpaper: flat beige with a faint doodle speckle, like the real
// default background at a glance.
rect(0, 0, W, H, CHAT_BG);
let seed = 42;
const rand = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (let i = 0; i < 150; i++) {
  const x = rand() * W;
  const y = 140 + rand() * (H - 140);
  const r = 2 + rand() * 7;
  circle(x, y, r, hex('#d8cfc0'), 0.16);
}

// Status bar (Android-style, dark teal): time, a couple of notification
// glyphs on the left; signal, 5G and a dying battery on the right.
rect(0, 0, W, 40, TEAL_DARK);
text('7:48', 22, 29, 21, WHITE, 0.14);
circle(102, 20, 8, WHITE, 0.9); // chat notification dot
tri([97, 25], [107, 25], [99, 33], WHITE);
circle(132, 20, 8, WHITE, 0.55); // second, muted notification
for (let i = 0; i < 4; i++) rect(452 + i * 9, 27 - i * 5, 6, 5 + i * 5, WHITE);
text('5G', 496, 29, 19, WHITE, 0.14);
text('9%', 540, 29, 19, WHITE, 0.14);
rrect(578, 11, 42, 20, 5, WHITE, 0.35);
rrect(580, 13, 38, 16, 4, TEAL_DARK);
rrect(582, 15, 7, 12, 2, hex('#ff5a4e')); // 9% and dropping
rect(622, 16, 4, 10, WHITE, 0.6);

// App bar: back arrow, avatar, name + online, video / phone / overflow.
rect(0, 40, W, 86, TEAL);
stroke([[34, 66], [20, 83], [34, 100]], 5, WHITE);
circle(84, 83, 30, hex('#cfd8dc'));
circle(84, 74, 11, hex('#90a4ae')); // head
fillSdf(58, 82, 110, 114, hex('#90a4ae'),
  (px, py) => Math.hypot((px - 84) / 1.35, py - 108) - 17);
circle(84, 83, 30, TEAL, 0); // (keeps avatar inside its disc visually)
text('Mom', 128, 84, 31, WHITE, 0.15);
text('typing...', 129, 110, 20, hex('#c8e6df'));
stroke([[452, 72], [452, 94], [484, 94], [484, 72], [452, 72]], 4.5, WHITE);
tri([488, 75], [507, 66], [507, 100], WHITE);
tri([488, 75], [507, 100], [488, 91], WHITE);
// Phone handset: a thick arc with earpiece blobs at both ends.
const handset: number[][] = [];
for (let i = 0; i <= 10; i++) {
  const t = i / 10;
  const ang = Math.PI * (0.82 - 0.64 * t);
  const lx = Math.cos(ang) * 16;
  const ly = -Math.sin(ang) * 16;
  const rot = -0.7; // tilt the arc into the classic diagonal handset
  handset.push([548 + lx * Math.cos(rot) - ly * Math.sin(rot),
    86 + lx * Math.sin(rot) + ly * Math.cos(rot)]);
}
stroke(handset, 7, WHITE);
circle(handset[0][0], handset[0][1], 6.5, WHITE);
circle(handset[10][0], handset[10][1], 6.5, WHITE);
for (let i = 0; i < 3; i++) circle(606, 66 + i * 17, 4, WHITE);

// Date pill.
rrect(W / 2 - 52, 140, 104, 34, 10, WHITE);
textC('TODAY', W / 2, 164, 19, GRAY, 0.13);

// --------------------------------------------------------------- messages

type Msg = { me: boolean; body: string; time: string };
const MSGS: Msg[] = [
  { me: false, body: 'Are you awake?', time: '7:42 AM' },
  { me: true, body: 'unfortunately yes', time: '7:42 AM' },
  { me: false, body: 'Your father is locked in the bathroom.', time: '7:43 AM' },
  { me: true, body: 'call a locksmith?', time: '7:43 AM' },
  { me: false, body: 'He has his phone.', time: '7:43 AM' },
  { me: true, body: 'then tell him to unlock the door', time: '7:44 AM' },
  { me: false, body: 'He says the door is stuck.', time: '7:44 AM' },
  { me: false, body: 'Also, he wants snacks.', time: '7:45 AM' },
  { me: false, body: 'Pass them under the door.', time: '7:45 AM' },
  { me: true, body: 'MOM.', time: '7:45 AM' },
  { me: false, body: 'He says thank you.', time: '7:47 AM' },
  { me: true, body: 'is he out??', time: '7:47 AM' },
  { me: false, body: 'No. He has snacks now.', time: '7:48 AM' },
];

const FONT = 25;
const LINE = 31;
const MAX_TEXT = 452;

function wrap(body: string): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of body.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (textWidth(next, FONT) > MAX_TEXT && cur) {
      lines.push(cur);
      cur = word;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

let y = 182;
let prevMe: boolean | null = null;
for (const m of MSGS) {
  const lines = wrap(m.body);
  const tw = Math.max(...lines.map((l) => textWidth(l, FONT)));
  const lastW = textWidth(lines[lines.length - 1], FONT);
  const stampW = textWidth(m.time, 16) + (m.me ? 46 : 26); // time (+ ticks)
  const bw = Math.min(528, Math.max(tw + 30, lastW + stampW + 24));
  const needStampLine = lastW + stampW + 24 > bw;
  const bh = lines.length * LINE + 13 + (needStampLine ? 20 : 0);
  y += prevMe === null ? 0 : prevMe === m.me ? 5 : 10;
  const x = m.me ? W - 18 - bw : 18;
  const bg = m.me ? SENT : WHITE;
  // Soft shadow, bubble, and the little tail at the top corner.
  rrect(x + 2, y + 3, bw, bh, 13, hex('#c9bda9'), 0.55);
  rrect(x, y, bw, bh, 13, bg);
  if (m.me) tri([x + bw - 4, y + 2], [x + bw + 7, y + 2], [x + bw - 4, y + 15], bg);
  else tri([x + 4, y + 2], [x - 7, y + 2], [x + 4, y + 15], bg);
  lines.forEach((l, i) => text(l, x + 15, y + 31 + i * LINE, FONT, INK));
  // Timestamp (and blue double-ticks on sent messages), bottom right.
  const sy = y + bh - 11;
  const timeW = textWidth(m.time, 16);
  const tx = x + bw - 13 - (m.me ? 30 : 0) - timeW;
  text(m.time, tx, sy, 16, GRAY);
  if (m.me) {
    const kx = x + bw - 34;
    stroke([[kx, sy - 6], [kx + 5, sy - 1], [kx + 14, sy - 12]], 3, TICK);
    stroke([[kx + 8, sy - 6], [kx + 13, sy - 1], [kx + 22, sy - 12]], 3, TICK);
  }
  y += bh;
  prevMe = m.me;
}

// Input row: message pill with smiley / paperclip / camera, green mic.
const iy = H - 84;
rrect(14, iy, 536, 62, 31, WHITE);
circle(52, iy + 31, 17, WHITE);
stroke([[52, iy + 14], [52, iy + 14]], 3.4, GRAY); // smiley ring anchor
fillSdf(33, iy + 12, 71, iy + 50, GRAY, (px, py) =>
  Math.abs(Math.hypot(px - 52, py - (iy + 31)) - 16) - 1.8);
circle(46, iy + 26, 2.6, GRAY);
circle(58, iy + 26, 2.6, GRAY);
const smile: number[][] = [];
for (let i = 0; i <= 8; i++) {
  const ang = Math.PI * (0.15 + 0.7 * (i / 8));
  smile.push([52 + Math.cos(ang) * 9, iy + 30 + Math.sin(ang) * 8]);
}
stroke(smile, 3, GRAY);
text('Message', 84, iy + 42, 27, hex('#8696a0'));
stroke([[452, iy + 44], [478, iy + 18], [488, iy + 28], [464, iy + 50],
  [454, iy + 42], [474, iy + 24]], 3.6, GRAY); // paperclip-ish
rrect(502, iy + 20, 34, 24, 5, GRAY);
circle(519, iy + 32, 7, WHITE);
circle(519, iy + 32, 3.4, GRAY);
rect(512, iy + 15, 14, 7, GRAY);
circle(588, iy + 31, 31, GREEN_BTN);
rrect(580, iy + 14, 16, 26, 8, WHITE); // mic capsule
const micArc: number[][] = [];
for (let i = 0; i <= 10; i++) {
  const ang = Math.PI * (i / 10);
  micArc.push([588 - Math.cos(ang) * 14, iy + 32 + Math.sin(ang) * 13]);
}
stroke(micArc, 4, WHITE);
stroke([[588, iy + 45], [588, iy + 52]], 4, WHITE);
// Home indicator.
rrect(W / 2 - 70, H - 12, 140, 5, 2.5, hex('#9a9186'));

// ------------------------------------------------------------- PNG output

// Box-average the supersampled buffer down to final size.
const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  const row = y * (1 + W * 3);
  raw[row] = 0; // filter: none
  for (let x = 0; x < W; x++) {
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          sum += buf[((y * SS + dy) * RW + x * SS + dx) * 3 + ch];
        }
      }
      raw[row + 1 + x * 3 + ch] = Math.round(sum / (SS * SS));
    }
  }
}

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type: truecolour RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

// Self-gate: signature, dimensions and the 1 MiB cap, before writing.
const sigOk = png.subarray(0, 8).equals(
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
if (!sigOk || png.readUInt32BE(16) !== W || png.readUInt32BE(20) !== H) {
  throw new Error('PNG header check failed');
}
if (W > 1024 || H > 1024 || png.length > 1048576) {
  throw new Error(`gate check failed: ${W}x${H}, ${png.length} bytes`);
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? 'output';
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'entry.png'), png);
console.log(`entry.png ${W}x${H} ${png.length} bytes`);
