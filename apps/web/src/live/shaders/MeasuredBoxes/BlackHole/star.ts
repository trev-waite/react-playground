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
export const SWALLOWED = 1.12;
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
  seed?: Float32Array;
  alive: Uint8Array;
  /** How far in and out its grains lie, once it is torn. */
  nearest: number;
  furthest: number;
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
    nearest: 0,
    furthest: Infinity,
  };
}

/** How bright its stuff still is, before what has spread out thins it. */
export function glowOf(star: Star): number {
  return Math.min(1, star.age / 0.9) * (star.torn < 0 ? 1 : Math.exp(-star.torn / FADE_SECONDS));
}

/** How hard the hole pulls at a distance, over that distance: Newton's pull, and 3h²/c²r² more for a body whose turning about the hole is h. */
const pullAt = (r2: number, r: number, h: number) => (-PULL / (r2 * r)) * (1 + (1.5 * h * h) / (PULL * r2));

/** Moves the star on, and says what share of it the hole swallowed meanwhile. */
export function stepStar(star: Star, seconds: number, sample = GRAINS): number {
  star.age += seconds;
  const { grains, alive } = star;
  if (star.torn < 0) {
    const r2 = star.x * star.x + star.z * star.z;
    const pull = pullAt(r2, Math.sqrt(r2), star.z * star.vx - star.x * star.vz);
    star.vx += star.x * pull * seconds;
    star.vz += star.z * pull * seconds;
    star.x += star.vx * seconds;
    star.z += star.vz * seconds;
    if (Math.hypot(star.x, star.z) > TEARS_AT) return 0;
    star.torn = 0;
    const speed = Math.hypot(star.vx, star.vz);
    const [ax, az] = [star.vx / speed, star.vz / speed];
    for (let i = 0; i < grains.length; i += 4) {
      const [x, z] = [grains[i]!, grains[i + 1]!];
      const ahead = x * ax + z * az;
      const beside = x * az - z * ax;
      grains[i] = star.x + x;
      grains[i + 1] = star.z + z;
      grains[i + 2] = star.vx + ahead * STRETCH * ax - beside * SQUEEZE * az;
      grains[i + 3] = star.vz + ahead * STRETCH * az + beside * SQUEEZE * ax;
    }
    // Keep the initial conditions so a restored context can replay the orbit.
    if (sample < GRAINS) star.seed = grains.slice();
    return 0;
  }
  star.torn += seconds;
  // The share of the disc's own motion its gas gives a grain meanwhile, in the disc and beyond it.
  const settling = Math.min(1, Math.max(0, (star.torn - 2) / 9));
  const within = 1 - Math.exp(-settling * 0.9 * seconds);
  const beyond = 1 - Math.exp(-settling * 0.315 * seconds);
  let swallowed = 0;
  let nearest = Infinity;
  let furthest = 0;
  for (let i = 0; i < sample; i++) {
    if (!alive[i]) continue;
    const at = i * 4;
    let x = grains[at]!;
    let z = grains[at + 1]!;
    let vx = grains[at + 2]!;
    let vz = grains[at + 3]!;
    const r2 = x * x + z * z;
    const r = Math.sqrt(r2);
    const pull = pullAt(r2, r, z * vx - x * vz);
    vx += x * pull * seconds;
    vz += z * pull * seconds;
    if (settling > 0) {
      const drag = r2 < 144 ? within : beyond;
      const orbit = Math.sqrt(PULL / Math.max(1.6, r - 1.5));
      const [ax, az] = [x / r, z / r];
      const sink = 0.045 * orbit;
      vx += (az * orbit - ax * sink - vx) * drag;
      vz += (-ax * orbit - az * sink - vz) * drag;
    }
    x += vx * seconds;
    z += vz * seconds;
    const now = x * x + z * z;
    if (now < SWALLOWED * SWALLOWED) {
      alive[i] = 0;
      swallowed++;
      continue;
    }
    if (now < nearest) nearest = now;
    if (now > furthest) furthest = now;
    grains[at] = x;
    grains[at + 1] = z;
    grains[at + 2] = vx;
    grains[at + 3] = vz;
  }
  star.nearest = Math.sqrt(nearest);
  star.furthest = Math.sqrt(furthest);
  return swallowed / sample;
}
