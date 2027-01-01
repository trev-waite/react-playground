import { aerodyne, circuit, parked } from "./aerodyne";
import { avenue, crossings, curb } from "./avenue";
import { metropolisLight } from "./bakes/metropolisLight";
import { nightshiftLight } from "./bakes/nightshiftLight";
import { dice, disc, rod, slab, stroke, strip, turn, turned } from "./craft";
import { Cable, drips, rain, rigging, Rooftops, steam } from "./downpour";
import { amber, cyan, grow, iron, pink, red, round, shaft, soot, vault, violet, zinc } from "./highrise";
import { Mesh, type XYZ } from "./mesh";
import { beds, metropolis, posts, pylons, SHORE, streetlamps } from "./metropolis";
import { pedestrians, strides } from "./pedestrians";
import { arrow, bottle, bulkhead, cabinet, caddy, carton, cook, litter, posters, pot, ramen, sack, sitter } from "./props";
import { citylight } from "./citylight";
import { coupe, glazing } from "./coupe";
import { beams, flyline } from "./flyline";
import { materials } from "./materials";
import { CLOSE, type AnimationView, type Diorama, type Sight } from "./scene";
import { chimneys, hologram, jellyfish, orchard, petals, type Shaft, shafts, tickers, traffic } from "./skyway";

const { concrete, brick, street, pane, neon, steel, plating, paving, cloth, paper, screen, lamp, rubber } = materials;

const green = 0x35ff8a, pale = 0xa7aaa4, grey = 0x85888a;
const bay = 1.5, storey = 1.6, podium = 3.2;

type Stroke = readonly (readonly [number, number])[];
/** Katakana as single strokes in a unit square, the way a glass bender lays out a sign. */
const kana: Record<string, readonly Stroke[]> = {
  ラ: [[[0.2, 0.92], [0.8, 0.92]], [[0.12, 0.66], [0.88, 0.66], [0.82, 0.42], [0.66, 0.2], [0.38, 0.02]]],
  "ー": [[[0.1, 0.5], [0.9, 0.5]]],
  メ: [[[0.78, 0.95], [0.6, 0.55], [0.38, 0.25], [0.1, 0.03]], [[0.28, 0.66], [0.55, 0.42], [0.82, 0.15]]],
  ン: [[[0.14, 0.86], [0.4, 0.68]], [[0.14, 0.1], [0.42, 0.2], [0.7, 0.45], [0.9, 0.82]]],
  ホ: [[[0.1, 0.72], [0.9, 0.72]], [[0.5, 0.97], [0.5, 0.06], [0.36, 0.14]], [[0.28, 0.5], [0.2, 0.32], [0.08, 0.18]], [[0.72, 0.5], [0.8, 0.32], [0.92, 0.18]]],
  テ: [[[0.22, 0.92], [0.78, 0.92]], [[0.08, 0.64], [0.92, 0.64]], [[0.54, 0.64], [0.5, 0.35], [0.28, 0.04]]],
  ル: [[[0.3, 0.88], [0.29, 0.5], [0.2, 0.22], [0.06, 0.04]], [[0.58, 0.94], [0.58, 0.08], [0.78, 0.2], [0.95, 0.42]]],
  カ: [[[0.1, 0.7], [0.86, 0.7], [0.82, 0.25], [0.7, 0.05], [0.56, 0.14]], [[0.46, 0.96], [0.42, 0.55], [0.3, 0.25], [0.08, 0.04]]],
  オ: [[[0.08, 0.7], [0.92, 0.7]], [[0.62, 0.97], [0.62, 0.05], [0.46, 0.12]], [[0.6, 0.68], [0.4, 0.4], [0.08, 0.14]]],
  ケ: [[[0.3, 0.96], [0.22, 0.74], [0.06, 0.5]], [[0.24, 0.72], [0.94, 0.72]], [[0.62, 0.72], [0.56, 0.35], [0.36, 0.04]]],
  バ: [[[0.34, 0.7], [0.26, 0.35], [0.06, 0.08]], [[0.62, 0.72], [0.78, 0.4], [0.94, 0.08]], [[0.76, 0.98], [0.82, 0.86]], [[0.9, 0.98], [0.96, 0.86]]],
};
/** Bends one character into tube on the plane `at` maps to, with stand-offs holding it clear of the board. */
function tubes(m: Mesh, glyph: string, color: number, r: number, at: (u: number, v: number, lift: number) => XYZ) {
  for (const line of kana[glyph]!) {
    m.material = neon;
    for (let i = 1; i < line.length; i++) rod(m, at(...line[i - 1]!, 0.07), at(...line[i]!, 0.07), r, color, r, 10);
    m.material = rubber;
    for (const end of [line[0]!, line[line.length - 1]!]) rod(m, at(...end, 0), at(...end, 0.075), r * 1.25, soot, r * 1.25, 5);
  }
}

function pipe(m: Mesh, points: XYZ[], r: number, color: number, finish: number = plating) {
  m.material = finish;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    rod(m, a, b, r, color, r, 10);
    if (i > 1) m.oval(...a, r * 1.18, r * 1.18, r * 1.18, color, 10, 5);
    // A flanged joint every couple of metres.
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), count = Math.floor(length / 1.3);
    for (let j = 1; j <= count; j++) {
      const t = j / (count + 1), w = 0.022 / length;
      const on = (k: number): XYZ => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
      rod(m, on(t - w), on(t + w), r * 1.5, color, r * 1.5, 10);
    }
  }
}

/** A sheet bent in a quarter circle from the wall, where it is highest, to its lip. */
function awning(m: Mesh, color: number, x0: number, x1: number, y: number, rise: number, reach: number, z = 0) {
  const at = (x: number, k: number): XYZ => [x, y + rise * Math.cos((turn * k) / 20), z + reach * Math.sin((turn * k) / 20)];
  for (let k = 0; k < 5; k++) m.face(color, at(x0, k + 1), at(x1, k + 1), at(x1, k), at(x0, k));
}

/** A split air conditioner's outdoor half, hung on brackets with its back to the wall at z = 0. */
function condenser(m: Mesh, x: number, y: number, z = 0, w = 0.44) {
  const h = w * 0.72, d = w * 0.42;
  m.material = steel;
  m.box(x, y, z + 0.05 + d / 2, w, h, d, 0xb9bab2);
  const cx = x - w * 0.14, cy = y + h / 2, cz = z + 0.055 + d;
  m.material = rubber;
  const rim = (r: number, lift: number) => Array.from({ length: 12 }, (_, i): XYZ => [cx + r * h * Math.sin((turn * i) / 12), cy + r * h * Math.cos((turn * i) / 12), cz + lift]);
  disc(m, 0x0a0b0b, rim(0.41, 0), [cx, cy, cz]);
  for (const r of [0.14, 0.26, 0.38]) strip(m, 0x4a4e4e, rim(r + 0.03, 0.01), rim(r, 0.01));
  m.box(x + w * 0.36, y + h * 0.2, cz, w * 0.17, h * 0.5, 0.008, 0x3b3d3d);
  m.material = plating;
  for (const s of [-1, 1]) m.box(x + s * w * 0.36, y - 0.03, z + d / 2, 0.025, 0.03, d + 0.1, iron);
  m.material = rubber;
  stroke(m, [[x + w * 0.62, y + 0.05, z + 0.08], [x + w * 0.62, y - 0.34, z + 0.03]], 0.014, 0x9b988c, 3);
}

const shades = { dark: 0x0c1013, warm: 0xffb766, white: 0xffe6c2, cool: 0xa9d8f0, teal: 0x4fd6c6, rose: 0xff6f8d };

/** What a landlord or a tenant has done to a window since it was built. `kind` decides, and most are left alone. */
function glazed(m: Mesh, x: number, y: number, kind: number, color: number, tone: number) {
  const low = y + 0.54, high = y + 1.44, left = x + 0.14, right = x + 1.36, z = -0.1;
  const sheet = (x0: number, x1: number, y0: number, y1: number, lift = 0) => m.face(color, [x0, y0, z + lift], [x1, y0, z + lift], [x1, y1, z + lift], [x0, y1, z + lift]);
  if (kind < 0.13) {
    // Plated over, with two portholes cut through.
    m.material = plating;
    const r = 0.235, cy = (low + high) / 2, half = (right - left) / 4;
    for (const cx of [left + half, right - half]) {
      const rim = Array.from({ length: 24 }, (_, i): [number, number] => [Math.cos((turn * i) / 24), Math.sin((turn * i) / 24)]);
      const edge = ([c, s]: [number, number]): XYZ => {
        const k = Math.min(half / Math.max(1e-6, Math.abs(c)), (high - low) / 2 / Math.max(1e-6, Math.abs(s)));
        return [cx + c * k, cy + s * k, z];
      };
      for (let i = 0; i < 24; i++) {
        const p = rim[i]!, q = rim[(i + 1) % 24]!, at = ([c, s]: [number, number], k: number, lift: number): XYZ => [cx + c * k, cy + s * k, z + lift];
        m.face(0x5f686b, edge(p), edge(q), at(q, r, 0), at(p, r, 0));
        m.face(iron, at(p, r + 0.035, 0.002), at(q, r + 0.035, 0.002), at(q, r + 0.02, 0.035), at(p, r + 0.02, 0.035));
        m.face(iron, at(p, r + 0.02, 0.035), at(q, r + 0.02, 0.035), at(q, r - 0.01, 0), at(p, r - 0.01, 0));
      }
    }
  } else if (kind < 0.26) {
    // Louvred shutters, one of them slid aside.
    m.material = steel;
    const from = kind < 0.2 ? left : (left + right) / 2, wide = (right - left) / 2;
    for (let i = 0; i < 13; i++) m.box(from + wide / 2, low + 0.02 + i * 0.068, z + 0.03, wide, 0.05, 0.03, 0x4f6a63, 0);
    m.material = plating;
    for (const u of [from + 0.015, from + wide - 0.015]) m.box(u, low, z + 0.035, 0.035, high - low, 0.05, iron);
  } else if (kind < 0.38) {
    // Bricked down to three slots.
    m.material = concrete;
    const wide = (right - left) / 7;
    for (const i of [0, 2, 4, 6]) sheet(left + i * wide, left + (i + 1) * wide, low, high, 0.03);
    for (const i of [1, 3, 5]) for (const s of [0, 1]) m.face(color, [left + (i + s) * wide, low, -0.12], [left + (i + s) * wide, low, z + 0.03], [left + (i + s) * wide, high, z + 0.03], [left + (i + s) * wide, high, -0.12]);
  } else if (kind < 0.47) {
    // Pushed out over the street in a box of its own.
    const out = 0.3;
    m.material = pane;
    m.intensity = tone === shades.dark ? 1 : 0.9;
    m.face(tone, [left, low, out], [right, low, out], [right, high, out], [left, high, out]);
    m.intensity = 1;
    m.material = plating;
    for (const s of [left, right]) m.box(s, low - 0.05, out / 2 - 0.06, 0.05, high - low + 0.1, out + 0.16, iron);
    for (const h of [low - 0.06, high]) m.box((left + right) / 2, h, out / 2 - 0.06, right - left + 0.1, 0.07, out + 0.18, 0x5f686b);
  }
}

