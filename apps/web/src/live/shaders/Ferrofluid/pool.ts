import { gridWaves } from "./fft";

/**
 * A round pool of magnetic liquid over a magnet. Lengths are centimetres; the pool's middle is the origin.
 *
 * Where the field pulls harder than weight and surface tension hold, a flat surface gives way to spikes. The pattern
 * follows the Swift–Hohenberg equation, u' = eu − (1+∇²)²u + gu² − u³, whose `e` is how far the field is past that
 * point. Its square term is what makes spikes stand in sixes, start all at once, and hold on until the field is well
 * below where they started.
 */

/** Cells along each side of the square the pattern is worked out on, and that square's side. */
export const SIDE = 64;
export const SPAN = 4.8;
export const DISH_RADIUS = 2.2;
/** From one spike to the next. Weight and surface tension set about 1 cm; the uneven field near a magnet draws them closer. */
export const SPACING = 0.62;
/** How far below the liquid the magnet is when it is up against the dish, and when it lies on the box's floor. */
export const NEAR = 0.35;
export const AWAY = 1.7;

/** Past 2√(1−e) the whole surface could stand raised with no spikes at all, so this keeps well under. */
const SQUARE_TERM = 1.5;
/** Pattern time in a second, and the longest step that keeps it true. */
const RATE = 44;
const LONGEST_STEP = 0.37;
/** Bumps too small to see, for the pattern to start from. */
const ROUGHNESS = 0.034;
/** How wide the magnet's field is where it meets the liquid at no distance. */
const FIELD_REACH = 2.1;
/** The field at which a flat surface gives way, as a share of the magnet's own. */
const ONSET = 0.3;
const WALL = 0.16;
/** How quickly spikes sink with no field at all, against how they grow. Below −0.4 none can stand. */
const SLUMP = -0.46;
/** How fast the magnet comes to where it is wanted: up or down, and sideways. */
const RISE = 5.5;
const FALL = 3.2;
const SLIDE = 7;

/** The field's pull at `aside` from over a magnet `depth` below, where 1 is the pull that a flat surface gives way at. */
export function pullOf(aside2: number, depth: number): number {
  const reach = FIELD_REACH + depth;
  const field = (FIELD_REACH / reach) ** 3 / (1 + aside2 / (reach * reach)) ** 1.5 / ONSET;
  return field * field;
}

/** How tall a spike stands for its pattern height and the pull there. Their sides are hollow, so they narrow quickly. */
export const SPIKE = { floor: 0.5, top: 2.3, power: 2.3, tall: 0.4, mound: 0.03 } as const;

function heightOf(u: number, pull: number): number {
  const share = Math.max(0, (u + SPIKE.floor) / SPIKE.top);
  return Math.sqrt(pull) * SPIKE.tall * share ** SPIKE.power + SPIKE.mound * pull;
}

export type Pool = ReturnType<typeof createPool>;

