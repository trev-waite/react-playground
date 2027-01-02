import { dice, rod, skin, stroke, turn, turned } from "./craft";
import { amber, cyan, grow, iron, type Plan, red, rounded, shaft, stand, warm } from "./highrise";
import { materials } from "./materials";
import type { Mesh, XYZ } from "./mesh";

const { steel, plating, lamp, rubber, cloth, paper } = materials;
const white = 0xa9ada8, orange = 0xc2501c, zinced = 0x8d9496, green = 0x35ff8a, day = 0xdff2ff;

const alphabet: Readonly<Record<string, readonly (readonly (readonly [number, number])[])[]>> = {
  M: [[[0, 0], [0, 1], [0.4, 0.4], [0.8, 1], [0.8, 0]]], E: [[[0.7, 0], [0, 0], [0, 1], [0.7, 1]], [[0, 0.5], [0.55, 0.5]]], R: [[[0, 0], [0, 1], [0.6, 1], [0.7, 0.78], [0.6, 0.52], [0, 0.52]], [[0.35, 0.52], [0.72, 0]]],
  I: [[[0.3, 0], [0.3, 1]]], D: [[[0, 0], [0, 1], [0.45, 1], [0.72, 0.75], [0.72, 0.25], [0.45, 0], [0, 0]]], A: [[[0, 0], [0.38, 1], [0.76, 0]], [[0.16, 0.36], [0.6, 0.36]]], N: [[[0, 0], [0, 1], [0.7, 0], [0.7, 1]]],
};
/** Plain painted capitals, each a little over a unit wide, on the surface `at` maps to. */
function write(m: Mesh, word: string, at: (u: number, v: number) => XYZ, r: number, color: number) {
  for (const [i, c] of [...word].entries()) for (const line of alphabet[c]!) stroke(m, line.map(([u, v]) => at(i * 1.2 + u, v)), r, color, 4);
}

/** A hull seen from above: full amidships, drawn to a stem that rakes forward as it rises, and round at the stern. */
const waterline = (length: number, beam: number, k: number, rake: number): Plan =>
  Array.from({ length: 28 }, (_, i) => {
    const a = (turn * i) / 28, c = Math.cos(a), s = Math.sin(a), bow = s > 0;
    return [-beam * k * Math.sign(c) * Math.abs(c) ** (bow ? 0.62 : 0.3), length * (bow ? (0.5 + rake) * s : -0.47 * Math.abs(s) ** 0.5)] as const;
  });

/** Red below the load line, then the owner's color, with a bright strake under the deck. */
function hull(m: Mesh, length: number, beam: number, depth: number, tide: number, color: number) {
  const at = (k: number, rake: number) => waterline(length, beam, k, rake);
  m.material = plating;
  shaft(m, 0x8a2c20, [[tide - 0.3, at(0.8, -0.05)], [tide + depth * 0.2, at(0.885, -0.035)]]);
  shaft(m, color, [[tide + depth * 0.2, at(0.885, -0.035)], [tide + depth * 0.5, at(0.96, -0.02)], [tide + depth, at(1, 0.02)]]);
  shaft(m, white, [[tide + depth * 0.87, grow(at(0.992, 0.013), 0.03)], [tide + depth * 0.93, grow(at(0.996, 0.016), 0.03)]], false, false);
}

/** Lit and dark panes across one wall, from `a` to `b` seen from above. */
function panes(m: Mesh, a: readonly [number, number], b: readonly [number, number], y: number, high: number, count: number, lit: () => number | undefined) {
  const at = (k: number, h: number): XYZ => [a[0] + (b[0] - a[0]) * k, y + h, a[1] + (b[1] - a[1]) * k];
  for (let i = 0; i < count; i++) {
    const hue = lit(), from = (i + 0.2) / count, to = (i + 0.8) / count;
    m.material = hue === undefined ? plating : lamp;
    m.intensity = hue === undefined ? 1 : 0.42;
    m.face(hue ?? 0x0c1114, at(from, 0), at(to, 0), at(to, high), at(from, high));
  }
  m.intensity = 1;
}

