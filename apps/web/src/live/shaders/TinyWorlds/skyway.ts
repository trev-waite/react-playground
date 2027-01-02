import { dice, rod, turn } from "./craft";
import { Mesh, type XYZ } from "./mesh";
import { beacons, bend, bridge, EDGE, plumes } from "./metropolis";
import { materials } from "./materials";
import type { Sight } from "./scene";

const noise = (i: number, k: number) => {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

type Lane = { at(s: number): XYZ; length: number; speed: number; count: number; from: number };

/** A lane through these points, its corners rounded as tightly as a craft at that speed would turn. */
function lane(points: readonly XYZ[], speed: number, count: number, from: number, radius = 14): Lane {
  const path = bend(points, radius);
  const marks = [0];
  for (let i = 1; i < path.length; i++) marks.push(marks[i - 1]! + Math.hypot(...[0, 1, 2].map(k => path[i]![k]! - path[i - 1]![k]!)));
  const length = marks.at(-1)!;
  return {
    length, speed, count, from,
    at(s) {
      let i = 1;
      while (i < marks.length - 1 && marks[i]! < s) i++;
      const t = (s - marks[i - 1]!) / (marks[i]! - marks[i - 1]! || 1), a = path[i - 1]!, b = path[i]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    },
  };
}

const e = EDGE;
/** Speeds are in units of two metres a second: 9 is 65 km/h on the road, 24 is 173 km/h in the air. */
const lanes: readonly Lane[] = [
  lane([[-e, 24, 3.6], [-e / 2, 24, 3.6], [e, 24, 3.6]], 19, 24, 0),
  lane([[e, 29, 7.4], [0, 29, 7.4], [-e, 29, 7.4]], 19, 24, 200),
  lane([[-31.6, 52, -e], [-31.6, 52, 34], [60, 46, 46], [e, 46, 46]], 23, 34, 400),
  lane([[e, 52, 52], [62, 52, 52], [-28.2, 58, 40], [-28.2, 58, -e]], 23, 34, 600),
  lane([[81.6, 70, e], [81.6, 70, 0], [81.6, 70, -e]], 24, 26, 800),
  lane([[78.2, 76, -e], [78.2, 76, 0], [78.2, 76, e]], 24, 26, 1000),
  lane([[-e, 90, -46.6], [0, 90, -46.6], [e, 90, -46.6]], 24, 26, 1200),
  lane([[e, 96, -43.2], [28, 96, -43.2], [30, 104, 60], [-60, 104, 90], [-e, 104, 90]], 25, 40, 1400),
  lane([[-e, 172, -40], [-90, 172, -36], [-22, 176, -40], [-20, 180, -94], [40, 184, -96], [e, 184, -60]], 27, 40, 1600, 24),
  lane([[-76.8, bridge.deck + 0.5, -e], [-76.8, bridge.deck + 0.5, bridge.z + 1.8], [e, bridge.deck + 0.5, bridge.z + 1.8]], 14, 38, 1800, 35.8),
  lane([[e, bridge.deck + 0.5, bridge.z - 1.8], [-73.2, bridge.deck + 0.5, bridge.z - 1.8], [-73.2, bridge.deck + 0.5, -e]], 14, 38, 2000, 32.2),
  lane([[-e, 0.5, 4.25], [-60, 0.5, 4.25], [-13, 0.5, 4.25]], 9, 14, 2200),
  lane([[e, 0.5, 5.75], [60, 0.5, 5.75], [13, 0.5, 5.75]], 9, 14, 2400),
  lane([[-72.4, 0.5, -e], [-72.4, 0.5, 0], [-72.4, 0.5, e]], 9, 20, 2600),
  lane([[32.6, 0.5, -e], [32.6, 0.5, -60], [32.6, 0.5, 1]], 9, 12, 2800),
];

/** Every craft in the lanes as the two lights that can be made out from a distance: white ahead, red behind. */
export function traffic(m: Mesh, t: number, { yaw, eye, pixel = 0.4 }: Sight) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  m.place(0, 0);
  m.material = materials.spark;
  const light = (p: XYZ, r: number, gain: number, white: boolean) => {
    // Green and blue are the sprite's own coordinates. Red is its strength: white lights use the upper half of the range.
    const tone = Math.round((white ? 0.5 + 0.5 * gain : 0.49 * gain) * 255) << 16;
    m.face([tone, tone + 0xff00, tone + 0xffff, tone + 0xff], [p[0] - c * r, p[1] - r, p[2] + s * r], [p[0] + c * r, p[1] - r, p[2] - s * r], [p[0] + c * r, p[1] + r, p[2] - s * r], [p[0] - c * r, p[1] + r, p[2] + s * r]);
  };
  const size = (p: XYZ, real: number) => {
    if (!eye) return Math.max(real, pixel * 1.5);
    const away = Math.hypot(p[0] - eye[0]!, p[1] - eye[1]!, p[2] - eye[2]!);
    return away < 3 ? 0 : Math.max(real, away * pixel * 1.5);
  };
  for (const { at, length, speed, count, from } of lanes)
    for (let i = 0; i < count; i++) {
      const travel = (t * speed + ((i + 0.62 * noise(from + i, 1)) * length) / count) % length;
      const p = at(travel);
      if (eye && (p[0] - eye[0]!) * s + (p[2] - eye[2]!) * c > 4) continue;
      const back = at(Math.max(0, travel - 2.2));
      const gap = Math.min(travel, length - travel), fade = Math.min(1, gap / 5);
      // Whichever end faces the eye outshines the other.
      const dx = p[0] - back[0], dz = p[2] - back[2], run = Math.hypot(dx, dz) || 1;
      const facing = eye ? (dx * (eye[0]! - p[0]) + dz * (eye[2]! - p[2])) / (run * Math.hypot(eye[0]! - p[0], eye[2]! - p[2])) : (dx * s + dz * c) / run;
      const ahead = size(p, eye ? 0.13 : 0.42), behind = size(back, eye ? 0.11 : 0.34);
      if (ahead) light(p, ahead * 1.5, fade * (0.5 + 0.5 * Math.max(0, facing)), true);
      if (behind) light(back, behind * 1.4, fade * (0.42 + 0.5 * Math.max(0, -facing)), false);
    }
  for (const [i, p] of beacons.entries()) {
    const on = Math.max(0, Math.sin(t * 2.1 + i * 1.7)) ** 3;
    if (on > 0.02) light(p, Math.max(0.9, size(p, 0.9) * 1.6), on, false);
  }
}

