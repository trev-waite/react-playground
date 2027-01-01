import { dice, rod, turn, turned } from "./craft";
import { materials } from "./materials";
import type { Mesh, XYZ } from "./mesh";

const { concrete, steel, plating, lamp, flats, offices, advert } = materials;

export const pink = 0xff2a6d, cyan = 0x19e3ff, red = 0xff2b12, amber = 0xff9a2e, violet = 0x8d4bff, warm = 0xff9748;
export const iron = 0x2c2f31, zinc = 0x8a9094, soot = 0x17191a;
export const walls = [0x767b7c, 0x85796e, 0x62696d, 0x8a8a83, 0x6d625c, 0x596066] as const;
export const glassy = [0x33434b, 0x2b363d, 0x40484b, 0x2f4247] as const;

/** A box something fills, from the street up unless it has a `base`. */
export type Lot = { x0: number; x1: number; z0: number; z1: number; top: number; base?: number };
export type Site = Lot & { seed: number; office: boolean };

/** An outline seen from above, running from the left round the front to the right. */
export type Plan = readonly (readonly [x: number, z: number])[];

export const oval = (x: number, z: number, w: number, d: number, sides = 28, square = 2): Plan =>
  Array.from({ length: sides }, (_, i) => {
    const a = (turn * i) / sides, c = Math.cos(a), s = Math.sin(a), k = 2 / square;
    return [x - w * Math.sign(c) * Math.abs(c) ** k, z + d * Math.sign(s) * Math.abs(s) ** k] as const;
  });

export const round = (x: number, z: number, r: number, sides = 28): Plan => oval(x, z, r, r, sides);

/** A rectangle with its corners turned on a radius. */
export const rounded = (x: number, z: number, w: number, d: number, r: number, steps = 4): Plan =>
  ([[-1, 1, 0], [1, 1, 1], [1, -1, 2], [-1, -1, 3]] as const).flatMap(([sx, sz, quarter]) =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const a = (turn * (quarter + i / steps)) / 4;
      return [x + sx * (w - r) - r * Math.cos(a), z + sz * (d - r) + r * Math.sin(a)] as const;
    }),
  );

/** Flat across the back, and swelling toward the street. */
const bow = (x: number, z: number, w: number, d: number): Plan => [
  ...Array.from({ length: 15 }, (_, i) => [x - w * Math.cos((Math.PI * i) / 14), z - d * 0.1 + d * 1.1 * Math.sin((Math.PI * i) / 14) ** 0.75] as const),
  [x + w, z - d], [x - w, z - d],
];

const spin = (plan: Plan, x: number, z: number, angle: number): Plan => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return plan.map(([u, v]) => [x + (u - x) * c - (v - z) * s, z + (u - x) * s + (v - z) * c] as const);
};

/** Which way each corner of an outline points. */
function facing(plan: Plan): Plan {
  return plan.map((_, i) => {
    const [ax, az] = plan[(i + plan.length - 1) % plan.length]!, [bx, bz] = plan[(i + 1) % plan.length]!;
    const d = Math.hypot(bx - ax, bz - az) || 1;
    return [(az - bz) / d, (bx - ax) / d] as const;
  });
}
export const grow = (plan: Plan, by: number): Plan => {
  const out = facing(plan);
  return plan.map(([x, z], i) => [x + out[i]![0] * by, z + out[i]![1] * by] as const);
};

/** Outlines at rising heights, joined up the sides and closed on top. `under` closes the bottom of one that overhangs. */
export function shaft(m: Mesh, color: number, rings: readonly (readonly [y: number, plan: Plan])[], under = false, over = true) {
  for (let k = 1; k < rings.length; k++) {
    const [y, low] = rings[k - 1]!, [Y, high] = rings[k]!;
    for (let i = 0; i < low.length; i++) {
      const j = (i + 1) % low.length;
      m.face(color, [low[i]![0], y, low[i]![1]], [low[j]![0], y, low[j]![1]], [high[j]![0], Y, high[j]![1]], [high[i]![0], Y, high[i]![1]]);
    }
  }
  const lid = ([y, plan]: readonly [number, Plan], flip: boolean) => {
    for (let i = 1; i + 1 < plan.length; i++) {
      const [a, b, c] = [plan[0]!, plan[flip ? i + 1 : i]!, plan[flip ? i : i + 1]!];
      m.face(color, [a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]]);
    }
  };
  if (over) lid(rings.at(-1)!, false);
  if (under) lid(rings[0]!, true);
}

/** A line of light round an outline. */
export const halo = (m: Mesh, color: number, plan: Plan, y: number, height = 0.5) => shaft(m, color, [[y, plan], [y + height, plan]], false, false);