interface Face { bays: number; from: number; floors: number; finish: number; color: number; seed: number; balconies?: boolean; units?: number; lit?: number; skip?: (i: number, j: number) => boolean }
/** One side of a block, drawn looking at it: bays run along +x from the corner, and the wall plane is z = 0. */
function elevation(m: Mesh, { bays, from, floors, finish, color, seed, balconies = false, units = 0.3, lit = 0.5, skip }: Face) {
  const random = dice(seed);
  for (let i = 0; i <= bays; i++) {
    m.material = finish;
    m.box(Math.min(bays * bay - 0.12, Math.max(0.12, i * bay)), from, -0.05, 0.24, floors * storey, 0.3, color);
  }
  for (let j = 0; j < floors; j++) {
    const y = from + j * storey;
    m.material = finish;
    m.box((bays * bay) / 2, y - (j ? 0.16 : 0), -0.075, bays * bay - 0.02, j ? 0.66 : 0.5, 0.25, color);
    m.material = concrete;
    m.box((bays * bay) / 2, y + 0.5, 0.01, bays * bay, 0.045, 0.16, pale);
    for (let i = 0; i < bays; i++) {
      const x = i * bay, a = random(), b = random(), c = random(), d = random();
      if (skip?.(i, j)) {
        m.material = finish;
        m.box(x + bay / 2, y + 0.5, -0.1, bay - 0.2, storey - 0.6, 0.2, color);
        continue;
      }
      m.material = pane;
      m.intensity = a < lit ? 0.5 + 0.6 * b : 1;
      const tone = a < lit ? (c < 0.52 ? shades.warm : c < 0.72 ? shades.white : c < 0.87 ? shades.cool : c < 0.95 ? shades.teal : shades.rose) : shades.dark;
      m.face(tone, [x + 0.14, y + 0.54, -0.12], [x + 1.36, y + 0.54, -0.12], [x + 1.36, y + 1.44, -0.12], [x + 0.14, y + 1.44, -0.12]);
      m.intensity = 1;
      if (!(balconies && d < 0.55)) glazed(m, x, y, (a * 91.7 + b * 13.1) % 1, color, tone);
      if (balconies && d < 0.55) {
        // Each one bows out over the street.
        const rim = (k: number, h: number, back = 0): XYZ => [x + 0.05 + (1.4 * k) / 8, y + h, 0.27 + 0.27 * Math.sin((Math.PI * k) / 8) ** 0.6 - back];
        const solid = b < 0.72, tint = [0x3f5c63, 0x7a4a33, 0x6d7270][Math.floor(c * 3)]!;
        for (let k = 0; k < 8; k++) {
          const n = k + 1, inner = (q: number, h: number): XYZ => [rim(q, h)[0], y + h, 0];
          m.material = concrete;
          m.face(pale, rim(k, 0.06), rim(n, 0.06), rim(n, 0.13), rim(k, 0.13));
          m.face(pale, rim(k, 0.13), rim(n, 0.13), inner(n, 0.13), inner(k, 0.13));
          m.face(pale, inner(k, 0.06), inner(n, 0.06), rim(n, 0.06), rim(k, 0.06));
          m.material = b < 0.5 ? steel : concrete;
          if (solid) {
            m.face(tint, rim(k, 0.13, 0.01), rim(n, 0.13, 0.01), rim(n, 0.55, 0.01), rim(k, 0.55, 0.01));
            m.face(tint, rim(n, 0.13, 0.04), rim(k, 0.13, 0.04), rim(k, 0.55, 0.04), rim(n, 0.55, 0.04));
          } else rod(m, rim(k, 0.13, 0.02), rim(k, 0.56, 0.02), 0.009, iron, 0.009, 4);
          m.material = plating;
          rod(m, rim(k, 0.57, 0.025), rim(n, 0.57, 0.025), 0.018, iron, 0.018, 4);
        }
        for (const k of [0, 8]) rod(m, rim(k, 0.57, 0.025), [rim(k, 0)[0], y + 0.57, 0], 0.018, iron, 0.018, 4);
        if (a > 0.4) {
          // Washing left out in the rain.
          m.material = cloth;
          for (let s = 0; s < 3; s++) {
            const u = x + 0.3 + s * 0.36, w = 0.11 + 0.05 * b;
            m.face([0x8d8f92, 0x34506b, 0x8f3b34, 0xb6a47e][Math.floor((c * 7 + s) % 4)]!, [u - w, y + 0.78, 0.36], [u + w, y + 0.8, 0.37], [u + w * 0.9, y + 1.17, 0.36], [u - w * 0.9, y + 1.17, 0.36]);
          }
          m.material = rubber;
          rod(m, [x + 0.05, y + 1.18, 0.36], [x + 1.45, y + 1.17, 0.36], 0.007, zinc, 0.007, 4);
        }
      } else if (d > 1 - units) condenser(m, x + 0.42 + 0.6 * b, y + 0.1, 0.06, 0.42);
      if (c > 0.82) {
        m.material = steel;
        awning(m, 0x48646a, x + 0.08, x + 1.42, y + 1.3, 0.28, 0.44);
      }
    }
  }
}

function parapet(m: Mesh, x: number, y: number, z: number, w: number, d: number, color: number) {
  m.material = concrete;
  m.box(x, y - 0.12, z, w + 0.1, 0.16, d + 0.1, color);
  for (const s of [-1, 1]) {
    m.box(x, y + 0.04, z + s * (d / 2 - 0.04), w + 0.1, 0.34, 0.16, color);
    m.box(x + s * (w / 2 - 0.04), y + 0.04, z, 0.16, 0.34, d - 0.08, color);
  }
  m.material = plating;
  for (const s of [-1, 1]) {
    m.box(x, y + 0.38, z + s * (d / 2 - 0.04), w + 0.14, 0.03, 0.2, zinc);
    m.box(x + s * (w / 2 - 0.04), y + 0.38, z, 0.2, 0.03, d + 0.14, zinc);
  }
}

function fan(m: Mesh, x: number, y: number, z: number, r: number) {
  m.material = plating;
  turned(m, [x, y, z], [[0, r * 1.05], [0.34 * r, r * 1.05], [0.5 * r, r * 1.12], [0.56 * r, r * 1.05], [0.5 * r, r * 0.95], [0.2 * r, r * 0.92]], zinc, 20);
  m.material = rubber;
  for (let i = 0; i < 7; i++) {
    const a = (turn * i) / 7, b = a + 0.55;
    m.face(0x2c2f31, [x, y + 0.34 * r, z], [x + r * 0.9 * Math.sin(a), y + 0.28 * r, z + r * 0.9 * Math.cos(a)], [x + r * 0.9 * Math.sin(b), y + 0.42 * r, z + r * 0.9 * Math.cos(b)]);
  }
  rod(m, [x - r, y + 0.56 * r, z], [x + r, y + 0.56 * r, z], 0.012, iron, 0.012, 4);
  rod(m, [x, y + 0.56 * r, z - r], [x, y + 0.56 * r, z + r], 0.012, iron, 0.012, 4);
}

