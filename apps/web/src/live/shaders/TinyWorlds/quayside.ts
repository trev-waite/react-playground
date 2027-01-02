import { curb } from "./avenue";
import { ease, span, through } from "./bodywork";
import { dice, rod, skin, slab, stroke, turn, turned } from "./craft";
import { tubes } from "./facades";
import { materials } from "./materials";
import type { Mesh, XYZ } from "./mesh";
import { bottle, caddy, cook, pot, ramen } from "./props";

const { lacquer, carbon, rubber, plating, steel, lamp, paper, cloth, glass, pane } = materials;
const red = 0xb3121a, black = 0x101113, alloy = 0xa9aeb0, iron = 0x2b2f31;

/** A closed curve across a body, flatter than an ellipse. */
const section = (z: number, y: number, wide: number, tall: number, sides = 28): XYZ[] => Array.from({ length: sides }, (_, i) => {
  const a = (turn * i) / sides, c = Math.cos(a), s = Math.sin(a);
  return [wide * Math.sign(s) * Math.abs(s) ** 0.78, y + tall * Math.sign(c) * Math.abs(c) ** 0.8, z];
});

/** Spins a profile round an axle that lies along x. */
function wheel(m: Mesh, color: number, [x, y, z]: XYZ, profile: readonly (readonly [r: number, out: number])[], sides = 36) {
  skin(m, color, profile.map(([r, out]) => Array.from({ length: sides }, (_, i): XYZ => [x + out, y + r * Math.cos((turn * i) / sides), z + r * Math.sin((turn * i) / sides)])));
}

const rear = { z: -0.45, r: 0.172 }, front = { z: 0.52, r: 0.168 };
const spine = through([-0.66, 0.4], [-0.5, 0.385], [-0.34, 0.345], [-0.16, 0.3], [0.02, 0.3], [0.2, 0.345], [0.36, 0.37], [0.5, 0.36], [0.64, 0.335]);
const width = through([-0.66, 0.018], [-0.56, 0.062], [-0.34, 0.088], [-0.1, 0.092], [0.1, 0.118], [0.26, 0.128], [0.42, 0.104], [0.56, 0.062], [0.64, 0.014]);
const height = through([-0.66, 0.012], [-0.56, 0.03], [-0.34, 0.056], [-0.12, 0.085], [0.1, 0.135], [0.26, 0.142], [0.42, 0.112], [0.56, 0.064], [0.64, 0.014]);