export function createPool(random: () => number = Math.random) {
  const cells = SIDE * SIDE;
  const waves = gridWaves(SIDE);
  let u = new Float64Array(cells);
  let moved = new Float64Array(cells);
  const real = new Float64Array(cells);
  const imaginary = new Float64Array(cells);
  const rough = Float64Array.from({ length: cells }, () => (random() - 0.5) * 2 * ROUGHNESS);
  /** (1+∇²)² for each wave, in units where the favoured spacing's is zero. */
  const stiffness = Float64Array.from({ length: cells }, (_, i) => {
    const wave = (index: number) => ((index < SIDE / 2 ? index : index - SIDE) * SPACING) / SPAN;
    const [x, y] = [wave(i % SIDE), wave(Math.floor(i / SIDE))];
    return (1 - x * x - y * y) ** 2;
  });
  const at = (index: number) => ((index + 0.5) / SIDE - 0.5) * SPAN;
  const inside = Uint8Array.from({ length: cells }, (_, i) => (Math.hypot(at(i % SIDE), at(Math.floor(i / SIDE))) < DISH_RADIUS ? 1 : 0));
  /** 1 over the open pool, falling to 0 at the wall, which holds the surface flat. */
  const open = Float64Array.from({ length: cells }, (_, i) => Math.min(1, Math.max(0, (DISH_RADIUS - Math.hypot(at(i % SIDE), at(Math.floor(i / SIDE)))) / WALL)));
  const area = inside.reduce((sum, one) => sum + one, 0);
  const surface = new Float32Array(cells);
  const pulls = new Float64Array(cells);

  const magnet = { x: 0, z: 0, depth: AWAY };
  const wanted = { x: 0, z: 0, depth: AWAY };
  let level = 0;

  /** The spikes go where the magnet does, those nearest it most of all. */
  function carry(dx: number, dz: number) {
    if (Math.hypot(dx, dz) < 1e-5) return;
    for (let row = 0; row < SIDE; row++) {
      for (let column = 0; column < SIDE; column++) {
        const [x, z] = [at(column) - magnet.x, at(row) - magnet.z];
        const share = 1 / (1 + (x * x + z * z) / 1.6);
        const fromX = Math.min(SIDE - 1.001, Math.max(0, column - ((dx * share) / SPAN) * SIDE));
        const fromZ = Math.min(SIDE - 1.001, Math.max(0, row - ((dz * share) / SPAN) * SIDE));
        const [left, top] = [Math.floor(fromX), Math.floor(fromZ)];
        const [fx, fz] = [fromX - left, fromZ - top];
        const corner = top * SIDE + left;
        moved[row * SIDE + column] = (u[corner]! * (1 - fx) + u[corner + 1]! * fx) * (1 - fz) + (u[corner + SIDE]! * (1 - fx) + u[corner + SIDE + 1]! * fx) * fz;
      }
    }
    [u, moved] = [moved, u];
  }

  function pull() {
    for (let i = 0; i < cells; i++) pulls[i] = pullOf((at(i % SIDE) - magnet.x) ** 2 + (at(Math.floor(i / SIDE)) - magnet.z) ** 2, magnet.depth);
  }

  function grow(time: number) {
    for (let i = 0; i < cells; i++) {
      const past = pulls[i]! - 1;
      const wall = open[i]!;
      const e = Math.max(SLUMP, past > 0 ? (0.2 * past) / (0.3 + past) : 0.9 * past) * wall - 0.8 * (1 - wall);
      const here = u[i]!;
      real[i] = here + time * (e * here + SQUARE_TERM * here * here - here * here * here + (rough[i]! + 0.0012 * pulls[i]!) * wall);
      imaginary[i] = 0;
    }
    waves.forward(real, imaginary);
    for (let i = 0; i < cells; i++) {
      const held = 1 / (1 + time * stiffness[i]!);
      real[i] = real[i]! * held;
      imaginary[i] = imaginary[i]! * held;
    }
    waves.back(real, imaginary);
    u.set(real);
  }

  /** The liquid in the spikes comes out of the pool, so the rest of it sinks as they rise. */
  function relevel() {
    let sum = 0;
    for (let i = 0; i < cells; i++) {
      surface[i] = u[i]!;
      if (inside[i]) sum += heightOf(u[i]!, pulls[i]!);
    }
    level = -sum / area;
  }

  pull();
  relevel();
  return {
    /** The pattern, row by row. */
    surface,
    magnet: magnet as Readonly<typeof magnet>,
    /** What to add to every height so the pool keeps its volume. */
    get level() {
      return level;
    },
    /** How wide the magnet's field is where it meets the liquid. */
    get reach() {
      return FIELD_REACH + magnet.depth;
    },
    get raised() {
      return wanted.depth === NEAR;
    },
    /** Brings the magnet up under a place in the dish. */
    raise(x: number, z: number) {
      this.slide(x, z);
      if (magnet.depth > (NEAR + AWAY) / 2) {
        magnet.x = wanted.x;
        magnet.z = wanted.z;
      }
      wanted.depth = NEAR;
    },
    slide(x: number, z: number) {
      const out = Math.hypot(x, z);
      const share = Math.min(1, (DISH_RADIUS * 0.62) / Math.max(out, 1e-6));
      wanted.x = x * share;
      wanted.z = z * share;
    },
    drop() {
      wanted.depth = AWAY;
    },
    step(seconds: number) {
      const slid = 1 - Math.exp(-SLIDE * seconds);
      const [dx, dz] = [(wanted.x - magnet.x) * slid, (wanted.z - magnet.z) * slid];
      carry(dx, dz);
      magnet.x += dx;
      magnet.z += dz;
      magnet.depth += (wanted.depth - magnet.depth) * (1 - Math.exp(-(wanted.depth < magnet.depth ? RISE : FALL) * seconds));
      pull();
      const steps = Math.max(1, Math.ceil((seconds * RATE) / LONGEST_STEP));
      for (let i = 0; i < steps; i++) grow((seconds * RATE) / steps);
      relevel();
    },
    /** How high the surface stands over a cell, from where it lies flat. */
    heightAt(row: number, column: number) {
      return heightOf(u[row * SIDE + column]!, pulls[row * SIDE + column]!) + level;
    },
  };
}
