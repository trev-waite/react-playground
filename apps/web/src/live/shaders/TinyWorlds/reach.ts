import { cascade } from "./falls";
import { anduril } from "./anduril";
import { dunkShield } from "./crest";
import type { Mesh, XYZ } from "./mesh";
import type { AnimationView, Diorama } from "./scene";
import { bank, bend, crossing, lip, pool, radius, trailDistance, valley, waterLevel, type Ground } from "./valley";

const bark = 0x684b36;

function randomSource() {
  let seed = 4711;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// A taper joining any two points, with a perpendicular ring at either end.
function limb(m: Mesh, a: XYZ, b: XYZ, r: number, end: number, color = bark, sides = 8) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2];
  const length = Math.hypot(dx, dy, dz);
  const horizontal = Math.hypot(dx, dz);
  const u = horizontal ? dz / horizontal : 1,
    v = horizontal ? -dx / horizontal : 0;
  const ring = (p: XYZ, radius: number, t: number): XYZ => {
    const s = (Math.sin(t) * radius) / length,
      c = Math.cos(t) * radius;
    return [p[0] + u * c + dy * v * s, p[1] + horizontal * s, p[2] + v * c - dy * u * s];
  };
  let left = ring(a, r, 0),
    right = ring(b, end, 0);
  for (let i = 1; i <= sides; i++) {
    const t = (i * 2 * Math.PI) / sides;
    const l = ring(a, r, t),
      h = ring(b, end, t);
    m.face(color, left, l, h, right);
    left = l;
    right = h;
  }
}

const treeX = -6.36,
  treeZ = -0.49;