const top = podium + 6 * storey;
/** The housing block: a shopping podium, six floors of flats and a roof full of plant. */
function megablock(m: Mesh) {
  const x0 = -11, x1 = -0.5, z0 = -9.6, z1 = -0.6;
  m.place(0, 0);
  m.material = concrete;
  m.box((x0 + x1) / 2, curb, (z0 + z1) / 2, x1 - x0 - 0.5, top - curb, z1 - z0 - 0.5, 0x3a3c3c);
  const wall = { from: podium, floors: 6, finish: concrete, color: grey };
  m.place(x0, z1);
  elevation(m, { ...wall, bays: 7, seed: 19, balconies: true, lit: 0.56, skip: (i, j) => i >= 1 && i <= 3 && j >= 2 && j <= 4 });
  m.place(x1, z1, Math.PI / 2);
  elevation(m, { ...wall, bays: 6, seed: 417, units: 0.55, lit: 0.5 });
  m.place(x1, z0, Math.PI);
  elevation(m, { ...wall, bays: 7, seed: 83, units: 0.5, lit: 0.4 });
  m.place(x0, z0, -Math.PI / 2);
  elevation(m, { ...wall, bays: 6, seed: 210, units: 0.4, lit: 0.5 });
  // Podium sides without shops.
  for (const [x, z, angle, bays] of [[x1, z1, Math.PI / 2, 6], [x1, z0, Math.PI, 7], [x0, z0, -Math.PI / 2, 6]] as const) {
    m.place(x, z, angle);
    m.material = concrete;
    for (let i = 0; i < bays; i++) {
      m.box((i + 0.5) * bay, 0, -0.13, bay - 0.012, podium - 0.2, 0.28, i % 3 === 1 ? 0x6e7070 : 0x787a79);
      if (i % 2) continue;
      m.material = steel;
      m.box((i + 0.5) * bay, curb, 0.01, 0.5, 1.1, 0.05, [0x39535a, 0x5b3a2e, 0x4b4f50][(i / 2) % 3]!);
      m.material = lamp;
      m.box((i + 0.5) * bay, 1.42, 0.05, 0.26, 0.05, 0.07, i % 4 ? 0xffb46a : 0x9fe6ff);
      m.material = concrete;
    }
    m.box((bays * bay) / 2, podium - 0.16, 0, bays * bay + 0.1, 0.2, 0.36, pale);
  }
  m.place(0, 0);
  parapet(m, (x0 + x1) / 2, top, (z0 + z1) / 2, x1 - x0, z1 - z0, 0x77797a);
  m.material = concrete;
  m.box((x0 + x1) / 2, top - 0.02, (z0 + z1) / 2, x1 - x0 - 0.3, 0.05, z1 - z0 - 0.3, 0x5e6161);

  // Lift house, tanks, chillers and aerials.
  m.material = concrete;
  m.box(-8.4, top, -7.3, 3.1, 1.5, 2.6, grey);
  vault(m, -10.05, -6.75, -8.7, -5.9, top + 1.5, 0.7, pale, 12);
  m.material = steel;
  m.box(-7.5, top, -5.97, 0.5, 1.1, 0.05, 0x59382c);
  m.material = lamp;
  m.box(-7.5, top + 1.28, -5.93, 0.2, 0.05, 0.08, 0xffb46a);
  for (const [x, z, r, h] of [[-3.6, -7.5, 0.85, 1.7], [-1.9, -7.9, 0.62, 1.35]] as const) {
    m.material = plating;
    for (let i = 0; i < 4; i++) rod(m, [x + r * 0.7 * Math.sin(i * 1.571 + 0.785), top, z + r * 0.7 * Math.cos(i * 1.571 + 0.785)], [x + r * 0.7 * Math.sin(i * 1.571 + 0.785), top + 0.42, z + r * 0.7 * Math.cos(i * 1.571 + 0.785)], 0.05, iron, 0.05, 6);
    m.material = steel;
    turned(m, [x, top + 0.4, z], [[0, 0], [0, r], [h * 0.5, r], [h * 0.5, r * 1.03], [h * 0.54, r * 1.03], [h * 0.54, r], [h, r], [h * 1.14, r * 0.5], [h * 1.18, 0.02]], 0x8d8577, 26);
  }
  for (const [x, z] of [[-5.5, -4.3], [-3.9, -4.3]] as const) {
    m.material = steel;
    slab(m, x, top + 0.12, z, 1.4, 0.72, 1.2, 0.04, 0x9a9c97);
    m.material = rubber;
    for (let i = 0; i < 9; i++) m.box(x, top + 0.24 + i * 0.055, z + 0.6, 1.2, 0.018, 0.03, 0x232627);
    fan(m, x - 0.34, top + 0.84, z, 0.27);
    fan(m, x + 0.34, top + 0.84, z, 0.27);
  }
  pipe(m, [[-5.5, top + 0.3, -4.9], [-5.5, top + 0.3, -5.6], [-3, top + 0.3, -5.6], [-3, top + 0.3, -2.2], [-0.25, top + 0.3, -2.2]], 0.085, 0x747a7c);
  pipe(m, [[-9.9, top + 0.22, -5.9], [-9.9, top + 0.22, -1.6], [-6, top + 0.22, -1.6], [-6, top + 0.22, -3.7]], 0.065, 0x6c4334, steel);
  m.material = plating;
  for (const [x, z, h] of [[-9.4, -7.9, 2.1], [-7.6, -7.9, 1.5], [-1.2, -1.4, 1.5]] as const) {
    const y = x < -5 ? top + 1.6 : top;
    rod(m, [x, y, z], [x, y + h, z], 0.035, iron, 0.02, 8);
    for (let i = 0; i < 5; i++) rod(m, [x - 0.34 + i * 0.03, y + h * 0.62 + i * 0.13, z], [x + 0.34 - i * 0.03, y + h * 0.62 + i * 0.13, z], 0.01, zinc, 0.01, 4);
  }
  for (const [x, z, s] of [[-10.1, -2.6, 0.42], [-8.9, -3.4, 0.3]] as const) {
    // Dishes look up to the south.
    const at = (r: number, a: number, deep: number): XYZ => {
      const u = r * Math.cos(a), v = r * Math.sin(a);
      return [x + u * 0.94 + deep * 0.28, top + 0.62 + v * 0.8 + deep * 0.6, z + deep * 0.72 - v * 0.6];
    };
    m.material = plating;
    for (const [r, d, R, D] of [[0, -0.1, 0.55, -0.06], [0.55, -0.06, 1, 0.04]] as const)
      for (let i = 0; i < 18; i++) {
        const a = (turn * i) / 18, b = (turn * (i + 1)) / 18;
        m.face(0xa9aba6, at(r * s, a, d), at(R * s, a, D), at(R * s, b, D), at(r * s, b, d));
      }
    rod(m, [x, top, z], [x, top + 0.58, z], 0.035, iron, 0.035, 6);
    rod(m, at(0, 0, -0.08), at(0, 0, 0.3), 0.012, iron, 0.022, 5);
  }
  m.material = lamp;
  m.oval(-9.4, top + 3.74, -7.9, 0.06, 0.07, 0.06, red, 10, 6);

  billboard(m);
  hotelSign(m);
  arcade(m);
  fireEscape(m);

  // Risers up the alley wall and the corner.
  for (const [z, r, c] of [[-1.05, 0.1, 0x777d80], [-1.35, 0.06, 0x6c4334], [-8.9, 0.13, 0x70767a], [-5.1, 0.07, 0x59605f]] as const)
    pipe(m, [[-0.24, curb, z], [-0.24, top + 0.3, z], [-0.8, top + 0.3, z]], r, c, c === 0x6c4334 ? steel : plating);
  for (const [x, r] of [[-10.72, 0.085], [-10.48, 0.05]] as const) pipe(m, [[x, podium, -0.38], [x, top + 0.12, -0.38]], r, 0x6f7577);
}

function billboard(m: Mesh) {
  const x = -7.25, y = 6.9, w = 4.3, h = 4.3;
  m.material = plating;
  m.box(x, y - 0.14, -0.3, w + 0.36, h + 0.28, 0.5, soot);
  for (const s of [-1, 1]) {
    m.box(x + s * (w / 2 + 0.12), y - 0.14, 0, 0.14, h + 0.28, 0.28, 0x34383a);
    for (const v of [0.4, 2.1, 3.8]) rod(m, [x + s * (w / 2 + 0.1), y + v, -0.1], [x + s * (w / 2 + 0.34), y + v - 0.2, -0.58], 0.03, iron, 0.03, 6);
  }
  for (const v of [-0.15, h + 0.02]) m.box(x, y + v, 0, w + 0.38, 0.13, 0.28, 0x34383a);
  m.material = screen;
  m.face(0x3aa6ad, [x - w / 2, y, 0], [x + w / 2, y, 0], [x + w / 2, y + h, 0], [x - w / 2, y + h, 0]);
  // A catwalk for whoever changes the modules.
  m.material = plating;
  m.box(x, y - 0.32, 0.2, w + 0.3, 0.035, 0.5, iron);
  for (let i = 0; i <= 8; i++) rod(m, [x - w / 2 + (i * w) / 8, y - 0.3, 0.43], [x - w / 2 + (i * w) / 8, y + 0.12, 0.43], 0.012, iron, 0.012, 4);
  rod(m, [x - w / 2, y + 0.12, 0.43], [x + w / 2, y + 0.12, 0.43], 0.016, iron, 0.016, 5);
}

const hotel = { x: -1.55, z: 0.34, low: 4.1, size: 1.02 };
function hotelSign(m: Mesh) {
  const { x, z, low, size } = hotel, letters = ["ル", "テ", "ホ"], h = letters.length * 1.24 + 0.3;
  m.material = steel;
  m.box(x, low, z, 0.24, h, 1.26, 0x1f3038);
  m.material = plating;
  for (const v of [0.02, h - 0.06]) m.box(x, low + v, z, 0.3, 0.06, 1.34, iron);
  for (const v of [0.5, h - 0.5]) rod(m, [x, low + v, -0.5], [x, low + v, z - 0.5], 0.045, iron, 0.045, 8);
  for (const s of [-1, 1]) {
    for (const [i, glyph] of letters.entries())
      tubes(m, glyph, pink, 0.034, (u, v, lift) => [x + s * (0.12 + lift), low + 0.2 + i * 1.24 + v * size, z - s * (u - 0.5) * size]);
    m.material = neon;
    for (const q of [-0.58, 0.58]) rod(m, [x + s * 0.15, low + 0.12, z + q], [x + s * 0.15, low + h - 0.12, z + q], 0.018, cyan, 0.018, 10);
  }
}

/** Shops under the block: shutters, a convenience store, the hotel's door and a bar. */
function arcade(m: Mesh) {
  const random = dice(61);
  m.material = concrete;
  for (let i = 0; i <= 7; i++) m.box(Math.min(-0.68, Math.max(-10.82, -11 + i * bay)), curb, -0.72, 0.36, podium - 0.3, 0.3, 0x8b8d8c);
  m.box(-5.75, 2.42, -0.72, 10.5, 0.6, 0.26, 0x77797a);
  m.box(-5.75, podium - 0.18, -0.35, 10.6, 0.16, 1, pale);
  m.material = plating;
  m.box(-5.75, podium - 0.06, -0.3, 10.66, 0.06, 1.02, zinc);
  for (let i = 0; i < 2; i++) {
    const x = -10.25 + i * bay;
    for (let j = 0; j < 22; j++) {
      m.material = steel;
      m.box(x, curb + j * 0.104, -0.8 - 0.012 * (j % 2), 1.18, 0.098, 0.03, i ? 0x60706c : 0x7b6a52);
    }
    m.material = plating;
    m.box(x, 2.3, -0.68, 1.22, 0.16, 0.2, iron);
  }
  m.material = pane;
  m.intensity = 1.06;
  m.face(0xe9fff2, [-7.9, curb + 0.12, -0.84], [-3.7, curb + 0.12, -0.84], [-3.7, 2.4, -0.84], [-7.9, 2.4, -0.84]);
  m.intensity = 0.7;
  m.face(0xff8a55, [-2.2, curb + 0.9, -0.84], [-0.75, curb + 0.9, -0.84], [-0.75, 2.4, -0.84], [-2.2, 2.4, -0.84]);
  m.intensity = 1;
  m.material = plating;
  for (const x of [-7.84, -7.02, -6.2, -5.38, -4.56, -3.76]) m.box(x, curb, -0.8, 0.05, 2.3, 0.07, 0x9aa0a0);
  m.box(-5.8, curb, -0.8, 4.2, 0.12, 0.08, 0x9aa0a0);
  m.box(-5.8, 1.98, -0.8, 4.2, 0.05, 0.08, 0x9aa0a0);
  // Goods behind the glass.
  for (let i = 0; i < 42; i++) {
    m.material = cloth;
    const x = -7.7 + (i % 14) * 0.29, y = curb + 0.14 + Math.floor(i / 14) * 0.27;
    m.box(x, y, -0.95, 0.2, 0.14 + 0.08 * random(), 0.1, [0xc9472f, 0x2f7c9c, 0xd9b44a, 0x4d9a5f, 0xded6c2][Math.floor(random() * 5)]!);
  }
  // The store's light box: a plain band of three colors.
  m.material = lamp;
  m.intensity = 0.52;
  m.box(-5.8, 2.44, -0.52, 4.3, 0.2, 0.16, 0x27c48a);
  m.box(-5.8, 2.64, -0.52, 4.3, 0.16, 0.16, 0xf4fff6);
  m.box(-5.8, 2.8, -0.52, 4.3, 0.12, 0.16, 0xff7a2a);
  m.intensity = 1;
  // Hotel door, recessed and lit from above.
  m.material = brick;
  m.box(-2.95, curb, -1.1, 1.1, 2.3, 0.06, 0x54302a);
  m.material = steel;
  m.box(-2.95, curb, -1.05, 0.72, 1.25, 0.05, 0x3a1b22);
  m.material = lamp;
  m.box(-2.95, 2.3, -0.86, 0.6, 0.04, 0.1, 0xff5b86);
  m.material = steel;
  m.box(-1.48, curb, -0.82, 1.46, 0.92, 0.07, 0x342723);
  // A short awning over the bar.
  m.material = cloth;
  awning(m, 0x5c1c22, -2.25, -0.62, 2.3, 0.32, 0.84, -0.56);
  m.face(0x4a161b, [-2.25, 2.14, 0.29], [-0.62, 2.14, 0.29], [-0.62, 2.3, 0.28], [-2.25, 2.3, 0.28]);
  for (const [i, glyph] of ["バ", "ー"].entries()) tubes(m, glyph, violet, 0.017, (u, v, lift) => [-1.86 + i * 0.46 + u * 0.38, 2.68 + v * 0.34, -0.55 + lift]);
  for (const x of [-9.95, -8.95]) vending(m, x, 0.02, x < -9 ? 0xa3242a : 0x1d5c86);
}

