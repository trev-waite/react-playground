import { expect, test } from "bun:test";
import { ashOpacity, windWeight } from "./ash";

test("ash fades over its lifetime and wind weakens with distance and time", () => {
  for (const direction of [1, -1]) {
    for (let index = 0; index < 100; index++) {
      const t = direction === 1 ? index : 100 - index;
      const next = t + direction;
      expect((ashOpacity(t * 22, 2200) - ashOpacity(next * 22, 2200)) * direction).toBeGreaterThan(0);
      expect((windWeight(t ** 2 / 2, t) - windWeight(next ** 2 / 2, next)) * direction).toBeGreaterThan(0);
    }
  }
  expect(windWeight(0, 0)).toBe(1);
  expect(windWeight(76 ** 2, 0)).toBe(0);
  expect(windWeight(0, 180)).toBe(0);
  expect(ashOpacity(1201, 1200)).toBe(0);
});