function oak(m: Mesh, ground: Ground, random: () => number) {
  const y = ground(treeX, treeZ);
  m.place(treeX, treeZ, 0, y);
  const foot: XYZ = [0, -0.41, 0],
    fork: XYZ = [-0.27, 3.78, -0.14];
  limb(m, foot, fork, 1.04, 0.68, bark, 12);
  m.oval(...fork, 0.71, 0.92, 0.75, bark);
  for (let i = 0; i < 11; i++) {
    const t = i * 2.4,
      a = Math.sin(t),
      b = Math.cos(t);
    const length = 1.62 + random() * 0.96;
    const x = a * length,
      z = b * length;
    const toe: XYZ = [x, ground(treeX + x, treeZ + z) - y - 0.17, z];
    const knee: XYZ = [a * 0.92, 0.26 + random() * 0.26, b * 0.92];
    const shoulder: XYZ = [-0.27 + a * 0.61, 2.81 + random() * 1.25, -0.14 + b * 0.61];
    limb(m, toe, knee, 0.08, 0.31);
    limb(m, knee, shoulder, 0.34, 0.11, i % 2 ? 0x56402f : 0x78533b);
    for (let j = 0; j < 3; j++) {
      const v = Math.sin(t + j * 0.18),
        w = Math.cos(t + j * 0.18);
      limb(
        m,
        [v, 0.13, w],
        [-0.27 + v * 0.71, 3.55 + Math.cos(i + j) * 0.61, -0.14 + w * 0.71],
        0.078,
        0.032,
        j % 2 ? 0x483427 : 0x86644b,
        4,
      );
    }
  }
  const scatter = randomSource();
  const leaves = [0x56622b, 0x747f33, 0x3c592d, 0x929440, 0x566d34, 0x364e28];
  function canopy([x, h, z]: XYZ, r: number, shade: number) {
    m.oval(x, h, z, r * 0.96, r * 0.49, 0.86 * r, leaves[shade]!, 9, 6);
    for (let j = 0; j < 44; j++) {
      const a = j * 2.4,
        v = random() * 1.14 - 0.47;
      const spread = r * Math.sqrt(1 - v * v * 1.5);
      const size = r * (0.11 + random() * 0.22);
      const color = leaves[v > 0.38 ? (j % 3 ? 1 : 3) : j % 3 ? shade : (j + shade + 1) % 6]!;
      const u = x + Math.cos(a) * spread,
        y = h + v * r * 0.81,
        w = z + Math.sin(a) * spread * 0.88;
      m.oval(u, y, w, size * 1.29, size * 0.83, size, color, 5, 3);
      for (let k = 0; k < 5; k++) {
        const t = k * 2.4 + scatter(),
          dx = Math.cos(t),
          dz = Math.sin(t);
        const length = size * (1.21 + scatter() * 0.62);
        const sx = u + dx * size * 0.78,
          sz = w + dz * size * 0.78;
        const sy = y + size * (scatter() - 0.24);
        const tip: XYZ = [u + dx * length, sy + size * (scatter() - 0.42), w + dz * length];
        const half = size * 0.37;
        const base: XYZ = [u, y + 0.035, w];
        m.face(k === 1 && v > 0.04 ? 0xb1ae4c : color, base, [sx - dz * half, sy, sz + dx * half], tip);
        m.face(k === 1 ? 0x849237 : color, base, tip, [sx + dz * half, sy - 0.12, sz - dx * half]);
      }
    }
  }
  for (let i = 0; i < 9; i++) {
    const t = i * 2.4,
      dx = Math.cos(t),
      dz = Math.sin(t);
    const h = 6.35 + (i % 3) * 0.93 + random() * 0.55 + Math.max(0, dz) * 1.96;
    const reach = 3.45 + random() * 1.55;
    const elbow: XYZ = [-0.18 + dx * 1.87, h - 2.31, dz * 1.91];
    const crown: XYZ = [-0.17 + dx * reach, h, dz * reach * 0.88];
    const curl: XYZ = [crown[0] - dx * 0.84, h - 1.43, crown[2] - dz * 0.79];
    limb(m, [-0.22, 3.28 + i * 0.15, -0.08], elbow, 0.47, 0.29);
    m.oval(...elbow, 0.32, 0.34, 0.32, bark);
    limb(m, elbow, curl, 0.31, 0.2);
    m.oval(...curl, 0.22, 0.22, 0.22, bark);
    limb(m, curl, crown, 0.21, 0.095);
    limb(m, elbow, [crown[0] - dz, h, crown[2] + dx], 0.22, 0.08);
    canopy(crown, 1.69 + random() * 0.48, i % 6);
  }
  limb(m, fork, [0.21, 9.68, -0.64], 0.6, 0.23);
  for (let i = 0; i < 9; i++) {
    const t = 2.4 * i,
      r = Math.sqrt(i) * 0.98;
    canopy([r * Math.cos(t), 10.21 - r * 0.62 + random() * 0.55, r * Math.sin(t)], 2.02, i % 5);
  }
  m.place(0, 0);
}

function keepsakes(m: Mesh, ground: Ground) {
  const x = treeX + 1.47,
    z = treeZ + 1.47;
  m.intensity = 1.42;
  m.place(x, z, 0.48, ground(x, z) - 0.04, 0.16, -0.45);
  anduril(m);

  const sx = treeX - 0.51,
    sz = treeZ + 1.89;
  m.intensity = 1.36;
  m.place(sx, sz, 0.31, ground(sx, sz) - 0.025, -0.09, -0.4);
  dunkShield(m);
  m.place(0, 0);
  m.intensity = 1;
}