/** A shaft cut off on the slant: the roof's height follows where it stands. */
function sliced(m: Mesh, color: number, plan: Plan, y: number, roof: (x: number, z: number) => number) {
  const up = plan.map(([x, z]): XYZ => [x, roof(x, z), z]);
  for (let i = 0; i < plan.length; i++) {
    const j = (i + 1) % plan.length, [a, b] = [plan[i]!, plan[j]!];
    m.face(color, [a[0], y, a[1]], [b[0], y, b[1]], up[j]!, up[i]!);
  }
  for (let i = 1; i + 1 < up.length; i++) m.face(color, up[0]!, up[i]!, up[i + 1]!);
}

/** A box standing on something, so its underside is left out. */
export function stand(m: Mesh, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, color: number) {
  shaft(m, color, [[y0, [[x0, z1], [x1, z1], [x1, z0], [x0, z0]]], [y1, [[x0, z1], [x1, z1], [x1, z0], [x0, z0]]]]);
}

/** Thin blades up a wall, one at every corner of the outline that `which` keeps. */
function fins(m: Mesh, plan: Plan, y0: number, y1: number, out: number, color: number, which: (i: number) => boolean = () => true) {
  const way = facing(plan);
  for (const [i, [x, z]] of plan.entries()) {
    if (!which(i)) continue;
    const [u, v] = way[i]!, half = 0.13;
    const at = (s: number, k: number, y: number): XYZ => [x + u * k + v * s * half, y, z + v * k - u * s * half];
    m.face(color, at(-1, out, y0), at(1, out, y0), at(1, out, y1), at(-1, out, y1));
    m.face(color, at(-1, 0, y0), at(-1, out, y0), at(-1, out, y1), at(-1, 0, y1));
    m.face(color, at(1, out, y0), at(1, 0, y0), at(1, 0, y1), at(1, out, y1));
  }
}

/** A dome, as rings of an ellipse. */
export const dome = (r: number, height: number, steps = 6): readonly (readonly [number, number])[] =>
  Array.from({ length: steps + 1 }, (_, i) => [height * Math.sin((turn * i) / steps / 4), Math.max(0.02, r * Math.cos((turn * i) / steps / 4))] as const);

/** A tin roof bent over in an arc, or folded to a ridge with only two sides. Its ridge runs away from the street. */
export function vault(m: Mesh, x0: number, x1: number, z0: number, z1: number, y: number, rise: number, color: number, sides = 8) {
  const at = (i: number, z: number): XYZ => {
    const a = (Math.PI * i) / sides;
    return [(x0 + x1) / 2 - ((x1 - x0) / 2) * Math.cos(a), y + rise * Math.sin(a), z];
  };
  for (let i = 0; i < sides; i++) m.face(color, at(i, z1), at(i + 1, z1), at(i + 1, z0), at(i, z0));
  for (let i = 1; i < sides; i++) {
    m.face(color, at(0, z1), at(i + 1, z1), at(i, z1));
    m.face(color, at(0, z0), at(i, z0), at(i + 1, z0));
  }
}

/** The last three bits of a wall's color say how it is glazed, which the city's shader reads back. */
export const glazed = (color: number, kind: number) => (color & ~7) | kind;

const tone = (picture: number) => Math.round(picture * 28 + 14);
/** A lit panel. Its corners carry its own coordinates, and blue says which picture it shows. */
function hoarding(m: Mesh, a: XYZ, b: XYZ, height: number, picture: number, from = 0, to = 1) {
  m.material = advert;
  m.intensity = 1;
  const [l, r] = [from, to].map(u => (Math.round(u * 255) << 16) + tone(picture)) as [number, number];
  m.face([l, r, r + 0xff00, l + 0xff00], a, b, [b[0], b[1] + height, b[2]], [a[0], a[1] + height, a[2]]);
}