/** Steam from chimneys and cooling towers: slow, because each puff is as wide as a house. */
export function chimneys(m: Mesh, t: number, { yaw }: Sight) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  m.place(0, 0);
  m.material = materials.steam;
  const life = 26, puffs = 13;
  for (const [v, [x, y, z, size]] of plumes.entries())
    for (let i = 0; i < puffs; i++) {
      const age = (t + (i / puffs) * life + noise(v, 1) * 9) % life, k = age / life;
      const r = size * (0.24 + 0.95 * Math.sqrt(k)) * (0.8 + 0.4 * noise(i, v + 31));
      const u = x + 1.5 * age * (0.4 + k) + Math.sin(age * 0.6 + i * 2) * size * 0.2 * k, w = z - 0.5 * age * k, h = y + size * 3.6 * (1 - Math.exp(-age * 0.09));
      const alpha = Math.round(255 * Math.min(1, k * 9) * (1 - k) ** 1.3) << 16;
      m.face([alpha, alpha + 0xff00, alpha + 0xffff, alpha + 0xff], [u - c * r, h - r, w + s * r], [u + c * r, h - r, w - s * r], [u + c * r, h + r, w - s * r], [u - c * r, h + r, w + s * r]);
    }
}

const swim = { x: -52, z: -70, radius: 31, height: 112 };
/** A koi 110 m long, drawn in light, swimming round the tallest tower. */
export function hologram(m: Mesh, t: number, action: number) {
  if (action >= 0.82) return;
  m.place(0, 0);
  m.material = materials.holo;
  const length = 62, rings = 26, sides = 12;
  const spine = (k: number): { at: XYZ; side: XYZ } => {
    // A wave runs down the body and grows toward the tail, which is how a fish pushes itself along.
    const wave = Math.sin(k * 5.2 - t * 1.5) * (0.5 + 3.4 * k * k);
    const a = t * 0.085 - (k * length) / swim.radius, r = swim.radius + wave;
    return { at: [swim.x + r * Math.sin(a), swim.height + 7 * Math.sin(t * 0.13 - k * 0.8), swim.z + r * Math.cos(a)], side: [Math.sin(a), 0, Math.cos(a)] };
  };
  // Blunt at the head, deepest a third of the way back, then a long taper to the tail.
  const girth = (k: number) => 15.2 * k ** 0.5 * (1 - k) ** 1.15 + 0.5;
  const ring = (k: number) => {
    const { at, side } = spine(k), g = girth(k);
    return Array.from({ length: sides }, (_, i): XYZ => {
      const a = (turn * i) / sides;
      return [at[0] + side[0] * g * 0.66 * Math.sin(a), at[1] + g * Math.cos(a), at[2] + side[2] * g * 0.66 * Math.sin(a)];
    });
  };
  const tone = (k: number, round: number, part = 0) => (Math.round(k * 255) << 16) + (Math.round(round * 255) << 8) + part;
  let last = ring(0.004);
  for (let j = 1; j <= rings; j++) {
    const k0 = Math.max(0.004, (j - 1) / rings), k1 = j / rings, next = ring(Math.min(0.985, k1));
    const from = spine(k0).at, to = spine(Math.min(0.985, k1)).at;
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides, u = i / sides, v = (i + 1) / sides;
      const out = (p: XYZ, c: XYZ): XYZ => [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
      m.face([tone(k0, u), tone(k0, v), tone(k1, v), tone(k1, u)], last[i]!, last[n]!, next[n]!, next[i]!, [out(last[i]!, from), out(last[n]!, from), out(next[n]!, to), out(next[i]!, to)]);
    }
    last = next;
  }
  const fan = (k: number, dir: (s: number) => XYZ, reach: number) => {
    const { at } = spine(k), steps = 7;
    for (let i = 0; i < steps; i++) {
      const point = (q: number): XYZ => {
        const d = dir(q), r = reach * (0.78 + 0.22 * Math.cos(q * 9));
        return [at[0] + d[0] * r, at[1] + d[1] * r, at[2] + d[2] * r];
      };
      m.face([tone(0, 0.5, 255), tone(1, i / steps, 255), tone(1, (i + 1) / steps, 255), 0], at, point(i / steps), point((i + 1) / steps));
    }
  };
  // Tail, fins and the sail along the back, each streaming behind the fish.
  const behind = (k: number): XYZ => {
    const a = spine(k).at, b = spine(k + 0.02).at, d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    return [(b[0] - a[0]) / d, (b[1] - a[1]) / d, (b[2] - a[2]) / d];
  };
  const tail = behind(0.96), flick = Math.sin(5.2 - t * 1.5);
  fan(0.97, q => {
    const a = (q - 0.5) * 2.1, { side } = spine(1);
    return [tail[0] * Math.cos(a) + side[0] * 0.24 * flick, Math.sin(a) + tail[1], tail[2] * Math.cos(a) + side[2] * 0.24 * flick];
  }, 21);
  for (const s of [-1, 1]) {
    const back = behind(0.24), { side } = spine(0.24), beat = 0.25 * Math.sin(t * 0.9 + s);
    fan(0.24, q => {
      const a = 0.3 + q * 1.1;
      return [back[0] * Math.cos(a) + side[0] * s * Math.sin(a), -0.3 + beat * q, back[2] * Math.cos(a) + side[2] * s * Math.sin(a)];
    }, 15);
  }
  const sail = behind(0.4);
  fan(0.36, q => {
    const a = 0.35 + q * 0.7;
    return [sail[0] * Math.cos(a), Math.sin(a), sail[2] * Math.cos(a)];
  }, 15);
}