function deckHeight(t: number) {
  return crossing.level + 0.46 * (1 - (t / crossing.halfSpan) ** 2);
}
function bridge(m: Mesh) {
  const { x, z, halfWidth, halfSpan, level } = crossing;
  const wood = 0x735336;
  const rise = 0.46;
  const arch = deckHeight;
  const planks = 26,
    length = (halfSpan * 2) / planks;
  for (let i = 0; i < planks; i++) {
    const t = (i + 0.5) * length - halfSpan;
    const slope = (-2 * rise * t) / (halfSpan * halfSpan);
    m.place(x + t, z, 0, arch(t) + 0.012, Math.atan(slope));
    m.box(0, -0.137, 0, length * Math.hypot(1, slope) - 0.014, 0.137, halfWidth * 2, i % 3 ? 0x987456 : 0xa9805a);
    for (const side of [-1, 1]) {
      m.box(0, 0, side * 0.87, 0.045, 0.013, 0.045, 0x484036);
    }
  }
  m.place(0, 0);
  for (const side of [-1, 1]) {
    const at = x + side * (halfSpan - 0.62);
    for (let layer = 0; layer < 3; layer++) {
      for (let j = -1; j <= 1; j++) {
        m.box(at, -0.21 + layer * 0.33, z + j * 0.98, 0.93, 0.324, 0.958, (layer + j) % 2 ? 0x7c7466 : 0x968c79);
      }
    }
    m.box(at, 0.78, z, 1.08, 0.19, 3.03, 0xaaa18a);
    m.box(x + side * (halfSpan + 0.19), level - 0.15, z, 0.39, 0.169, 2.59, 0xbaa582);
    const v = z + side * (halfWidth - 0.118);
    const railing = halfSpan * 2 - 0.57;
    for (let i = 0; i <= 5; i++) {
      const a = (i / 5 - 0.5) * railing;
      m.box(x + a, arch(a) - 0.39, v, 0.175, 1.99, 0.175, wood);
      m.box(x + a, arch(a) + 1.49, v, 0.19, 0.055, 0.19, 0x4c4539);
      if (i === 5) continue;
      const b = a + railing / 5;
      const slope = Math.atan2(arch(b) - arch(a), b - a);
      const run = Math.hypot(b - a, arch(b) - arch(a));
      m.place(x + (a + b) / 2, v, 0, (arch(a) + arch(b)) / 2, slope);
      m.box(0, -0.415, 0, run + 0.029, 0.31, 0.2, wood);
      m.box(0, 1.32, 0, run, 0.132, 0.143, wood);
      m.box(0, 0.64, 0, run, 0.084, 0.095, wood);
      m.place(0, 0);
    }
  }
}

function fir(m: Mesh, x: number, y: number, z: number, h: number, random: () => number) {
  limb(m, [x, y - 0.64, z], [x, y + h, z], h * 0.052, 0.02, bark, 5);
  for (let i = 0; i < 7; i++) {
    const high = y + h * (0.13 + i * 0.113),
      r = h * (0.245 - 0.024 * i);
    const tip: XYZ = [x, high + 0.32 * h, z];
    for (let k = 0; k < 9; k++) {
      const t = (k * Math.PI * 2) / 9 + i;
      const size = r * (0.68 + random() * 0.42);
      const a: XYZ = [x + Math.sin(t) * size, high - random() * r * 0.39, z + Math.cos(t) * size];
      const b: XYZ = [x + Math.sin(t + 0.94) * r, high + r * 0.16, z + Math.cos(t + 0.94) * r];
      const needles = [0x284436, 0x314933, 0x334f34, 0x3b5a39, 0x4c632e, 0x496138, 0x536336][i]!;
      const spine: XYZ = [x + Math.sin(t + 0.35) * size * 0.57, high + h * 0.091, z + Math.cos(t + 0.35) * size * 0.57];
      const fork: XYZ = [x + Math.sin(t + 0.48) * size * 0.75, high + r * 0.076, z + Math.cos(t + 0.48) * size * 0.75];
      m.face(needles, a, fork, spine, tip);
      m.face(needles - 0x080601, fork, b, tip, spine);
    }
  }
}

