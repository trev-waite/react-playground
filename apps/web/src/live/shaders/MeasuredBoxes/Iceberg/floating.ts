import type { Vector } from "@/live/shaders/MeasuredBoxes/view";
import { CELL, distanceAt, slopeAt, type Shape } from "./shape";

/** Time in the box runs this much faster than real: a berg this size takes minutes to roll. */
const HASTE = 8;
/** Glacier ice against polar sea water, by weight. */
export const DENSITY = 917 / 1027;
/** Half the box's side, in the units ice is measured in, and so how many metres one is. */
export const HALF = 4.4;
const METRES = 1000 / (2 * HALF);
/** The Earth's pull, in those units and the box's own hurried seconds. */
export const GRAVITY = (9.81 / METRES) * HASTE ** 2;
/** Water that has to move with the ice makes it slower to start, bobbing and rolling. */
const CARRIED = 0.5;
const CARRIED_ROUND = 0.35;
/** How much of its speed the sea takes in a second, and the more of it the faster it goes. */
const DRAG = 0.34;
const DRAG_ROUND = 0.3;
const DRAG_FAST = 0.5;
/** The depth over which a point of ice goes from dry to under, as wide as the ice it stands for. */
const SOFT = CELL * 2;

type Turn = readonly [w: number, x: number, y: number, z: number];

/** Ice afloat. `place` is where its centre is; a point p of its shape is at place + turn·(p − center). */
export type Body = {
  shape: Shape;
  place: [number, number, number];
  turn: Turn;
  speed: [number, number, number];
  spin: [number, number, number];
  /** What was above the water long enough to keep its snow, in the shape's space: the way up, and how high it starts. */
  snow: [number, number, number, number];
  /** The share of it under water. */
  under: number;
};

const multiply = (a: Turn, b: Turn): Turn => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];

