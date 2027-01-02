import { clamp, ease, span } from "./bodywork";
import { drape, type Field, limb, meld, touch } from "./draping";
import { rod, skin, stroke, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import { materials } from "./materials";

const { cloth, rubber, plating, lamp, vinyl } = materials;
const black = 0x131518;

export interface Look {
  coat: number;
  skin: number;
  hair: number;
  /** Long, and belted over the knee, or short with a hood. */
  cut: "trench" | "parka";
  hood?: boolean;
  mask?: number;
  /** A strip of light down the coat, and where it is worn. */
  glow?: number;
  pack?: number;
  long?: boolean;
}

type Ring = readonly [y: number, wide: number, deep: number, z: number, fold: number];
const trench: readonly Ring[] = [
  [0.262, 0.134, 0.112, -0.006, 0.1], [0.3, 0.128, 0.106, -0.004, 0.085], [0.345, 0.121, 0.1, -0.002, 0.07], [0.395, 0.115, 0.093, 0, 0.05], [0.44, 0.11, 0.086, 0, 0.035],
  [0.474, 0.1, 0.077, 0, 0.022], [0.486, 0.094, 0.072, 0, 0.01], [0.51, 0.094, 0.072, 0, 0.01], [0.524, 0.101, 0.077, 0, 0.025], [0.57, 0.106, 0.081, 0, 0.03], [0.62, 0.113, 0.084, 0.002, 0.022],
  [0.665, 0.119, 0.082, 0, 0.014], [0.7, 0.116, 0.073, -0.003, 0.006], [0.722, 0.094, 0.061, -0.006, 0], [0.738, 0.062, 0.05, -0.006, 0],
];
const parka: readonly Ring[] = [
  [0.395, 0.118, 0.1, 0, 0.03], [0.405, 0.127, 0.106, 0, 0.045], [0.44, 0.13, 0.108, 0, 0.055], [0.482, 0.126, 0.104, 0, 0.04], [0.5, 0.117, 0.096, 0, 0.02], [0.518, 0.127, 0.104, 0, 0.045],
  [0.56, 0.13, 0.105, 0.002, 0.05], [0.6, 0.126, 0.101, 0.002, 0.03], [0.615, 0.12, 0.095, 0.002, 0.018], [0.632, 0.127, 0.099, 0.002, 0.035], [0.672, 0.126, 0.091, 0, 0.022], [0.704, 0.118, 0.078, -0.003, 0.01], [0.726, 0.094, 0.066, -0.006, 0], [0.742, 0.064, 0.055, -0.006, 0],
];

/** A coat from its hem to its collar, as thick at each height as the rings say, hanging in folds that deepen toward the hem. */
function body(rings: readonly Ring[], seed: number): Field {
  const hem = rings[0]!, top = rings.at(-1)!;
  return (x, y, z) => {
    let k = 1;
    while (k < rings.length - 1 && rings[k]![0] < y) k++;
    const p = rings[k - 1]!, q = rings[k]!, t = ease(0, 1, clamp((y - p[0]) / (q[0] - p[0])));
    const mix = (i: 1 | 2 | 3 | 4) => p[i] + (q[i] - p[i]) * t, wide = mix(1), deep = mix(2), w = z - mix(3), a = Math.atan2(x, w);
    const lean = y * 9 + seed, ridge = Math.sin(a * 5 + lean) * 0.6 + Math.sin(a * 9 - lean * 1.7) * 0.4;
    // Cloth gathered at the waist pulls short creases out of the belt, above and below it.
    const gather = Math.exp(-(((y - 0.498) / 0.05) ** 2)) * Math.sin(a * 17 + seed * 3) * 0.0022;
    const d = (Math.hypot(x / wide, w / deep) - 1) * Math.min(wide, deep) - mix(4) * 0.15 * ridge - gather;
    return Math.max(d, hem[0] - y, y - top[0]);
  };
}
const around = (n: number, at: (a: number) => XYZ) => Array.from({ length: n }, (_, i) => at((turn * i) / n));

const between = (a: XYZ, b: XYZ, k: number): XYZ => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** Rings along a bent limb, square to it, with the cloth bunched where it bends. */
function sleeve(m: Mesh, color: number, path: readonly (readonly [at: XYZ, r: number])[], seed: number, sides = 10) {
  const rings = path.map(([at, r], k) => {
    const from = path[Math.max(0, k - 1)]![0], to = path[Math.min(path.length - 1, k + 1)]![0];
    const d: XYZ = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], size = Math.hypot(...d) || 1, [x, y, z] = [d[0] / size, d[1] / size, d[2] / size];
    const flat = Math.hypot(y, z) || 1, u: XYZ = [0, z / flat, -y / flat], v: XYZ = [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]];
    return Array.from({ length: sides }, (_, i): XYZ => {
      const a = (turn * i) / sides, w = r * (1 + 0.13 * Math.sin(a * 3 + k * 2.3 + seed) + 0.07 * Math.sin(a * 5 - k * 1.9)), c = Math.cos(a) * w, s = Math.sin(a) * w;
      return [at[0] + u[0] * c + v[0] * s, at[1] + u[1] * c + v[1] * s, at[2] + u[2] * c + v[2] * s];
    });
  });
  skin(m, color, rings);
}