function meadow(m: Mesh, ground: Ground, random: () => number) {
  for (let i = 0; i < 1980; i++) {
    const x = random() * 27.45 - 13.72,
      z = random() * 23.44 - 11.72;
    if (Math.abs(x - bend(z)) < radius(z) + 0.13 || trailDistance(x, z) < 1.11) continue;
    const y = ground(x, z);
    if (y > 3.6 || Math.hypot(x - treeX, z - treeZ) < 1.29) continue;
    const h = 0.12 + random() ** 2 * 0.34;
    const green = i % 3 ? 0x76853b : 0x4f632a;
    for (const d of [-1, 1]) {
      m.face(green, [x - 0.08, y - 0.06, z], [x + 0.08, y - 0.06, z], [x + d * 0.13, y + h, z + 0.08 * d]);
    }
    if (i % 5 === 0)
      m.oval(x + 0.13, y + h, z + 0.08, 0.064, 0.057, 0.064, [0xd49723, 0xfde6b4, 0xb66725][i % 3]!, 5, 3);
  }
  for (let i = 0; i < 64; i++) {
    const x = random() * 26.4 - 13.2,
      z = -11.4 + random() * 5.89;
    if (Math.abs(x - bend(z)) < radius(z) + 0.53) continue;
    const y = ground(x, z);
    if (y > 6.6 || x > 0.84) continue;
    const dx = ground(x + 0.3, z) - ground(x - 0.3, z);
    const dz = ground(x, z + 0.3) - ground(x, z - 0.3);
    if (Math.hypot(dx, dz) > 0.88) continue;
    const h = (2.61 + random() * 3.22) * Math.min(1, 3.8 / y);
    fir(m, x, y, z, h, random);
  }
  for (const [x, z, h] of [
    [9.35, -5.69, 3.17],
    [11.14, -5.8, 4.86],
    [12.64, -6.2, 3.34],
    [11.52, 6.71, 5.32],
    [9.99, 8.74, 4.03],
    [8.62, 7.5, 3.48],
    [-12.19, 1.43, 5.11],
    [-11.07, 3.15, 3.23],
    [-12.36, -2.22, 4.5],
  ] as const)
    fir(m, x, ground(x, z), z, h, random);
}

function stones(m: Mesh, ground: Ground, random: () => number) {
  const rock = [0x998c74, 0x817970, 0x777871, 0xb3a487];
  for (let i = 0; i < 174; i++) {
    const z = random() * 23.3 - 11.65,
      side = i % 2 ? 1 : -1;
    const x = bank(z, side) + (random() - 0.48) * 1.35;
    const size = 0.15 + random() ** 2 * 0.47;
    if (trailDistance(x, z) < 1.34 || (z < pool + 0.25 && z > lip - 0.43)) continue;
    const dry = Math.abs(x - bend(z)) > radius(z);
    const y = dry ? ground(x, z) - size * 0.25 : waterLevel(z) - size * 0.31;
    m.oval(x, y, z, size, size * 0.75, size * 0.86, rock[i % 4]!, 6, 4);
  }
  for (let i = 0; i < 161; i++) {
    const x = -0.6 + random() * 13.77,
      z = -11.32 + random() * 5.26;
    if (Math.abs(x - bend(z)) < radius(z) + 0.59) continue;
    const y = ground(x, z);
    if (y < 1.72 || y > 11) continue;
    const r = 0.21 + random() * 0.46;
    const slope = Math.atan2(ground(x + 0.25, z) - ground(x - 0.25, z), 0.5);
    const color = [0x77756d, 0x817968, 0x888374][i % 3]!;
    m.place(x, z, i * 0.35, y - r * 0.23, slope * 0.46);
    const a: XYZ = [-r, -r, 0.5 * r],
      b: XYZ = [r, -r, 0.48 * r],
      c: XYZ = [0, -r, -r];
    const d: XYZ = [-0.68 * r, r * 0.56, 0.29 * r],
      e: XYZ = [0.24 * r, r, 0.34 * r];
    m.face(color, a, b, e, d);
    m.face(color, b, c, e);
    m.face(color, c, a, d);
    m.face(color, d, e, c);
    m.face(color, a, c, b);
  }
  m.place(0, 0);
}

