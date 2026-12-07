import { describe, expect, test } from "bun:test";
import { coast } from "./riffle";

describe("coast", () => {
  test("a fling slows to the book's own pace, and the pages travelled do not depend on the frame rate", () => {
    let coarse = { position: 0, speed: 80 };
    let fine = { position: 0, speed: 80 };
    for (let i = 0; i < 30; i++) coarse = coast(coarse.position, coarse.speed, 12, 1 / 30);
    for (let i = 0; i < 120; i++) fine = coast(fine.position, fine.speed, 12, 1 / 120);
    expect(coarse.position).toBeCloseTo(fine.position, 6);
    expect(coarse.speed).toBeLessThan(80);
    expect(coarse.speed).toBeGreaterThan(12);
    for (let i = 0; i < 300; i++) coarse = coast(coarse.position, coarse.speed, 12, 1 / 30);
    expect(coarse.speed).toBe(12);
  });

  test("a backward fling turns the pages back before the book picks up again", () => {
    const after = coast(50, -60, 12, 0.1);
    expect(after.position).toBeLessThan(50);
  });
});
