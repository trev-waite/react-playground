import { span } from "./bodywork";
import { dice, rod, skin, slab, stroke, turn, turned } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import { materials } from "./materials";
import { figure, leg, type Look } from "./people";

const { concrete, steel, plating, paper, cloth, glass, paint, lamp, neon, rubber } = materials;
const iron = 0x2b2f31, zinc = 0x9aa09f, board = 0x8a6a45;

/** Glass with a shoulder and a neck, its cap, and a label pasted round it. */
export function bottle(m: Mesh, [x, y, z]: XYZ, tall: number, r: number, color: number, label: number) {
  m.material = glass;
  turned(m, [x, y, z], [[0, r * 0.9], [0.01, r], [tall * 0.55, r], [tall * 0.7, r * 0.55], [tall * 0.78, r * 0.34], [tall * 0.95, r * 0.34]], color, 10);
  m.material = cloth;
  turned(m, [x, y, z], [[tall * 0.16, r * 1.03], [tall * 0.46, r * 1.03]], label, 10);
  m.material = plating;
  turned(m, [x, y, z], [[tall * 0.93, r * 0.42], [tall, r * 0.42], [tall + 0.001, 0.001]], 0xb89a48, 6);
}

/** A deep bowl of broth: noodles folded over, half an egg, greens and a sheet of seaweed. */
export function ramen(m: Mesh, [x, y, z]: XYZ, turnedBy: number, color: number) {
  const r = 0.088, c = Math.cos(turnedBy), s = Math.sin(turnedBy), at = (u: number, h: number, v: number): XYZ => [x + u * c + v * s, y + h, z - u * s + v * c];
  m.material = glass;
  turned(m, [x, y, z], [[0, r * 0.48], [0.008, r * 0.5], [0.014, r * 0.55], [0.034, r * 0.84], [0.062, r], [0.064, r * 0.96], [0.05, r * 0.88]], color, 20);
  m.material = paint;
  turned(m, [x, y + 0.05, z], [[0, r * 0.9], [0.0005, 0.001]], 0xa35a1e, 18);
  m.material = cloth;
  for (let i = 0; i < 9; i++) stroke(m, span(0, 1, 5).map(k => at((k - 0.5) * 0.105, 0.05 + 0.007 * Math.sin(k * Math.PI), -0.03 + i * 0.006 + 0.008 * Math.sin(k * 6 + i))), 0.0024, 0xe3bd6c, 4);
  m.oval(...at(0.035, 0.055, 0.028), 0.019, 0.01, 0.015, 0xf3eee2, 10, 5);
  m.oval(...at(0.035, 0.063, 0.028), 0.0095, 0.004, 0.0085, 0xe0871a, 8, 4);
  const random = dice(Math.round(x * 997 + 13));
  for (let i = 0; i < 9; i++) m.box(...at(-0.03 + 0.05 * random(), 0.054, 0.02 + 0.03 * random()), 0.006, 0.004, 0.006, 0x4f8a35);
  m.material = rubber;
  m.face(0x16221a, at(-0.065, 0.05, -0.02), at(-0.055, 0.05, 0.03), at(-0.075, 0.105, 0.034), at(-0.083, 0.105, -0.018));
}

/** What stands on a counter between customers: sauces, chopsticks in a jar, and napkins. */
export function caddy(m: Mesh, [x, y, z]: XYZ) {
  m.material = plating;
  slab(m, x, y, z, 0.15, 0.012, 0.075, 0.012, 0x3a3d3f);
  for (const [u, color] of [[-0.05, 0x24120c], [-0.018, 0xa3261a]] as const) {
    m.material = glass;
    turned(m, [x + u, y + 0.012, z], [[0, 0.013], [0.045, 0.013], [0.056, 0.007], [0.064, 0.007]], color, 9);
    m.material = rubber;
    turned(m, [x + u, y + 0.074, z], [[0, 0.009], [0.012, 0.007], [0.013, 0.001]], 0xb8281c, 8);
  }
  m.material = cloth;
  turned(m, [x + 0.016, y + 0.012, z], [[0, 0.016], [0.052, 0.018], [0.05, 0.015]], 0x5a3a24, 10);
  for (let i = 0; i < 7; i++) rod(m, [x + 0.016, y + 0.02, z], [x + 0.016 + 0.014 * Math.sin(i * 2.4), y + 0.105, z + 0.012 * Math.cos(i * 2.4)], 0.0016, 0xc79a63, 0.0022, 4);
  m.box(x + 0.053, y + 0.012, z, 0.034, 0.042, 0.05, 0xe8e4da);
}