function vending(m: Mesh, x: number, z: number, color: number) {
  const random = dice(Math.round(x * 31) + 900);
  m.material = steel;
  slab(m, x, curb, z - 0.16, 0.58, 1.02, 0.42, 0.03, color);
  m.material = rubber;
  m.box(x, curb + 0.42, z + 0.045, 0.5, 0.52, 0.02, 0x101214);
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 7; i++) {
      m.material = plating;
      const u = x - 0.2 + i * 0.067, v = curb + 0.46 + j * 0.158;
      rod(m, [u, v, z + 0.075], [u, v + 0.1, z + 0.075], 0.022, [0xd23a2c, 0xe8c33a, 0x3b8f5a, 0x2c6fb3, 0xdddddd][Math.floor(random() * 5)]!, 0.02, 7);
      m.material = lamp;
      m.box(u, v - 0.036, z + 0.068, 0.045, 0.014, 0.03, i % 3 ? 0x86ff9c : 0xff5a3c);
    }
  m.material = lamp;
  m.intensity = 0.6;
  m.box(x, curb + 0.925, z + 0.06, 0.5, 0.045, 0.05, 0xe8f6ff);
  m.intensity = 1;
  m.material = rubber;
  m.box(x, curb + 0.13, z + 0.06, 0.34, 0.14, 0.02, 0x070808);
}

const landings = Array.from({ length: 6 }, (_, i) => podium + 0.28 + i * storey);
function fireEscape(m: Mesh) {
  const x0 = -0.42, x1 = 0.52, z0 = -6.9, z1 = -3.1;
  for (const [i, y] of landings.entries()) {
    m.material = plating;
    for (let j = 0; j <= 14; j++) m.box((x0 + x1) / 2, y, z0 + ((z1 - z0) * j) / 14, x1 - x0, 0.03, 0.05, iron);
    for (const x of [x0 + 0.04, x1]) m.box(x, y - 0.05, (z0 + z1) / 2, 0.035, 0.09, z1 - z0, iron);
    for (const v of [0.24, 0.48]) {
      rod(m, [x1, y + v, z0], [x1, y + v, z1], 0.013, iron, 0.013, 5);
      for (const z of [z0, z1]) rod(m, [x0, y + v, z], [x1, y + v, z], 0.013, iron, 0.013, 5);
    }
    for (let j = 0; j <= 5; j++) rod(m, [x1, y, z0 + ((z1 - z0) * j) / 5], [x1, y + 0.48, z0 + ((z1 - z0) * j) / 5], 0.014, iron, 0.014, 5);
    for (const z of [z0 + 0.3, z1 - 0.3]) rod(m, [x1 - 0.06, y, z], [x0, y - 0.62, z], 0.022, iron, 0.022, 5);
    if (!i) continue;
    // Flights run back and forth between landings.
    const down = landings[i - 1]!, flip = i % 2 ? 1 : -1, from = (z0 + z1) / 2 - flip * 1.35, to = from + flip * 2.5;
    for (let j = 0; j < 11; j++) m.box(0.28, down + ((y - down) * (j + 0.6)) / 11, from + ((to - from) * (j + 0.5)) / 11, 0.4, 0.022, 0.2, iron);
    for (const x of [0.07, 0.49]) {
      rod(m, [x, down, from], [x, y, to], 0.026, iron, 0.026, 5);
      rod(m, [x, down + 0.46, from], [x, y + 0.46, to], 0.012, iron, 0.012, 5);
    }
  }
  m.material = plating;
  for (const z of [-6.4, -6.12]) rod(m, [0.45, 1.5, z], [0.45, landings[0]!, z], 0.016, iron, 0.016, 5);
  for (let j = 0; j < 9; j++) rod(m, [0.45, 1.6 + j * 0.2, -6.4], [0.45, 1.6 + j * 0.2, -6.12], 0.011, iron, 0.011, 4);
}

/** A round bay on a street corner, glazed on every floor under a bell of copper. */
function turret(m: Mesh, x: number, z: number, from: number, floors: number, color: number) {
  const wall = round(x, z, 0.95, 16), top = from + floors * storey + 0.2;
  m.material = brick;
  shaft(m, color, [[from - 0.5, grow(wall, -0.6)], [from, wall], [top, wall]], true);
  m.material = concrete;
  for (let j = 0; j <= floors; j++) shaft(m, pale, [[from + j * storey + (j < floors ? 0.3 : 0.1), grow(wall, 0.07)], [from + j * storey + (j < floors ? 0.36 : 0.22), grow(wall, 0.07)]], true);
  const glass = grow(wall, 0.02);
  for (let j = 0; j < floors; j++)
    for (let i = 0; i < 10; i++) {
      const [a, b] = [glass[i]!, glass[i + 1]!], y = from + j * storey + 0.42;
      m.material = pane;
      m.intensity = j === 1 ? 1 : 0.8;
      m.face(j === 1 ? shades.dark : j ? shades.white : shades.warm, [a[0], y, a[1]], [b[0], y, b[1]], [b[0], y + 0.95, b[1]], [a[0], y + 0.95, a[1]]);
      m.intensity = 1;
      m.material = plating;
      rod(m, [a[0], y, a[1]], [a[0], y + 0.95, a[1]], 0.022, iron, 0.022, 4);
    }
  m.material = steel;
  turned(m, [x, top, z], [[0.02, 1.08], [0.14, 1.04], [0.3, 0.8], [0.5, 0.56], [0.8, 0.34], [1.2, 0.1], [1.5, 0.02]], 0x4f7a6c, 16);
}

