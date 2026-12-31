export const MINDED = 7;
export const STEP = 1 / 30;

const SPEED = 11;
const GRAVITY = 9.8;
/** How fast it flies among the birds, and how much faster it comes down on them from far off. */
const FALCON_SPEED = 46;
const STOOPING = 44;
const FALCON_TURN = 3.2;
const FALCON_ROLL_SECONDS = 0.18;
/** It comes from this far outside the box's sides, and grows from nothing over the way in from there; out again, it shrinks to nothing. */
const BEYOND = 28;
const GROWN_BY = 32;
/** Seconds after which it gives up on a place it has not reached. */
const GIVES_UP = 6;
/** For a while after it strikes, birds go on leaving its path to either side: how hard, for how long, and how near to it. */
const PARTING = 52;
const PARTED_FOR = 1.65;
/** `aim` is the place among the birds it dives at, which moves on with them, until it gets there; `closing` once it is headed for it. */
type Falcon = { x: number; y: number; z: number; vx: number; vy: number; vz: number; aim: [number, number, number] | null; closing: boolean; age: number; roll: number };

export type Flock = ReturnType<typeof createFlock>;

/** `half` is half of the box's side. */
export function createFlock(count: number, half: number, random: () => number = Math.random) {
  const seed = new Float32Array(count * 16);
  let falcon: Falcon | null = null;
  /** The path it struck along: a place on it that moves on with the birds, the way up from it, and seconds since. */
  let gap = { at: [0, 0, 0] as [number, number, number], up: [0, 1, 0] as readonly [number, number, number], since: Infinity };
  let seconds = random() * 100;
  let ahead = 0;

  for (let i = 0; i < count; i++) {
    let [x, y, z] = [1, 1, 1];
    while (x * x + y * y + z * z > 1) [x, y, z] = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1];
    const vy = random() - 0.5, vz = SPEED * 0.3 + random() - 0.5;
    seed.set([x * 52, 12 + y * 20, z * 34, random(), SPEED * 0.94, vy, vz, 0, 0, 0, 0, 99, 0, 1], i * 16);
  }

  let sample = seed;
  function carry(point: number[]) {
    const birds = sample.length / 16;
    for (let i = 0; i < birds; i++) for (let k = 0; k < 3; k++) point[k]! += (sample[i * 16 + 4 + k]! / birds) * STEP;
  }

  /** It stoops, then pulls out of the dive and climbs away. */
  function flyFalcon() {
    if (!falcon) return;
    falcon.age += STEP;
    const { aim } = falcon;
    const was = Math.hypot(falcon.vx, falcon.vy, falcon.vz);
    const [fx, fy, fz] = [falcon.vx / was, falcon.vy / was, falcon.vz / was];
    let speed = FALCON_SPEED;
    if (aim) {
      carry(aim);
      const [dx, dy, dz] = [aim[0] - falcon.x, aim[1] - falcon.y, aim[2] - falcon.z];
      const far = Math.hypot(dx, dy, dz) || 1;
      const ahead = (dx * fx + dy * fy + dz * fz) / far;
      speed += STOOPING * Math.min(1, Math.max(0, (far - 20) / 60)) * Math.max(0, ahead);
      if (far < 6 || (falcon.closing && ahead < 0 && far < 20) || falcon.age > GIVES_UP) {
        falcon.aim = null;
        const flat = Math.hypot(fx, fz) || 1;
        gap = { at: [falcon.x, falcon.y, falcon.z], up: [(-fx / flat) * fy, flat, (-fz / flat) * fy], since: 0 };
      } else {
        falcon.closing = ahead > 0;
        // Round toward it no faster than wings can carry it. Straight away from it, either way round will do.
        const [sx, sy, sz] = [dx / far - fx * ahead, dy / far - fy * ahead, dz / far - fz * ahead];
        const aside = Math.hypot(sx, sy, sz);
        const turn = Math.min(FALCON_TURN * STEP, Math.atan2(aside, ahead));
        const [px, py, pz] = aside > 1e-3 ? [sx / aside, sy / aside, sz / aside] : [fz, 0, -fx];
        falcon.vx = fx * Math.cos(turn) + px * Math.sin(turn);
        falcon.vy = fy * Math.cos(turn) + py * Math.sin(turn);
        falcon.vz = fz * Math.cos(turn) + pz * Math.sin(turn);
      }
    } else falcon.vy += (falcon.y < 0 ? 60 : 24) * STEP;
    // It gathers and loses speed over a moment, not at once.
    const kept = was + (speed - was) * (1 - Math.exp(-3 * STEP));
    const now = Math.hypot(falcon.vx, falcon.vy, falcon.vz);
    for (const axis of ["vx", "vy", "vz"] as const) falcon[axis] *= kept / now;
    // It leans into its turns, as they do.
    const turning = (fz * falcon.vx - fx * falcon.vz) / kept / STEP;
    falcon.roll += (Math.atan((turning * kept) / GRAVITY) - falcon.roll) * (1 - Math.exp(-STEP / FALCON_ROLL_SECONDS));
    falcon.x += falcon.vx * STEP;
    falcon.y += falcon.vy * STEP;
    falcon.z += falcon.vz * STEP;
    if (!falcon.aim && Math.max(Math.abs(falcon.x), Math.abs(falcon.y), Math.abs(falcon.z)) > half + BEYOND) falcon = null;
  }

  function fly(compute: (data: Float32Array<ArrayBuffer>) => void) {
    seconds += STEP;
    flyFalcon();
    gap.since += STEP;
    const parting = gap.since < PARTED_FOR ? PARTING * (1 - gap.since / PARTED_FOR) : 0;
    if (parting) carry(gap.at);
    const h = falcon;
    compute(new Float32Array([h?.x ?? 1000, h?.y ?? 0, h?.z ?? 0, seconds, h?.vx ?? 0, h?.vy ?? 0, h?.vz ?? 0, parting, ...gap.at, 0, ...gap.up, 0]));
  }

  return {
    count,
    seed,
    /** How far on from where they were to where they are the birds should be shown, from 0 to 1. */
    get share() {
      return Math.min(1, ahead / STEP);
    },
    get falcon(): Readonly<Falcon> | null {
      return falcon;
    },
    /** How much of its full size the falcon is shown at, from 0 to 1, where it has got to. */
    get falconShown() {
      if (!falcon) return 0;
      const lag = (1 - this.share) * STEP;
      const x = Math.abs(falcon.x - lag * falcon.vx);
      const y = Math.abs(falcon.y - lag * falcon.vy);
      const z = Math.abs(falcon.z - lag * falcon.vz);
      const t = Math.min(1, Math.max(0, (half + BEYOND - Math.max(x, y, z)) / GROWN_BY));
      return t * (2 - t);
    },
    get center(): readonly [number, number, number] {
      const sum: [number, number, number] = [0, 0, 0];
      const birds = sample.length / 16;
      for (let i = 0; i < birds; i++) for (let k = 0; k < 3; k++) sum[k]! += sample[i * 16 + k]! / birds;
      return sum;
    },
    sight(data: Float32Array) { sample = data.slice(); },
    advance(step: number, compute: (data: Float32Array<ArrayBuffer>) => void) {
      ahead += step;
      while (ahead >= STEP) {
        fly(compute);
        ahead -= STEP;
      }
    },
    /** Sends a falcon down through the birds nearest a place, from outside the box, on the side that `from` points to or the one across from it, whichever is nearer. */
    stoop(x: number, y: number, z: number, from: readonly [number, number]) {
      const birds = sample.length / 16;
      const coord = (i: number, k: number) => sample[i * 16 + k]!;
      let nearest = 0;
      let least = Infinity;
      for (let i = 0; i < birds; i++) {
        const far = (coord(i, 0) - x) ** 2 + (coord(i, 1) - y) ** 2 + (coord(i, 2) - z) ** 2;
        if (far < least) [least, nearest] = [far, i];
      }
      // Well inside the flock, not its edge.
      const { center } = this;
      const aim = [0, 1, 2].map(axis => coord(nearest, axis) * 0.6 + center[axis]! * 0.4) as [number, number, number];
      if (falcon) {
        // The one already here wheels round for it.
        falcon.aim = aim;
        falcon.closing = false;
        falcon.age = 0;
        return;
      }
      const side = aim[0] * from[0] + aim[2] * from[1] < 0 ? -1 : 1;
      const back = [from[0] * side, 1, from[1] * side].map(part => part / Math.SQRT2);
      const run = Math.min(...back.map((part, axis) => (half + BEYOND - aim[axis]! * Math.sign(part)) / Math.max(1e-3, Math.abs(part))));
      const [px, py, pz] = back.map((part, axis) => aim[axis]! + part * run) as [number, number, number];
      const [vx, vy, vz] = back.map(part => -part * (FALCON_SPEED + STOOPING)) as [number, number, number];
      falcon = { x: px, y: py, z: pz, vx, vy, vz, aim, closing: true, age: 0, roll: 0 };
    },
  };
}