/** A glove: a palm, four fingers curled round whatever it holds, and a thumb across them. */
function hand(m: Mesh, [x, y, z]: XYZ, side: number, color: number) {
  m.oval(x, y, z, 0.014, 0.021, 0.018, color, 10, 6);
  for (let i = 0; i < 4; i++) {
    const h = y + 0.013 - i * 0.0085;
    rod(m, [x + side * 0.004, h, z + 0.012], [x - side * 0.004, h - 0.001, z + 0.025], 0.0049, color, 0.0046, 6);
    rod(m, [x - side * 0.004, h - 0.001, z + 0.025], [x - side * 0.017, h - 0.002, z + 0.02], 0.0046, color, 0.004, 6);
  }
  rod(m, [x - side * 0.006, y + 0.012, z + 0.006], [x - side * 0.018, y + 0.019, z + 0.016], 0.0054, color, 0.0045, 6);
}

/** How far the face stands out at a height (0 at the chin, 1 at the crown) and an angle round from the nose. */
function skull(h: number, a: number): XYZ {
  const jaw = ease(0, 0.42, h), dome = Math.sqrt(Math.max(0, 1 - clamp((h - 0.56) / 0.44) ** 2));
  const wide = (0.03 + 0.019 * jaw) * (h > 0.56 ? dome : 1), deep = (0.041 + 0.015 * ease(0, 0.6, h)) * (h > 0.56 ? dome : 1);
  const c = Math.cos(a), s = Math.sin(a), front = Math.max(0, c);
  const nose = 0.0078 * Math.exp(-(((h - 0.385) / 0.05) ** 2)) * front ** 34 + 0.0052 * Math.exp(-(((h - 0.47) / 0.07) ** 2)) * front ** 60;
  const brow = 0.003 * Math.exp(-(((h - 0.6) / 0.045) ** 2)) * front ** 3, socket = -0.0045 * Math.exp(-(((h - 0.525) / 0.04) ** 2)) * (front ** 2.5 - front ** 22);
  const lips = 0.0032 * Math.exp(-(((h - 0.215) / 0.05) ** 2)) * front ** 9, chin = 0.004 * Math.exp(-(((h - 0.06) / 0.07) ** 2)) * front ** 6;
  return [wide * s, 0.752 + 0.13 * h, 0.004 + deep * c * (c < 0 ? 1.08 : 1) + nose + brow + socket + lips + chin];
}