function verges(m: Mesh, ground: Ground, random: () => number) {
  for (let i = 0; i < 1340; i++) {
    const x = random() * 27.72 - 13.86,
      z = random() * 14.1 - 4.96;
    const distance = trailDistance(x, z);
    if (distance > 1.09 || Math.abs(x - crossing.x) < crossing.halfSpan + 0.44) continue;
    const size = (0.03 + random() * 0.09) * (distance < 0.58 ? 0.54 : 1);
    m.oval(x, ground(x, z), z, size, size * 0.47, size * 0.71, i % 2 ? 0x958467 : 0xb2a07d, 5, 3);
  }
  for (let i = 0; i < 57; i++) {
    const side = i % 2 ? 1 : -1;
    const z = -7.8 + random() * 19.21;
    if (Math.abs(z - crossing.z) < crossing.halfWidth + 0.35) continue;
    const x = bank(z, side) + side * 0.11;
    const y = ground(x, z);
    for (let j = -3; j <= 3; j++) {
      const h = 0.27 + 0.44 * random();
      m.face(
        j % 2 ? 0x6b7b3b : 0x8c923f,
        [x - 0.042, y - 0.16, z],
        [x + 0.042, y - 0.16, z],
        [x + j * 0.098, y + h, z + Math.sin(j) * 0.17],
      );
    }
  }
}

let landscape: ReturnType<typeof valley> | undefined;
const land = () => (landscape ??= valley());

function clearing(m: Mesh) {
  const random = randomSource();
  const { ground, draw } = land();
  m.intensity = 1.05;
  draw(m, random);
  meadow(m, ground, random);
  stones(m, ground, randomSource());
  verges(m, ground, random);
  m.intensity = 1.18;
  bridge(m);
  m.intensity = 1;
  oak(m, ground, randomSource());
  keepsakes(m, ground);
}

function oakLeaf(
  m: Mesh,
  x: number,
  y: number,
  z: number,
  yaw: number,
  roll: number,
  size: number,
  color: number,
  eye?: Float32Array,
) {
  if (eye) size *= Math.min(1, Math.max(0, (Math.hypot(eye[0]! - x, eye[1]! - y, eye[2]! - z) - 0.22) / 1.28));
  if (size < 0.003) return;
  m.place(x, z, yaw, y, roll);
  for (const side of [-1, 1]) {
    const at = (u: number, v: number): XYZ => [side * u * size, (0.27 * u + 0.08 * v * v) * size, v * size];
    const base = at(0, -1.8),
      rib = at(0, 0.12),
      tip = at(0, 2);
    const notch = at(0.52, 0.19);
    m.face(color, base, at(0.84, -0.87), notch, rib);
    m.face(color, rib, notch, at(1, 0.97), tip);
  }
}