/** Someone eating: on a stool, leaning over the counter, with their feet on its ring. */
export function sitter(m: Mesh, [x, z]: readonly [number, number], facing: number, seat: number, look: Look, seed: number) {
  const low = seat - 0.445;
  m.place(x, z, facing, low);
  for (const s of [-1, 1]) leg(m, [s * 0.052, 0.47, 0.02], [s * 0.066, 0.485, 0.205], [s * 0.06, 0.255, 0.16], -0.25, s > 0 ? 0x1b1f26 : 0x1a1e25, 0x7f8488);
  m.place(x, z, facing, low + 0.03);
  figure(m, { ...look, cut: "parka" }, [[-0.1, 0.52, 0.25], [0.105, 0.54, 0.26]], seed);
  m.place(0, 0);
}

/** A cook in whites and a headband, ladling out of a pot. */
export function cook(m: Mesh, [x, z]: readonly [number, number], facing: number, ground: number) {
  m.place(x, z, facing, ground + 0.02);
  for (const s of [-1, 1]) leg(m, [s * 0.05, 0.43, 0], [s * 0.055, 0.235, 0.012], [s * 0.055, 0.035, 0], 0, 0x23272c, 0x2a2c2e);
  figure(m, { coat: 0xe4e0d6, skin: 0xb98467, hair: 0x120f0e, cut: "trench" }, [[-0.09, 0.56, 0.17], [0.12, 0.6, 0.15]], 3);
  m.material = cloth;
  // An apron, and the towel tied round his head.
  m.face(0x22303c, [-0.085, 0.3, 0.118], [0.085, 0.3, 0.118], [0.072, 0.63, 0.092], [-0.072, 0.63, 0.092]);
  skin(m, 0xf0ece2, [[0.836, 0.058, 0.068], [0.84, 0.0605, 0.071], [0.855, 0.058, 0.068]].map(([y, w, d]) => Array.from({ length: 20 }, (_, i): XYZ => [w! * Math.sin((turn * i) / 20), y!, 0.002 + d! * Math.cos((turn * i) / 20)])));
  m.material = plating;
  rod(m, [0.12, 0.66, 0.16], [0.15, 0.5, 0.25], 0.005, zinc, 0.004, 6);
  m.oval(0.152, 0.49, 0.256, 0.026, 0.014, 0.026, zinc, 10, 5);
  m.place(0, 0);
}

/** A stock pot with handles and a lid set askew. */
export function pot(m: Mesh, [x, y, z]: XYZ, r: number, tall: number, lid: boolean) {
  m.material = plating;
  turned(m, [x, y, z], [[0, r * 0.95], [0.01, r], [tall, r], [tall + 0.008, r * 1.05], [tall + 0.012, r * 1.04], [tall + 0.004, r * 0.95], [tall * 0.72, r * 0.94], [tall * 0.718, 0.001]], 0xb9bdbd, 24);
  for (const s of [-1, 1]) stroke(m, [[x + s * r, y + tall * 0.72, z - 0.05], [x + s * (r + 0.04), y + tall * 0.74, z - 0.035], [x + s * (r + 0.04), y + tall * 0.74, z + 0.035], [x + s * r, y + tall * 0.72, z + 0.05]], 0.0085, 0x8c9091, 6);
  if (lid) turned(m, [x + 0.03, y + tall + 0.02, z], [[0, r * 1.02], [0.012, r * 0.9], [0.03, r * 0.3], [0.034, 0.02], [0.055, 0.022], [0.056, 0.001]], 0xa9aeae, 20);
}