function rail(m: Mesh, points: readonly XYZ[], high: number) {
  m.material = plating;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    for (const k of [0.5, 1]) rod(m, [a[0], a[1] + high * k, a[2]], [b[0], b[1] + high * k, b[2]], 0.045, zinced, 0.045, 3);
    rod(m, a, [a[0], a[1] + high, a[2]], 0.05, zinced, 0.05, 3);
  }
}

/** A container ship 124 m long, drawn about its own middle with its bow along +z. */
export function freighter(m: Mesh, tide: number) {
  const random = dice(31), length = 62, beam = 6.6, deck = tide + 5.4;
  hull(m, length, beam, 5.4, tide, 0x22313a);
  // Her name on both bows and across the stern, the marks that show how deep she sits, rust under every scupper, and portholes aft.
  const flank = (s: number, z: number, y: number, out: number): XYZ => {
    const k = 0.8 + 0.2 * Math.min(1, (y - tide + 0.3) / (5.4 * 0.5 + 0.3)) ** 0.8, t = Math.min(0.999, Math.max(-0.999, z > 0 ? z / (length * 0.52) : z / (length * 0.47)));
    const x = z > 0 ? beam * k * (1 - t * t) ** 0.31 : beam * k * (1 - t ** 4) ** 0.15;
    return [s * (x + out), y, z];
  };
  m.material = paper;
  m.intensity = 0.5;
  for (const s of [-1, 1]) write(m, "MERIDIAN", (u, v) => flank(s, s > 0 ? 24.5 - u * 1.25 : 24.5 - (9.6 - u) * 1.25, deck - 1.75 + v * 1.1, 0.07), 0.075, 0xf4f1e6);
  m.intensity = 1;
  for (const s of [-1, 1]) {
    m.material = cloth;
    for (let i = 0; i < 9; i++) m.face(0xe8e4d8, flank(s, 27, tide + 0.2 + i * 0.42, 0.06), flank(s, 27.5, tide + 0.2 + i * 0.42, 0.06), flank(s, 27.5, tide + 0.34 + i * 0.42, 0.06), flank(s, 27, tide + 0.34 + i * 0.42, 0.06));
    for (let i = 0; i < 26; i++) {
      const z = -27 + i * 2.05 + random() * 0.7, w = 0.1 + 0.16 * random(), low = deck - 1.1 - 2.9 * random();
      m.face([0x6a3016, 0x54260f, 0x7a3c1a][i % 3]!, flank(s, z - w * 0.4, low, 0.05), flank(s, z + w * 0.4, low, 0.05), flank(s, z + w, deck - 0.55, 0.05), flank(s, z - w, deck - 0.55, 0.05));
    }
    for (let i = 0; i < 8; i++) {
      const [x, y, z] = flank(s, -25.5 + i * 1.5, deck - 1.45, 0.03);
      m.material = lamp;
      m.intensity = 0.5;
      m.oval(x, y, z, 0.05, 0.24, 0.24, 0xffcf8f, 10, 5);
      m.intensity = 1;
      m.material = plating;
      stroke(m, Array.from({ length: 11 }, (_, k): XYZ => [x + s * 0.03, y + 0.28 * Math.sin((turn * k) / 10), z + 0.28 * Math.cos((turn * k) / 10)]), 0.045, 0x9aa09f, 4);
    }
    // Floodlights on the rails wash down the side.
    m.material = lamp;
    for (let i = 0; i < 5; i++) {
      const [x, , z] = flank(s, -17 + i * 9, deck, 0.5);
      m.box(x, deck - 0.3, z, 0.5, 0.12, 1.1, day);
    }
  }
  // The forecastle: a raised bow with its windlass, foremast and anchors.
  const bow = waterline(length, beam, 1, 0.02).filter(([, z]) => z > 24);
  m.material = steel;
  shaft(m, 0x22313a, [[deck, bow], [deck + 1.5, grow(bow, 0.12)]]);
  m.material = plating;
  for (const s of [-1, 1]) {
    rod(m, [s * 1.5 - 0.5, deck + 1.95, 26], [s * 1.5 + 0.5, deck + 1.95, 26], 0.45, 0x565d60, 0.45, 9);
    rod(m, [s * 3.1, deck - 0.9, 28.6], [s * 3.5, deck - 2.3, 28.3], 0.16, iron, 0.16, 5);
    m.box(s * 3.55, deck - 2.9, 28.3, 0.22, 0.6, 1.3, iron);
  }
  rod(m, [0, deck + 1.5, 27.6], [0, deck + 8.5, 27.6], 0.16, white, 0.08, 6);
  m.box(0, deck + 6.4, 27.6, 2, 0.12, 0.12, white);
  m.material = lamp;
  m.box(0, deck + 8.5, 27.6, 0.4, 0.4, 0.4, day);
  for (const [s, hue] of [[1, red], [-1, green]] as const) m.box(s * 2.9, deck + 1.75, 27, 0.35, 0.35, 0.5, hue);

  // Containers, with a crane standing in two of the gaps between them.
  const colors = [0x8a3b22, 0x2a5a70, 0x8c7b2a, 0x5f6567, 0x3b6b4c, 0x7c2b3d, 0x9a9c96] as const;
  for (let i = 0; i < 11; i++) {
    const z = 20.6 - i * 3.5;
    if (i === 3 || i === 7) {
      m.material = plating;
      rod(m, [0, deck, z], [0, deck + 9.5, z], 0.85, 0xc08a24, 0.75, 10);
      m.box(0, deck + 9.3, z, 2.3, 1.7, 2.1, 0xc08a24);
      const tip: XYZ = [0, deck + 15, z + (i === 3 ? -11 : 11)], way = Math.sign(tip[2] - z);
      for (const s of [-0.6, 0.6]) rod(m, [s, deck + 10, z + way], [s * 0.3, tip[1], tip[2]], 0.17, 0xc08a24, 0.12, 4);
      for (let k = 1; k < 6; k++) {
        const y = deck + 10 + (5 * k) / 6, w = 0.6 - 0.07 * k;
        m.box(0, y, z + way * (1 + (10 * k) / 6), 2 * w, 0.1, 0.1, 0xc08a24);
      }
      rod(m, tip, [0, deck + 7.5, tip[2]], 0.04, iron, 0.04, 3);
      rod(m, [0, deck + 11.6, z - way * 0.6], tip, 0.05, iron, 0.05, 3);
      m.material = lamp;
      m.box(0, deck + 9.7, z + way * 1.08, 1.5, 0.7, 0.04, warm);
      m.box(0, tip[1] + 0.1, tip[2], 0.3, 0.3, 0.3, red);
      continue;
    }
    for (let j = 0; j < 5; j++) {
      const high = 2 + Math.floor(random() * 4), x = -4.9 + j * 2.45;
      for (let k = 0; k < high; k++) {
        m.material = steel;
        m.box(x, deck + 0.15 + k * 1.3, z, 2.3, 1.26, 3.3, colors[Math.floor(random() * colors.length)]!);
        // Doors with their locking bars at one end, and steel posts at the corners.
        if (i === 0 || i === 4 || i === 8) {
          m.material = plating;
          for (const u of [-0.75, -0.3, 0.3, 0.75]) m.box(x + u, deck + 0.22 + k * 1.3, z + 1.67, 0.05, 1.1, 0.05, 0xa9ada8);
          m.box(x, deck + 0.17 + k * 1.3, z + 1.655, 0.05, 1.2, 0.02, 0x1c2326);
        }
        // Corner posts stand proud of the corrugated sides.
        if (j % 4 === 0) for (const e of [-1, 1]) m.box(x + Math.sign(x) * 1.16, deck + 0.15 + k * 1.3, z + e * 1.56, 0.06, 1.26, 0.16, 0x1c2326);
      }
    }
  }
  // A walkway with lamps down each side, railed.
  for (const s of [-1, 1]) {
    rail(m, Array.from({ length: 12 }, (_, i): XYZ => [s * (6.45 - 0.0035 * Math.max(0, i * 4 - 24) ** 2), deck, -19 + i * 3.8]), 0.62);
    m.material = lamp;
    for (let i = 0; i < 9; i++) m.box(s * 6.3, deck + 0.68, 20 - i * 4.6, 0.3, 0.28, 0.8, warm);
  }

  house(m, deck, random);
}