/** A screen that follows the wall behind it, centred where the outline crosses the line out from (x, z) toward (ux, uz). */
export function screen(m: Mesh, plan: Plan, [x, z, ux, uz]: readonly [number, number, number, number], wide: number, y: number, tall: number, picture: number) {
  const marks = [0], n = plan.length;
  for (let i = 0; i < n; i++) marks.push(marks[i]! + Math.hypot(plan[(i + 1) % n]![0] - plan[i]![0], plan[(i + 1) % n]![1] - plan[i]![1]));
  const around = marks[n]!, out = facing(plan);
  let middle = 0;
  for (let i = 0; i < n; i++) {
    const [ax, az] = plan[i]!, [bx, bz] = plan[(i + 1) % n]!;
    const a = (ax - x) * uz - (az - z) * ux, b = (bx - x) * uz - (bz - z) * ux;
    if (a <= 0 && b > 0 && (ax - x) * ux + (az - z) * uz > 0) middle = marks[i]! + (marks[i + 1]! - marks[i]!) * (a / (a - b));
  }
  const at = (s: number, lift: number, h: number): XYZ => {
    const q = (s + around) % around;
    let i = 0;
    while (i < n - 1 && marks[i + 1]! <= q) i++;
    const t = (q - marks[i]!) / (marks[i + 1]! - marks[i]! || 1), j = (i + 1) % n, [u, v] = [0, 1].map(k => plan[i]![k]! + (plan[j]![k]! - plan[i]![k]!) * t) as [number, number];
    return [u + (out[i]![0] + (out[j]![0] - out[i]![0]) * t) * lift, h, v + (out[i]![1] + (out[j]![1] - out[i]![1]) * t) * lift];
  };
  const steps = 6, lip = 0.3;
  for (let i = 0; i < steps; i++) {
    const [a, b] = [i / steps, (i + 1) / steps], [s, e] = [a, b].map(k => middle + (k - 0.5) * (wide + 2 * lip)) as [number, number];
    const [low, high] = [y - lip, y + tall + lip];
    m.material = plating;
    m.face(soot, at(s, 0.7, low), at(e, 0.7, low), at(e, 0.7, high), at(s, 0.7, high));
    m.face(soot, at(s, 0.7, high), at(e, 0.7, high), at(e, 0, high), at(s, 0, high));
    m.face(soot, at(s, 0, low), at(e, 0, low), at(e, 0.7, low), at(s, 0.7, low));
    if (!i) m.face(soot, at(s, 0, low), at(s, 0.7, low), at(s, 0.7, high), at(s, 0, high));
    if (i === steps - 1) m.face(soot, at(e, 0.7, low), at(e, 0, low), at(e, 0, high), at(e, 0.7, high));
    hoarding(m, at(middle + (a - 0.5) * wide, 0.95, y), at(middle + (b - 0.5) * wide, 0.95, y), tall, picture, a, b);
  }
}

/** What a screen may show: the sixth picture is only for tall, narrow signs, and the second for anything as thin. */
const shows = [0, 1, 5, 3, 4, 5, 7, 8, 4] as const;

/** A slab of red light standing off a corner, as tall as it can be. */
function blade(m: Mesh, x: number, z: number, y: number, tall: number) {
  const wide = tall / 7.5;
  m.material = plating;
  shaft(m, soot, [[y - 0.8, rounded(x, z + wide / 2, 0.75, wide / 2 + 0.5, 0.5, 1)], [y + tall + 0.8, rounded(x, z + wide / 2, 0.75, wide / 2 + 0.5, 0.5, 1)]], true);
  hoarding(m, [x + 0.85, y, z + wide], [x + 0.85, y, z], tall, 6);
  hoarding(m, [x - 0.85, y, z], [x - 0.85, y, z + wide], tall, 6);
  m.material = lamp;
  m.intensity = 0.5;
  m.box(x, y, z + wide + 0.56, 0.3, tall, 0.12, red);
  m.intensity = 1;
}

/** Steel crossed over a face, one pair of braces to every dozen floors. */
function braces(m: Mesh, x0: number, x1: number, z: number, y0: number, y1: number) {
  const count = Math.max(1, Math.round((y1 - y0) / ((x1 - x0) * 1.25))), h = (y1 - y0) / count;
  m.material = plating;
  for (let i = 0; i < count; i++) {
    const a = y0 + i * h, b = a + h;
    rod(m, [x0, a, z], [x1, b, z], 0.34, 0x565e62, 0.34, 5);
    rod(m, [x1, a, z], [x0, b, z], 0.34, 0x565e62, 0.34, 5);
    rod(m, [x0, b, z], [x1, b, z], 0.3, 0x565e62, 0.3, 5);
  }
}