function head(m: Mesh, look: Look) {
  m.material = cloth;
  // Neck.
  skin(m, look.skin, [[0.715, 0.03], [0.745, 0.027], [0.772, 0.028]].map(([y, r]) => around(12, a => [r! * Math.sin(a), y!, -0.006 + r! * Math.cos(a)])));
  const rows = [0, 0.03, 0.08, 0.14, 0.19, 0.235, 0.28, 0.33, 0.37, 0.41, 0.45, 0.49, 0.525, 0.56, 0.6, 0.65, 0.72, 0.8, 0.88, 0.95, 0.999];
  skin(m, look.skin, rows.map(h => Array.from({ length: 26 }, (_, i) => {
    // More of the points go to the face than to the back of the head.
    const k = (i / 26) * 2 - 1;
    return skull(h, Math.PI * k * (0.45 + 0.55 * k * k));
  })));
  if (!look.hood) for (const s of [-1, 1]) m.oval(s * 0.05, 0.812, -0.002, 0.005, 0.014, 0.009, look.skin, 8, 5);
  m.material = rubber;
  for (const s of [-1, 1]) {
    const eye = skull(0.522, s * 0.36), lid = skull(0.6, s * 0.38), inner = skull(0.592, s * 0.15);
    m.oval(eye[0], eye[1], eye[2] - 0.001, 0.0066, 0.0032, 0.003, 0x1a1412, 8, 5);
    rod(m, [lid[0], lid[1], lid[2] + 0.0005], [inner[0], inner[1], inner[2] + 0.0005], 0.0019, look.hair, 0.0024, 5);
  }
  if (look.mask !== undefined) {
    m.material = cloth;
    skin(m, look.mask, span(0.02, 0.43, 8).map(h => span(-1.35, 1.35, 18).map((a): XYZ => {
      const [x, y, z] = skull(h, a), out = 1.07 + 0.012 * Math.sin(h * 46 + Math.abs(a) * 2);
      return [x * out, y, z * out + 0.002];
    })), false);
    // A filter on each cheek.
    m.material = rubber;
    for (const s of [-1, 1]) {
      const [x, y, z] = skull(0.16, s * 0.75);
      rod(m, [x, y, z], [x * 1.3, y - 0.004, z * 1.2], 0.0125, 0x23272b, 0.0115, 12);
      m.material = plating;
      rod(m, [x * 1.3, y - 0.004, z * 1.2], [x * 1.33, y - 0.0044, z * 1.222], 0.0085, 0x7d8488, 0.0075, 12);
      m.material = rubber;
    }
  } else {
    const [l, r, mid] = [skull(0.212, -0.3), skull(0.212, 0.3), skull(0.206, 0)];
    rod(m, [l[0], l[1], l[2] + 0.0004], [mid[0], mid[1], mid[2] + 0.0006], 0.0014, 0x5a2a26, 0.002, 5);
    rod(m, [mid[0], mid[1], mid[2] + 0.0006], [r[0], r[1], r[2] + 0.0004], 0.002, 0x5a2a26, 0.0014, 5);
  }
  if (look.hood) {
    // Goggles wrap from temple to temple, with a line of light along them, and the hood keeps the rest in the dark.
    m.material = rubber;
    const lens = (h: number, out: number) => span(-1.05, 1.05, 14).map((a): XYZ => {
      const [x, y, z] = skull(h, a);
      return [x * out, y, z * out + 0.002];
    });
    skin(m, 0x0b0d10, [lens(0.44, 1.06), lens(0.46, 1.14), lens(0.525, 1.17), lens(0.59, 1.14), lens(0.61, 1.06)], false);
    m.material = lamp;
    m.intensity = 0.5;
    stroke(m, lens(0.525, 1.18).slice(3, 12), 0.0022, look.glow ?? 0xff4d3a, 5);
    m.intensity = 1;
    return;
  }
  // Hair in locks that fall from a parting, longer at the back.
  m.material = cloth;
  const fringe = (a: number) => (Math.abs(a) < 0.95 ? 0.63 + 0.05 * Math.sin(a * 7 + 1) : Math.abs(a) < 1.35 ? 0.5 : look.long ? -0.28 : 0.2) + 0.018 * Math.sin(a * 23);
  skin(m, look.hair, span(0, 1, 9).map(k => Array.from({ length: 30 }, (_, i): XYZ => {
    const a = (turn * i) / 30 - Math.PI, low = fringe(a), h = low + (0.999 - low) * k, lock = 1.1 + 0.035 * Math.sin(a * 11 + k * 3) + 0.05 * (1 - k) * (look.long ? 1 : 0.4);
    const [x, y, z] = skull(clamp(h, 0.12, 0.999), a);
    return [x * lock, (h < 0.12 ? y + (h - 0.12) * 0.13 : y) + 0.006 * k, 0.004 + (z - 0.004) * lock - (h < 0.12 ? (0.12 - h) * 0.02 : 0)];
  })));
}