const shop = { left: 3.9, right: 8.6, back: -3.1, counter: -1.15 };
const pots: readonly [number, number, number, number][] = [[5, 1.16, -2.05, 0.5], [6.6, 1.16, -2.05, 0.62]];
/** Three storeys of old brick with a noodle bar open to the street. */
function tenement(m: Mesh) {
  const x0 = 2.5, x1 = 10, z0 = -9.6, z1 = -0.6, high = 3, roof = podium + high * storey;
  const wall = 0x8e4a38;
  m.place(0, 0);
  m.material = concrete;
  m.box((x0 + x1) / 2, 2.6, (z0 + z1) / 2, x1 - x0 - 0.5, roof - 2.6, z1 - z0 - 0.5, 0x3a3432);
  m.box((x0 + x1) / 2, curb, (z0 + shop.back) / 2 - 0.1, x1 - x0 - 0.5, 2.6, shop.back - z0 - 0.3, 0x3a3432);
  const side = { from: podium, floors: high, finish: brick, color: wall };
  m.place(x0, z1);
  elevation(m, { ...side, bays: 5, seed: 33, units: 0.36, lit: 0.6 });
  m.place(x1, z1, Math.PI / 2);
  elevation(m, { ...side, bays: 6, seed: 71, units: 0.5, lit: 0.55, skip: i => i >= 1 && i <= 3 });
  m.place(x1, z0, Math.PI);
  elevation(m, { ...side, bays: 5, seed: 92, units: 0.5, lit: 0.45 });
  m.place(x0, z0, -Math.PI / 2);
  elevation(m, { ...side, bays: 6, seed: 12, units: 0.6, lit: 0.5 });
  m.place(0, 0);
  m.material = brick;
  m.box(x1 - 0.14, 0, (z0 + z1) / 2, 0.28, podium, z1 - z0, wall);
  m.box(x0 + 0.14, 0, (z0 + z1) / 2, 0.28, podium, z1 - z0, wall);
  m.box((x0 + x1) / 2, 0, z0 + 0.14, x1 - x0, podium, 0.28, wall);
  m.box((x0 + shop.left) / 2, 0, z1 - 0.14, shop.left - x0, podium, 0.28, wall);
  m.box((x1 + shop.right) / 2, 0, z1 - 0.14, x1 - shop.right, podium, 0.28, wall);
  m.box((shop.left + shop.right) / 2, 2.42, z1 - 0.14, shop.right - shop.left, podium - 2.42, 0.28, wall);
  m.material = steel;
  m.box(3.2, curb, z1 + 0.01, 0.5, 1.1, 0.05, 0x2f4a50);
  m.box(x1 + 0.01, curb, -3.4, 0.05, 1.1, 0.5, 0x5b3a2e);
  m.material = pane;
  m.intensity = 0.9;
  m.face(shades.warm, [x1 + 0.005, 1, -6.4], [x1 + 0.005, 1, -7.5], [x1 + 0.005, 2, -7.5], [x1 + 0.005, 2, -6.4]);
  m.intensity = 1;
  m.material = plating;
  for (const z of [-6.4, -6.95, -7.5]) m.box(x1 + 0.02, 1, z, 0.05, 1, 0.045, iron);
  for (const y of [0.98, 1.98]) m.box(x1 + 0.02, y, -6.95, 0.07, 0.045, 1.16, iron);
  parapet(m, (x0 + x1) / 2, roof, (z0 + z1) / 2, x1 - x0, z1 - z0, 0x6f5046);
  m.material = concrete;
  m.box((x0 + x1) / 2, roof - 0.02, (z0 + z1) / 2, x1 - x0 - 0.3, 0.05, z1 - z0 - 0.3, 0x55585a);
  noodles(m);

  // A shed of corrugated steel, a glowing skylight and ducts up on the roof.
  m.material = steel;
  m.box(7.9, roof, -7.1, 2.6, 0.9, 2.4, 0x4c6668);
  vault(m, 6.55, 9.25, -8.4, -5.8, roof + 0.9, 0.85, 0x7a5a45, 12);
  m.box(7.1, roof, -5.87, 0.62, 1.05, 0.05, 0x5b3a2e);
  m.material = pane;
  m.face(shades.warm, [7.9, roof + 0.44, -5.88], [8.8, roof + 0.44, -5.88], [8.8, roof + 1.02, -5.88], [7.9, roof + 1.02, -5.88]);
  m.material = plating;
  for (const x of [7.9, 8.35, 8.8]) m.box(x, roof + 0.44, -5.86, 0.035, 0.58, 0.04, iron);
  m.box(5.2, roof, -6.6, 0.9, 0.55, 3, 0x8b9193);
  m.box(5.2, roof + 0.55, -7.8, 0.9, 0.62, 0.62, 0x8b9193);
  rod(m, [5.2, roof + 0.3, -5.1], [5.2, roof + 0.3, -2.5], 0.24, 0x7f8688, 0.24, 16);
  rod(m, [5.2, roof, -2.5], [5.2, roof + 1.3, -2.5], 0.24, 0x7f8688, 0.24, 16);
  turned(m, [5.2, roof + 1.34, -2.5], [[0, 0.3], [0.14, 0.34], [0.3, 0.04]], 0x6c4334, 16);
  for (const [x, z] of [[3.6, -1.9], [3.6, -3.1]] as const) {
    m.place(x, z, Math.PI / 2, roof + 0.2);
    condenser(m, 0, 0, 0, 0.8);
  }
  m.place(0, 0);
  pipe(m, [[3.3, roof + 0.16, -3.6], [3.3, roof + 0.16, -8.8], [2.3, roof + 0.16, -8.8], [2.3, curb, -8.8]], 0.07, 0x6c4334, steel);
  pipe(m, [[2.3, curb, -2.2], [2.3, 5, -2.2], [2.3, 5, -1], [2.3, roof + 0.3, -1]], 0.08, 0x757b7d);
  pipe(m, [[10.18, curb, -0.95], [10.18, roof + 0.2, -0.95]], 0.07, 0x757b7d);
  pipe(m, [[10.2, curb, -5.1], [10.2, 2.7, -5.1], [10.2, 2.7, -8.7], [10.2, roof, -8.7]], 0.1, 0x6d7375);
  m.material = plating;
  rod(m, [8.9, roof + 1.5, -7.9], [8.9, roof + 3, -7.9], 0.03, iron, 0.015, 6);
  for (let i = 0; i < 6; i++) rod(m, [8.9, roof + 2.2 + i * 0.12, -8.2 + i * 0.03], [8.9, roof + 2.2 + i * 0.12, -7.6 - i * 0.03], 0.009, zinc, 0.009, 4);

  turret(m, 3, -1.1, podium + 0.3, high, wall);

  // Karaoke, upright on the far corner.
  m.material = steel;
  m.box(9.62, 3.55, 0.12, 0.2, 4.1, 0.98, 0x2b2140);
  m.material = plating;
  for (const y of [4.2, 7]) rod(m, [9.62, y, -0.5], [9.62, y, -0.3], 0.04, iron, 0.04, 6);
  for (const s of [-1, 1]) {
    for (const [i, glyph] of ["ケ", "オ", "ラ", "カ"].entries())
      tubes(m, glyph, i % 2 ? amber : green, 0.025, (u, v, lift) => [9.62 + s * (0.1 + lift), 3.68 + i * 0.98 + v * 0.78, 0.12 - s * (u - 0.5) * 0.76]);
  }
}

function noodles(m: Mesh) {
  const random = dice(77), { left, right, back, counter } = shop, middle = (left + right) / 2, wide = right - left;
  m.material = paving;
  m.box(middle, curb - 0.06, (back - 0.6) / 2, wide, 0.07, -0.6 - back, 0x76706a);
  m.material = plating;
  m.box(middle, curb, back, wide, 2.3, 0.05, 0xb9bdb8);
  // White tile behind the range.
  m.material = brick;
  m.box(middle, curb, back + 0.03, wide, 2.3, 0.05, 0xd9d6ca);
  m.material = plating;
  for (const x of [left + 0.03, right - 0.03]) m.box(x, curb, (back - 0.6) / 2, 0.06, 2.3, -0.6 - back, 0x5e4a3c);
  m.material = concrete;
  m.box(middle, 2.38, (back - 0.6) / 2, wide, 0.06, -0.6 - back, 0x4a4440);
  // Counter, stools, and the range behind them.
  m.material = brick;
  m.box(middle - 0.3, curb, counter, wide - 0.8, 0.62, 0.3, 0x6a3c2c);
  m.material = cloth;
  slab(m, middle - 0.3, curb + 0.62, counter + 0.04, wide - 0.6, 0.06, 0.52, 0.03, 0x9a6238);
  for (let i = 0; i < 5; i++) {
    const x = left + 0.66 + i * 0.78;
    m.material = plating;
    turned(m, [x, curb, -0.48], [[0, 0.13], [0.02, 0.13], [0.04, 0.025], [0.4, 0.025]], zinc, 12);
    m.material = cloth;
    turned(m, [x, curb + 0.4, -0.48], [[0, 0.11], [0.02, 0.135], [0.06, 0.13], [0.075, 0.02]], 0xa12c24, 16);
    if (i !== 4) ramen(m, [x + 0.02, curb + 0.68, counter + 0.16], i * 1.3, i % 2 ? 0xd9d4c8 : 0x23262a);
    if (i < 4) caddy(m, [x + 0.39, curb + 0.68, counter + 0.02]);
  }
  sitter(m, [left + 0.66 + 0.78, -0.56], Math.PI, curb + 0.475, { coat: 0x31424f, skin: 0xc08c70, hair: 0x14100e, cut: "parka", pack: 0x23272b, glow: 0x35e0ff }, 2);
  sitter(m, [left + 0.66 + 0.78 * 2, -0.56], Math.PI + 0.12, curb + 0.475, { coat: 0x7a2b33, skin: 0xd3a488, hair: 0x2c6c78, cut: "parka", long: true }, 5);
  cook(m, [middle + 0.25, -1.6], 0.1, curb);
  m.material = plating;
  m.box(middle - 0.4, curb, -2.1, 3.2, 0.66, 0.6, 0x9da2a3);
  for (const [x, y, z] of pots) pot(m, [x, y - 0.36, z], 0.2, 0.3, false);
  pot(m, [5.75, curb + 0.66, -2.1], 0.14, 0.17, true);
  // A hood of pressed steel over the range, its filters and a strip light.
  m.material = plating;
  m.box(middle - 0.4, 1.9, -2.2, 3.1, 0.34, 0.7, 0x8f9596);
  for (let i = 0; i < 14; i++) m.box(middle - 1.84 + i * 0.22, 1.885, -2.1, 0.17, 0.02, 0.44, 0x3d4244);
  m.material = lamp;
  m.box(middle - 0.4, 1.9, -1.84, 2.8, 0.02, 0.03, 0xffe0b0);
  // Cold drinks behind a lit door.
  m.material = plating;
  m.box(8.2, curb, -2.72, 0.66, 1.5, 0.5, 0xc4c8c8);
  m.material = lamp;
  m.intensity = 0.22;
  m.box(8.2, curb + 0.12, -2.462, 0.54, 1.18, 0.004, 0xbfe9ff);
  m.intensity = 1;
  for (let j = 0; j < 4; j++) {
    m.material = plating;
    m.box(8.2, curb + 0.13 + j * 0.3, -2.42, 0.54, 0.012, 0.07, 0x8f9699);
    for (let i = 0; i < 7; i++) bottle(m, [7.975 + i * 0.075, curb + 0.142 + j * 0.3, -2.42], 0.19 + 0.03 * (i % 2), 0.026, [0x1f5a33, 0x6a3a12, 0x9fb9bf, 0x7c1f1a][(i + j) % 4]!, [0xe6e0cf, 0xc2382a, 0x2f6d9c][(i * 2 + j) % 3]!);
  }
  // A tap for beer.
  m.material = plating;
  rod(m, [left + 0.42, curb + 0.68, counter - 0.04], [left + 0.42, curb + 0.98, counter - 0.04], 0.032, 0xc9a24a, 0.03, 12);
  rod(m, [left + 0.42, curb + 0.93, counter - 0.04], [left + 0.42, curb + 0.91, counter + 0.09], 0.012, zinc, 0.01, 8);
  rod(m, [left + 0.42, curb + 0.98, counter - 0.02], [left + 0.42, curb + 1.12, counter + 0.02], 0.011, soot, 0.016, 8);
  for (const y of [1.2, 1.56]) {
    m.material = plating;
    m.box(middle, y, back + 0.14, wide - 0.3, 0.03, 0.22, 0x6b7072);
    for (let i = 0; i < 24; i++) {
      const h = 0.19 + 0.11 * random(), x = left + 0.3 + i * 0.15 + 0.02 * random();
      if (x > 7.75) continue;
      bottle(m, [x, y + 0.03, back + 0.14], h, 0.033 + 0.008 * random(), [0x1c4a2a, 0x4a1c10, 0x9a8a5a, 0x1b3346, 0x7a4a14][Math.floor(random() * 5)]!, [0xe6e0cf, 0xb3251c, 0x24506a, 0xd8b24a][Math.floor(random() * 4)]!);
    }
  }
  // Paper menus, warm tubes, and the curtain over the way in.
  m.material = paper;
  m.intensity = 0.62;
  for (let i = 0; i < 9; i++) m.box(left + 0.5 + i * 0.46, 1.9, back + 0.06, 0.2, 0.36, 0.015, i % 4 === 1 ? 0xffd88a : 0xffeccb);
  m.intensity = 1;
  // Each says what it costs, brushed from the top down.
  m.material = rubber;
  for (let i = 0; i < 9; i++) for (let j = 0; j < 4; j++) {
    const x = left + 0.5 + i * 0.46, y = 2.2 - j * 0.08, z = back + 0.072;
    for (let k = 0; k < 3; k++) if (random() < 0.75) m.box(x + (random() - 0.5) * 0.04, y - k * 0.018, z, 0.05 + 0.05 * random(), 0.008, 0.003, 0x2a1712);
    m.box(x + (random() - 0.5) * 0.07, y - 0.045, z, 0.009, 0.06, 0.003, 0x2a1712);
  }
  m.material = lamp;
  for (const z of [-0.95, -1.7, -2.6]) m.box(middle, 2.33, z, 3.6, 0.04, 0.11, 0xffc78a);
  m.material = cloth;
  for (let i = 0; i < 6; i++) {
    const x = left + 0.62 + i * 0.7;
    // Each panel hangs in soft folds and has blown a little out of line with the next.
    const sway = 0.03 * Math.sin(i * 2.1), at = (u: number, v: number): XYZ => [x + (u - 0.5) * (0.65 + 0.02 * v), 2.3 - 0.58 * v - 0.012 * Math.sin(u * 9 + i) * v, -0.5 + v * (0.05 + sway) + 0.026 * v * Math.sin(u * 13 + i * 1.9) + 0.012 * Math.sin(u * 29 + i)];
    for (let a = 0; a < 14; a++) for (let b = 0; b < 4; b++) {
      const way = (u: number, v: number): XYZ => {
        const [p, q] = [at(u - 0.01, v), at(u + 0.01, v)], dx = q[0] - p[0], dz = q[2] - p[2], size = Math.hypot(dx, dz);
        return [-dz / size, -0.06, dx / size];
      };
      m.face(i % 2 ? 0x9a241a : 0xa82a1f, at(a / 14, (b + 1) / 4), at((a + 1) / 14, (b + 1) / 4), at((a + 1) / 14, b / 4), at(a / 14, b / 4), [way(a / 14, (b + 1) / 4), way((a + 1) / 14, (b + 1) / 4), way((a + 1) / 14, b / 4), way(a / 14, b / 4)]);
    }
  }
  rod(m, [left, 2.31, -0.5], [right, 2.31, -0.5], 0.018, 0x6b4328, 0.018, 8);
  m.material = steel;
  m.box(middle, 2.52, -0.5, wide + 0.3, 0.74, 0.16, 0x1b2226);
  for (const [i, glyph] of ["ラ", "ー", "メ", "ン"].entries()) tubes(m, glyph, red, 0.027, (u, v, lift) => [5.1 + i * 0.64 + u * 0.54, 2.61 + v * 0.55, -0.42 + lift]);
  m.material = neon;
  const rim = [[left - 0.06, 2.56], [right + 0.06, 2.56], [right + 0.06, 3.22], [left - 0.06, 3.22]] as const;
  for (let i = 0; i < 4; i++) rod(m, [...rim[i]!, -0.4], [...rim[(i + 1) % 4]!, -0.4], 0.016, amber, 0.016, 10);
  // A bowl with chopsticks, in tube.
  const bowl = (x: number) => {
    stroke(m, [[x - 0.26, 2.94, -0.35], [x - 0.2, 2.74, -0.35], [x - 0.08, 2.65, -0.35], [x + 0.08, 2.65, -0.35], [x + 0.2, 2.74, -0.35], [x + 0.26, 2.94, -0.35], [x - 0.26, 2.94, -0.35]], 0.02, cyan, 10);
    stroke(m, [[x + 0.02, 2.96, -0.33], [x + 0.3, 3.18, -0.33]], 0.014, amber, 10);
  };
  bowl(4.5);
  bowl(8);
}