/** Colors that the hologram shader reads as places on a surface: how far along, how far round, and which drawing. */
const mark = (along: number, round: number, shape: number) => (Math.round(along * 255) << 16) + (Math.round(round * 255) << 8) + shape * 64;

const drifter = { x: -104, y: 92, z: 34, r: 14 };
/** A jellyfish sixty metres across, adrift over the walled city. */
export function jellyfish(m: Mesh, t: number, action: number) {
  if (action >= 0.82) return;
  m.place(0, 0);
  m.material = materials.holo;
  const { x, z, r } = drifter, sides = 24, rings = 9;
  // It squeezes quickly, glides, then opens again, and rises a little on each stroke.
  const phase = (t * 0.28) % 1, squeeze = phase < 0.3 ? Math.sin((phase / 0.3) * (Math.PI / 2)) : Math.cos(((phase - 0.3) / 0.7) * (Math.PI / 2)) ** 1.4;
  const y = drifter.y + 2.4 * squeeze + 3 * Math.sin(t * 0.11), cx = x + 5 * Math.sin(t * 0.07);
  const at = (k: number, i: number): { p: XYZ; n: XYZ } => {
    const a = (turn * i) / sides, v = k * 1.72, wide = r * (1 - 0.2 * squeeze * k), frill = k > 0.9 ? 0.06 * Math.sin(a * 8 + t) : 0;
    const q = wide * Math.sin(v) * (1 + frill), h = r * (0.62 + 0.16 * squeeze) * Math.cos(v);
    return { p: [cx + q * Math.sin(a), y + h, z + q * Math.cos(a)], n: [Math.sin(v) * Math.sin(a), Math.cos(v), Math.sin(v) * Math.cos(a)] };
  };
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < sides; i++) {
      const [k, l] = [j / rings, (j + 1) / rings], [a, b, c, d] = [at(k, i), at(k, i + 1), at(l, i + 1), at(l, i)];
      m.face([mark(k, i / sides, 1), mark(k, (i + 1) / sides, 1), mark(l, (i + 1) / sides, 1), mark(l, i / sides, 1)], a.p, b.p, c.p, d.p, [a.n, b.n, c.n, d.n]);
    }
  // Arms and tentacles trail behind the stroke that moved it.
  for (let i = 0; i < 16; i++) {
    const arm = i % 4 === 0, a = (turn * i) / 16 + 0.1, from = arm ? 0.18 : 0.9, long = arm ? 26 : 34 + 9 * noise(i, 3), steps = 10;
    const point = (s: number): XYZ => {
      const q = r * from * (1 - 0.2 * squeeze) * (1 - 0.35 * s), sway = s * s * (arm ? 3.4 : 2.4);
      return [cx + q * Math.sin(a) + sway * Math.sin(t * 0.8 - s * 5 + i), y - 1.6 - long * s * (1 + 0.1 * squeeze), z + q * Math.cos(a) + sway * Math.cos(t * 0.7 - s * 4.4 + i * 2)];
    };
    for (let j = 0; j < steps; j++) {
      const [s, e] = [j / steps, (j + 1) / steps], w = (arm ? 1.25 : 0.34) * (1 - s * 0.85), u = (arm ? 1.25 : 0.34) * (1 - e * 0.85), [p, q] = [point(s), point(e)];
      const [c, d] = [Math.cos(a), -Math.sin(a)], tone = (k: number) => mark(0.55 * (1 - k), 0.35 + 0.3 * (i % 3), 3);
      m.face([tone(s), tone(s), tone(e), tone(e)], [p[0] - c * w, p[1], p[2] - d * w], [p[0] + c * w, p[1], p[2] + d * w], [q[0] + c * u, q[1], q[2] + d * u], [q[0] - c * u, q[1], q[2] - d * u]);
    }
  }
}

