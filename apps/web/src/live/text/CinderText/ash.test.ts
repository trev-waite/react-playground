import { expect, test } from "bun:test";
import { ashAnchorShift, ashOpacity, windWeight } from "./ash";

test("ash follows its glyph across a wrap or resize and retains its current drift", () => {
  const wide = { left: 430, top: 270, right: 470, bottom: 330 };
  const narrow = { left: 92, top: 308, right: 128, bottom: 362 };
  for (const [from, to] of [[wide, narrow], [narrow, wide]] as const) {
    for (const u of [0, 0.3, 1]) {
      for (const v of [0, 0.75, 1]) {
        const shift = ashAnchorShift(from, to, u, v);
        const oldX = from.left + (from.right - from.left) * u + 9.5;
        const oldY = from.top + (from.bottom - from.top) * v - 23;
        expect(oldX + shift.x).toBeCloseTo(to.left + (to.right - to.left) * u + 9.5);
        expect(oldY + shift.y).toBeCloseTo(to.top + (to.bottom - to.top) * v - 23);
      }
    }
  }
});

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