/** A red sun over waves, in tube, filling the blank gable. */
function gable(m: Mesh) {
  const wall = 10.08, x = -4.35, y = 5.5;
  const arc = (u: number, v: number, r: number, from: number, to: number, color: number, tube: number) => {
    const steps = Math.ceil(((to - from) * r) / 0.16);
    const points = Array.from({ length: steps + 1 }, (_, i): XYZ => {
      const a = from + ((to - from) * i) / steps;
      return [wall, y + v + r * Math.sin(a), x - u - r * Math.cos(a)];
    });
    m.material = neon;
    stroke(m, points, tube, color, 10);
    m.material = rubber;
    for (let i = 0; i < points.length; i += 5) rod(m, [wall - 0.09, points[i]![1], points[i]![2]], points[i]!, tube * 1.3, soot, tube * 1.3, 5);
  };
  arc(0, 0.5, 1.22, -0.22, Math.PI + 0.22, red, 0.036);
  arc(0, 0.5, 1.06, -0.06, Math.PI + 0.06, red, 0.03);
  arc(0, 0.5, 0.88, 0.1, Math.PI - 0.1, amber, 0.022);
  // Overlapping scallops, each row tucked behind the next.
  for (const [row, count] of [[0, 3], [1, 4], [2, 3]] as const)
    for (let i = 0; i < count; i++) for (const [r, color] of [[0.66, cyan], [0.47, 0x2f8bff]] as const)
      arc((i - (count - 1) / 2) * 1.36, -0.5 - row * 0.5, r, 0.16, Math.PI - 0.16, color, 0.022);
}

/** Smaller signs at street level, each bent from tube and held off the wall. */
function neons(m: Mesh) {
  const sign = (x: number, y: number, z: number, size: number, lines: readonly (readonly [number, readonly (readonly [number, number])[]])[], r = 0.016) => {
    for (const [color, line] of lines) {
      const points = line.map(([u, v]): XYZ => [x + u * size, y + v * size, z]);
      m.material = neon;
      stroke(m, points, r, color, 8);
      m.material = rubber;
      for (const p of [points[0]!, points.at(-1)!]) rod(m, [p[0], p[1], z - 0.09], p, r * 1.3, soot, r * 1.3, 5);
    }
  };
  const curve = (count: number, at: (t: number) => readonly [number, number]) => Array.from({ length: count + 1 }, (_, i) => at(i / count));
  const heart = (k: number) => curve(26, t => {
    const a = t * turn;
    return [k * 0.5 * Math.sin(a) ** 3, k * (0.406 * Math.cos(a) - 0.156 * Math.cos(2 * a) - 0.0625 * Math.cos(3 * a) - 0.031 * Math.cos(4 * a))] as const;
  });
  // Over the machines by the shutters, and beside the hotel's door.
  sign(-9.45, 2.74, -0.5, 0.62, [[pink, heart(1)], [red, heart(0.66)]]);
  sign(-3.55, 2.02, -0.66, 0.34, [[pink, [[-0.5, 0], [0.5, 0], [0.16, 0.3]]], [pink, [[0.5, 0], [0.16, -0.3]]]], 0.012);
  // A glass with something green in it, above the bar.
  sign(-0.95, 2.86, -0.5, 0.4, [[cyan, [[-0.5, 0.5], [0, -0.06], [0.5, 0.5], [-0.5, 0.5]]], [cyan, [[0, -0.06], [0, -0.56]]], [cyan, [[-0.26, -0.56], [0.26, -0.56]]], [green, [[-0.28, 0.27], [0.28, 0.27]]], [red, [[0.1, 0.14], [0.36, 0.72]]]], 0.011);
  // Two bars of cold light run up the corner of the block and break off at different heights.
  m.material = lamp;
  m.intensity = 0.55;
  for (const [x, y0, y1] of [[-0.62, 8.4, 12.3], [-0.84, 7.3, 11.1]] as const) m.box(x, y0, -0.3, 0.05, y1 - y0, 0.05, 0x9fd0ff);
  m.intensity = 1;
  // The landlord's mark on the far corner, in red: a column of type with a hexagon under it.
  m.material = steel;
  m.box(-10.92, 4.3, 0.24, 0.2, 6.6, 0.86, 0x2a0f0e);
  const mark = (v: number, u: number, s: number): XYZ => [-10.92 + s * 0.15, v, 0.24 - s * u];
  for (const s of [-1, 1]) {
    m.material = neon;
    const random = dice(606);
    for (let i = 0; i < 7; i++) {
      const y = 5.9 + i * 0.66;
      for (const h of [0, 0.19, 0.38]) if (random() < 0.85) rod(m, mark(y + h, -0.2, s), mark(y + h, 0.1 + 0.1 * random(), s), 0.019, red, 0.019, 8);
      for (const u of [-0.12, 0.06]) if (random() < 0.7) rod(m, mark(y + 0.06 * random(), u, s), mark(y + 0.4, u, s), 0.019, red, 0.019, 8);
    }
    const hex = Array.from({ length: 7 }, (_, i) => mark(5.05 + 0.31 * Math.cos((turn * i) / 6), 0.31 * Math.sin((turn * i) / 6), s));
    stroke(m, hex, 0.022, red, 8);
    rod(m, mark(4.9, 0, s), mark(5.2, 0, s), 0.022, red, 0.022, 8);
    for (const u of [-0.37, 0.37]) rod(m, mark(4.42, u, s), mark(10.78, u, s), 0.014, red, 0.014, 8);
  }
  m.material = plating;
  for (const y of [5, 7.6, 10.2]) rod(m, [-10.92, y, -0.7], [-10.92, y, -0.18], 0.04, iron, 0.04, 6);
}

function footbridge(m: Mesh) {
  const x0 = -0.5, x1 = 2.5, y = 5, z = -7.9;
  m.material = plating;
  m.box((x0 + x1) / 2, y, z, x1 - x0, 0.2, 1.3, 0x666d70);
  m.box((x0 + x1) / 2, y + 1.4, z, x1 - x0, 0.14, 1.4, 0x666d70);
  m.material = pane;
  m.intensity = 0.7;
  for (const s of [-1, 1]) m.face(shades.cool, [x0, y + 0.2, z + s * 0.6], [x1, y + 0.2, z + s * 0.6], [x1, y + 1.4, z + s * 0.6], [x0, y + 1.4, z + s * 0.6]);
  m.intensity = 1;
  m.material = plating;
  for (const s of [-1, 1]) for (let i = 0; i <= 4; i++) m.box(x0 + 0.05 + i * 0.725, y + 0.2, z + s * 0.62, 0.06, 1.2, 0.06, iron);
  for (const s of [-1, 1]) m.box((x0 + x1) / 2, y + 0.75, z + s * 0.62, x1 - x0, 0.045, 0.05, iron);
}