/** A long, low tourer with its wheels shut in and its rider laid back between them. The nose points along +z. */
export function motorbike(m: Mesh) {
  m.material = lacquer;
  skin(m, red, span(-0.66, 0.64, 34).map(z => section(z, spine(z), width(z), height(z))));
  // Seat and the pad behind it, sunk into the body.
  m.material = rubber;
  skin(m, black, span(-0.42, 0, 10).map(z => span(-1, 1, 10).map((k): XYZ => [k * 0.074, spine(z) + height(z) * (1 - 0.32 * k * k) + 0.014 * (1 - k ** 4) + 0.05 * ease(-0.3, -0.42, z), z])), false);
  for (const z of [-0.33, -0.25, -0.17, -0.09]) stroke(m, [-0.07, -0.035, 0, 0.035, 0.07].map((x): XYZ => [x, spine(z) + height(z) * (1 - 0.32 * (x / 0.074) ** 2) + 0.016 + 0.05 * ease(-0.3, -0.42, z), z]), 0.0022, 0x2a2c2f, 4);
  // Smoked screen over the nose.
  m.material = lacquer;
  skin(m, 0x0b1216, span(0, 1, 9).map(k => span(-1, 1, 14).map((u): XYZ => {
    const z = 0.5 - 0.32 * k;
    return [u * (0.055 + 0.055 * k), spine(z) + height(z) * 0.86 + 0.115 * k ** 1.3 * (1 - 0.55 * u * u) + 0.012 * (1 - u * u), z - 0.05 * u * u];
  })), false);
  // Engine, pipes and the belly pan.
  m.material = carbon;
  skin(m, black, span(-0.3, 0.34, 12).map(z => section(z, 0.15, 0.082 + 0.012 * Math.sin(z * 9), 0.058 * ease(-0.36, -0.16, z) * ease(0.42, 0.2, z) + 0.008, 20)));
  for (const s of [-1, 1]) {
    m.material = plating;
    for (let i = 0; i < 6; i++) m.box(s * 0.09, 0.17 + i * 0.013, 0.05, 0.05, 0.006, 0.15, i % 2 ? 0x6d7376 : 0x8a9093);
    rod(m, [s * 0.088, 0.205, 0.05], [s * 0.126, 0.205, 0.05], 0.036, alloy, 0.032, 18);
    rod(m, [s * 0.126, 0.205, 0.05], [s * 0.129, 0.205, 0.05], 0.024, iron, 0.022, 18);
    stroke(m, [[s * 0.07, 0.17, 0.14], [s * 0.1, 0.12, 0.12], [s * 0.105, 0.105, 0], [s * 0.104, 0.115, -0.2]], 0.014, 0x8b7f76, 10);
    rod(m, [s * 0.104, 0.115, -0.2], [s * 0.11, 0.185, -0.58], 0.026, 0x777d80, 0.031, 16);
    rod(m, [s * 0.11, 0.185, -0.58], [s * 0.11, 0.186, -0.585], 0.022, black, 0.02, 16);
    // Arms that carry each wheel.
    m.material = steel;
    stroke(m, [[s * 0.06, 0.24, -0.16], [s * 0.075, 0.21, -0.3], [s * 0.07, rear.r, rear.z]], 0.017, 0x565c5f, 8);
    m.material = lacquer;
    skin(m, red, span(0, 1, 7).map(k => Array.from({ length: 12 }, (_, i): XYZ => {
      const a = (turn * i) / 12, y = 0.34 + (front.r - 0.34) * k, z = 0.42 + (front.z - 0.42) * k;
      return [s * (0.07 + 0.008 * Math.sin(Math.PI * k)) + 0.011 * Math.cos(a), y, z + (0.045 - 0.018 * k) * Math.sin(a)];
    })));
    m.material = plating;
    rod(m, [s * 0.058, front.r, front.z], [s * 0.088, front.r, front.z], 0.018, alloy, 0.014, 14);
    // Bars, grips, levers and a mirror on a stalk.
    stroke(m, [[s * 0.03, 0.475, 0.25], [s * 0.1, 0.488, 0.22], [s * 0.15, 0.48, 0.17]], 0.0085, 0x3a3e41, 8);
    m.material = rubber;
    rod(m, [s * 0.145, 0.481, 0.175], [s * 0.212, 0.472, 0.13], 0.0125, black, 0.012, 10);
    m.material = plating;
    rod(m, [s * 0.14, 0.479, 0.192], [s * 0.2, 0.468, 0.168], 0.0035, alloy, 0.003, 5);
    rod(m, [s * 0.12, 0.486, 0.2], [s * 0.17, 0.545, 0.215], 0.0045, iron, 0.004, 6);
    m.material = lacquer;
    m.oval(s * 0.178, 0.553, 0.214, 0.03, 0.017, 0.012, red, 14, 7);
    // Foot boards.
    m.material = plating;
    slab(m, s * 0.118, 0.1, 0.16, 0.062, 0.012, 0.2, 0.012, 0x4c5154);
    m.material = lamp;
    m.intensity = 0.7;
    stroke(m, span(-0.5, 0.36, 12).map((z): XYZ => [s * (width(z) + 0.0015), spine(z) - 0.006, z]), 0.0034, 0xff5a2a, 5);
    m.intensity = 1;
  }
  for (const { z, r } of [rear, front]) {
    const at: XYZ = [0, r, z], fat = z < 0 ? 0.062 : 0.05;
    m.material = rubber;
    wheel(m, black, at, [[r * 0.78, -fat * 0.9], [r * 0.9, -fat], [r * 0.985, -fat * 0.62], [r, 0], [r * 0.985, fat * 0.62], [r * 0.9, fat], [r * 0.78, fat * 0.9]]);
    m.material = plating;
    for (const s of [-1, 1]) {
      wheel(m, 0xc4c9cb, at, [[r * 0.78, s * fat * 0.9], [r * 0.75, s * fat * 0.98], [r * 0.7, s * fat * 0.86]]);
      wheel(m, 0x3b4043, at, [[r * 0.7, s * fat * 0.86], [r * 0.45, s * fat * 1.02], [r * 0.24, s * fat * 1.05], [r * 0.2, s * fat * 0.9]]);
      wheel(m, alloy, at, [[r * 0.2, s * fat * 0.9], [r * 0.17, s * fat * 1.2], [0.001, s * fat * 1.22]], 20);
      for (let i = 0; i < 9; i++) {
        const a = (turn * i) / 9, c = Math.cos(a), w = Math.sin(a), x = s * fat * 1.03;
        rod(m, [x, r + r * 0.3 * c, z + r * 0.3 * w], [x * 0.9, r + r * 0.64 * c, z + r * 0.64 * w], 0.006, 0x15171a, 0.011, 6);
      }
      m.material = lamp;
      m.intensity = 0.6;
      wheel(m, z < 0 ? 0xff3a22 : 0xbfe6ff, at, [[r * 0.715, s * fat * 0.9], [r * 0.695, s * fat * 0.92]]);
      m.intensity = 1;
      m.material = plating;
    }
  }
  // Mudguards hug the tires.
  m.material = lacquer;
  for (const [{ z, r }, from, to, wide] of [[rear, -1.5, 0.75, 0.07], [front, -0.75, 1.1, 0.06]] as const)
    skin(m, red, span(from, to, 14).map(a => span(-1, 1, 8).map((k): XYZ => {
      const out = r + 0.014 - 0.03 * k ** 4;
      return [k * wide, r + out * Math.cos(a), z + out * Math.sin(a)];
    })), false);
  // A slot of white in the nose, red across the tail, and the instruments.
  m.material = rubber;
  m.box(0, 0.322, 0.603, 0.07, 0.026, 0.03, black);
  m.material = lamp;
  m.box(0, 0.33, 0.612, 0.056, 0.009, 0.028, 0xeaf6ff);
  m.intensity = 0.9;
  m.box(0, 0.397, -0.648, 0.05, 0.009, 0.02, 0xff1c12);
  m.intensity = 0.5;
  m.box(0, 0.472, 0.235, 0.05, 0.018, 0.006, 0x49e2ff);
  m.intensity = 1;
  m.material = plating;
  rod(m, [-0.07, 0.14, -0.06], [-0.19, 0.012, -0.09], 0.0085, 0x6b7174, 0.007, 7);
}