/** Cardboard left out in the rain, its flaps sprung open. */
export function carton(m: Mesh, [x, y, z]: XYZ, [w, h, d]: XYZ, angle: number, open: boolean) {
  m.place(x, z, angle, y);
  m.material = cloth;
  m.box(0, 0, 0, w, h, d, board);
  m.face(0x6f5233, [-w / 2, h * 0.98, -0.02], [w / 2, h * 0.98, -0.02], [w / 2, h + 0.002, 0.02], [-w / 2, h + 0.002, 0.02]);
  m.face(0xb39a6c, [-0.02, h + 0.003, -d / 2], [0.02, h + 0.003, -d / 2], [0.02, h + 0.003, d / 2], [-0.02, h + 0.003, d / 2]);
  if (open) for (const s of [-1, 1]) m.face(0x9a7a52, [-w / 2, h, (s * d) / 2], [w / 2, h, (s * d) / 2], [w / 2, h - 0.05, s * (d / 2 + 0.1)], [-w / 2, h + 0.02, s * (d / 2 + 0.11)]);
  m.place(0, 0);
}

/** A bag of rubbish: slack, creased, and gathered into a knot. */
export function sack(m: Mesh, [x, y, z]: XYZ, r: number, seed: number, color = 0x1a1d21) {
  m.place(x, z, seed * 1.7, y);
  m.material = glass;
  const rings = ([[0, 0.5], [0.04, 0.86], [0.25, 1.06], [0.52, 1], [0.8, 0.76], [1, 0.42], [1.12, 0.15], [1.2, 0.1], [1.32, 0.17], [1.42, 0.2]] as const).map(([h, k], j) => Array.from({ length: 22 }, (_, i): XYZ => {
    const a = (turn * i) / 22, crease = 1 + 0.07 * Math.sin(a * 5 + seed + j * 0.8) + 0.05 * Math.sin(a * 9 - j * 1.3 + seed * 2), lean = 0.12 * h * Math.sin(seed);
    return [r * (k * crease * Math.cos(a) + lean), r * h * 0.92, r * (k * crease * Math.sin(a) * 0.92 + lean * 0.5)];
  }));
  skin(m, color, rings);
  m.place(0, 0);
}

/** A bulkhead lamp in a wire cage, on a wall that faces \`way\` along x, throwing light down it. */
export function bulkhead(m: Mesh, [x, y, z]: XYZ, way: number, color: number) {
  m.material = plating;
  m.box(x + way * 0.02, y - 0.02, z, 0.04, 0.2, 0.22, 0x42484a);
  m.material = lamp;
  m.intensity = 1.9;
  m.oval(x + way * 0.075, y + 0.06, z, 0.045, 0.062, 0.075, color, 12, 7);
  m.intensity = 1;
  m.material = plating;
  for (const k of [-0.05, 0, 0.05]) stroke(m, [[x + way * 0.03, y - 0.01, z + k], [x + way * 0.13, y + 0.01, z + k], [x + way * 0.13, y + 0.11, z + k], [x + way * 0.03, y + 0.13, z + k]], 0.0042, iron, 4);
  m.face(0x50575a, [x, y + 0.2, z - 0.15], [x, y + 0.2, z + 0.15], [x + way * 0.2, y + 0.15, z + 0.15], [x + way * 0.2, y + 0.15, z - 0.15]);
}

/** Handbills pasted over one another, some half torn away, on the plane \`at\` maps to. */
export function posters(m: Mesh, at: (u: number, v: number, out: number) => XYZ, seed: number, count: number, wide: number, tall: number) {
  const random = dice(seed), inks = [0xb8322a, 0x2b6f86, 0xd6c9a8, 0x1f2226, 0xc98f2a, 0x7a2f6a, 0xd8d5cc] as const;
  m.material = cloth;
  for (let i = 0; i < count; i++) {
    const u = random() * wide, v = random() * tall, w = 0.13 + 0.07 * random(), h = w * 1.4, lean = (random() - 0.5) * 0.12, torn = random() < 0.35 ? 0.45 : 0, out = 0.004 + i * 0.0006;
    const p = (a: number, b: number, o = 0) => at(u + a * w - b * h * lean, v + b * h + a * w * lean, out + o), ground = inks[Math.floor(random() * inks.length)]!, ink = inks[Math.floor(random() * inks.length)]!;
    m.face(ground, p(0, 0), p(1, 0), p(1, 1 - torn), p(0, 1));
    m.face(ink, p(0.1, 0.5, 0.0003), p(0.9, 0.5, 0.0003), p(0.9, 0.86 - torn * 0.7, 0.0003), p(0.1, 0.86, 0.0003));
    for (let k = 0; k < 3; k++) m.face(ink, p(0.1, 0.1 + k * 0.1, 0.0003), p(0.4 + 0.5 * random(), 0.1 + k * 0.1, 0.0003), p(0.4 + 0.4 * random(), 0.145 + k * 0.1, 0.0003), p(0.1, 0.145 + k * 0.1, 0.0003));
  }
}

