import { EYE_DISTANCE, GLASS, LEVEL, OUTLINE, type Vector, type View } from "./view";
import type { Point } from "./orbit";

/** Where a hand is in the liquid: the ray through it from the eye, how far along that it holds on, and the place there. */
export type Hold = { from: Vector; way: Vector; depth: number; at: Vector };

/** How far into the liquid a hand reaches, from the near glass at 0 to the far side, or the water, at 1. */
const REACHES = 0.42;
/** The fastest a hand drags the liquid, in the ball's radiuses a second. */
const MAX_SPEED = 2.6;
/** How soon the liquid under a hand takes on its speed, a second. */
const GRIP = 60;

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The glass turns a ray so little on its way in that a hand never notices, so this one goes straight. */
export function holdAt({ eye, right, up, forward }: View, [x, y]: Point): Hold {
  const kept = Math.min(1, 0.95 / Math.max(0.001, Math.hypot(x, y)));
  const lean = [0, 1, 2].map(axis => forward[axis]! + (right[axis]! * x + up[axis]! * y) * kept * OUTLINE);
  const size = Math.hypot(...lean);
  const way = lean.map(part => part / size) as unknown as Vector;
  const near = -dot(eye, way);
  const half = Math.sqrt(Math.max(0, near * near - EYE_DISTANCE ** 2 + GLASS.inner ** 2));
  const enters = near - half;
  const pool = way[1] < 0 ? (LEVEL - eye[1]) / way[1] : Infinity;
  const depth = enters + REACHES * Math.max(0.1, Math.min(near + half, pool) - enters);
  return { from: eye, way, depth, at: [eye[0] + way[0] * depth, eye[1] + way[1] * depth, eye[2] + way[2] * depth] };
}

/** What a hand does to the liquid as it goes from one place to another, or null if it all but rests. */
export function dragged(before: Hold, now: Hold, seconds: number) {
  const speed = [0, 1, 2].map(axis => (now.at[axis]! - before.at[axis]!) / seconds) as unknown as Vector;
  const fast = Math.hypot(...speed);
  if (fast < 0.02) return null;
  const held = Math.min(1, MAX_SPEED / fast);
  return {
    from: now.from,
    way: now.way,
    depth: now.depth,
    speed: [speed[0] * held, speed[1] * held, speed[2] * held] as Vector,
    grip: Math.min(1, fast / 0.5) * (1 - Math.exp(-GRIP * seconds)),
  };
}
