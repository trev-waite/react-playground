import { curb } from "./avenue";
import { dice, rod, slab, stroke, turned } from "./craft";
import { awning, bay, condenser, elevation, storey, tubes } from "./facades";
import { iron, pink, red, soot, zinc } from "./highrise";
import { materials } from "./materials";
import type { Mesh, XYZ } from "./mesh";
import { bottle, posters } from "./props";

const { concrete, brick, steel, plating, paving, cloth, lamp, neon, rubber, paint } = materials;
const podium = 3.2, deep = 1.5;
/** The avenue's building line. */
const line = -0.6;

interface Terrace { x: number; bays: number; floors: number; finish: number; color: number; seed: number; signs: readonly (readonly [at: number, glyphs: string, color: number])[] }

const goods = [0xc9472f, 0x2f7c9c, 0xd9b44a, 0x4d9a5f, 0xded6c2, 0x8a3b6a, 0xe07a2a] as const;

/** Shelves of whatever a shop sells, along the wall at \`z\`. */
function shelves(m: Mesh, x0: number, x1: number, z: number, random: () => number, rows = 4) {
  for (let j = 0; j < rows; j++) {
    const y = curb + 0.16 + j * 0.42;
    m.material = plating;
    m.box((x0 + x1) / 2, y, z, x1 - x0, 0.022, 0.26, 0x8f9699);
    for (let x = x0 + 0.08; x < x1 - 0.06; x += 0.07 + 0.07 * random()) {
      const h = 0.1 + 0.2 * random(), color = goods[Math.floor(random() * goods.length)]!;
      if (random() < 0.24) bottle(m, [x, y + 0.022, z + 0.03], h + 0.06, 0.032, 0x274a33, color);
      else {
        m.material = random() < 0.5 ? cloth : paint;
        m.box(x, y + 0.022, z + 0.02, 0.05 + 0.05 * random(), h, 0.14, color);
      }
    }
  }
}

