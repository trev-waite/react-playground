import { expect, test } from "bun:test";
import { createFlock, STEP, type Flock } from "./flock";
import { HALF } from "./shaders";

function dice(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const run = (flock: Flock, seconds: number) => {
  for (let time = 0; time < seconds; time += STEP) flock.advance(STEP, () => {});
};
test("the falcon comes from nothing outside the box and goes to nothing outside it, and turns for a second tap without a jump", () => {
  for (const again of [0.2, 0.8, 1.6, 2.4, 3.6, 4.6]) {
    const flock = createFlock(300, HALF, dice(8));
    run(flock, 5);
    flock.stoop(...flock.center, [1, 0]);
    let size = flock.falconShown;
    let last = { ...flock.falcon! };
    expect(size).toBe(0);
    for (let time = 0; time < 14; time += STEP) {
      if (Math.abs(time - again) < STEP / 2) flock.stoop(...flock.center, [1, 0]);
      flock.advance(STEP, () => {});
      expect(Math.abs(flock.falconShown - size)).toBeLessThan(0.16);
      size = flock.falconShown;
      const { falcon } = flock;
      if (!falcon) break;
      const speeds = Math.hypot(falcon.vx, falcon.vy, falcon.vz) * Math.hypot(last.vx, last.vy, last.vz);
      expect((falcon.vx * last.vx + falcon.vy * last.vy + falcon.vz * last.vz) / speeds).toBeGreaterThan(Math.cos(0.15));
      if (size === 1) expect(Math.abs(falcon.roll - last.roll)).toBeLessThan(0.5);
      last = { ...falcon };
    }
    expect(flock.falcon).toBeNull();
  }
});

test("resident flight keeps the same clock, samples targets and leaves the CPU birds alone", () => {
  const flock = createFlock(100, HALF, dice(12));
  const before = flock.seed.slice();
  const sample = new Float32Array(32);
  sample.set([10, 2, 4, 0, 12, 1, 3], 0);
  sample.set([-2, 6, 8, 0, 11, 1, 2], 16);
  flock.sight(sample);
  sample.fill(0);
  expect(flock.center).toEqual([4, 4, 6]);
  flock.stoop(...flock.center, [1, 0]);
  const sent: Float32Array[] = [];
  flock.advance(STEP * 2.5, weather => sent.push(weather));
  expect(sent).toHaveLength(2);
  expect(sent[1]![3]! - sent[0]![3]!).toBeCloseTo(STEP, 4);
  expect(sent[1]![1]).toBeLessThan(sent[0]![1]!);
  expect(flock.share).toBeCloseTo(0.5);
  expect(flock.seed).toEqual(before);
});

test("the GPU seed holds finite, independently phased birds inside the roost", () => {
  const { seed, count } = createFlock(6500, HALF, dice(5));
  expect(seed.length).toBe(count * 16);
  expect(seed.every(Number.isFinite)).toBe(true);
  const phases = new Set<number>();
  for (let at = 0; at < seed.length; at += 16) {
    expect(Math.hypot(seed[at]! / 52, (seed[at + 1]! - 12) / 20, seed[at + 2]! / 34)).toBeLessThanOrEqual(1);
    phases.add(seed[at + 3]!);
    expect(seed[at + 11]).toBe(99);
  }
  expect(phases.size).toBeGreaterThan(count * 0.99);
});
