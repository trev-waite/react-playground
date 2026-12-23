import { expect, test } from "bun:test";
import { follow, settled } from "./spring";

test("it starts gently, never passes its target, and lands exactly on it", () => {
  const spring = { at: 0, speed: 0 };
  let last = 0;
  let steps = 0;
  while (!settled(spring, 100, 0.05)) {
    follow(spring, 100, 20, 1 / 60);
    expect(spring.at).toBeGreaterThanOrEqual(last);
    expect(spring.at).toBeLessThanOrEqual(100);
    last = spring.at;
    if (++steps > 120) throw new Error("it never settled");
  }
  expect(spring).toEqual({ at: 100, speed: 0 });
});

test("a slow frame lands where the quick ones would", () => {
  const slow = { at: 0, speed: 40 };
  const quick = { at: 0, speed: 40 };
  follow(slow, 10, 18, 0.1);
  for (let step = 0; step < 10; step++) follow(quick, 10, 18, 0.01);
  expect(slow.at).toBeCloseTo(quick.at, 6);
  expect(slow.speed).toBeCloseTo(quick.speed, 6);
});