/** A mast of drums wrapped in screens, under a red halo. Nobody lives in it. */
export function pylon(m: Mesh, x: number, z: number, top: number, seed: number) {
  m.material = plating;
  shaft(m, 0x4f585c, [[0, round(x, z, 2.6, 24)], [3, round(x, z, 1.5, 24)], [top, round(x, z, 1.3, 24)]]);
  // Ribs up the mast, collars where its sections bolt together, and hatches round its foot.
  for (let i = 0; i < 8; i++) {
    const a = (turn * i) / 8, at = (r: number, y: number): XYZ => [x + r * Math.sin(a), y, z + r * Math.cos(a)];
    rod(m, at(1.52, 3.2), at(1.32, top), 0.09, 0x343b3e, 0.07, 5);
    rod(m, at(2.62, 0.05), at(1.54, 3), 0.1, 0x343b3e, 0.1, 5);
  }
  for (let y = 5; y < top - 6; y += 4.6) turned(m, [x, y, z], [[0, 1.44], [0.06, 1.62], [0.3, 1.62], [0.36, 1.44]], 0x343b3e, 24);
  for (const k of [0.5, 2.5, 4.5, 6.5]) {
    const a = (turn * k) / 8, out: XYZ = [Math.sin(a), 0, Math.cos(a)], at = (u: number, y: number, lift: number): XYZ => {
      const r = 2.64 - (1.1 * y) / 3 + lift;
      return [x + out[0] * r + out[2] * u, y, z + out[2] * r - out[0] * u];
    };
    m.face(0x6b3a2a, at(-0.42, 0.22, 0.02), at(0.42, 0.22, 0.02), at(0.42, 1.3, 0.02), at(-0.42, 1.3, 0.02));
    for (let i = 0; i < 5; i++) m.face(0x15181a, at(-0.3, 0.9 + i * 0.07, 0.035), at(0.3, 0.9 + i * 0.07, 0.035), at(0.3, 0.935 + i * 0.07, 0.035), at(-0.3, 0.935 + i * 0.07, 0.035));
  }
  // Lines of light up the flare of its foot, and a collar over them, so it is not a black wall to anyone on the quay.
  const glow = seed % 2 ? cyan : amber;
  m.material = lamp;
  m.intensity = 0.55;
  for (let i = 0; i < 8; i++) {
    const a = (turn * (i + 0.5)) / 8, at = (y: number): XYZ => {
      const r = 2.66 - (1.1 * y) / 3;
      return [x + r * Math.sin(a), y, z + r * Math.cos(a)];
    };
    rod(m, at(0.35), at(2.7), 0.03, glow, 0.03, 4);
  }
  turned(m, [x, 3.1, z], [[0, 1.5], [0, 1.58], [0.1, 1.58], [0.1, 1.5]], glow, 20);
  m.intensity = 1;
  const count = Math.round(top / 11);
  for (let i = 0; i < count; i++) {
    const y = top - 5.5 - i * 7.4, r = 3.3 - 0.25 * (i % 2), rim = round(x, z, r, 24);
    m.material = plating;
    shaft(m, soot, [[y - 0.9, grow(rim, -0.9)], [y - 0.3, grow(rim, 0.25)], [y, rim], [y + 4.2, rim], [y + 4.5, grow(rim, 0.25)], [y + 5, grow(rim, -0.9)]], true);
    for (let k = 0; k < 24; k++) {
      const a = grow(rim, 0.06)[k]!, b = grow(rim, 0.06)[(k + 1) % 24]!, u = (k % 6) / 6;
      hoarding(m, [a[0], y + 0.15, a[1]], [b[0], y + 0.15, b[1]], 3.9, shows[(seed + i * 2 + Math.floor(k / 6)) % shows.length]!, u, u + 1 / 6);
    }
  }
  m.material = lamp;
  m.intensity = 0.6;
  for (const k of [0, 1]) turned(m, [x, top + 1.2 + k * 1.5, z], [[0, 3.1 - k], [0.36, 3.1 - k], [0.36, 2.7 - k], [0, 2.7 - k], [0, 3.1 - k]], red, 24);
  m.intensity = 1;
  m.material = plating;
  for (let i = 0; i < 4; i++) rod(m, [x, top, z], [x + 2.8 * Math.sin((turn * i) / 4), top + 1.3, z + 2.8 * Math.cos((turn * i) / 4)], 0.1, iron, 0.1, 4);
  rod(m, [x, top, z], [x, top + 7, z], 0.16, iron, 0.05, 5);
}

const forms = ["pair", "drum", "twist", "bullet", "bow", "tiers", "tubes", "ripple"] as const;
/** Short blocks are mostly pairs and bows; the tall ones take every shape. No two neighbours in a row match. */
function formOf({ seed, top, office }: Site) {
  const k = Math.abs(seed * 7 + top);
  if (top < 40) return (["pair", "bow", "ripple", "tubes", "pair"] as const)[k % 5]!;
  return office ? forms[k % 8]! : (["ripple", "pair", "bow", "tiers", "drum", "ripple", "tubes"] as const)[k % 7]!;
}

/** Where a tower's aerial stands on its roof, and how tall it is. */
export function mast(lot: Site): readonly [x: number, z: number, height: number] {
  const { x0, x1, z0, z1, top } = lot, off = formOf(lot) === "pair" || formOf(lot) === "tubes";
  return [x0 + (x1 - x0) * (off ? 0.34 : 0.5), z0 + (z1 - z0) * (off ? 0.36 : 0.5), 4 + top * 0.07];
}