/** One shop, three meters wide to the unit and a half: a room you can see into, or its shutter. */
function shop(m: Mesh, fine: Mesh, x0: number, kind: number, random: () => number, seed: number) {
  const wide = bay * 2, x1 = x0 + wide, middle = x0 + bay, back = line - deep;
  const hue = ([0xfff0d6, 0xbfeaff, 0xffc890, 0xff9fd0] as const)[kind % 4]!, wall = ([0xcfc9ba, 0xb4c4c8, 0x9a7a58, 0x5a3a62] as const)[kind % 4]!;
  m.material = paving;
  m.box(middle, curb - 0.05, (back + line) / 2, wide, 0.055, deep, 0x8a8780);
  m.material = concrete;
  m.box(middle, 2.44, (back + line) / 2, wide, 0.05, deep, 0x6f6d68);
  if (kind === 4) {
    // Shut for the night, and written on.
    for (let j = 0; j < 24; j++) {
      m.material = steel;
      m.box(middle, curb + j * 0.098, line - 0.2 - 0.014 * (j % 2), wide - 0.36, 0.092, 0.03, 0x66706c);
    }
    m.material = cloth;
    const colors = [0xc23a5a, 0x3aa6ad, 0xd8a83a] as const;
    for (let k = 0; k < 3; k++) {
      const u = x0 + 0.55 + k * 0.62, points = Array.from({ length: 9 }, (_, i): XYZ => [u + 0.2 * Math.sin(i * 1.7 + seed + k), curb + 0.5 + i * 0.13, line - 0.165]);
      stroke(m, points, 0.034, colors[k]!, 5);
      stroke(m, points.map(([x, y, z]): XYZ => [x + 0.05, y - 0.03, z + 0.004]), 0.016, 0x101214, 5);
    }
    posters(fine, (u, v, out) => [x1 - 0.62 + u, 0.5 + v, line - 0.175 + out], seed, 4, 0.2, 0.5);
  } else {
    m.material = kind === 2 ? brick : plating;
    m.box(middle, curb, back, wide, 2.34, 0.05, wall);
    for (const x of [x0 + 0.03, x1 - 0.03]) m.box(x, curb, (back + line) / 2, 0.05, 2.34, deep, wall);
    m.material = lamp;
    for (const z of [line - 0.42, line - 1.05]) m.box(middle, 2.385, z, wide - 0.7, 0.035, 0.09, hue);
    if (kind === 3) {
      // Machines to play, back to back, each with a screen and a lit edge.
      for (let i = 0; i < 4; i++) {
        const x = x0 + 0.45 + i * 0.7, glow = [0x35e0ff, 0xff3d7a, 0x9a5cff, 0xffb23a][i]!;
        m.material = steel;
        slab(m, x, curb, back + 0.42, 0.5, 1.18, 0.46, 0.03, 0x22262b);
        m.material = lamp;
        m.intensity = 0.7;
        m.face(glow, [x - 0.19, curb + 0.62, back + 0.66], [x + 0.19, curb + 0.62, back + 0.66], [x + 0.19, curb + 0.96, back + 0.655], [x - 0.19, curb + 0.96, back + 0.655]);
        m.box(x, curb + 1.03, back + 0.64, 0.46, 0.1, 0.04, glow);
        m.intensity = 1;
        m.material = plating;
        m.box(x, curb + 0.48, back + 0.72, 0.46, 0.05, 0.18, 0x565d61);
        for (const u of [-0.1, 0, 0.1]) {
          m.material = lamp;
          m.oval(x + u, curb + 0.54, back + 0.74, 0.018, 0.012, 0.018, glow, 8, 4);
        }
      }
    } else {
      shelves(fine, x0 + 0.1, x1 - 0.1, back + 0.16, random);
      shelves(fine, x0 + 0.25, x0 + 1.55, line - 0.82, random, 2);
      // A till by the door, and a rack or a crate of something cheap in front.
      m.material = cloth;
      slab(m, x1 - 0.5, curb, line - 0.72, 0.6, 0.56, 0.36, 0.02, 0x6a4a34);
      m.material = rubber;
      m.box(x1 - 0.5, curb + 0.56, line - 0.74, 0.2, 0.14, 0.14, 0x1c1f22);
      m.material = lamp;
      m.intensity = 0.5;
      m.box(x1 - 0.5, curb + 0.6, line - 0.665, 0.15, 0.08, 0.004, 0x9fe8ff);
      m.intensity = 1;
      for (let i = 0; i < 3; i++) {
        const x = x0 + 0.5 + i * 0.44;
        fine.material = cloth;
        fine.box(x, curb, line + 0.16, 0.4, 0.26, 0.26, 0x7a5c3a);
        for (let k = 0; k < 12; k++) fine.oval(x - 0.14 + (k % 4) * 0.094, curb + 0.29, line + 0.08 + Math.floor(k / 4) * 0.08, 0.042, 0.038, 0.042, [0xd9622a, 0x7aa63a, 0xc9a23a][i]!, 7, 4);
      }
    }
    // The frame of the shopfront and its door.
    m.material = plating;
    for (const x of [x0 + 0.2, x0 + 1.72, x0 + 2.3, x1 - 0.2]) m.box(x, curb, line - 0.16, 0.055, 2.3, 0.07, 0x3a4043);
    for (const y of [curb, 1.96]) m.box(middle, y, line - 0.16, wide - 0.4, 0.06, 0.07, 0x3a4043);
    rod(m, [x0 + 2.22, 0.92, line - 0.1], [x0 + 2.22, 1.22, line - 0.1], 0.012, zinc, 0.012, 6);
  }
  // Its name over the door, lit from inside, and what keeps the rain off.
  const board = ([0x1f6a4a, 0x24506a, 0x7a2a22, 0x3a2456, 0x3c4144] as const)[kind]!;
  m.material = lamp;
  m.intensity = kind === 4 ? 0.05 : 0.2;
  m.box(middle, 2.52, line + 0.1, wide - 0.34, 0.56, 0.16, board);
  m.intensity = 1;
  m.material = plating;
  for (const y of [2.5, 3.07]) m.box(middle, y, line + 0.1, wide - 0.28, 0.035, 0.2, iron);
  const word = ["ラメン", "カメラ", "バール", "ケラケラ", "テラ"][kind]!, size = 0.34;
  if (kind !== 4) for (const [i, c] of [...word].entries()) tubes(m, c, kind === 3 ? pink : 0xfff2dc, 0.017, (u, v, lift) => [middle - (word.length * size * 1.25) / 2 + i * size * 1.25 + u * size, 2.63 + v * size, line + 0.14 + lift]);
  if (kind === 0 || kind === 2) {
    m.material = cloth;
    awning(m, kind ? 0x7a241e : 0x1f5a44, x0 + 0.16, x1 - 0.16, 2.1, 0.34, 0.62, line + 0.12);
  }
}