/** The turn as three rows: multiply them by a point of the shape to get where it lies in the box. */
export function rowsOf([w, x, y, z]: Turn): readonly [Vector, Vector, Vector] {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

/** A direction in the shape's space, as the box has it. */
export function wayToBox(body: Body, [x, y, z]: Vector): Vector {
  const [a, b, c] = rowsOf(body.turn);
  return [a[0] * x + a[1] * y + a[2] * z, b[0] * x + b[1] * y + b[2] * z, c[0] * x + c[1] * y + c[2] * z];
}

export function toBox(body: Body, [x, y, z]: Vector): Vector {
  const { center } = body.shape;
  const way = wayToBox(body, [x - center[0], y - center[1], z - center[2]]);
  return [body.place[0] + way[0], body.place[1] + way[1], body.place[2] + way[2]];
}

/** A direction in the box, as the shape has it. */
export function wayToShape(body: Body, [x, y, z]: Vector): Vector {
  const [a, b, c] = rowsOf(body.turn);
  return [a[0] * x + b[0] * y + c[0] * z, a[1] * x + b[1] * y + c[1] * z, a[2] * x + b[2] * y + c[2] * z];
}

export function toShape(body: Body, [x, y, z]: Vector): Vector {
  const { center } = body.shape;
  const way = wayToShape(body, [x - body.place[0], y - body.place[1], z - body.place[2]]);
  return [way[0] + center[0], way[1] + center[1], way[2] + center[2]];
}

export function afloat(shape: Shape, x = 0, z = 0): Body {
  return { shape, place: [x, 0, z], turn: [1, 0, 0, 0], speed: [0, 0, 0], spin: [0, 0, 0], snow: [0, 1, 0, 0], under: 0 };
}

/** Turns ice round where it floats, which changes nothing of its balance. */
export function swing(body: Body, angle: number) {
  body.turn = multiply([Math.cos(angle / 2), 0, Math.sin(angle / 2), 0], body.turn);
}

/** The snow line as it would be if the ice had always floated as it does now. */
function snowNow(body: Body): [number, number, number, number] {
  const up = wayToShape(body, [0, 1, 0]);
  const { center } = body.shape;
  return [up[0], up[1], up[2], up[0] * center[0] + up[1] * center[1] + up[2] * center[2] - body.place[1]];
}

/** Snows on what is above the water now. */
export function snowOn(body: Body) {
  body.snow = snowNow(body);
}

/**
 * Moves ice on by a moment, with the sea's surface at 0. Its weight pulls at its centre and the water pushes up on what is
 * under, so it rolls until the two are in line. `stir` hears of each point crossing the surface: where, and how fast.
 */
export function float(body: Body, seconds: number, stir?: (x: number, z: number, vx: number, vy: number, vz: number) => void) {
  const { shape, place, speed, spin } = body;
  const { points, center, spread } = shape;
  const [a, b, c] = rowsOf(body.turn);
  const count = points.length / 3;
  let under = 0;
  let round = 0;
  let over = 0;
  for (let i = 0; i < points.length; i += 3) {
    const dx = points[i]! - center[0];
    const dy = points[i + 1]! - center[1];
    const dz = points[i + 2]! - center[2];
    const y = b[0] * dx + b[1] * dy + b[2] * dz;
    const depth = 0.5 - (place[1] + y) / SOFT;
    if (depth <= 0) continue;
    const share = depth < 1 ? depth : 1;
    const x = a[0] * dx + a[1] * dy + a[2] * dz;
    const z = c[0] * dx + c[1] * dy + c[2] * dz;
    under += share;
    round -= z * share;
    over += x * share;
    if (stir && depth < 1) stir(place[0] + x, place[2] + z, speed[0] + spin[1] * z - spin[2] * y, speed[1] + spin[2] * x - spin[0] * z, speed[2] + spin[0] * y - spin[1] * x);
  }
  under /= count;
  body.under = under;
  speed[1] += seconds * GRAVITY * ((under / DENSITY - 1) / (1 + CARRIED * under));
  const turning = (GRAVITY * seconds) / (DENSITY * count * spread * (1 + CARRIED_ROUND * under));
  spin[0] += round * turning;
  spin[2] += over * turning;

  const fast = Math.hypot(...speed);
  const quick = Math.hypot(...spin);
  const slowed = Math.exp(-seconds * under * (DRAG + DRAG_FAST * fast));
  const calmed = Math.exp(-seconds * (0.02 + under * (DRAG_ROUND + DRAG_FAST * quick)));
  for (const axis of [0, 1, 2] as const) {
    speed[axis] *= slowed;
    spin[axis] *= calmed;
    place[axis] += speed[axis] * seconds;
  }
  const more = multiply([0, spin[0], spin[1], spin[2]], body.turn);
  const next = body.turn.map((part, i) => part + 0.5 * seconds * more[i]!);
  const size = Math.hypot(...next);
  body.turn = [next[0]! / size, next[1]! / size, next[2]! / size, next[3]! / size];
}

/** New snow and frost move the snow line toward where the water is now, while washed ice shows blue. */
export function frost(body: Body, share: number) {
  const now = snowNow(body);
  const next = body.snow.map((part, i) => part + (now[i]! - part) * share);
  const size = Math.hypot(next[0]!, next[1]!, next[2]!) || 1;
  body.snow = [next[0]! / size, next[1]! / size, next[2]! / size, next[3]!];
}

/** Keeps a small body out of a large one: where its points are inside, both are pushed apart. */
export function nudge(small: Body, large: Body, seconds: number) {
  const between = Math.hypot(small.place[0] - large.place[0], small.place[1] - large.place[1], small.place[2] - large.place[2]);
  if (between > small.shape.radius + large.shape.radius) return;
  const { points } = small.shape;
  const push: [number, number, number] = [0, 0, 0];
  const twist: [number, number, number] = [0, 0, 0];
  let touching = 0;
  const step = 3 * Math.max(1, Math.floor(points.length / 3 / 160));
  for (let i = 0; i < points.length; i += step) {
    const at = toBox(small, [points[i]!, points[i + 1]!, points[i + 2]!]);
    const [x, y, z] = toShape(large, at);
    const deep = -distanceAt(large.shape, x, y, z);
    if (deep <= 0) continue;
    const out = slopeAt(large.shape, x, y, z);
    const [a, b, c] = rowsOf(large.turn);
    const force = Math.min(0.6, deep);
    const way: Vector = [(a[0] * out[0] + a[1] * out[1] + a[2] * out[2]) * force, (b[0] * out[0] + b[1] * out[1] + b[2] * out[2]) * force, (c[0] * out[0] + c[1] * out[1] + c[2] * out[2]) * force];
    const arm = [at[0] - small.place[0], at[1] - small.place[1], at[2] - small.place[2]] as const;
    touching++;
    for (const axis of [0, 1, 2] as const) push[axis] += way[axis];
    twist[0] += arm[1] * way[2] - arm[2] * way[1];
    twist[1] += arm[2] * way[0] - arm[0] * way[2];
    twist[2] += arm[0] * way[1] - arm[1] * way[0];
  }
  if (touching === 0) return;
  const strength = (seconds * 26) / Math.sqrt(touching * (points.length / step + 1));
  const light = small.shape.volume / large.shape.volume;
  for (const axis of [0, 1, 2] as const) {
    small.speed[axis] += push[axis] * strength;
    large.speed[axis] -= push[axis] * strength * light;
    small.spin[axis] += (twist[axis] * strength * 0.5) / small.shape.spread;
  }
}
