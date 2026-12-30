import { describe, expect, test } from "bun:test";
import { dropStar, GRAINS, LIGHT_SPEED, PULL, START, stepStar, type Star } from "./star";

const STEP = 1 / 120;
const LONG = 30;

function seeded() {
  let state = 7;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

function run(star: Star, until: (star: Star) => boolean): number {
  let swallowed = 0;
  while (!until(star) && star.age < LONG) swallowed += stepStar(star, STEP);
  return swallowed;
}

/** How far any grain has got from one of the others. */
function reach(star: Star): number {
  const first = star.alive.indexOf(1);
  let furthest = 0;
  for (let i = 0; i < GRAINS; i++) {
    if (!star.alive[i]) continue;
    furthest = Math.max(furthest, Math.hypot(star.grains[i * 4]! - star.grains[first * 4]!, star.grains[i * 4 + 1]! - star.grains[first * 4 + 1]!));
  }
  return furthest;
}

describe("a falling star", () => {
  test("keeps its spin and energy while it falls whole", () => {
    const star = dropStar(0.4, seeded());
    const spin = () => star.z * star.vx - star.x * star.vz;
    const energy = () => {
      const r = Math.hypot(star.x, star.z);
      return (star.vx ** 2 + star.vz ** 2) / 2 - PULL / r - (PULL * spin() ** 2) / (LIGHT_SPEED ** 2 * r ** 3);
    };
    const before = { spin: spin(), energy: energy() };
    run(star, now => now.torn >= 0);
    expect(star.torn).toBe(0);
    expect(spin() / before.spin).toBeCloseTo(1, 3);
    expect(energy() / before.energy).toBeCloseTo(1, 1);
  });

  test("tears into a thread many times its own length", () => {
    const star = dropStar(2, seeded());
    run(star, now => now.torn >= 0);
    const whole = reach(star);
    run(star, now => now.torn >= 3);
    expect(reach(star)).toBeGreaterThan(whole * 4);
  });

  test("knows how far in and out its grains lie, so the picture looks for them nowhere else", () => {
    const star = dropStar(1, seeded());
    for (const torn of [0.5, 3, 9]) {
      run(star, now => now.torn >= torn);
      const radii = Array.from({ length: GRAINS }, (_, i) => Math.hypot(star.grains[i * 4]!, star.grains[i * 4 + 1]!)).filter((_, i) => star.alive[i]);
      expect(star.nearest).toBeCloseTo(Math.min(...radii), 4);
      expect(star.furthest).toBeCloseTo(Math.max(...radii), 4);
    }
  });

  test("stays within reach of the box, and feeds the hole", () => {
    const star = dropStar(4, seeded());
    let furthest = 0;
    const swallowed = run(star, now => {
      for (let i = 0; i < GRAINS; i += 16) {
        if (now.torn >= 0 && now.alive[i]) furthest = Math.max(furthest, Math.hypot(now.grains[i * 4]!, now.grains[i * 4 + 1]!));
      }
      return false;
    });
    expect(furthest).toBeLessThan(START * 1.3);
    expect(swallowed).toBeGreaterThan(0.2);
  });
});

test("a resident star retains its tear for replay and advances only its flare sample on the CPU", () => {
  const star = dropStar(1, seeded());
  const reference = dropStar(1, seeded());
  const advance = () => {
    stepStar(star, STEP, 256);
    stepStar(reference, STEP);
  };
  while (star.torn < 0 && star.age < LONG) advance();
  const tear = reference.grains.slice();
  for (let i = 0; i < 360; i++) advance();
  expect(star.seed).toEqual(tear);
  expect(star.grains.slice(0, 1024)).toEqual(reference.grains.slice(0, 1024));
  expect(star.grains.slice(1024)).toEqual(tear.slice(1024));
});