/** A row of shops under flats, standing on the avenue beside the block: dressed in front, and at the end that faces it. */
export function terrace(m: Mesh, fine: Mesh, { x, bays, floors, finish, color, seed, signs }: Terrace) {
  const random = dice(seed), x1 = x + bays * bay, top = podium + floors * storey, z0 = line - 9, middle = (x + x1) / 2, wide = x1 - x;
  m.place(0, 0);
  fine.place(0, 0);
  m.material = concrete;
  m.box(middle, curb, (z0 + line - deep) / 2, wide - 0.1, podium, 9 - deep, 0x3a3c3c);
  m.box(middle, podium, (z0 + line) / 2 - 0.12, wide - 0.3, top - podium, 8.7, 0x3a3c3c);
  for (let i = 0; i < bays / 2; i++) shop(m, fine, x + i * bay * 2, (i * 3 + seed) % 5, random, seed + i);
  // Piers between the shops and the beam they carry.
  m.material = finish;
  for (let i = 0; i <= bays / 2; i++) m.box(Math.min(x1 - 0.17, Math.max(x + 0.17, x + i * bay * 2)), 0, line - 0.1, 0.34, podium, 0.36, color);
  m.box(middle, 3.08, line - 0.16, wide, 0.14, 0.3, color);
  m.material = concrete;
  m.box(middle, podium - 0.06, line + 0.02, wide + 0.1, 0.1, 0.5, 0xa7aaa4);
  m.place(x, line);
  elevation(m, fine, { bays, from: podium, floors, finish, color, seed: seed + 7, balconies: seed % 2 === 0, units: 0.42, lit: 0.46 });
  for (const [px, angle] of [[x1, Math.PI / 2], [x, -Math.PI / 2]] as const) {
    m.place(px, angle > 0 ? line : z0, angle);
    elevation(m, fine, { bays: 6, from: podium, floors, finish, color, seed: seed + (angle > 0 ? 31 : 57), units: 0.5, lit: 0.4 });
    m.material = finish;
    m.box(4.5, 0, -0.14, 9, podium, 0.28, color);
  }
  m.place(0, 0);
  fine.place(0, 0);
  // Parapet, tanks, chillers and pipes.
  m.material = concrete;
  for (const z of [line, z0]) m.box(middle, top - 0.1, z, wide + 0.16, 0.48, 0.18, 0x77797a);
  for (const end of [x, x1]) m.box(end, top - 0.1, (z0 + line) / 2, 0.18, 0.48, 9, 0x77797a);
  m.box(middle, top - 0.04, (z0 + line) / 2, wide, 0.06, 9, 0x5a5d5e);
  for (let i = 0; i < 4; i++) {
    const at = x + 1.6 + i * (wide / 4.2), z = line - 2.2 - 3.4 * random();
    if (i % 2) {
      m.material = steel;
      turned(m, [at, top + 0.3, z], [[0, 0.02], [0, 0.62], [1.2, 0.62], [1.45, 0.3], [1.5, 0.02]], 0x8d8577, 18);
      m.material = plating;
      for (let k = 0; k < 4; k++) rod(m, [at + 0.42 * Math.sin(k * 1.571), top, z + 0.42 * Math.cos(k * 1.571)], [at + 0.42 * Math.sin(k * 1.571), top + 0.34, z + 0.42 * Math.cos(k * 1.571)], 0.04, iron, 0.04, 5);
    } else {
      m.material = steel;
      slab(m, at, top, z, 1.3, 0.8, 1, 0.04, 0x9a9c97);
      m.material = rubber;
      for (let k = 0; k < 8; k++) m.box(at, top + 0.14 + k * 0.07, z + 0.505, 1.1, 0.024, 0.02, 0x23272a);
    }
  }
  m.material = plating;
  for (let i = 0; i < 3; i++) {
    const at = x + 3 + i * 3 + 0.12;
    if (at > x1 - 0.4) continue;
    rod(m, [at, podium, line + 0.16], [at, top + 0.3, line + 0.16], 0.055, i % 2 ? 0x6c4334 : 0x777d80, 0.055, 9);
    for (let y = podium + 0.7; y < top; y += 1.6) rod(m, [at, y, line + 0.16], [at, y + 0.06, line + 0.16], 0.08, 0x54595b, 0.08, 9);
  }
  for (let i = 0; i < 5; i++) condenser(fine, x + 0.9 + i * (wide / 5.2), podium + 0.05, line + 0.16, 0.5);
  // Signs that hang out over the pavement, read from either side.
  for (const [at, glyphs, hue] of signs) {
    const low = 4.1, size = 0.74, tall = glyphs.length * 0.92 + 0.2, z = line + 0.72;
    m.material = steel;
    m.box(at, low, z, 0.2, tall, 0.94, 0x1c2226);
    m.material = plating;
    for (const y of [low, low + tall - 0.05]) m.box(at, y, z, 0.25, 0.05, 1, iron);
    for (const y of [low + 0.3, low + tall - 0.35]) rod(m, [at, y, line], [at, y, z - 0.45], 0.035, iron, 0.035, 6);
    for (const s of [-1, 1]) {
      for (const [i, c] of [...glyphs].reverse().entries()) tubes(m, c, hue, 0.025, (u, v, lift) => [at + s * (0.1 + lift), low + 0.15 + i * 0.92 + v * size, z - s * (u - 0.5) * size]);
      m.material = neon;
      for (const q of [-0.43, 0.43]) rod(m, [at + s * 0.12, low + 0.08, z + q], [at + s * 0.12, low + tall - 0.08, z + q], 0.012, red, 0.012, 7);
    }
  }
  m.material = rubber;
  for (let i = 0; i < 3; i++) stroke(m, Array.from({ length: 9 }, (_, k): XYZ => [x + wide * ((i + k / 8) / 3), 3.5 + 0.5 * i - 0.22 * Math.sin((Math.PI * k) / 8), line + 0.2]), 0.014, soot, 4);
}