/** A cart that sells noodles by the water: counter, glass case, roof, two lanterns and whoever runs it. The customers stand at +z. */
export function stall(m: Mesh, fine: Mesh, x: number, z: number, heading: number) {
  const wide = 1.5, deep = 0.72, top = 0.5, roof = 1.34, c = Math.cos(heading), s = Math.sin(heading), random = dice(88);
  const at = ([u, y, v]: XYZ): XYZ => [x + u * c + v * s, curb + y, z - u * s + v * c];
  m.place(x, z, heading, curb);
  m.material = steel;
  m.box(0, 0.13, 0, wide, top - 0.16, deep, 0x7c2a20);
  m.material = plating;
  for (const y of [0.13, 0.3, top - 0.05]) m.box(0, y, 0, wide + 0.02, 0.02, deep + 0.02, 0x8f9698);
  slab(m, 0, top - 0.03, 0.06, wide + 0.1, 0.035, deep + 0.2, 0.03, 0xa4a9aa);
  // Two wheels like a bicycle's, and a leg at the other end.
  for (const v of [-1, 1]) {
    const w: XYZ = [-0.42, 0.2, v * (deep / 2 + 0.05)];
    m.material = rubber;
    wheelAcross(m, black, w, [[0.2, -0.014], [0.2, 0.014], [0.182, 0.014], [0.182, -0.014], [0.2, -0.014]]);
    m.material = plating;
    for (let i = 0; i < 12; i++) rod(m, w, [w[0] + 0.184 * Math.cos((turn * i) / 12), w[1] + 0.184 * Math.sin((turn * i) / 12), w[2]], 0.0028, 0x8f9698, 0.0028, 4);
    rod(m, [w[0], w[1], w[2] - 0.03], [w[0], w[1], w[2] + 0.03], 0.02, 0x8f9698, 0.02, 10);
    rod(m, [0.55, 0, v * 0.26], [0.55, 0.14, v * 0.26], 0.018, iron, 0.018, 8);
  }
  // Posts, a tin roof and the cloth that hangs from it.
  m.material = steel;
  for (const u of [-1, 1]) for (const v of [-1, 1]) rod(m, [u * (wide / 2 - 0.04), top, v * (deep / 2 - 0.03)], [u * (wide / 2 - 0.04), roof, v * (deep / 2 - 0.03)], 0.014, 0x5a6062, 0.014, 8);
  m.material = plating;
  skin(m, 0x6a7073, span(-0.62, 0.66, 10).map(v => span(-0.95, 0.95, 44).map((u): XYZ => [u, roof + 0.16 - 0.34 * v * v + 0.008 * Math.cos(u * 72), v])), false);
  m.material = lamp;
  m.intensity = 1.3;
  for (const v of [-0.16, 0.24]) m.box(0, roof - 0.005, v, wide - 0.3, 0.022, 0.05, 0xffcf92);
  m.intensity = 1;
  m.material = cloth;
  for (let i = 0; i < 6; i++) {
    const from = -0.72 + i * 0.242;
    skin(m, i % 2 ? 0xe2d8c4 : 0xa82318, span(0, 1, 5).map(k => span(0, 1, 6).map((u): XYZ => [from + u * 0.23, roof + 0.02 - 0.2 * k, 0.575 + 0.018 * k * Math.sin(u * 9 + i * 2) + 0.02 * k])), false);
  }
  for (const u of [-0.84, 0.84]) {
    m.material = paper;
    m.intensity = 1.05;
    turned(m, [u, roof - 0.22, 0.56], [[-0.13, 0.03], [-0.125, 0.05], [-0.09, 0.088], [0, 0.108], [0.09, 0.088], [0.125, 0.05], [0.13, 0.03]], 0xff6a28, 16);
    m.intensity = 1;
    m.material = rubber;
    turned(m, [u, roof - 0.22, 0.56], [[0.13, 0.034], [0.15, 0.03], [0.151, 0.001]], black, 10);
    turned(m, [u, roof - 0.22, 0.56], [[-0.151, 0.001], [-0.15, 0.03], [-0.13, 0.034]], black, 10);
    rod(m, [u, roof - 0.07, 0.56], [u, roof + 0.05, 0.54], 0.003, black, 0.003, 4);
  }
  // A lit glass case of skewers on the counter.
  m.material = pane;
  m.intensity = 0.55;
  m.face(0xffdca8, [-0.68, top + 0.01, 0.1], [-0.22, top + 0.01, 0.1], [-0.22, top + 0.25, 0.1], [-0.68, top + 0.25, 0.1]);
  m.intensity = 1;
  m.material = plating;
  for (const u of [-0.68, -0.22]) for (const v of [0.1, 0.34]) rod(m, [u, top, v], [u, top + 0.25, v], 0.006, alloy, 0.006, 6);
  for (const y of [0.1, 0.25]) m.box(-0.45, top + y, 0.22, 0.48, 0.008, 0.26, alloy);
  // Its name along the front of the roof.
  m.material = steel;
  m.box(0, roof + 0.03, 0.6, 1.06, 0.27, 0.035, 0x14181a);
  for (const [i, glyph] of ["ラ", "ー", "メ", "ン"].entries()) tubes(m, glyph, 0xff8a3a, 0.0085, (u, v, lift) => [-0.44 + i * 0.23 + u * 0.19, roof + 0.065 + v * 0.19, 0.61 + lift * 0.4]);
  m.place(0, 0);

  fine.place(x, z, heading, curb);
  for (const y of [0.012, 0.11]) for (let i = 0; i < 15; i++) {
    const u = -0.655 + i * 0.029, color = [0xa85a24, 0xd98a3a, 0x8c3a1a, 0xe0b25a][Math.floor(i / 4) % 4]!;
    fine.material = cloth;
    rod(fine, [u, top + y + 0.012, 0.15], [u, top + y + 0.016, 0.33], 0.0022, 0xd8b98a, 0.0022, 4);
    fine.material = glass;
    for (let j = 0; j < 3; j++) fine.oval(u, top + y + 0.016, 0.21 + j * 0.036, 0.0125, 0.0125, 0.016, color, 8, 5);
  }
  ramen(fine, [0.08, top + 0.006, 0.36], 0.6, 0x23262a);
  ramen(fine, [0.36, top + 0.006, 0.38], 2.1, 0xd9d4c8);
  caddy(fine, [0.6, top + 0.006, 0.36]);
  pot(fine, [0.16, top + 0.006, -0.1], 0.13, 0.17, false);
  pot(fine, [0.48, top + 0.006, -0.1], 0.13, 0.15, true);
  for (let i = 0; i < 7; i++) bottle(fine, [-0.66 + i * 0.075, top + 0.262, 0.2], 0.13 + 0.03 * random(), 0.016, [0x7c2a18, 0x2d5a34, 0xb0762a][i % 3]!, 0xe7dcc2);
  fine.place(0, 0);
  const [cx, , cz] = at([-0.1, 0, -0.5]);
  cook(fine, [cx, cz], heading, curb);
}

/** Spins a profile round an axle that lies along z. */
function wheelAcross(m: Mesh, color: number, [x, y, z]: XYZ, profile: readonly (readonly [r: number, out: number])[]) {
  skin(m, color, profile.map(([r, out]) => Array.from({ length: 30 }, (_, i): XYZ => [x + r * Math.cos((turn * i) / 30), y + r * Math.sin((turn * i) / 30), z + out])));
}