/** Head, arms and everything worn above the knee. They stand on y = 0, face +z, and hold \`hands\`. */
export function figure(m: Mesh, look: Look, hands: readonly [left: XYZ, right: XYZ], seed = 0) {
  const rings = look.cut === "trench" ? trench : parka, hem = rings[0]!, trunk = body(rings, seed);
  const arms = ([[-1, hands[0]], [1, hands[1]]] as const).map(([s, at]) => {
    const shoulder: XYZ = [s * 0.093, 0.69, -0.004], reach = [at[0] - shoulder[0], at[1] - shoulder[1], at[2] - shoulder[2]], far = Math.min(0.3, Math.hypot(...reach));
    // The elbow drops back and out by as much as the arm is bent.
    const bend = Math.sqrt(Math.max(0.0004, 0.0236 - (far / 2) ** 2));
    const elbow: XYZ = [shoulder[0] + reach[0]! / 2 + s * bend * 0.42, shoulder[1] + reach[1]! / 2 - bend * 0.62, shoulder[2] + reach[2]! / 2 - bend * 0.66];
    const cuff = between(elbow, at, 0.84);
    return { s, at, elbow, cuff, bent: clamp(bend / 0.12), upper: limb(shoulder, elbow, 0.036, 0.0305), lower: limb(elbow, cuff, 0.0305, 0.0265) };
  });
  const coat: Field = (x, y, z) => {
    let d = trunk(x, y, z);
    for (const { s, upper, lower, bent, elbow } of arms) {
      const [a, along] = upper(x, y, z), [b, down] = lower(x, y, z), near = Math.min(a, b);
      if (near > 0.05) continue;
      // Rings of cloth pile up in the crook of the elbow and above the cuff, and run slantwise down from the shoulder.
      const crook = Math.exp(-(((x - elbow[0]) ** 2 + (y - elbow[1]) ** 2 + (z - elbow[2]) ** 2) / 0.0021)) * (0.35 + bent);
      const slant = Math.sin(along * 15 + z * 70 * s + seed) * (1 - along) * along * 4;
      const pile = Math.sin(down * 34 + x * 60 + seed * 2) * ease(0.35, 1, down);
      d = meld(d, meld(a, b, 0.014) - 0.0036 * crook * Math.sin((along - down) * 30 + x * 50) - 0.0026 * slant - 0.0024 * pile, 0.026);
    }
    if (!look.hood) return d;
    // A hood stands off the head, comes to a soft point behind the crown and spreads over the shoulders.
    const back = z + 0.012, up = y - 0.818, slump = 1 - 0.13 * ease(0.01, 0.07, up);
    const shell = (Math.hypot(x / (0.0615 * slump), up / 0.0745, back / (back < 0 ? 0.073 : 0.098)) - 1) * 0.0615 - 0.0014 * Math.sin(y * 105 + Math.abs(x) * 40 + seed) * ease(0.02, -0.05, z);
    const spread = (y - 0.706) / 0.07, cape = Math.max((Math.hypot(x / (0.094 - 0.045 * ease(0, 1, spread)), (z + 0.008) / (0.078 - 0.024 * ease(0, 1, spread))) - 1) * 0.06 - 0.0016 * Math.sin(Math.atan2(x, z) * 9 + y * 60), 0.7 - y, y - 0.79);
    d = meld(d, meld(shell, cape, 0.022), 0.012);
    const face = (Math.hypot(x / 0.0445, (y - 0.807) / 0.056, (z - 0.094) / 0.068) - 1) * 0.0445;
    return -meld(-d, face, 0.007);
  };
  m.material = cloth;
  drape(m, look.coat, coat, [-0.26, hem[0] - 0.02, -0.16], [0.26, 0.92, 0.26], 0.0102);
  const dark = ((look.coat >> 1) & 0x7f7f7f) + 0x060606;
  /** On the coat at a height and an angle from the front, `out` off it. */
  const front = (y: number, a: number, out = 0.003): XYZ => {
    const s = Math.sin(a), c = Math.cos(a), [x, h, z] = touch(trunk, [0.19 * s, y, 0.19 * c], [0, y, 0]);
    return [x + s * out, h, z + c * out];
  };
  const heights = span(hem[0] + 0.004, 0.7, 12);
  skin(m, look.coat, heights.map(y => [0.02, 0.18, 0.34].map(a => front(y, a, 0.002 + a * 0.012))), false);
  // Flat-felled seams down the sides and the back, a yoke across the shoulders, and stitching along the hem.
  for (const a of [1.5, -1.5, Math.PI]) skin(m, look.coat, heights.map(y => [-0.045, 0, 0.045].map(w => front(y, a + w, w ? 0.0005 : 0.0026))), false);
  skin(m, dark, [0.012, 0.015, 0.018].map((y, j) => around(36, a => front(hem[0] + y, a, j === 1 ? 0.0022 : 0.0004))));
  m.material = rubber;
  stroke(m, heights.map(y => front(y, 0.345, 0.0045)), 0.0016, dark, 4);
  if (look.cut === "trench") {
    for (const y of [0.55, 0.6, 0.65]) for (const a of [0.1, -0.24]) m.oval(...front(y, a, 0.007), 0.0052, 0.0052, 0.003, dark, 8, 4);
    // A belt, its buckle, and the tail of it hanging.
    m.material = cloth;
    skin(m, dark, [[0.486, 0.001], [0.489, 0.005], [0.507, 0.005], [0.51, 0.001]].map(([y, out]) => around(36, a => front(y!, a, out))));
    m.material = plating;
    const [bx, , bz] = front(0.498, 0.1, 0.012);
    m.box(bx, 0.487, bz, 0.021, 0.023, 0.004, 0x8f9496);
    m.material = cloth;
    m.face(dark, front(0.49, 0.2, 0.011), front(0.49, 0.36, 0.011), front(0.4, 0.42, 0.013), front(0.405, 0.3, 0.013));
  } else {
    for (const s of [-1, 1]) {
      // Pockets with flaps, and drawcords.
      m.material = cloth;
      m.face(dark, front(0.475, s * 0.62, 0.006), front(0.475, s * 1.12, 0.006), front(0.452, s * 1.12, 0.011), front(0.452, s * 0.62, 0.011));
      m.material = rubber;
      rod(m, front(0.715, s * 0.2, 0.012), front(0.63, s * 0.14, 0.01), 0.0022, 0xb8bcb8, 0.0022, 5);
    }
  }
  // Collar or hood.
  m.material = cloth;
  if (look.hood) {
    // The seam over the crown that gives it its shape, and the cord round the opening.
    const crown = span(-2.2, 1.05, 14).map((a): XYZ => touch(coat, [0, 0.818 + 0.13 * Math.cos(a), 0.13 * Math.sin(a) - 0.01], [0, 0.818, -0.01]));
    stroke(m, crown, 0.0018, dark, 5);
    stroke(m, around(28, a => touch(coat, [0.051 * Math.sin(a), 0.812 + 0.066 * Math.cos(a), 0.13], [0.051 * Math.sin(a), 0.812 + 0.066 * Math.cos(a), -0.02])), 0.0024, dark, 5);
  } else {
    const flare = [[0.728, 0.052, 0.05], [0.752, 0.053, 0.053], [0.782, 0.058, 0.06], [0.779, 0.064, 0.066], [0.748, 0.073, 0.07]] as const;
    const rows = flare.map(([y, w, d]) => span(0.42, turn - 0.42, 20).map((a): XYZ => [w * Math.sin(a), y - 0.012 * Math.cos(a), -0.006 + d * Math.cos(a)]));
    skin(m, look.coat, rows, false);
  }
  for (const { s, at, elbow, cuff } of arms) {
    m.material = cloth;
    // A band round the cuff, and the end of the sleeve inside it.
    sleeve(m, dark, [[between(elbow, at, 0.8), 0.0278], [between(elbow, at, 0.805), 0.0296], [between(elbow, at, 0.885), 0.0292], [between(elbow, at, 0.89), 0.024]], seed + s, 14);
    sleeve(m, black, [[cuff, 0.019], [at, 0.0165]], seed, 10);
    m.material = look.mask === undefined ? cloth : rubber;
    hand(m, at, s, look.mask === undefined ? look.skin : black);
  }
  head(m, look);
  if (look.pack !== undefined) {
    m.material = rubber;
    for (const [y, w, h, d] of [[0.46, 0.15, 0.2, 0.07], [0.49, 0.11, 0.1, 0.1]] as const) {
      const z = -0.085 - d / 2, r = 0.02, plan = (k: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, b]) => [[a! * (w / 2 - k), z + b! * (d / 2 - r - k)], [a! * (w / 2 - r - k), z + b! * (d / 2 - k)]] as const).map(([x, v]) => [x, v] as const);
      const ring = (k: number, at: number): XYZ[] => plan(k).sort((p, q) => Math.atan2(p[0], p[1] - z) - Math.atan2(q[0], q[1] - z)).map(([x, v]): XYZ => [x, at, v]);
      skin(m, look.pack, [ring(0.02, y), ring(0, y + 0.012), ring(0, y + h - 0.016), ring(0.02, y + h)]);
    }
    for (const s of [-1, 1]) stroke(m, [front(0.56, Math.PI - s * 0.7, 0.004), front(0.66, s * 1.5, 0.004), front(0.69, s * 0.75, 0.006), front(0.6, s * 0.72, 0.006), front(0.52, s * 1.25, 0.005)], 0.0075, black, 5);
  }
  if (look.glow !== undefined) {
    m.material = lamp;
    m.intensity = 0.55;
    if (look.pack !== undefined) m.box(0, 0.5, -0.186, 0.075, 0.006, 0.002, look.glow);
    stroke(m, heights.slice(3).map(y => front(y, -0.62, 0.0045)), 0.0021, look.glow, 4);
    m.intensity = 1;
  }
}