/** The things rain washes into a gutter: cups, cans, paper and leaves. */
export function litter(m: Mesh, spots: readonly (readonly [x: number, z: number, y: number])[], seed: number) {
  const random = dice(seed);
  for (const [x, z, y] of spots) {
    const a = random() * turn, kind = random();
    m.place(x, z, a, y);
    if (kind < 0.3) {
      m.material = paint;
      rod(m, [-0.03, 0.017, 0], [0.03, 0.017, 0], 0.0165, [0xb8322a, 0x2b6f86, 0xc9ccc8, 0x3f7a4a][Math.floor(random() * 4)]!, 0.0165, 9);
    } else if (kind < 0.52) {
      m.material = cloth;
      rod(m, [-0.024, 0.02, 0], [0.026, 0.025, 0], 0.018, 0xd9d4c6, 0.025, 10);
    } else {
      m.material = cloth;
      const w = 0.05 + 0.07 * random(), h = 0.04 + 0.06 * random();
      m.face([0xbdb7a6, 0x8d8a7e, 0x6f6a58, 0xa99f86][Math.floor(random() * 4)]!, [-w, 0.004, -h], [w, 0.006, -h * 0.8], [w * 0.9, 0.012 + 0.02 * random(), h], [-w, 0.004, h]);
    }
  }
  m.place(0, 0);
}

/** An arrow of bent tube over a door, its bulbs running along it. */
export function arrow(m: Mesh, at: (u: number, v: number) => XYZ, color: number) {
  m.material = neon;
  stroke(m, [[0, 0.1], [0.34, 0.1], [0.34, 0.19], [0.54, 0], [0.34, -0.19], [0.34, -0.1], [0, -0.1], [0, 0.1]].map(([u, v]) => at(u!, v!)), 0.011, color, 8);
  m.material = paper;
  for (let i = 0; i < 5; i++) m.oval(...at(0.05 + i * 0.07, 0), 0.016, 0.016, 0.016, 0xffd9a0, 8, 5);
}

/** A panelled steel cabinet with a vent, a lock, stickers and a cable going down into the ground. */
export function cabinet(m: Mesh, [x, y, z]: XYZ, [w, h, d]: XYZ, angle: number, color: number) {
  m.place(x, z, angle, y);
  m.material = concrete;
  m.box(0, 0, 0, w + 0.06, 0.05, d + 0.06, 0x6f7371);
  m.material = steel;
  slab(m, 0, 0.05, 0, w, h, d, 0.018, color);
  m.material = plating;
  m.box(0, 0.05 + h, 0, w + 0.03, 0.02, d + 0.03, 0x555b5d);
  for (const s of [-1, 1]) {
    m.box((s * w) / 4, 0.09, d / 2 + 0.004, w / 2 - 0.03, h - 0.08, 0.008, color);
    for (let i = 0; i < 6; i++) m.box((s * w) / 4, 0.05 + h - 0.14 - i * 0.02, d / 2 + 0.011, w / 2 - 0.09, 0.009, 0.006, 0x1d2022);
    m.box(s * 0.022, 0.05 + h * 0.5, d / 2 + 0.014, 0.014, 0.07, 0.014, 0x8f9496);
  }
  posters(m, (u, v, out) => [-w / 2 + 0.05 + u, 0.12 + v, d / 2 + 0.008 + out], Math.round(x * 41 + z), 4, w * 0.5, h * 0.35);
  m.place(0, 0);
}
