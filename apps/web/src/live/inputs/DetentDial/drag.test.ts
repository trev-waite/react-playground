import { expect, test } from "bun:test";
import { dragDelta, dragSpeed, nearCenter, releaseSpeed } from "./drag";

test("unwraps both directions through the atan2 seam", () => {
  const from = { x: -100, y: 0.5 };
  const to = { x: -100, y: -0.5 };
  expect(dragDelta(from, to, false)).toBeCloseTo(0.573, 3);
  expect(dragDelta(to, from, false)).toBeCloseTo(-0.573, 3);
});

test("uses vertical movement at the center and through a center-origin drag", () => {
  expect(nearCenter({ x: 10, y: 9 })).toBe(true);
  expect(nearCenter({ x: 10, y: 10 })).toBe(false);
  expect(dragDelta({ x: 0, y: 0 }, { x: 60, y: -50 }, false)).toBe(20);
  expect(dragDelta({ x: 0, y: -20 }, { x: 60, y: -45 }, true)).toBe(10);
});

test("tracks release intent, reacting immediately to reversal and decaying during a hold", () => {
  const forward = dragSpeed(0, 10, 20);
  expect(forward).toBeGreaterThan(100);
  expect(forward).toBeLessThan(500);
  expect(dragSpeed(forward, -0.1, 10)).toBeLessThan(0);
  expect(releaseSpeed(forward, 0)).toBe(forward);
  expect(releaseSpeed(forward, 220)).toBe(0);
  expect(releaseSpeed(6000, 220)).toBe(0);
});