/** Trousers and a boot, from the hip through the knee to the ankle. */
export function leg(m: Mesh, hip: XYZ, knee: XYZ, ankle: XYZ, toe: number, color: number, sole: number) {
  const on = between;
  m.material = cloth;
  sleeve(m, color, [[hip, 0.056], [on(hip, knee, 0.55), 0.05], [on(hip, knee, 0.92), 0.042], [on(knee, ankle, 0.1), 0.044], [on(knee, ankle, 0.5), 0.04], [on(knee, ankle, 0.82), 0.037], [on(knee, ankle, 0.95), 0.041]], hip[0] * 40, 9);
  const [x, y, z] = ankle, s = Math.sin(toe), c = Math.cos(toe), at = (u: number, h: number, w: number): XYZ => [x + u, y + h * c - w * s, z + h * s + w * c];
  m.material = rubber;
  const last = (h: number, k: number): XYZ[] => Array.from({ length: 12 }, (_, i) => {
    const a = (turn * i) / 12, w = Math.cos(a);
    return at(0.034 * k * Math.sin(a) * (w > 0 ? 1.06 : 0.86), h, 0.028 + 0.073 * k * w);
  });
  skin(m, black, [last(-0.032, 1), last(-0.016, 1), last(0, 0.86), ...[[0.016, 0.6, -0.006], [0.045, 0.52, -0.012]].map(([h, k, back]) => last(h!, k!).map(([a, b, d]): XYZ => [a, b, d + back! - 0.018]))]);
  skin(m, sole, [last(-0.045, 1.02), last(-0.032, 1.05), last(-0.03, 1)]);
}