function swallows(m: Mesh, gust: number, eye?: Float32Array) {
  m.intensity = 1.23;
  for (let i = 0; i < 7; i++) {
    const t = (gust - 0.027 * i) / 0.817;
    if (t <= 0 || t >= 1) continue;
    const a = t * 2 * Math.PI,
      r = 7.3 + 0.93 * Math.cos(i * 4.32);
    const x = treeX + r * (1 - Math.cos(a)),
      z = treeZ + (5 + 0.3 * i) * Math.sin(a);
    const h = 8.33 + 3.7 * Math.sin(a * 0.5) - 2.88 * Math.sin(a) + Math.cos(i * 2.7 + a * 2);
    const heading = Math.atan2(r * Math.sin(a), (5 + 0.3 * i) * Math.cos(a));
    const bank = 0.26 + 0.56 * Math.cos(a * 2 + i * 0.22);
    m.place(x, z, heading, h, bank, 0.18 * Math.cos(a));
    const beat = a * (12 + i * 0.37) + i;
    const flap = Math.sin(beat) * (0.71 + 0.47 * Math.cos(a * 3));
    const midnight = 0x1c2733;
    m.oval(0, 0, 0, 0.107, 0.095, 0.318, midnight, 7, 4);
    m.oval(0, -0.038, 0.038, 0.081, 0.084, 0.23, 0xfadbac, 6, 3);
    m.face(0x914d1e, [0, 0, 0.42], [-0.069, 0.018, 0.254], [0.069, 0.018, 0.254]);
    for (const side of [-1, 1]) {
      const elbow: XYZ = [side * 0.366, 0.34 * Math.sin(flap), 0.145];
      const bend: XYZ = [side * 0.377, elbow[1] - 0.041, -0.088];
      const tip: XYZ = [
        side * (0.39 + 0.42 * Math.cos(flap)),
        elbow[1] + 0.41 * Math.sin(flap - 0.29 * Math.cos(beat)),
        -0.17,
      ];
      m.face(midnight, [0, 0.037, 0.15], elbow, bend, [0, 0.036, -0.127]);
      m.face(0x17202b, elbow, tip, bend);
      m.face(midnight, [0, 0, -0.139], [side * 0.18, 0.042, -0.54], [0, 0.008, -0.295]);
    }
  }
  for (let i = 0; i < 57; i++) {
    const t = (gust - i * 0.005) / 0.7;
    if (t <= 0 || t >= 1) continue;
    const phase = 14 * t + i * 7.3;
    const x = treeX + 3.64 * Math.sin(i * 5.32) + t * 8.1 + Math.sin(phase) * 0.81;
    const y = (8.31 + Math.cos(i) * 2.78) * (1 - t * t) + 0.19 * Math.cos(phase);
    const z = treeZ + 3.1 * Math.cos(i * 9.1) + 4.2 * t + Math.cos(phase) * 0.73;
    const w = 0.091 * Math.min(1, (1 - t) * 8, t * 12);
    oakLeaf(m, x, y, z, phase, 1.8 * phase, w, i % 3 ? 0xe59327 : 0xd4501e, eye);
  }
}

function breeze(m: Mesh, time: number, gust = 0, view?: AnimationView) {
  const eye = view !== "pilot" ? view?.inside?.eye : undefined;
  cascade(m, time);
  m.intensity = 1.25;
  for (let i = 0; i < 114; i++) {
    const z = pool + ((i * 7.71 + time * (1.31 + (i % 5) * 0.097)) % (11.89 - pool));
    const x = bend(z) + Math.sin(i * 47.3) * (radius(z) - 0.44);
    const flicker = Math.sin(i * 38.6 + time * 2.3);
    const width = 0.085 + 0.23 * flicker ** 2;
    m.face(
      i % 4 ? 0x83aa9d : 0xd3d8c6,
      [x - width, 0.016, z],
      [x, 0.016, z + 0.052],
      [x + width, 0.016, z],
      [x, 0.016, z - 0.052],
    );
  }
  for (let i = 0; i < 12; i++) {
    const t = time * 1.19 + 5.03 * i;
    const y = 9.2 - ((time * 0.85 + 4.11 * i) % 8.65);
    const x = treeX + 4.63 * Math.sin(i * 11.12) + Math.sin(t) * 0.93;
    const z = treeZ + 3.62 * Math.cos(i * 5.14) + Math.cos(t * 1.27);
    oakLeaf(m, x, y, z, t * 1.71, t, 0.061, i % 2 ? 0xc18a2d : 0xbf5d17, eye);
  }
  if (gust) swallows(m, gust, eye);
}

