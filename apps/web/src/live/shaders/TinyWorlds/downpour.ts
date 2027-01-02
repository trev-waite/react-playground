import { STRIDE, type Mesh, type XYZ } from "./mesh";
import type { Sight } from "./scene";

/** Nightshift is built at two metres to the unit. Everything here works in metres and seconds, then scales. */
const UNIT = 0.5;
export const gravity = 9.81 * UNIT;

/** How fast a raindrop of this diameter falls in still air, in m/s. Atlas's 1973 fit to Gunn and Kinzer's measurements. */
export const terminal = (millimetres: number) => 9.65 - 10.3 * Math.exp(-0.6 * millimetres);

/** Marshall and Palmer's spread of drop sizes at 25 mm of rain an hour, without the drizzle too fine to see. */
const SLOPE = 4.1 * 25 ** -0.21;
const diameter = (chance: number) => Math.min(5, 1 - Math.log(1 - chance * 0.999) / SLOPE);

/** A gusting wind along the street, in m/s. */
function wind(t: number, x = 0) {
  const gust = Math.sin(t * 0.61 - x * 0.12) + 0.6 * Math.sin(t * 1.37 - x * 0.21 + 1.3) + 0.3 * Math.sin(t * 3.1 - x * 0.4);
  return 1.5 + 0.95 * gust;
}

const noise = (i: number, k: number) => {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

const CELL = 0.2;
const HALF = 12;
const SIDE = (2 * HALF) / CELL;
const cell = (v: number) => Math.max(0, Math.min(SIDE - 1, Math.floor((v + HALF) / CELL)));

/** The highest surface over each patch of ground, so a drop stops at the roof, awning or road it really meets. */
export class Rooftops {
  private readonly height = new Float32Array(SIDE * SIDE);
  constructor(vertices: Float32Array) {
    for (let i = 0; i < vertices.length; i += STRIDE * 3) {
      const j = i + STRIDE, k = j + STRIDE;
      const ax = vertices[i]!, ay = vertices[i + 1]!, az = vertices[i + 2]!;
      const ux = vertices[j]! - ax, uy = vertices[j + 1]! - ay, uz = vertices[j + 2]! - az;
      const vx = vertices[k]! - ax, vy = vertices[k + 1]! - ay, vz = vertices[k + 2]! - az;
      const area = ux * vz - uz * vx;
      if (Math.abs(area) < 1e-7) continue;
      const x0 = cell(ax + Math.min(0, ux, vx)), x1 = cell(ax + Math.max(0, ux, vx));
      const z0 = cell(az + Math.min(0, uz, vz)), z1 = cell(az + Math.max(0, uz, vz));
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          const px = (x + 0.5) * CELL - HALF - ax, pz = (z + 0.5) * CELL - HALF - az;
          const s = (px * vz - pz * vx) / area, t = (ux * pz - uz * px) / area;
          if (s < 0 || t < 0 || s + t > 1) continue;
          const y = ay + s * uy + t * vy, at = x + z * SIDE;
          if (y > this.height[at]!) this.height[at] = y;
        }
    }
  }
  at(x: number, z: number) {
    const i = Math.floor((x + HALF) / CELL), j = Math.floor((z + HALF) / CELL);
    return i < 0 || j < 0 || i >= SIDE || j >= SIDE ? 0 : this.height[i + j * SIDE]!;
  }
}

/** Each drop keeps its size, so its speed and its place in the cycle are worked out once. */
const drops: { size: number; speed: number; start: number }[] = [];
function drop(i: number) {
  return (drops[i] ??= (() => {
    const size = diameter(noise(i, 1));
    return { size, speed: terminal(size) * UNIT, start: noise(i, 2) };
  })());
}

/** One drop's fall. It lands somewhere new each time round, and the splash keeps the place and the moment. */
export function fall(i: number, t: number, roofs: Rooftops, sight: Sight, gust = wind(t), top = 18.5) {
  const { size, speed, start } = drop(i);
  const reach = sight.eye ? 15 : 2 * HALF - 0.4;
  const from = sight.eye ? sight.eye[1]! + 7 : top;
  const period = from / speed + 0.35;
  const clock = t / period + start;
  const round = Math.floor(clock);
  let x = (noise(i, 3 + round * 2) - 0.5) * reach,
    z = (noise(i, 4 + round * 2) - 0.5) * reach;
  if (sight.eye) {
    // Keep each drop fixed in the world while the field of rain wraps around the walker.
    x += Math.round((sight.eye[0]! - x) / reach) * reach;
    z += Math.round((sight.eye[2]! - z) / reach) * reach;
  }
  const ground = roofs.at(x, z);
  const age = (clock - round) * period;
  const y = from - age * speed;
  const drift = (gust * UNIT) / speed;
  return { x, y, z, ground, size, speed, drift, landed: age - (from - ground) / speed };
}