/** The dark a thing leaves on wet ground where it stands: deepest in the middle, gone at the edge. */
export function shade(m: Mesh, [x, y, z]: XYZ, wide: number, deep: number, angle: number, dark: number) {
  m.material = vinyl;
  const c = Math.cos(angle), s = Math.sin(angle), middle = Math.round(dark * 88) * 0x010101, soft = Math.round(dark * 40) * 0x010101;
  const rim = (k: number) => Array.from({ length: 9 }, (_, i): XYZ => {
    const u = wide * k * Math.cos((turn * i) / 9), v = deep * k * Math.sin((turn * i) / 9);
    return [x + u * c + v * s, y, z - u * s + v * c];
  });
  const inner = rim(0.5), outer = rim(1);
  for (let i = 0; i < 9; i++) {
    const j = (i + 1) % 9;
    m.face([middle, soft, soft, soft], [x, y, z], inner[i]!, inner[j]!);
    m.face([soft, soft, 0, 0], inner[i]!, inner[j]!, outer[j]!, outer[i]!);
  }
}

/** An umbrella has eight ribs under a skin that sags between them, and a crooked handle. */
const rib = ([px, py, pz]: XYZ, k: number, a: number, taut: boolean): XYZ => {
  const r = 0.3 * Math.sin(k * 1.18) * (taut ? 1 : 0.95);
  return [px + r * Math.sin(a), py - 0.25 * (1 - Math.cos(k * 1.18)) + (taut ? 0 : 0.011 * k), pz + r * Math.cos(a)];
};
export function canopy(m: Mesh, color: number, clear: boolean, peak: XYZ) {
  const sides = clear ? 16 : 32;
  m.material = clear ? vinyl : cloth;
  skin(m, color, [0.02, 0.25, 0.5, 0.75, 1].map(k => Array.from({ length: sides }, (_, i) => rib(peak, k, (turn * i) / sides, i % (sides / 8) === 0))));
}
export function spokes(m: Mesh, [hx, hy, hz]: XYZ, peak: XYZ) {
  const [px, py, pz] = peak;
  m.material = plating;
  for (let i = 0; i < 8; i++) {
    const a = (turn * i) / 8, under = ([x, y, z]: XYZ): XYZ => [x, y - 0.004, z];
    stroke(m, [0.05, 0.4, 0.72, 1].map(k => under(rib(peak, k, a, true))), 0.0017, 0xaab0b2, 4);
    rod(m, [px, py - 0.13, pz], under(rib(peak, 0.55, a, true)), 0.0014, 0xaab0b2, 0.0014, 4);
  }
  rod(m, [px, py + 0.03, pz], [px, py - 0.01, pz], 0.003, 0xaab0b2, 0.005, 6);
  rod(m, [hx, hy - 0.02, hz], [px, py, pz], 0.0048, 0x9aa0a4, 0.0042, 7);
  m.material = rubber;
  stroke(m, [[hx, hy + 0.03, hz], [hx, hy - 0.05, hz], [hx, hy - 0.072, hz + 0.008], [hx, hy - 0.076, hz + 0.022], [hx, hy - 0.06, hz + 0.03]], 0.0068, 0x2b1b14, 7);
}
