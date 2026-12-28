/** A star that falls to the hole and is pulled into a thread. Lengths are Schwarzschild radii; seconds are the picture's. */

/** One turn at the disc's inner edge, 3 radii out: 12½ hours beside 100 million suns. */
const INNER_TURN = 5.2;
export const INNER_SPIN = (2 * Math.PI) / INNER_TURN;
/** The hole's pull, from Kepler at the inner edge. */
export const PULL = INNER_SPIN ** 2 * 27;
/** Light, in the same slowed seconds. The horizon is at 2·PULL/c² = 1. */
export const LIGHT_SPEED = Math.sqrt(2 * PULL);

export const GRAINS = 3200;
export const START = 14.4;
const RADIUS = 0.42;
/** Where it comes apart, and how wide it is, are chosen to be seen; a real star would be a speck here. */
const TEARS_AT = 10.4;
/** The hole draws it out along its path and presses it in across, by these shares of its size each second. */
const STRETCH = 4.2;
const SQUEEZE = 0.35;
const SWALLOWED = 1.12;
const NEAREST = 3.6;
const FADE_SECONDS = 7;

export type Star = {
  age: number;
  /** Seconds since it tore; negative while it is whole. */
  torn: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** x, z, vx, vz of each grain; before the star tears, its place about the centre. */
  grains: Float32Array;
  alive: Uint8Array;
};

export function dropStar(angle: number, random: () => number = Math.random): Star {
  const grains = new Float32Array(GRAINS * 4);
  for (let i = 0; i < GRAINS; i++) {
    const [turn, reach] = [random() * 2 * Math.PI, RADIUS * random() ** 0.6];
    grains[i * 4] = Math.sin(turn) * reach;
    grains[i * 4 + 1] = Math.cos(turn) * reach;
  }
  // Bound just enough to come back, on the path whose nearest point is NEAREST.
  const energy = -PULL / (START * 3.2);
  const spin = NEAREST * Math.sqrt((2 * (energy + PULL / NEAREST)) / (1 - 1 / NEAREST));
  const across = spin / START;
  const inward = Math.sqrt(Math.max(0, 2 * (energy + PULL / START) - across * across * (1 - 1 / START)));
  const [s, c] = [Math.sin(angle), Math.cos(angle)];
  return {
    age: 0,
    torn: -1,
    x: START * s,
    z: START * c,
    vx: -inward * s + across * c,
    vz: -inward * c - across * s,
    grains,
    alive: new Uint8Array(GRAINS).fill(1),
  };
}

/** How bright its stuff still is, before what has spread out thins it. */
export function glowOf(star: Star): number {
  return Math.min(1, star.age / 0.9) * (star.torn < 0 ? 1 : Math.exp(-star.torn / FADE_SECONDS));
}

type Body = { x: number; z: number; vx: number; vz: number };

/** Free fall in proper time: Newton's pull, and 3h²/c²r² more. `drag` is the share of the disc's own motion its gas gives the body meanwhile. */
function fall(body: Body, seconds: number, drag: number) {
  const r2 = body.x * body.x + body.z * body.z;
  const r = Math.sqrt(r2);
  const h = body.z * body.vx - body.x * body.vz;
  const pull = (-PULL / (r2 * r)) * (1 + (1.5 * h * h) / (PULL * r2));
  body.vx += body.x * pull * seconds;
  body.vz += body.z * pull * seconds;
  if (drag) {
    const orbit = Math.sqrt(PULL / Math.max(1.6, r - 1.5));
    const [ax, az] = [body.x / r, body.z / r];
    const sink = 0.045 * orbit;
    body.vx += (az * orbit - ax * sink - body.vx) * drag;
    body.vz += (-ax * orbit - az * sink - body.vz) * drag;
  }
  body.x += body.vx * seconds;
  body.z += body.vz * seconds;
}

const grain: Body = { x: 0, z: 0, vx: 0, vz: 0 };

/** Moves the star on, and says what share of it the hole swallowed meanwhile. */
export function stepStar(star: Star, seconds: number): number {
  star.age += seconds;
  if (star.torn < 0) {
    fall(star, seconds, 0);
    if (Math.hypot(star.x, star.z) > TEARS_AT) return 0;
    star.torn = 0;
    const speed = Math.hypot(star.vx, star.vz);
    const [ax, az] = [star.vx / speed, star.vz / speed];
    for (let i = 0; i < star.grains.length; i += 4) {
      const [x, z] = [star.grains[i]!, star.grains[i + 1]!];
      const ahead = x * ax + z * az;
      const beside = x * az - z * ax;
      star.grains[i] = star.x + x;
      star.grains[i + 1] = star.z + z;
      star.grains[i + 2] = star.vx + ahead * STRETCH * ax - beside * SQUEEZE * az;
      star.grains[i + 3] = star.vz + ahead * STRETCH * az + beside * SQUEEZE * ax;
    }
    return 0;
  }
  star.torn += seconds;
  const settling = Math.min(1, Math.max(0, (star.torn - 2) / 9));
  const [within, beyond] = [0.9, 0.315].map(thick => 1 - Math.exp(-settling * thick * seconds)) as [number, number];
  let swallowed = 0;
  const { grains, alive } = star;
  for (let i = 0; i < GRAINS; i++) {
    if (!alive[i]) continue;
    const at = i * 4;
    grain.x = grains[at]!;
    grain.z = grains[at + 1]!;
    grain.vx = grains[at + 2]!;
    grain.vz = grains[at + 3]!;
    fall(grain, seconds, grain.x * grain.x + grain.z * grain.z < 144 ? within : beyond);
    if (grain.x * grain.x + grain.z * grain.z < SWALLOWED * SWALLOWED) {
      alive[i] = 0;
      swallowed++;
      continue;
    }
    grains[at] = grain.x;
    grains[at + 1] = grain.z;
    grains[at + 2] = grain.vx;
    grains[at + 3] = grain.vz;
  }
  return swallowed / GRAINS;
}
