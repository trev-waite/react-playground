import { expect, test } from "bun:test";
import { gridWaves } from "./fft";
import { createPool, DISH_RADIUS, SIDE, SPACING, SPAN } from "./pool";

const FRAME = 1 / 60;
const at = (index: number) => ((index + 0.5) / SIDE - 0.5) * SPAN;

function dice(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function run(pool: ReturnType<typeof createPool>, seconds: number) {
  for (let time = 0; time < seconds; time += FRAME) pool.step(FRAME);
}

/** Every cell that stands above the eight about it, and well above the pool. */
function spikes(pool: ReturnType<typeof createPool>) {
  const found: { x: number; z: number; height: number }[] = [];
  for (let row = 1; row < SIDE - 1; row++) {
    for (let column = 1; column < SIDE - 1; column++) {
      const height = pool.heightAt(row, column);
      if (height < 0.2 || Math.hypot(at(column), at(row)) > DISH_RADIUS) continue;
      let top = true;
      for (const [i, j] of [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]] as const) if (pool.heightAt(row + i, column + j) > height) top = false;
      if (top) found.push({ x: at(column), z: at(row), height });
    }
  }
  return found;
}

test("waves turned back make the grid they came from", () => {
  const random = dice(3);
  const waves = gridWaves(16);
  const real = Float64Array.from({ length: 256 }, random);
  const imaginary = new Float64Array(256);
  const before = real.slice();
  waves.forward(real, imaginary);
  expect(real[0]).toBeCloseTo(before.reduce((sum, value) => sum + value, 0), 9);
  waves.back(real, imaginary);
  real.forEach((value, i) => expect(value).toBeCloseTo(before[i]!, 9));
});

test("with the magnet away the liquid lies flat, and a raised one makes spikes that sink once it drops", () => {
  const pool = createPool(dice(1));
  run(pool, 2);
  expect(spikes(pool)).toHaveLength(0);
  pool.raise(0, 0);
  run(pool, 2.5);
  expect(spikes(pool).length).toBeGreaterThan(18);
  pool.drop();
  run(pool, 2.5);
  expect(spikes(pool)).toHaveLength(0);
});

test("spikes stand in sixes, tallest over the magnet", () => {
  const pool = createPool(dice(1));
  pool.raise(0, 0);
  run(pool, 6);
  const all = spikes(pool);
  const inner = all.filter(({ x, z }) => Math.hypot(x, z) < DISH_RADIUS - 1.5 * SPACING);
  const beside = inner.map(one => all.filter(other => other !== one && Math.hypot(other.x - one.x, other.z - one.z) < SPACING * 1.5).length);
  expect(beside.reduce((sum, count) => sum + count, 0) / beside.length).toBeWithin(5.2, 6.6);
  const mean = (some: typeof all) => some.reduce((sum, { height }) => sum + height, 0) / some.length;
  expect(mean(all.filter(({ x, z }) => Math.hypot(x, z) < 0.9))).toBeGreaterThan(1.2 * mean(all.filter(({ x, z }) => Math.hypot(x, z) > 1.4)));
});

test("the pool sinks as the spikes rise, so it holds as much liquid as before", () => {
  const pool = createPool(dice(2));
  const held = () => {
    let sum = 0;
    for (let row = 0; row < SIDE; row++) for (let column = 0; column < SIDE; column++) if (Math.hypot(at(column), at(row)) < DISH_RADIUS) sum += pool.heightAt(row, column);
    return sum;
  };
  const flat = pool.level;
  expect(held()).toBeCloseTo(0, 6);
  pool.raise(0.4, 0);
  run(pool, 2);
  expect(held()).toBeCloseTo(0, 6);
  expect(pool.level).toBeLessThan(flat - 0.03);
});

test("the spikes follow the magnet, and it stays under the dish", () => {
  const pool = createPool(dice(4));
  pool.raise(-0.8, 0);
  run(pool, 2);
  pool.slide(9, 0);
  run(pool, 2);
  expect(pool.magnet.x).toBeWithin(1, DISH_RADIUS);
  const tallest = spikes(pool).reduce((most, one) => (one.height > most.height ? one : most));
  expect(Math.hypot(tallest.x - pool.magnet.x, tallest.z - pool.magnet.z)).toBeLessThan(SPACING * 1.2);
});