/** Headlines turning round the taller of the two drums, and round the tower across the avenue from it. */
export function tickers(m: Mesh, t: number, action: number) {
  if (action >= 0.82) return;
  m.place(0, 0);
  m.material = materials.holo;
  for (const [x, z, y, r, high, way] of [[98, -126, 150, 16.5, 7, 1], [-52, -70, 172, 13, 6, -1]] as const)
    for (let i = 0; i < 40; i++) {
      const spin = way * t * 0.05, a = (turn * i) / 40 + spin, b = (turn * (i + 1)) / 40 + spin, [u, v] = [i / 40, (i + 1) / 40];
      const n: XYZ = [Math.sin(a), 0, Math.cos(a)], o: XYZ = [Math.sin(b), 0, Math.cos(b)];
      m.face([mark(u, 0, 2), mark(v, 0, 2), mark(v, 1, 2), mark(u, 1, 2)], [x + r * n[0], y, z + r * n[2]], [x + r * o[0], y, z + r * o[2]], [x + r * o[0], y + high, z + r * o[2]], [x + r * n[0], y + high, z + r * n[2]], [n, o, o, n]);
    }
}

/** A cherry tree drawn in light: twigs grown by halving, and a cloud of petals round every tip. */
const cherry = (() => {
  const m = new Mesh(2400), random = dice(88);
  m.material = materials.holo;
  const grow = (p: XYZ, way: XYZ, long: number, r: number, depth: number) => {
    const q: XYZ = [p[0] + way[0] * long, p[1] + way[1] * long, p[2] + way[2] * long];
    rod(m, p, q, r, mark(0.42, 0.1, 3), r * 0.65, 3);
    if (depth < 3)
      for (let i = 0; i < 44 - depth * 6; i++) {
        const [a, b, k] = [random() * turn, random() * turn, 0.05 + 0.2 * random() ** 0.6], s = 0.014 + 0.02 * random(), tint = mark(0.45 + 0.5 * random(), random(), 3);
        const c: XYZ = [q[0] + k * Math.cos(a) * Math.cos(b), q[1] + 0.7 * k * Math.sin(b), q[2] + k * Math.sin(a) * Math.cos(b)];
        m.face(tint, c, [c[0] + s * Math.cos(b * 3), c[1] + s, c[2] + s * Math.sin(b * 3)], [c[0] + s * Math.cos(a * 5), c[1] - s * 0.4, c[2] + s * Math.sin(a * 5)]);
      }
    if (!depth) return;
    for (const side of [-1, 1]) {
      const a = random() * turn, k = 0.55 + 0.3 * random(), d: XYZ = [way[0] + side * k * Math.cos(a), way[1] * 0.82 + 0.12, way[2] + side * k * Math.sin(a)], size = Math.hypot(...d);
      grow(q, [d[0] / size, d[1] / size, d[2] / size], long * (0.68 + 0.16 * random()), r * 0.62, depth - 1);
    }
  };
  grow([0, 0, 0], [0.05, 1, 0.02], 0.52, 0.03, 4);
  return m;
})();
const trees = [[-4.4, 7.85, 1.05], [9.2, 7.85, 1.25], [-0.2, 8.15, 0.8], [14, 7.7, 1.1], [-15.5, 1.4, 1.2], [14.6, 1.5, 1]] as const;
export function orchard(m: Mesh) {
  for (const [x, z, size] of trees) m.copy(cherry, x, 0.4, z, size);
}
/** They come loose, drift down and fade before they land. */
export function petals(m: Mesh, t: number, action: number) {
  if (action >= 0.82) return;
  m.place(0, 0);
  m.material = materials.holo;
  for (let i = 0; i < 90; i++) {
    const [x, z, size] = trees[i % trees.length]!, life = 5 + 3 * noise(i, 1), age = (t + noise(i, 2) * life) % life, k = age / life;
    const u = x + (noise(i, 3) - 0.5) * 1.5 * size + 0.22 * age + 0.12 * Math.sin(age * 2 + i), w = z + (noise(i, 4) - 0.5) * 1.5 * size + 0.1 * Math.cos(age * 1.7 + i), y = 0.3 + 1.9 * size * (1 - k);
    const s = 0.02, a = age * 2.2 + i;
    m.face(mark(0.85 * Math.min(1, (1 - k) * 4, k * 6), noise(i, 5), 3), [u, y, w], [u + s * Math.cos(a), y + s * Math.sin(a * 0.7), w + s * Math.sin(a)], [u - s * Math.sin(a), y + s * 0.6, w + s * Math.cos(a)]);
  }
}