/** Where the crew lives and steers from: five decks, a bridge reaching out past both sides, and the funnel. */
function house(m: Mesh, deck: number, random: () => number) {
  const x = 5, front = -20, back = -25, storey = 1.6;
  const lit = () => (random() < 0.6 ? (random() < 0.8 ? 0xffc98a : day) : undefined);
  for (let i = 0; i < 5; i++) {
    const y = deck + i * storey, inset = i * 0.16;
    m.material = plating;
    stand(m, -x + inset, x - inset, back + inset, front - inset, y, y + storey - 0.1, white);
    stand(m, -x + inset - 0.35, x - inset + 0.35, back + inset - 0.35, front - inset + 0.35, y + storey - 0.1, y + storey, 0x7f8683);
    const [l, r, b, f] = [-x + inset - 0.02, x - inset + 0.02, back + inset - 0.02, front - inset + 0.02];
    panes(m, [l, f], [r, f], y + 0.55, 0.62, 9, lit);
    panes(m, [r, b], [l, b], y + 0.55, 0.62, 9, lit);
    panes(m, [r, f], [r, b], y + 0.55, 0.62, 4, lit);
    panes(m, [l, b], [l, f], y + 0.55, 0.62, 4, lit);
  }
  const top = deck + 5 * storey;
  m.material = plating;
  stand(m, -7.4, 7.4, front - 2.9, front + 0.5, top, top + 1.9, white);
  stand(m, -7.6, 7.6, front - 3.1, front + 0.8, top + 1.9, top + 2.05, 0x7f8683);
  panes(m, [-7.3, front + 0.52], [7.3, front + 0.52], top + 0.7, 0.9, 13, () => 0x9fe8e0);
  for (const s of [-1, 1]) {
    panes(m, [s * 7.42, front + 0.4], [s * 7.42, front - 2.8], top + 0.7, 0.9, 3, () => 0x9fe8e0);
    m.material = lamp;
    m.box(s * 7.3, top + 2.05, front, 0.4, 0.35, 0.5, s > 0 ? red : green);
    // Lifeboats hang from davits, out over the water.
    m.material = steel;
    const boat = (y: number, k: number, long: number): XYZ[] => Array.from({ length: 20 }, (_, i) => {
      const a = (turn * i) / 20, c = Math.cos(a), q = Math.sin(a);
      return [s * 6.1 + 0.78 * k * Math.sign(c) * Math.abs(c) ** 0.7, deck + y, -22.6 + 1.75 * long * Math.sign(q) * Math.abs(q) ** 0.9];
    });
    skin(m, 0xb9bdb6, [boat(3.95, 0.25, 0.7), boat(4.1, 0.7, 0.86), boat(4.55, 1, 1)]);
    skin(m, orange, [boat(4.55, 1.04, 1.01), boat(4.62, 1.04, 1.01), boat(4.95, 0.86, 0.9), boat(5.15, 0.55, 0.7), boat(5.2, 0.05, 0.1)]);
    panes(m, [s * 6.1 + s * 0.79, -21.6], [s * 6.1 + s * 0.79, -23.6], deck + 4.68, 0.14, 5, () => undefined);
    m.material = plating;
    for (const z of [-23.7, -21.5]) {
      rod(m, [s * 4.9, deck + 4.8, z], [s * 6.1, deck + 6, z], 0.09, white, 0.09, 4);
      rod(m, [s * 6.1, deck + 6, z], [s * 6.1, deck + 5.2, z], 0.04, iron, 0.04, 3);
    }
  }
  // Radar over the bridge.
  rod(m, [0, top + 2, front - 1.4], [0, top + 7.4, front - 1.4], 0.2, white, 0.1, 6);
  for (const [y, w] of [[3.6, 3], [5.1, 2.2]] as const) m.box(0, top + y, front - 1.2, w, 0.22, 0.3, 0xc9ccc6);
  m.oval(-2.6, top + 2.7, front - 1.5, 0.65, 0.7, 0.65, 0xc9ccc6, 12, 7);
  m.oval(2.9, top + 2.5, front - 1.7, 0.42, 0.46, 0.42, 0xc9ccc6, 10, 6);
  m.material = lamp;
  m.box(0, top + 7.4, front - 1.4, 0.35, 0.35, 0.35, red);
  m.box(0, top + 5.5, front - 1.1, 0.3, 0.3, 0.3, day);
  // The funnel wears a band of light in the line's color.
  const funnel = rounded(0, -27, 2, 1.25, 0.9);
  m.material = plating;
  shaft(m, 0x22313a, [[deck, funnel], [deck + 10.6, grow(funnel, -0.15)]]);
  shaft(m, 0x0e1214, [[deck + 10.6, grow(funnel, -0.1)], [deck + 11.6, grow(funnel, -0.15)]]);
  m.material = lamp;
  m.intensity = 0.55;
  shaft(m, cyan, [[deck + 8.6, grow(funnel, -0.07)], [deck + 9, grow(funnel, -0.08)]], false, false);
  m.intensity = 1;
  m.material = plating;
  for (const s of [-0.7, 0.7]) rod(m, [s, deck + 11.4, -27], [s, deck + 12.6, -27.3], 0.28, iron, 0.28, 7);
  rail(m, [[-4.6, deck, -28.6], [-2, deck, -28.95], [2, deck, -28.95], [4.6, deck, -28.6]], 0.62);
}

