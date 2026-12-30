export type Vector = readonly [number, number, number];
export type View = { eye: Vector; right: Vector; up: Vector; forward: Vector };
type Disc = { x: number; y: number; radius: number };
/** What is under a point on the glass: the sky or the water, where on its map, from 0 to 1 each way, and how large the map draws things there. */
export type Aim = { on: "sky" | "water"; at: readonly [number, number]; scale: number };

/** The ball is one across its radius. It is hollow, with air over water in it. */
export const GLASS = { inner: 0.975, bend: 1.5, air: 1.005, water: 1.33 } as const;
/** The water's level, up from the middle of the ball. */
export const LEVEL = -0.42;
/** The dome over the water is mapped flat and round, as a stereographic map is, so folds keep their shape and no seam shows from any side: the crown in the middle, the water at the rim. This is the rim's place before it is fitted to 1. */
export const RIM = Math.sqrt((GLASS.inner - LEVEL) / (GLASS.inner + LEVEL));
/** How much sooner the sky's colors climb near the water than at the crown, as an eye looking down sees less of the top. */
export const CROWD = 0.9;
/** Where the light over the table comes from. */
export const SUN = unit([-0.4, 0.92, -0.1]);
/** How far from the middle of the ball the table is shaded by it. */
export const SHADED = 1.66;
export const EYE_DISTANCE = 5.2;
/** How far the eye looks down on the ball: at first, and from the lowest it goes to the highest. */
export const PITCH = Math.PI / 4;
export const PITCHES = [0.16, 1.4] as const;
/** How wide a ray at the ball's outline leans from one at its middle. */
export const OUTLINE = 1 / Math.sqrt(EYE_DISTANCE ** 2 - 1);

/** The ball's share of the shorter side, and how far it gives way to its shadow, so the two sit in the middle together. */
const SPAN = 0.64;
const GIVES_WAY = 0.3;
/** Past this share of the ball's radius its wall only bends the room, so a hand there holds on to what is just inside. */
const CLEAR = 0.97;

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (from: Vector, way: Vector, far: number): Vector => [from[0] + way[0] * far, from[1] + way[1] * far, from[2] + way[2] * far];

function unit(v: Vector): Vector {
  const size = Math.hypot(...v);
  return [v[0] / size, v[1] / size, v[2] / size];
}

/** As GLSL's refract, for a ray that is never wholly turned back. */
function refract(way: Vector, normal: Vector, ratio: number): Vector {
  const facing = dot(normal, way);
  const kept = Math.max(0, 1 - ratio * ratio * (1 - facing * facing));
  const push = ratio * facing + Math.sqrt(kept);
  return [ratio * way[0] - push * normal[0], ratio * way[1] - push * normal[1], ratio * way[2] - push * normal[2]];
}

export function viewFrom(yaw: number, pitch: number): View {
  const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
  return {
    eye: [sy * cp * EYE_DISTANCE, sp * EYE_DISTANCE, cy * cp * EYE_DISTANCE],
    right: [cy, 0, -sy],
    up: [-sy * sp, cp, -cy * sp],
    forward: [-sy * cp, -sp, -cy * cp],
  };
}

export function ballIn(width: number, height: number, { right, up }: View): Disc {
  const radius = (Math.min(width, height) * SPAN) / 2;
  const shadow = along([0, 0, 0], SUN, -1 / SUN[1]);
  return { x: width / 2 - radius * GIVES_WAY * dot(shadow, right), y: height / 2 + radius * GIVES_WAY * dot(shadow, up), radius };
}

/** Follows the light back through the glass from a point on the picture. A point past the ball counts as at its edge. */
export function aim(view: View, ball: Disc, pointX: number, pointY: number): Aim {
  let x = (pointX - ball.x) / ball.radius;
  let y = (ball.y - pointY) / ball.radius;
  const held = Math.max(1, Math.hypot(x, y) / CLEAR);
  x /= held;
  y /= held;
  const { eye, right, up, forward } = view;
  const way = unit(along(along(forward, right, x * OUTLINE), up, y * OUTLINE));
  const near = dot(eye, way);
  const outer = along(eye, way, -near - Math.sqrt(Math.max(0, near * near - EYE_DISTANCE ** 2 + 1)));
  const inGlass = refract(way, outer, 1 / GLASS.bend);
  const across = dot(outer, inGlass);
  const inner = along(outer, inGlass, -across - Math.sqrt(across * across - 1 + GLASS.inner ** 2));
  if (inner[1] <= LEVEL) return onWater(inner);
  const inside = refract(inGlass, unit(inner), GLASS.bend / GLASS.air);
  if (inside[1] < 0) {
    const pool = along(inner, inside, (LEVEL - inner[1]) / inside[1]);
    if (dot(pool, pool) < GLASS.inner ** 2) return onWater(pool);
  }
  return onSky(along(inner, inside, -2 * dot(inner, inside)));
}

/** What is under a point given from the middle of the ball at 0 to its edge at 1, right and up. */
export function under(view: View, [x, y]: readonly [number, number]): Aim {
  return aim(view, { x: 0, y: 0, radius: 1 }, x, -y);
}

const share = (v: number) => Math.min(1, Math.max(0, (v + 1) / 2));

function onWater([x, , z]: Vector): Aim {
  return { on: "water", at: [share(x / GLASS.inner), share(z / GLASS.inner)], scale: 1 };
}

/** The shader finds places on the sky's map the same way. */
function onSky([x, y, z]: Vector): Aim {
  const fit = 1 / (GLASS.inner + Math.max(y, LEVEL)) / RIM;
  return { on: "sky", at: [share(x * fit), share(z * fit)], scale: (GLASS.inner + LEVEL) / (GLASS.inner + Math.max(y, LEVEL)) };
}
