import { expect, test } from "bun:test";
import { cubicBezier } from "./cubicBezier";

test("matches CSS cubic-bezier at its ends and for a known curve", () => {
  const ease = cubicBezier(0.25, 0.1, 0.25, 1);
  expect(ease(0)).toBe(0);
  expect(ease(1)).toBe(1);
  expect(ease(0.5)).toBeCloseTo(0.8024, 3);
  const linear = cubicBezier(0, 0, 1, 1);
  expect(linear(0.3)).toBeCloseTo(0.3, 4);
});
