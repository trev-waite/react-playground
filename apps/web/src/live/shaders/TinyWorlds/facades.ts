import { dice, disc, rod, stroke, strip, turn } from "./craft";
import { iron, soot, zinc } from "./highrise";
import { materials } from "./materials";
import type { Mesh, XYZ } from "./mesh";

const { concrete, pane, neon, steel, plating, cloth, rubber } = materials;
const pale = 0xa7aaa4;
/** How wide a window bay is, and how high a floor. */
export const bay = 1.5, storey = 1.6;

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
  ブ: [[[0.12, 0.86], [0.8, 0.86], [0.76, 0.5], [0.58, 0.22], [0.3, 0.03]], [[0.84, 1], [0.9, 0.9]], [[0.95, 1], [1, 0.9]]],
  バ: [[[0.34, 0.7], [0.26, 0.35], [0.06, 0.08]], [[0.62, 0.72], [0.78, 0.4], [0.94, 0.08]], [[0.76, 0.98], [0.82, 0.86]], [[0.9, 0.98], [0.96, 0.86]]],
};
/** Bends one character into tube on the plane `at` maps to, with stand-offs holding it clear of the board. */
export function tubes(m: Mesh, glyph: string, color: number, r: number, at: (u: number, v: number, lift: number) => XYZ) {
  for (const line of kana[glyph]!) {
    m.material = neon;
    for (let i = 1; i < line.length; i++) rod(m, at(...line[i - 1]!, 0.07), at(...line[i]!, 0.07), r, color, r, 10);
    // Glass is blown round at the ends.
    for (const end of [line[0]!, line[line.length - 1]!]) m.oval(...at(...end, 0.07), r, r, r, color, 8, 3);
    m.material = rubber;
    for (const end of [line[0]!, line[line.length - 1]!]) rod(m, at(...end, 0), at(...end, 0.075), r * 1.25, soot, r * 1.25, 5);
  }
}

/** A sheet bent in a quarter circle from the wall, where it is highest, to its lip. */
export function awning(m: Mesh, color: number, x0: number, x1: number, y: number, rise: number, reach: number, z = 0) {
  const at = (x: number, k: number): XYZ => [x, y + rise * Math.cos((turn * k) / 20), z + reach * Math.sin((turn * k) / 20)];
  for (let k = 0; k < 5; k++) m.face(color, at(x0, k + 1), at(x1, k + 1), at(x1, k), at(x0, k));
}

/** A split air conditioner's outdoor half, hung on brackets with its back to the wall at z = 0. */
export function condenser(m: Mesh, x: number, y: number, z = 0, w = 0.44) {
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

export const shades = { dark: 0x0c1013, warm: 0xffb766, white: 0xffe6c2, cool: 0xa9d8f0, teal: 0x4fd6c6, rose: 0xff6f8d };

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
/** One side of a block, drawn looking at it: bays run along +x from the corner, and the wall plane is z = 0. What is fixed to it goes into `fine`. */
export function elevation(m: Mesh, fine: Mesh, { bays, from, floors, finish, color, seed, balconies = false, units = 0.3, lit = 0.5, skip }: Face) {
  const random = dice(seed);
  fine.follow(m);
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
      if (!(balconies && d < 0.55)) glazed(fine, x, y, (a * 91.7 + b * 13.1) % 1, color, tone);
      if (balconies && d < 0.55) {
        // Each one bows out over the street.
        const rim = (k: number, h: number, back = 0): XYZ => [x + 0.05 + (1.4 * k) / 8, y + h, 0.27 + 0.27 * Math.sin((Math.PI * k) / 8) ** 0.6 - back];
        const solid = b < 0.72, tint = [0x3f5c63, 0x7a4a33, 0x6d7270][Math.floor(c * 3)]!;
        for (let k = 0; k < 8; k++) {
          const n = k + 1, inner = (q: number, h: number): XYZ => [rim(q, h)[0], y + h, 0];
          fine.material = concrete;
          fine.face(pale, rim(k, 0.06), rim(n, 0.06), rim(n, 0.13), rim(k, 0.13));
          fine.face(pale, rim(k, 0.13), rim(n, 0.13), inner(n, 0.13), inner(k, 0.13));
          fine.face(pale, inner(k, 0.06), inner(n, 0.06), rim(n, 0.06), rim(k, 0.06));
          fine.material = b < 0.5 ? steel : concrete;
          if (solid) {
            fine.face(tint, rim(k, 0.13, 0.01), rim(n, 0.13, 0.01), rim(n, 0.55, 0.01), rim(k, 0.55, 0.01));
            fine.face(tint, rim(n, 0.13, 0.04), rim(k, 0.13, 0.04), rim(k, 0.55, 0.04), rim(n, 0.55, 0.04));
          } else rod(fine, rim(k, 0.13, 0.02), rim(k, 0.56, 0.02), 0.009, iron, 0.009, 4);
          fine.material = plating;
          rod(fine, rim(k, 0.57, 0.025), rim(n, 0.57, 0.025), 0.018, iron, 0.018, 4);
        }
        for (const k of [0, 8]) rod(fine, rim(k, 0.57, 0.025), [rim(k, 0)[0], y + 0.57, 0], 0.018, iron, 0.018, 4);
        if (a > 0.4) {
          // Washing left out in the rain.
          fine.material = cloth;
          for (let s = 0; s < 3; s++) {
            const u = x + 0.3 + s * 0.36, w = 0.11 + 0.05 * b;
            fine.face([0x8d8f92, 0x34506b, 0x8f3b34, 0xb6a47e][Math.floor((c * 7 + s) % 4)]!, [u - w, y + 0.78, 0.36], [u + w, y + 0.8, 0.37], [u + w * 0.9, y + 1.17, 0.36], [u - w * 0.9, y + 1.17, 0.36]);
          }
          fine.material = rubber;
          rod(fine, [x + 0.05, y + 1.18, 0.36], [x + 1.45, y + 1.17, 0.36], 0.007, zinc, 0.007, 4);
        }
      } else if (d > 1 - units) condenser(fine, x + 0.42 + 0.6 * b, y + 0.1, 0.06, 0.42);
      if (c > 0.82) {
        fine.material = steel;
        awning(fine, 0x48646a, x + 0.08, x + 1.42, y + 1.3, 0.28, 0.44);
      }
    }
  }
}
