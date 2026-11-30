import { expect, test } from "bun:test";
import { leftHoldSlop } from "./hold";

test("a hold tolerates jitter around the press and cancels deliberate travel", () => {
  const origin = { x: 120, y: 230 };
  for (let offset = -12; offset <= 12; offset += 0.5) {
    const moved = Math.abs(offset) > 9;
    expect(leftHoldSlop(origin, { x: origin.x, y: origin.y + offset })).toBe(moved);
    expect(leftHoldSlop(origin, { x: origin.x + offset, y: origin.y })).toBe(moved);
  }
  expect(leftHoldSlop(origin, { x: origin.x + 6, y: origin.y - 6 })).toBe(false);
  expect(leftHoldSlop(origin, { x: origin.x + 7, y: origin.y - 7 })).toBe(true);
});