const bollards = [-7.4, -6.5, -5.6, -4.7, 4.2, 5.4, 6.6, 7.8];
const lampposts = [[-3.1, 1.86, 0], [8.9, 1.86, 0], [-8.3, 6.94, Math.PI], [5.9, 6.94, Math.PI]] as const;
function pavement(m: Mesh) {
  const { near, far } = avenue;
  m.place(0, 0);
  m.material = street;
  m.face(0x1c1d1f, [-11.5, 0, far], [11.5, 0, far], [11.5, 0, near], [-11.5, 0, near]);
  m.face(0x1c1d1f, [-0.5, 0, near], [2.5, 0, near], [2.5, 0, -10.5], [-0.5, 0, -10.5]);
  m.material = paving;
  for (const [x0, x1, z0, z1] of [[-11.5, -0.5, -10.5, near], [2.5, 11.5, -10.5, near], [-11.5, 11.5, far, 10.5]] as const) m.box((x0 + x1) / 2, -0.3, (z0 + z1) / 2, x1 - x0, 0.3 + curb, z1 - z0, 0x8c8a84);
  // Curbstones only where there is a road to step down to.
  m.material = concrete;
  for (const [x0, x1, z] of [[-11.5, -0.5, near - 0.06], [2.5, 11.5, near - 0.06], [-11.5, 11.5, far + 0.06]] as const) m.box((x0 + x1) / 2, -0.3, z, x1 - x0, 0.304 + curb, 0.124, pale);
  for (const x of [-0.56, 2.56]) m.box(x, -0.3, (near - 10.5) / 2, 0.124, 0.304 + curb, near + 10.5, pale);
  // Raised yellow studs guide a cane along the walk and stop it at the crossing.
  m.material = paving;
  for (const [x, z, w, d] of [[-6.1, 1.35, 9.8, 0.2], [6.9, 1.35, 7.8, 0.2], [0, 7.35, 21, 0.2]] as const) m.box(x, curb, z, w, 0.012, d, 0xc59a35);
  for (let i = 0; i < 66; i++) for (const [z, skip] of [[1.35, true], [7.35, false]] as const) {
    const x = -10.9 + i * 0.335;
    if (skip && x > -1.3 && x < 3.1) continue;
    for (const s of [-0.05, 0.05]) m.box(x, curb + 0.01, z + s, 0.24, 0.01, 0.025, 0xd6aa40);
  }
  m.material = plating;
  for (const [x, z] of [[-3.3, 4.2], [1, -3.4], [8.4, 5.75]] as const) {
    turned(m, [x, 0, z], [[0.004, 0.18], [0.008, 0.175], [0.008, 0.155], [0.005, 0.15], [0.006, 0.01]], 0x55595a, 28);
    for (let i = 0; i < 8; i++) for (const r of [0.05, 0.105]) {
      const a = (turn * i) / 8 + r * 8;
      m.box(x + r * Math.sin(a), 0.006, z + r * Math.cos(a), 0.025, 0.004, 0.025, 0x6d7173);
    }
  }
  for (const x of [-9.6, -5, 5, 10.4]) for (const z of [near + 0.16, far - 0.16]) for (let i = 0; i < 7; i++) m.box(x - 0.24 + i * 0.08, 0.008, z, 0.03, 0.014, 0.22, 0x3c4041);

  for (const [x, z, angle] of lampposts) {
    m.place(x, z, angle, curb);
    m.material = steel;
    turned(m, [0, 0, 0], [[0, 0.085], [0.3, 0.08], [0.34, 0.05], [3.7, 0.032]], 0x3c4a4c, 14);
    stroke(m, [[0, 3.65, 0], [0, 3.95, 0.18], [0, 4.05, 0.55], [0, 4.05, 1.05]], 0.028, 0x3c4a4c, 10);
    m.box(0, 0.75, 0.05, 0.11, 0.2, 0.06, 0x5d6264);
    m.material = plating;
    slab(m, 0, 4, 1.25, 0.24, 0.085, 0.66, 0.04, 0x6a7072);
    m.material = lamp;
    m.box(0, 3.985, 1.28, 0.17, 0.018, 0.48, 0xffb066);
  }
  m.place(0, 0);
  m.material = steel;
  for (const x of bollards) {
    rod(m, [x, curb, 2.02], [x, curb + 0.46, 2.02], 0.045, 0xb08a2c, 0.045, 10);
    m.oval(x, curb + 0.46, 2.02, 0.046, 0.03, 0.046, 0xb08a2c, 10, 4);
  }
}

/** Where the two parked cars stand, nose along the avenue: the coupe outside the noodle bar, the other by the shops. */
export const bay07 = { x: 6.55, z: 2.86, heading: Math.PI / 2 } as const, bay03 = { x: -5.45, z: 2.86, heading: Math.PI / 2 } as const;

/** Posts, wires, bins and the other things a street collects. */
function clutter(m: Mesh) {
  const random = dice(1337), { near, far } = avenue;
  // Lamps and a sign light the alley, and its walls have been papered over for years.
  for (const [x, z, way, hue] of [[-0.24, -1.9, 1, 0xffb869], [2.44, -4.3, -1, 0xffb869], [-0.24, -6.4, 1, 0x9fe6d0], [2.44, -8.6, -1, 0xffb869]] as const) bulkhead(m, [x, 1.72, z], way, hue);
  // Long tubes over the back doors do most of the work.
  for (const [x, z, way, hue] of [[-0.24, -3.2, 1, 0xffc98a], [2.44, -6.2, -1, 0xbfeaff], [-0.24, -8.6, 1, 0xffc98a]] as const) {
    m.material = plating;
    m.box(x + way * 0.05, 2.46, z, 0.1, 0.05, 1.3, 0x4a5053);
    m.material = lamp;
    m.intensity = 1.5;
    m.box(x + way * 0.06, 2.425, z, 0.05, 0.034, 1.2, hue);
    m.intensity = 1;
  }
  arrow(m, (u, v) => [2.41, 2.15 + v, -2.45 + u], 0xff3d7a);
  posters(m, (u, v, out) => [2.5 - out, 0.34 + v, -0.95 - u], 71, 13, 1.15, 0.62);
  posters(m, (u, v, out) => [-0.5 + out, 0.3 + v, -3.9 + u], 29, 9, 0.9, 0.6);
  posters(m, (u, v, out) => [-10.95 + u, 0.55 + v, -0.57 + out], 5, 5, 0.1, 0.9);
  for (const [x, y, z, w, h, e, angle, open] of [[0.12, 0, -2.75, 0.36, 0.3, 0.3, 0.2, true], [0.1, 0, -3.14, 0.3, 0.24, 0.34, -0.1, false], [0.11, 0.24, -3.12, 0.24, 0.17, 0.24, 0.35, false], [2.2, 0, -2.9, 0.34, 0.22, 0.28, -0.3, true], [0.06, 0, -5.4, 0.3, 0.34, 0.3, 0.1, false]] as const) carton(m, [x, y, z], [w, h, e], angle, open);
  cabinet(m, [2.78, curb, 7.95], [0.62, 0.66, 0.3], Math.PI, 0x5c2f2a);
  cabinet(m, [-6.5, curb, 7.95], [0.46, 0.78, 0.3], Math.PI, 0x37524a);
  litter(m, [
    ...Array.from({ length: 34 }, () => [-11 + 22 * random(), random() < 0.5 ? near + 0.05 + 0.2 * random() ** 2 : far - 0.05 - 0.2 * random() ** 2, 0] as const).filter(([x, z]) => z > 4 || x < -0.7 || x > 2.7),
    ...Array.from({ length: 26 }, () => [-0.1 + 2.3 * random(), -0.8 - 7 * random(), 0] as const),
    ...Array.from({ length: 18 }, () => [-10.5 + 21 * random(), 7.6 + 2.6 * random(), curb] as const),
  ], 41);
  m.place(-10.4, 7.4);
  m.material = concrete;
  rod(m, [0, curb, 0], [0, 7.6, 0], 0.1, 0x8f918e, 0.07, 16);
  m.material = plating;
  for (const y of [6.3, 7.1]) {
    m.box(0, y, 0, 1.5, 0.08, 0.1, zinc);
    for (const x of [-0.65, -0.3, 0.3, 0.65]) turned(m, [x, y + 0.08, 0], [[0, 0.03], [0.03, 0.05], [0.05, 0.025], [0.08, 0.05], [0.1, 0.025], [0.13, 0.02]], 0x6b3b2c, 8);
  }
  m.material = steel;
  turned(m, [0.34, 5.1, 0], [[0, 0.02], [0, 0.2], [0.66, 0.2], [0.72, 0.16], [0.74, 0.02]], 0x8f9692, 18);
  m.material = rubber;
  for (let i = 0; i < 5; i++) m.box(0.34 + 0.21 * Math.sin(i * 1.26), 5.16, 0.21 * Math.cos(i * 1.26), 0.02, 0.48, 0.02, soot);
  for (let i = 0; i < 9; i++) rod(m, [0, 1.3 + i * 0.4, 0], [i % 2 ? 0.28 : -0.28, 1.3 + i * 0.4, 0], 0.014, zinc, 0.014, 5);
  m.place(0, 0);

  m.place(bay03.x, bay03.z, bay03.heading);
  parked(m);
  // Bins, bags and crates in the alley.
  m.place(1.9, -5.2, 0.05);
  m.material = steel;
  slab(m, 0, 0.1, 0, 0.6, 0.44, 1, 0.04, 0x2f5a4e);
  m.box(0, 0.54, 0, 0.64, 0.05, 1.04, 0x274b41);
  m.material = rubber;
  for (const x of [-0.2, 0.2]) for (const z of [-0.38, 0.38]) rod(m, [x - 0.03, 0.07, z], [x + 0.03, 0.07, z], 0.07, soot, 0.07, 10);
  const sacks: [number, number, number][] = [[1.95, -3.95, 0.25], [1.6, -4.05, 0.2], [2.1, -3.6, 0.19], [10.75, -4.2, 0.27], [10.6, -4.75, 0.2]];
  for (const [i, [x, z, r]] of sacks.entries()) sack(m, [x, x > 3 ? curb : 0, z], r, i + 1, i % 2 ? 0x15181b : 0x1b2420);
  for (let i = 0; i < 7; i++) {
    m.place(10.85 + 0.05 * random(), -7.9 + (i % 3) * 0.56, (random() - 0.5) * 0.2, curb + Math.floor(i / 3) * 0.36);
    m.material = steel;
    for (let j = 0; j < 4; j++) m.box(0, 0.02 + j * 0.085, 0, 0.46, 0.06, 0.46, [0xa84a1e, 0x2f6b87, 0x9a8b2f][i % 3]!);
  }
  // Planters by the far curb.
  m.place(0, 0);
  for (const x of [-4.4, 9.2]) {
    m.material = concrete;
    slab(m, x, curb, 7.85, 1.5, 0.38, 0.5, 0.05, 0x8d8f8c);
    m.material = cloth;
    for (let i = 0; i < 46; i++) {
      const u = x - 0.66 + random() * 1.32, w = 7.7 + random() * 0.3, h = 0.25 + random() * 0.4, a = random() * turn;
      m.face(i % 3 ? 0x2b4a2c : 0x40602f, [u, curb + 0.34, w], [u + 0.1 * Math.sin(a), curb + 0.34 + h * 0.7, w + 0.1 * Math.cos(a)], [u + 0.2 * Math.sin(a), curb + 0.34 + h, w + 0.2 * Math.cos(a)], [u + 0.06 * Math.sin(a + 1), curb + 0.34 + h * 0.6, w + 0.06 * Math.cos(a + 1)]);
    }
  }
  // Bus stop sign with a lit face.
  m.place(-0.6, 7.9);
  m.material = steel;
  rod(m, [0, curb, 0], [0, 1.38, 0], 0.03, zinc, 0.03, 8);
  m.material = lamp;
  m.intensity = 0.42;
  m.box(0, 1.02, 0, 0.3, 0.38, 0.05, 0xeaf4ff);
  m.intensity = 1;
  m.material = plating;
  m.box(0, 0.98, 0, 0.35, 0.04, 0.08, iron);
  m.box(0, 1.4, 0, 0.35, 0.04, 0.08, iron);
  m.box(0, 1.28, 0.03, 0.3, 0.08, 0.01, 0xa33328);
  m.place(0, 0);
}

