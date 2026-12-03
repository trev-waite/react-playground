import { describe, expect, test } from "bun:test";
import { canvasSize } from "./glCanvas";
import { createFlick } from "./flick";

describe("GL canvas size", () => {
  test("follows the pixel ratio up to its cap", () => {
    expect(canvasSize(300, 200, 3, 2)).toMatchObject({ pixelWidth: 600, pixelHeight: 400, dpr: 2 });
    expect(canvasSize(300, 200, 1, 2)).toMatchObject({ pixelWidth: 300, pixelHeight: 200, dpr: 1 });
  });

  test("keeps a huge canvas under its longest side", () => {
    const size = canvasSize(2000, 1000, 2, 2, 2400);
    expect(Math.max(size.pixelWidth, size.pixelHeight)).toBeLessThanOrEqual(2400);
    const wall = canvasSize(7680, 4320, 1, 2, 2400);
    expect(Math.max(wall.pixelWidth, wall.pixelHeight)).toBeLessThanOrEqual(2400);
  });
});

describe("flick", () => {
  test("carries the speed of the last moves", () => {
    const flick = createFlick();
    flick.reset({ x: 0, y: 0, at: 0 });
    flick.add({ x: 10, y: 0, at: 16 });
    flick.add({ x: 20, y: 0, at: 32 });
    expect(flick.velocity(40).x).toBeCloseTo(625, 0);
  });

  test("is still when the pointer stopped before letting go", () => {
    const flick = createFlick();
    flick.reset({ x: 0, y: 0, at: 0 });
    flick.add({ x: 20, y: 0, at: 16 });
    expect(flick.velocity(200)).toEqual({ x: 0, y: 0 });
  });

  test("a quick move after a long hold still throws", () => {
    const flick = createFlick();
    flick.reset({ x: 0, y: 0, at: 0 });
    flick.add({ x: 120, y: 0, at: 2000 });
    expect(flick.velocity(2008).x).toBeGreaterThan(1000);
  });

  test("caps a wild throw", () => {
    const flick = createFlick();
    flick.reset({ x: 0, y: 0, at: 0 });
    flick.add({ x: 400, y: 0, at: 8 });
    expect(Math.hypot(flick.velocity(10, 1000).x, flick.velocity(10, 1000).y)).toBeCloseTo(1000, 3);
  });
});