function woodland(m: Mesh) {
  const random = randomSource();
  // Keep the first row on the cut edge. The floodplain rolls up into a distant wood.
  for (const side of [-1, 1]) {
    const row = (i: number, j: number): XYZ => {
      const z = 12 + i * 1.25;
      const rim = bank(z, side);
      const x = rim + side * [0, 0.72, 2.2, 4, 6.6, 9, 13, 18, 26, 46][j]!;
      const y =
        i === 0 && Math.abs(x) <= 14
          ? land().ground(x, z)
          : 0.13 + Math.min(j / 3, 1) * (1.56 + 0.57 * Math.cos(x * 0.61 + z * 0.34) + 0.5 * Math.cos(z * 0.6));
      return [x, y, z];
    };
    for (let i = 0; i < 24; i++) {
      for (let j = 0; j < 9; j++) {
        const low = side === 1 ? j : j + 1,
          high = side === 1 ? j + 1 : j;
        m.face(j === 0 ? 0x868749 : 0x768349, row(i, low), row(i + 1, low), row(i + 1, high), row(i, high));
      }
      const a = row(i, 0),
        b = row(i + 1, 0);
      m.face(0x736743, a, b, [b[0], 0, b[2]], [a[0], 0, a[2]]);
      if (side === 1) {
        m.material = 2;
        const water = (z: number, j: number): XYZ => [bend(z) + radius(z) * (j / 3 - 1), 0, z];
        for (let j = 0; j < 6; j++)
          m.face(
            j === 0 || j === 5 ? 0x619186 : 0x49817c,
            water(b[2], j),
            water(b[2], j + 1),
            water(a[2], j + 1),
            water(a[2], j),
          );
        m.material = 0;
      }
    }
  }
  m.face(0x75834b, [-48, -0.045, 12], [48, -0.045, 12], [48, -0.045, -48], [-48, -0.045, -48]);
  for (let i = 0; i < 176; i++) {
    const angle = i * 2.4;
    const radius = 19 + random() * 13;
    const x = Math.sin(angle) * radius,
      z = Math.cos(angle) * radius;
    if (z > 11 && Math.abs(x - bend(z)) < 5) continue;
    const h = 3.4 + random() * 6.81;
    const spread = h * (0.116 + random() * 0.11);
    const color = [0x384c3c, 0x56664a, 0x3e5538, 0x626f48][i % 4]!;
    m.place(x, z, angle);
    for (let j = 0; j < 7; j++) {
      const y = h * (0.076 + j * 0.113),
        r = spread * (1 - j * 0.113);
      const top: XYZ = [0, y + h * (0.29 - j * 0.012), 0];
      for (const d of [-1, 1]) {
        const dx = r * d * (0.83 + random() * 0.28),
          dy = y + random() * 0.31;
        m.face(color, top, [dx, dy, 0], [0, y + r * 0.18, 0.29 * r]);
        m.face(color, top, [0, y + r * 0.18, 0], [0, dy, dx]);
      }
    }
  }
}

export const reach: Diorama = {
  tint: "#c1dd88",
  name: "The Reach",
  triangles: 83000,
  action: {
    label: "Stir the oak",
    icon: "M2 10h13a3 3 0 1 0-3-3M3 7h4a2 2 0 1 0-2-2M4 13h7a2 2 0 1 1-2 2",
    duration: 6.21,
    target: [treeX, 9.36, treeZ],
    radius: 4.4,
  },
  walk: {
    beyond: woodland,
    start: [-2.72, 6.99],
    toward: [-4, 3, -1],
    height: 1.86,
    floor(x, z) {
      if (Math.abs(x) > 12.76 || z > 10.62 || z < -5.17) return;
      const d = x - crossing.x,
        w = Math.abs(z - crossing.z);
      if (Math.abs(d) < crossing.halfSpan + 0.19 && w < crossing.halfWidth + 0.09)
        return w < crossing.halfWidth - 0.12 ? deckHeight(d) : undefined;
      if (Math.abs(x - bend(z)) < radius(z) + 0.69 || Math.hypot(x - treeX, z - treeZ) < 1.35) return;
      if ((x > 7.8 && z > 6) || x < -10.14 || (x > 9 && z < -4.65)) return;
      if (Math.abs(x - treeX - 0.39) < 1.87 && Math.abs(z - treeZ - 1.48) < 0.84) return;
      return land().ground(x, z);
    },
  },
  camera: { yaw: 0.42, tilt: 0.52, centerY: 6.72, centerDepth: 3.23, focus: -0.055, frame: [39, 30] },
  textureStrength: 0.18,
  build: clearing,
  animate: breeze,
};