const headlamps = [-0.29, 0.29].map((x): Shaft => [[bay07.x + 1.1, 0.11, bay07.z - x], [bay07.x + 4.3, 0.02, bay07.z - x * 1.9], 0.05, 0.62, 0.34, true]);
const windows = new Mesh(900);
windows.place(bay07.x, bay07.z, bay07.heading);
glazing(windows);

/** The block on foot, at the size a walker sees it. */
export function block(m: Mesh) {
  pavement(m);
  megablock(m);
  tenement(m);
  gable(m);
  neons(m);
  footbridge(m);
  clutter(m);
  m.place(bay07.x, bay07.z, bay07.heading);
  coupe(m);
  m.place(0, 0);
}

const wires = rigging(() => [
  new Cable([-9.75, 7.18, 7.4], [-10.6, 5.2, -0.35], 1.03),
  new Cable([-10.1, 7.18, 7.4], [-10.3, 5.2, -0.35], 1.045),
  new Cable([-9.75, 6.38, 7.4], [3.6, 5.1, -0.4], 1.02, [], 20),
  new Cable([-0.3, 7.7, -1.6], [2.3, 6.9, -1.6], 1.06),
  new Cable([-0.3, 6.5, -2.4], [2.3, 7.3, -3], 1.05),
  new Cable([-0.3, 3.1, -0.3], [2.44, 3, -0.3], 1.09, [3, 7, 11]),
  new Cable([shop.left + 0.05, 2.5, -0.16], [shop.right - 0.05, 2.5, -0.16], 1.03, [2, 5, 9, 12]),
]);

const shell = new Mesh(144), caps = new Mesh(64);
shell.material = paper;
turned(shell, [0, -0.25, 0], [[-0.15, 0.03], [-0.145, 0.055], [-0.11, 0.1], [0, 0.125], [0.11, 0.1], [0.145, 0.055], [0.15, 0.03]], 0xffffff, 12);
caps.material = rubber;
turned(caps, [0, -0.06, 0], [[0, 0.02], [-0.02, 0.06], [-0.045, 0.06]], 0xffffff, 8);
turned(caps, [0, -0.43, 0], [[0, 0.05], [0.03, 0.06]], 0xffffff, 8);
function hang(m: Mesh, t: number) {
  const { x, z, altitude } = circuit(t);
  m.place(0, 0);
  for (const cable of wires(t, { x, z, y: altitude, speed: 16 })) {
    m.material = rubber;
    for (let i = 0; i < cable.links; i++) rod(m, cable.point(i), cable.point(i + 1), 0.014, 0x0c0d0e, 0.014, 3);
    for (const node of cable.lanterns) {
      const [lx, ly, lz] = cable.point(node);
      m.stamp(caps, lx, ly, lz, 1, 0.05, 0.05, 0.055);
      m.stamp(shell, lx, ly, lz, 1, 1, node % 2 ? 0.23 : 0.42, node % 2 ? 0.11 : 0.18);
    }
  }
}

function animate(m: Mesh, t: number, _action?: number, view?: AnimationView) {
  if (view !== "pilot" && !view?.inside && (view?.zoom ?? CLOSE) < CLOSE) return;
  hang(m, t);
  strides(m, t);
}
/** The wet road, the big screen and the car's windows. */
function live(m: Mesh) {
  const end = 60, skim = 0.006, { near, far } = avenue;
  m.material = street;
  m.face(0x1c1d1f, [-end, skim, far], [end, skim, far], [end, skim, near], [-end, skim, near]);
  m.face(0x1c1d1f, [-0.5, skim, near], [2.5, skim, near], [2.5, skim, -10.5], [-0.5, skim, -10.5]);
  m.material = screen;
  m.face(0x3aa6ad, [-9.4, 6.9, 0.012], [-5.1, 6.9, 0.012], [-5.1, 11.2, 0.012], [-9.4, 11.2, 0.012]);
  m.stamp(windows, 0, 0, 0, 1, 0.1, 0.165, 0.19);
}

let roofs: Rooftops | undefined;
/** Measures where rain lands while the set is being built, so the first look up close does not build it again. */
function sheltered(m: Mesh) {
  const first = m.vertices().length;
  block(m);
  return (roofs ??= new Rooftops(m.vertices().subarray(first)));
}

const edges = [
  ...Array.from({ length: 16 }, (_, i) => [-10.6 + i * 0.66, podium - 0.19, 0.14, curb] as const),
  ...Array.from({ length: 9 }, (_, i) => [3.9 + i * 0.58, 2.5, -0.38, curb] as const),
  ...Array.from({ length: 6 }, (_, i) => [-2.2 + i * 0.3, 2.13, 0.3, curb] as const),
  ...landings.slice(0, 3).map((y, i) => [0.52, y - 0.06, -6.6 + i * 1.2, 0] as const),
];
const vents = [...pots, [-3.3, 0.02, 4.2, 1.05], [1, 0.02, -3.4, 0.9], [5.2, podium + 3 * storey + 1.6, -2.5, 0.85], [-3.9, top + 1, -4.3, 0.9]] as const;
const bodies = [aerodyne, flyline, ...pedestrians];
function mist(m: Mesh, t: number, action: number, sight: Sight = { yaw: nightshift.camera.yaw }) {
  shafts(m, t, sight, sight.close && sight.driver !== bodies.indexOf(flyline) ? [...headlamps, ...beams(t)] : headlamps);
  tickers(m, t, action);
  hologram(m, t, action);
  jellyfish(m, t, action);
  chimneys(m, t, sight);
  traffic(m, t, sight);
  if (!sight.close) return;
  petals(m, t, action);
  steam(m, t, vents, sight, materials.steam);
  drips(m, t, edges, sight, materials.rain);
  rain(m, t, 460, roofs ?? sheltered(new Mesh(70000)), sight, materials.rain);
}

const solid: readonly (readonly [x0: number, x1: number, z0: number, z1: number])[] = [
  [-11.1, -0.3, -9.7, -0.5], [2.1, 10.3, -9.7, -0.25], [-10.3, -8.6, -0.5, 0.15], [-6.8, -4.1, 2.25, 3.47], [5.25, 7.85, 2.25, 3.47],
  [1.45, 2.5, -5.85, -3.4], [10.3, 11.5, -8.4, -4], [-10.7, -10.1, 7.1, 7.7], [2.35, 3.3, 7.6, 8.2],
  [-5.3, -3.5, 7.5, 8.3], [8.3, 10.1, 7.5, 8.3], [-0.9, -0.3, 7.7, 8.1],
  ...bollards.map(x => [x - 0.12, x + 0.12, 1.9, 2.14] as const),
  ...lampposts.map(([x, z]) => [x - 0.14, x + 0.14, z - 0.14, z + 0.14] as const),
  ...pylons.map(([x, z]) => [x - 2.8, x + 2.8, z - 2.8, z + 2.8] as const),
];
/** The few street lamps that stand where anyone can walk. */
const kerbside = streetlamps.filter(([, z]) => z > -0.6 && z < SHORE.z);
/** The block, then the avenue and the quay beyond it in both directions. */
function floor(x: number, z: number) {
  const inside = Math.abs(x) < 11.5;
  if (z > SHORE.z - 1.6 || z < (inside ? -9.9 : -0.4) || Math.abs(x) > 140 || (x < -34 && z > 10.4)) return;
  for (const [x0, x1, z0, z1] of solid) if (x > x0 && x < x1 && z > z0 && z < z1) return;
  if (kerbside.some(([px, pz]) => Math.abs(x - px) < 0.1 && Math.abs(z - pz) < 0.1)) return;
  const past = Math.abs(x) > 13 && posts.z.some(at => Math.abs(z - at) < 0.1) && posts.x.some(at => Math.abs(x - at) < 0.1);
  if (past || [beds.hedge, beds.bench].some(({ half, z: [z0, z1] }) => z > z0 - 0.1 && z < z1 + 0.1 && beds.x.some(at => Math.abs(x - at) < half + 0.1))) return;
  const { near, far } = avenue, { half } = crossings;
  const road = (z > near && z < far) || (z <= near && x > -0.5 && x < 2.5) || (z < far && crossings.x.some(at => Math.abs(x - at) < half));
  return road ? 0 : curb;
}

export const nightshift: Diorama = {
  name: "Nightshift",
  tint: "#ff3d7a",
  triangles: 340000,
  camera: {
    yaw: 0.62, tilt: 0.33, centerY: 116, centerDepth: 0, focus: 0, frame: [436, 412],
    reach: 12.5, closer: 9, softness: 0.12,
  },
  art: citylight,
  light: metropolisLight,
  closeup: { build: sheltered, light: nightshiftLight, live, haze: orchard },
  action: {
    label: "Cut the power",
    reverseLabel: "Restore power",
    icon: "M11 2 4 11h5l-1 7 7-9h-5l1-7ZM2 2l16 16",
    reverseIcon: "M11 2 4 11h5l-1 7 7-9h-5l1-7Z",
    // The power station.
    target: [-120, 26, 100],
    radius: 18,
    duration: 1.5,
  },
  walk: { height: 0.84, speed: 1.5, start: [10.1, 6.95], toward: [0.4, 2.1, -0.6], floor },
  build: metropolis,
  bodies,
  animate,
  mist,
};