/** A harbor tug, 30 m long, fendered with old tires. */
export function tug(m: Mesh, tide: number, color: number) {
  const length = 15, beam = 2.3, deck = tide + 1.5;
  hull(m, length, beam, 1.5, tide, color);
  const gunwale = waterline(length, beam, 1, 0.02);
  m.material = steel;
  shaft(m, color, [[deck, gunwale], [deck + 0.45, grow(gunwale, 0.08)]], false, false);
  m.material = rubber;
  for (const [i, [x, z]] of gunwale.entries()) if (i % 2 === 0) {
    const size = Math.hypot(x, z * 0.3) || 1, out: XYZ = [x / size, 0, (z * 0.3) / size];
    rod(m, [x, deck - 0.15, z], [x + out[0] * 0.24, deck - 0.15, z + out[2] * 0.24], 0.3, 0x101214, 0.3, 8);
  }
  // A cabin under the wheelhouse, which is glass all round.
  m.material = plating;
  stand(m, -1.35, 1.35, -3.6, 1.2, deck, deck + 1.2, white);
  stand(m, -1.5, 1.5, -3.75, 1.35, deck + 1.2, deck + 1.3, 0x7f8683);
  stand(m, -1, 1, -1.9, 0.8, deck + 1.3, deck + 2.7, white);
  stand(m, -1.25, 1.25, -2.1, 1.1, deck + 2.7, deck + 2.82, orange);
  panes(m, [-1, 0.82], [1, 0.82], deck + 1.75, 0.7, 4, () => 0xffd9a0);
  for (const s of [-1, 1]) {
    panes(m, [s * 1.02, 0.7], [s * 1.02, -1.8], deck + 1.75, 0.7, 4, () => 0xffd9a0);
    panes(m, [s * 1.37, 1], [s * 1.37, -3.4], deck + 0.45, 0.4, 5, () => amber);
    m.material = lamp;
    m.box(s * 1.2, deck + 2.9, 0.4, 0.2, 0.2, 0.3, s > 0 ? red : green);
  }
  m.material = steel;
  rod(m, [0, deck + 1.2, -2.9], [0, deck + 3.6, -3.05], 0.42, orange, 0.36, 10);
  rod(m, [0, deck + 3.1, -3.02], [0, deck + 3.45, -3.04], 0.44, 0x101214, 0.42, 10);
  m.material = plating;
  rod(m, [0, deck + 2.8, -0.8], [0, deck + 5, -0.8], 0.07, white, 0.04, 5);
  m.box(0, deck + 3.9, -0.8, 1.1, 0.08, 0.08, white);
  // The winch and the post its tow runs over.
  rod(m, [-0.6, deck + 0.5, -4.9], [0.6, deck + 0.5, -4.9], 0.4, 0x565d60, 0.4, 9);
  turned(m, [0, deck, 4.6], [[0, 0.26], [0.7, 0.26], [0.75, 0.38], [0.85, 0.38], [0.86, 0.02]], 0x565d60, 10);
  m.material = lamp;
  m.box(0, deck + 5, -0.8, 0.28, 0.3, 0.28, day);
}
