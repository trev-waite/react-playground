import { expect, test } from "bun:test";
import { dragDelta, dragSpeed, nearCenter, releaseSpeed, tapDetent, withinTapDistance } from "./drag";

test("treats movement under six viewport pixels as a tap", () => {
  const start = { x: 40, y: 60 };
  expect(withinTapDistance(start, 43, 64)).toBe(true);
  expect(withinTapDistance(start, 46, 60)).toBe(false);
  expect(withinTapDistance(start, 45, 65)).toBe(false);
});

test("rounds taps inside the scale and ignores the unswept arc and center", () => {
  const tap = (angle: number) => {
    const radians = angle * Math.PI / 180;
    return tapDetent({ x: 80 * Math.sin(radians), y: -80 * Math.cos(radians) });
  };
  expect(tap(0)).toBe(10);
  expect(tap(33)).toBe(12);
  expect(tap(-34)).toBe(7);
  expect(tap(-135)).toBe(0);
  expect(tap(135)).toBe(20);
  for (const angle of [-179, -136, 136, 179, 180]) expect(tap(angle)).toBeUndefined();
  expect(tapDetent({ x: 0, y: 14 })).toBeUndefined();
});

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

test("uses vertical travel when a single sample crosses the center disk", () => {
  const left = { x: -20, y: 0 };
  const right = { x: 20, y: 0 };
  expect(dragDelta(left, right, false)).toBe(0);
  expect(dragDelta(right, left, false)).toBe(0);
  const below = { x: -20, y: 20 };
  const above = { x: 20, y: -20 };
  expect(dragDelta(below, above, false)).toBe(16);
  expect(dragDelta(above, below, false)).toBe(-16);
});

test("keeps near-misses angular and caps large angular samples at ninety degrees", () => {
  const left = { x: -8, y: 14.01 };
  const right = { x: 8, y: 14.01 };
  const expected = 2 * Math.atan(8 / 14.01) * 180 / Math.PI;
  expect(dragDelta(left, right, false)).toBeCloseTo(-expected);
  expect(dragDelta(right, left, false)).toBeCloseTo(expected);
  const farLeft = { ...left, x: -55 };
  const farRight = { ...right, x: 55 };
  expect(dragDelta(farLeft, farRight, false)).toBe(-90);
  expect(dragDelta(farRight, farLeft, false)).toBe(90);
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