export type Shaft = readonly [from: XYZ, to: XYZ, narrow: number, wide: number, strength: number, cold: boolean];
const lamps: readonly Shaft[] = [[-3.1, 3.13], [8.9, 3.13], [-8.3, 5.67], [5.9, 5.67]].map(([x, z]) => [[x!, 4.1, z!], [x!, 0.1, z!], 0.12, 1.35, 0.3, false] as const);
/** Headlamps, street lamps, and searchlights sweeping the underside of the cloud. */
export function shafts(m: Mesh, t: number, { yaw, eye, close }: Sight, beams: readonly Shaft[]) {
  m.place(0, 0);
  m.material = materials.beam;
  const search = [[-88, 13, 138, 0], [55, 140, -69, 2.1], [131, 173, -116, 4.4], [-25, 2, 150, 1.2]].map(([x, y, z, own]): Shaft => {
    const a = own! + 0.5 * Math.sin(t * 0.13 + own! * 3), lean = 0.3 + 0.14 * Math.sin(t * 0.17 + own! * 5);
    return [[x!, y!, z!], [x! + 170 * lean * Math.sin(a), y! + 170, z! + 170 * lean * Math.cos(a)], 0.9, 9, 0.5, true];
  });
  for (const [from, to, narrow, wide, strength, cold] of close ? [...search, ...lamps, ...beams] : search) {
    // A flat strip turned to face the eye stands in for the cone.
    const d: XYZ = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const look: XYZ = eye ? [from[0] + d[0] / 2 - eye[0]!, from[1] + d[1] / 2 - eye[1]!, from[2] + d[2] / 2 - eye[2]!] : [Math.sin(yaw), 0.3, Math.cos(yaw)];
    const side: XYZ = [d[1] * look[2] - d[2] * look[1], d[2] * look[0] - d[0] * look[2], d[0] * look[1] - d[1] * look[0]], size = Math.hypot(...side) || 1;
    const off = (p: XYZ, k: number): XYZ => [p[0] + (side[0] / size) * k, p[1] + (side[1] / size) * k, p[2] + (side[2] / size) * k];
    const tone = Math.round((cold ? 0.5 + strength / 2 : strength / 2) * 255) << 16, steps = 4;
    for (let i = 0; i < steps; i++) {
      const on = (k: number): XYZ => [from[0] + d[0] * k, from[1] + d[1] * k, from[2] + d[2] * k], [a, b] = [i / steps, (i + 1) / steps], [w, v] = [narrow + (wide - narrow) * a, narrow + (wide - narrow) * b];
      const [p, q] = [tone + Math.round(a * 255), tone + Math.round(b * 255)];
      m.face([p, p + 0xff00, q + 0xff00, q], off(on(a), -w), off(on(a), w), off(on(b), v), off(on(b), -v));
    }
  }
}