/** A wall round the edge of a roof, and what collects inside it: tanks, fans, dishes and ducts. */
function rooftop(m: Mesh, plan: Plan, y: number, random: () => number, color: number, load = 5) {
  const inner = grow(plan, -0.3), n = plan.length;
  m.material = concrete;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, [a, b, c, d] = [plan[i]!, plan[j]!, inner[j]!, inner[i]!];
    m.face(color, [a[0], y, a[1]], [b[0], y, b[1]], [b[0], y + 0.7, b[1]], [a[0], y + 0.7, a[1]]);
    m.face(color, [a[0], y + 0.7, a[1]], [b[0], y + 0.7, b[1]], [c[0], y + 0.7, c[1]], [d[0], y + 0.7, d[1]]);
    m.face(color, [c[0], y, c[1]], [d[0], y, d[1]], [d[0], y + 0.7, d[1]], [c[0], y + 0.7, c[1]]);
  }
  const cx = plan.reduce((sum, p) => sum + p[0], 0) / n, cz = plan.reduce((sum, p) => sum + p[1], 0) / n;
  const spot = (): readonly [number, number] => {
    const [x, z] = plan[Math.floor(random() * n)]!, k = 0.3 + random() * 0.38;
    return [cx + (x - cx) * k, cz + (z - cz) * k];
  };
  for (let i = 0; i < load; i++) {
    const [x, z] = spot(), s = 0.7 + random() * 0.7;
    const kind = Math.floor(random() * 4);
    m.material = kind === 3 ? plating : steel;
    if (kind === 0) {
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) rod(m, [x + u * s * 0.6, y, z + v * s * 0.6], [x + u * s * 0.6, y + 0.8, z + v * s * 0.6], 0.09, iron, 0.09, 3);
      turned(m, [x, y + 0.8, z], [[0, 0.02], [0, s], [1.7 * s, s], [2.5 * s, 0.05]], 0x8d8577, 8);
    } else if (kind === 1) {
      turned(m, [x, y, z], [[0, s], [0.9, s], [1, s * 0.86], [0.7, s * 0.8], [0.7, 0.02]], zinc, 8);
    } else if (kind === 2) {
      m.place(x, z, random() * 2 - 1, y + 1.1, 0, 0.9);
      turned(m, [0, 0, 0], [[0.5 * s, 1.15 * s], [0, 0.02], [0.5 * s, 1.14 * s]], 0xb9bdbd, 8);
      m.place(0, 0);
      rod(m, [x, y, z], [x, y + 1.1, z], 0.12, iron, 0.1, 4);
    } else {
      const [u, v] = spot();
      rod(m, [x, y + 0.5, z], [u, y + 0.5, v], 0.34, zinc, 0.34, 6);
      shaft(m, 0x59605f, [[y, rounded(x, z, s, s * 0.8, 0.3, 1)], [y + 1.3 * s, rounded(x, z, s, s * 0.8, 0.3, 1)]]);
    }
  }
}

/** What closes a tower off: a dome, a landing pad, or a lit ring round an open roof. */
function crown(m: Mesh, x: number, z: number, r: number, y: number, kind: number, hue: number, random: () => number, plan: Plan) {
  if (kind === 0) {
    m.material = offices;
    turned(m, [x, y, z], dome(r * 0.8, r * 0.55, 4), 0x33434b, 18);
    return;
  }
  rooftop(m, plan, y, random, walls[3], 3);
  if (kind === 1) {
    m.material = plating;
    turned(m, [x, y, z], [[0, r * 0.18], [2, r * 0.18], [2.6, r * 0.66], [3.1, r * 0.66], [3.1, 0.02]], 0x4a5255, 18);
    m.material = lamp;
    m.intensity = 0.4;
    turned(m, [x, y + 2.75, z], [[0, r * 0.67], [0.2, r * 0.67]], amber, 18);
  } else {
    m.material = lamp;
    m.intensity = 0.42;
    halo(m, hue, grow(plan, 0.12), y - 0.9);
  }
  m.intensity = 1;
}

