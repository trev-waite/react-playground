import { expect, test } from "bun:test";
import { jitter, type Matrix, reprojection, SAMPLES } from "./steady";

const identity: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Looks down +z from (x, y, 0). */
const from = (x: number, y: number): Matrix => [1.2, 0, 0, -1.2 * x, 0, 2, 0, -2 * y, 0, 0, 1, -0.08, 0, 0, 1, 0];
const through = (m: Matrix, p: readonly number[]) => [0, 1, 2, 3].map(r => p.reduce((sum, v, c) => sum + m[r * 4 + c]! * v, 0));

test("the still set is sampled evenly over each pixel", () => {
  const points = Array.from({ length: SAMPLES }, (_, i) => jitter(i));
  for (const axis of [0, 1] as const) {
    const along = points.map(p => p[axis]);
    expect(along.every(v => Math.abs(v) < 0.5)).toBe(true);
    expect(Math.abs(along.reduce((a, b) => a + b) / SAMPLES)).toBeLessThan(0.08);
  }
  expect(new Set(points.map(p => `${p[0] < 0}${p[1] < 0}`)).size).toBe(4);
});

test("a point on the screen is traced back to where the last camera saw it", () => {
  const now = from(3, 1), past = from(2.6, 1.3), again = reprojection(now, past, new Float32Array(16));
  const byRows = Array.from({ length: 16 }, (_, i) => again[(i % 4) * 4 + Math.floor(i / 4)]!);
  for (const point of [[3, 1, 5, 1], [4, -2, 9, 1], [2, 2, 30, 1]]) {
    const seen = through(now, point), was = through(past, point), traced = through(byRows, seen.map(v => v / seen[3]!));
    for (const i of [0, 1, 2]) expect(traced[i]! / traced[3]!).toBeCloseTo(was[i]! / was[3]!, 4);
  }
});

test("a camera that has not moved leaves every point where it is", () => {
  const again = reprojection(from(1, 2), from(1, 2), new Float32Array(16));
  for (const [i, v] of identity.entries()) expect(again[i]!).toBeCloseTo(v, 5);
});