const SHUTTER = 1 / 24;

export function rain(m: Mesh, t: number, count: number, roofs: Rooftops, sight: Sight, material: number) {
  const c = Math.cos(sight.yaw), s = Math.sin(sight.yaw), gust = wind(t);
  m.place(0, 0);
  m.material = material;
  const streak = (x: number, y: number, z: number, lean: number, length: number, w: number, alpha: number) => {
    const shade = Math.round(Math.min(1, alpha) * 255) << 16;
    m.face(
      [shade, shade + 0xff00, shade + 0xff00, shade],
      [x - c * w, y, z + s * w], [x + c * w, y, z - s * w],
      [x + c * w - lean * length, y + length, z - s * w], [x - c * w - lean * length, y + length, z + s * w],
    );
  };
  for (let i = 0; i < count; i++) {
    const drop = fall(i, t, roofs, sight, gust);
    const away = sight.eye ? Math.hypot(drop.x - sight.eye[0]!, drop.z - sight.eye[2]!) : 0;
    const w = sight.eye ? Math.max(0.0015, away * 0.0011) : 0.0115;
    if (away && away < 0.9) continue;
    if (drop.landed < 0) {
      const above = drop.y - drop.ground;
      const length = Math.min(drop.speed * SHUTTER, above);
      const x = drop.x - drop.drift * above;
      streak(x, drop.y, drop.z, drop.drift, length, w, 0.24 + 0.09 * drop.size);
    } else if (drop.landed < 0.24) {
      // The crown throws a few beads up and out. They follow plain ballistics back to the surface.
      for (let k = 0; k < 3; k++) {
        const a = noise(i, k + 9) * 6.283, up = (0.9 + 0.9 * noise(i, k + 20)) * UNIT, out = 0.55 * UNIT;
        const h = up * drop.landed - 0.5 * gravity * drop.landed ** 2;
        if (h < 0) continue;
        const r = 0.012 + out * drop.landed;
        streak(drop.x + r * Math.cos(a), drop.ground + h, drop.z + r * Math.sin(a), 0, w * 2.4, w * 1.1, 0.75);
      }
    }
  }
}

/** Water gathering on an edge until it lets go, then falling from rest. */
export function drips(m: Mesh, t: number, edges: readonly (readonly [x: number, y: number, z: number, ground: number])[], sight: Sight, material: number) {
  const c = Math.cos(sight.yaw), s = Math.sin(sight.yaw);
  m.place(0, 0);
  m.material = material;
  for (const [i, [x, y, z, ground]] of edges.entries()) {
    const time = Math.sqrt((2 * (y - ground)) / gravity);
    const period = time + 0.16 + 0.9 * noise(i, 5);
    const age = (t + 9 * noise(i, 6)) % period;
    if (age > time) continue;
    const h = y - 0.5 * gravity * age * age;
    const length = Math.min(0.03 + gravity * age * SHUTTER, h - ground), w = sight.eye ? 0.004 : 0.011;
    const ends = [0xa00000, 0xa0ff00, 0xa0ff00, 0xa00000] as const;
    m.face(ends, [x - c * w, h, z + s * w], [x + c * w, h, z - s * w], [x + c * w, h + length, z - s * w], [x - c * w, h + length, z + s * w]);
  }
}

/** Warm, wet air rising from a grate or a pot. It slows as it mixes, spreads, cools and leans with the wind. */
export function steam(m: Mesh, t: number, vents: readonly (readonly [number, number, number, number])[], sight: Sight, material: number) {
  const c = Math.cos(sight.yaw), s = Math.sin(sight.yaw);
  m.place(0, 0);
  m.material = material;
  const life = 4.2, puffs = 16;
  for (const [v, [x, y, z, size]] of vents.entries())
    for (let i = 0; i < puffs; i++) {
      const age = (t + (i / puffs) * life + noise(v, 1) * 3) % life, k = age / life;
      const rise = 1.5 * size * (1 - Math.exp(-age * 0.8));
      const r = size * (0.16 + 0.68 * Math.sqrt(k)) * (0.8 + 0.4 * noise(i, v + 31));
      const swirl = 0.34 * size * k;
      const u = x + wind(t - age * 0.4, x) * UNIT * 0.22 * age * k + swirl * Math.sin(age * 2.3 + i * 2);
      const w = z + swirl * Math.cos(age * 1.9 + i), h = y + rise;
      const alpha = Math.round(255 * Math.min(1, k * 7) * (1 - k) ** 1.4) << 16;
      // Green and blue carry the puff's own coordinates.
      m.face(
        [alpha, alpha + 0xff00, alpha + 0xffff, alpha + 0xff],
        [u - c * r, h - r, w + s * r], [u + c * r, h - r, w - s * r], [u + c * r, h + r, w - s * r], [u - c * r, h + r, w + s * r],
      );
    }
}