/** One tower on its lot, in whichever form it takes. */
export function tower(m: Mesh, lot: Site) {
  const { x0, x1, z0, z1, top, seed, office } = lot, random = dice(Math.abs(seed) + 5), form = formOf(lot);
  const x = (x0 + x1) / 2, z = (z0 + z1) / 2, inset = 0.7 + random() * 1.1;
  const w = (x1 - x0) / 2 - inset, d = (z1 - z0) / 2 - inset, r = Math.min(w, d);
  // Dressing rolls dice of its own, so that changing it leaves every tower standing as it was.
  const dress = dice(Math.abs(seed) * 3 + 11), kind0 = Math.floor(dress() * (office ? 6 : 5));
  const color = glazed(office ? glassy[Math.floor(random() * glassy.length)]! : walls[Math.floor(random() * walls.length)]!, kind0);
  const skin = office ? offices : flats, rib = office ? 0x565e62 : color;
  const hue = [cyan, pink, amber, warm, 0xbfe9ff, red, violet][Math.floor(random() * 7)]!;
  const foot = 5 + random() * 4, kind = Math.floor(random() * 3);
  m.intensity = 1;
  m.material = flats;
  shaft(m, walls[Math.floor(random() * walls.length)]!, [[0, rounded(x, z, w + inset, d + inset, 2.2, 3)], [foot, rounded(x, z, w + inset, d + inset, 2.2, 3)]]);

  /** Floors of plant break the height every sixty metres or so. */
  const plant = (at: (y: number) => Plan, end: number) => {
    m.material = plating;
    for (let y = 30 + random() * 6; y < end - 8; y += 30) shaft(m, 0x3a4043, [[y, grow(at(y), 0.25)], [y + 1.9, grow(at(y), 0.25)]]);
  };
  const upright = (plan: Plan, y0: number, y1: number) => {
    m.material = skin;
    shaft(m, color, [[y0, plan], [y1, plan]]);
  };
  /** The outline a screen hangs on, and the stretch of wall it may use. */
  const from = foot + 4;
  let face: Plan, until: number, wide: number;
  if (form === "pair") {
    const split = 0.1 + random() * 0.25, shoulder = foot + (top - foot) * (0.6 + random() * 0.22), across = random() < 0.5;
    const tall = across ? rounded(x - w * split, z, w * (1 - split), d, r * 0.34) : rounded(x, z - d * split, w, d * (1 - split), r * 0.34);
    const low = across ? oval(x + w * 0.5, z, w * 0.5, d * 0.86, 20, 2.7) : oval(x, z + d * 0.5, w * 0.9, d * 0.5, 20, 2.7);
    upright(tall, foot, top);
    upright(low, foot, shoulder);
    plant(() => tall, top);
    plant(() => low, shoulder);
    m.material = plating;
    fins(m, tall, foot, top + 0.4, 0.45, rib, i => i % 2 === 0);
    if (office) braces(m, x - w + 1.2, (across ? x - w * 2 * split : x) + w - 1.4, across ? z + d + 0.35 : z - d * split * 2 + d + 0.35, across ? foot : shoulder + 1, top - 1);
    if (dress() < 0.6) {
      // A line of light down two corners.
      m.material = lamp;
      m.intensity = 0.55;
      fins(m, grow(tall, 0.35), foot + 3, top, 0.3, hue, i => i === 2 || i === 7);
      m.intensity = 1;
    }
    rooftop(m, tall, top, random, color, 4);
    rooftop(m, low, shoulder, random, color, 3);
    [face, until, wide] = across ? [tall, top, w * (1 - split) * 1.1] : [low, shoulder, w * 1.1];
  } else if (form === "drum") {
    face = oval(x, z, w, d, 20);
    upright(face, foot, top);
    plant(() => face, top);
    m.material = plating;
    fins(m, face, foot, top + 1.2, 0.5, rib, i => i % 2 === 0);
    crown(m, x, z, r, top, kind, hue, random, face);
    [until, wide] = [top, w * 1.15];
  } else if (form === "twist") {
    // Blocks of a dozen floors, each turned a little further than the one below.
    const count = Math.max(5, Math.round((top - foot) / 13)), h = (top - foot) / count, lean = (random() < 0.5 ? 1 : -1) * (1.5 / count);
    const block = rounded(x, z, r * 0.8, r * 0.8, r * 0.26, 3);
    face = block;
    for (let i = 0; i < count; i++) {
      const plan = spin(block, x, z, lean * i), y = foot + i * h;
      if (i === count - 1) face = plan;
      m.material = skin;
      shaft(m, color, [[y, plan], [y + h - 1.2, plan]], i > 0);
      m.material = plating;
      const neck = spin(grow(block, -0.9), x, z, lean * (i + 0.5));
      shaft(m, 0x3a4043, [[y + h - 1.2, neck], [y + h, neck]]);
    }
    crown(m, x, z, r * 0.8, top, kind, hue, random, face);
    // A turning wall has nowhere level to hang a screen but its first block.
    [face, until, wide] = [block, foot + h, 0];
  } else if (form === "bullet") {
    // Widest a third of the way up, then drawn in to a point.
    const swell = (t: number) => (0.86 + 0.14 * Math.sin(Math.min(1, t * 2.4) * (Math.PI / 2))) * Math.sqrt(Math.max(0.006, 1 - Math.max(0, (t - 0.34) / 0.66) ** 2.3));
    const at = (y: number) => oval(x, z, w * swell((y - foot) / (top - foot)), d * swell((y - foot) / (top - foot)), 22, 2.3);
    m.material = skin;
    shaft(m, color, Array.from({ length: 15 }, (_, i) => {
      const t = 1 - (1 - i / 14) ** 1.6, y = foot + (top - foot) * t;
      return [y, at(y)] as const;
    }));
    plant(at, top * 0.7);
    m.material = lamp;
    m.intensity = 0.4;
    for (const k of [0.62, 0.8]) halo(m, hue, grow(at(top * k), 0.14), top * k);
    m.intensity = 1;
    face = at(foot + 6);
    [until, wide] = [top * 0.45, w * 1.1];
  } else if (form === "bow") {
    face = bow(x, z, w, d);
    const slope = Math.min(0.8, (top * 0.13) / w) * (random() < 0.5 ? 1 : -1), roof = (u: number) => top - Math.abs(slope) * w + slope * (u - x);
    m.material = skin;
    sliced(m, color, face, foot, roof);
    plant(() => face, top - 2 * Math.abs(slope) * w);
    m.material = office ? plating : concrete;
    for (const i of [0, 3, 5, 7, 9, 11, 14, 15, 16]) fins(m, face, foot, roof(face[i]![0]) + 0.5, 0.45, rib, k => k === i);
    m.material = lamp;
    m.intensity = 0.42;
    for (let i = 0; i < 14; i++) {
      const [a, b] = [grow(face, 0.2)[i]!, grow(face, 0.2)[i + 1]!], [p, q] = [roof(a[0]), roof(b[0])];
      m.face(hue, [a[0], p - 0.7, a[1]], [b[0], q - 0.7, b[1]], [b[0], q - 0.2, b[1]], [a[0], p - 0.2, a[1]]);
    }
    m.intensity = 1;
    [until, wide] = [top - 2 * Math.abs(slope) * w, w * 1.15];
  } else if (form === "tiers") {
    // Six or eight sides, drawn in at each step like a telescope.
    const sides = random() < 0.5 ? 6 : 8, plan = (k: number) => oval(x, z, w * k, d * k, sides);
    const steps = [[1, 0.52], [0.8, 0.74], [0.6, 0.89], [0.38, 1]] as const;
    let low = foot;
    for (const [i, [k, t]] of steps.entries()) {
      const high = foot + (top - foot) * t;
      upright(plan(k), low, high);
      m.material = concrete;
      fins(m, plan(k), low, high + 1.4, 0.55, rib);
      m.material = lamp;
      m.intensity = 0.36;
      if (i) halo(m, hue, grow(plan(k), 0.3), low + 0.1);
      m.intensity = 1;
      low = high;
    }
    m.material = plating;
    turned(m, [x, top, z], [[0, r * 0.34], [top * 0.03, r * 0.16], [top * 0.05, 0.3]], 0x4a5255, sides);
    face = plan(1);
    [until, wide] = [foot + (top - foot) * 0.52, w * 0.95];
  } else if (form === "tubes") {
    // The tallest tube stands where the aerial does.
    const [mx, mz] = mast(lot), s = r * 0.54;
    const tubes = [[mx, mz, s, 1], [x + w - s, z - d + s, s, 0.72 + random() * 0.14], [x + w - s * 1.05, z + d - s, s, 0.5 + random() * 0.14], [x - w + s, z + d - s * 1.05, s, 0.62 + random() * 0.1]] as const;
    for (const [i, [u, v, q, t]] of tubes.entries()) {
      const plan = oval(u, v, q, q, 16), y = foot + (top - foot) * t;
      upright(plan, foot, y);
      plant(() => plan, y);
      if (i % 2) {
        m.material = offices;
        turned(m, [u, y, v], dome(q, q * 0.7, 4), 0x33434b, 16);
      } else crown(m, u, v, q, y, 2, hue, random, plan);
    }
    // A blind core fills the gap between them.
    m.material = concrete;
    shaft(m, walls[3], [[foot, rounded(x, z, w * 0.5, d * 0.5, 1, 1)], [foot + (top - foot) * 0.66, rounded(x, z, w * 0.5, d * 0.5, 1, 1)]]);
    const [u, v, q, t] = tubes[2];
    face = oval(u, v, q, q, 16);
    [until, wide] = [foot + (top - foot) * t, q * 1.5];
  } else {
    // Balconies run round every floor or two, each edge a wave a little out of step with the last.
    face = oval(x, z, w * 0.9, d * 0.9, 20, 2.9);
    upright(face, foot, top);
    m.material = concrete;
    const gap = Math.max(4, (top - foot) / 15);
    for (let y = foot + gap; y < top - 1; y += gap) {
      const out = facing(face), plan = face.map(([u, v], i) => {
        const k = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(i * 0.9 + y * 0.16)) * Math.min(1.4, inset + 0.3);
        return [u + out[i]![0] * k, v + out[i]![1] * k] as const;
      });
      shaft(m, color, [[y, plan], [y + 0.5, plan]], true);
    }
    crown(m, x, z, r * 0.9, top, kind, hue, random, face);
    [until, wide] = [top, w];
  }

  const [mx, mz, h] = mast(lot);
  m.material = plating;
  rod(m, [mx, top * 0.8, mz], [mx, top + h, mz], 0.18, iron, 0.05, 5);
  if (top > 90) for (const s of [0.45, 0.7]) rod(m, [mx - 0.9, top + h * s, mz], [mx + 0.9, top + h * s, mz], 0.05, zinc, 0.05, 4);

  const centre = [0, 1].map(k => face.reduce((sum, p) => sum + p[k]!, 0) / face.length) as [number, number];
  if (wide && random() < 0.66) {
    const tall = Math.min(34, top * (0.2 + random() * 0.16), until - from - 3);
    if (tall > 6) screen(m, face, [...centre, 0, 1], Math.min(tall * 0.66, wide), from + random() * (until - from - tall - 2), tall, shows[Math.floor(random() * shows.length)]!);
  }
  if (wide && form !== "bow" && random() < 0.55) {
    const tall = Math.min(26, top * 0.24, until - from - 3);
    if (tall > 6) screen(m, face, [...centre, 1, 0], Math.min(tall * 0.55, wide), until - tall - 3 - random() * Math.max(0, until * 0.2 - 3), tall, shows[Math.floor(random() * shows.length)]!);
  }
  if (top > 74 && form !== "tubes" && form !== "twist" && dress() < 0.62) {
    const tall = Math.min(46, (until - from) * 0.62);
    if (tall > 20) blade(m, dress() < 0.5 ? x - w * 0.72 : x + w * 0.72, z + d * (form === "pair" ? 0.9 : 0.72), until - tall - 3, tall);
  }
  // Blade signs over the street, read from either side.
  for (let i = 0; i < 2; i++) {
    const tall = 4 + random() * 7, y = 4 + random() * 4, u = x0 + 2.6 + random() * (x1 - x0 - 5.2);
    m.material = plating;
    shaft(m, soot, [[y - 0.1, rounded(u, z1 + 0.85, 0.16, 0.8, 0.14, 1)], [y + tall + 0.1, rounded(u, z1 + 0.85, 0.16, 0.8, 0.14, 1)]], true);
    hoarding(m, [u + 0.3, y, z1 + 1.5], [u + 0.3, y, z1 + 0.2], tall, 2);
    hoarding(m, [u - 0.3, y, z1 + 0.2], [u - 0.3, y, z1 + 1.5], tall, 2);
  }
}

