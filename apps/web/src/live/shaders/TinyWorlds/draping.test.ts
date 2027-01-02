import { expect, test } from "bun:test";
import { drape, type Field, limb, meld, touch } from "./draping";
import { Mesh, STRIDE } from "./mesh";

const ball: Field = (x, y, z) => Math.hypot(x, y, z) - 0.1;

test("a draped ball is closed, round and faces outward", () => {
  const m = new Mesh(2000);
  drape(m, 0xffffff, ball, [-0.15, -0.15, -0.15], [0.15, 0.15, 0.15], 0.02);
  const points = m.vertices(), corner = (i: number) => points.subarray(i * STRIDE, i * STRIDE + 3) as unknown as [number, number, number];
  expect(points.length / STRIDE).toBeGreaterThan(300);
  let inside = 0;
  for (let i = 0; i < points.length / STRIDE; i += 3) {
    const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
    for (const p of [a, b, c]) expect(Math.abs(Math.hypot(...p) - 0.1)).toBeLessThan(0.006);
    inside += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  // A hole or a face turned inside out would take its share away from the volume.
  expect(Math.abs(inside) / ((4 / 3) * Math.PI * 0.1 ** 3)).toBeGreaterThan(0.92);
});

test("touch lands on the surface from either side of a fold", () => {
  for (const a of [0, 1, 2.5]) expect(Math.hypot(...touch(ball, [0.3 * Math.sin(a), 0, 0.3 * Math.cos(a)], [0, 0, 0]))).toBeCloseTo(0.1, 4);
});

test("meld keeps the nearer surface and fills only where two are alike", () => {
  expect(meld(0.01, 0.2, 0.05)).toBe(0.01);
  expect(meld(0.1, 0.1, 0.04)).toBeCloseTo(0.09, 6);
});

test("a limb tapers from one radius to the other", () => {
  const arm = limb([0, 0, 0], [0, 1, 0], 0.2, 0.1);
  expect(arm(0.2, 0, 0)[0]).toBeCloseTo(0, 6);
  expect(arm(0.1, 1, 0)[0]).toBeCloseTo(0, 6);
  expect(arm(0.5, 0.5, 0)).toEqual([0.35, 0.5]);
});