const tick = 1 / 120;

/** A hanging cable as a chain of weights, integrated by position so its tension never blows up. */
export class Cable {
  readonly at: Float32Array;
  private readonly before: Float32Array;
  private readonly rest: number;
  private readonly give: Float32Array;
  constructor(readonly from: XYZ, readonly to: XYZ, slack: number, readonly lanterns: readonly number[] = [], readonly links = 14) {
    this.at = new Float32Array((links + 1) * 3);
    this.give = new Float32Array(links + 1).fill(1);
    this.give[0] = this.give[links] = 0;
    for (const node of lanterns) this.give[node] = 0.2;
    const span = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    this.rest = (span * slack) / links;
    for (let i = 0; i <= links; i++)
      for (let k = 0; k < 3; k++) this.at[i * 3 + k] = from[k]! + ((to[k]! - from[k]!) * i) / links;
    for (let i = 1; i < links; i++) this.at[i * 3 + 1]! -= Math.sin((Math.PI * i) / links) * span * Math.sqrt((slack - 1) * 0.375);
    this.before = this.at.slice();
  }
  /** `wash` is the downdraft of anything hovering nearby: its place and its strength in m/s. */
  step(t: number, wash?: { x: number; y: number; z: number; speed: number }) {
    const { at, before, links, give, rest } = this;
    for (let i = 1; i < links; i++) {
      const j = i * 3, heavy = give[i]! < 1;
      let blowX = wind(t, at[j]!) * UNIT, blowY = 0;
      const blowZ = 0.4 * UNIT * Math.sin(t * 0.83 + at[j]!);
      if (wash) {
        const d = Math.hypot(at[j]! - wash.x, at[j + 2]! - wash.z), under = wash.y - at[j + 1]!;
        if (under > 0 && d < 3) {
          const push = (wash.speed * UNIT * (1 - d / 3)) / (1 + under * 0.5);
          blowY -= push;
          blowX += (push * (at[j]! - wash.x)) / (d + 0.3);
        }
      }
      // Drag grows with the square of the air's speed past the cable. A lantern catches more, but weighs more still.
      const drag = heavy ? 1.1 : 1.9;
      for (let k = 0; k < 3; k++) {
        const speed = (at[j + k]! - before[j + k]!) / tick, past = (k ? (k > 1 ? blowZ : blowY) : blowX) - speed;
        const pull = drag * past * (0.35 + Math.abs(past)) - (k === 1 ? gravity : 0);
        const next = at[j + k]! + (at[j + k]! - before[j + k]!) * 0.9992 + pull * tick * tick;
        before[j + k] = at[j + k]!;
        at[j + k] = next;
      }
    }
    for (let pass = 0; pass < 6; pass++)
      for (let i = 0; i < links; i++) {
        const a = i * 3, b = a + 3;
        const dx = at[b]! - at[a]!, dy = at[b + 1]! - at[a + 1]!, dz = at[b + 2]! - at[a + 2]!;
        const length = Math.hypot(dx, dy, dz) || 1;
        // A cable pulls but never pushes.
        if (length <= rest) continue;
        const share = (length - rest) / length / (give[i]! + give[i + 1]!);
        const near = share * give[i]!, far = share * give[i + 1]!;
        at[a]! += dx * near;
        at[a + 1]! += dy * near;
        at[a + 2]! += dz * near;
        at[b]! -= dx * far;
        at[b + 1]! -= dy * far;
        at[b + 2]! -= dz * far;
      }
  }
  point(i: number): XYZ {
    return [this.at[i * 3]!, this.at[i * 3 + 1]!, this.at[i * 3 + 2]!];
  }
}

/** Steps cables at a fixed rate whatever the screen's. A jump in time settles them instead of replaying it. */
export function rigging(build: () => Cable[]) {
  let cables = build(), now = 0;
  return (t: number, wash?: Parameters<Cable["step"]>[1]) => {
    if (t < now) {
      cables = build();
      now = t;
    }
    if (t - now > 0.25) now = t - 0.25;
    for (; now + tick <= t; now += tick) for (const cable of cables) cable.step(now, wash);
    return cables;
  };
}