/** A block of the walled city: no two built alike, with rooms added wherever one could be hung. */
export function tenement(m: Mesh, { x0, x1, z0, z1, top, seed }: Site) {
  const random = dice(Math.abs(seed) + 5), w = (x1 - x0) / 2, d = (z1 - z0) / 2, x = (x0 + x1) / 2, z = (z0 + z1) / 2, r = Math.min(w, d);
  const color = glazed(walls[Math.floor(random() * walls.length)]!, Math.abs(seed) % 5), kind = Math.floor(random() * 4);
  const plan = kind === 0 ? oval(x, z, w, d, 14, 3) : kind === 1 ? rounded(x, z, w, d, r * 0.4, 1) : rounded(x, z, w, d, r * (0.25 + random() * 0.4), 2);
  // Later floors were set back from the street, or not.
  const step = random() < 0.45 ? top * (0.55 + random() * 0.25) : top, upper = grow(plan, step < top ? -0.9 : 0);
  m.intensity = 1;
  m.material = flats;
  shaft(m, color, [[0, plan], [step, plan]]);
  if (step < top) shaft(m, color, [[step, upper], [top, upper]]);
  for (const s of [-1, 1]) if (random() < 0.6) {
    // Bays swell out of the wall, each ending where its builder ran out of money.
    const u = x + s * w * 0.42, low = 3 + random() * step * 0.3, high = low + 4 + random() * (step - low - 5), out = oval(u, z1 - 0.25, 1.25, 1.1, 8);
    m.material = random() < 0.7 ? flats : steel;
    shaft(m, walls[Math.floor(random() * walls.length)]!, [[low, out], [high, out]], true);
  }
  const cover = Math.floor(random() * 4);
  if (cover < 2) {
    // Tin over the top floor, bent in an arc or folded to a ridge.
    m.material = steel;
    vault(m, x - w * 0.72, x + w * 0.72, z - d * 0.76, z + d * 0.76, top, cover ? 1.7 : 1.9, [0x6b5148, 0x59605f, 0x4f6a63][Math.floor(random() * 3)]!, cover ? 8 : 2);
  } else rooftop(m, upper, top, random, walls[3], cover === 2 ? 4 : 2);
  m.material = plating;
  rod(m, [x - w * 0.4, top, z - d * 0.4], [x - w * 0.4, top + 4 + random() * 3, z - d * 0.4], 0.09, iron, 0.04, 4);
}
