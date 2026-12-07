import { describe, expect, test } from "bun:test";
import { foldAt, type Point } from "./pageTurn";

function area(polygon: Point[]) {
  let sum = 0;
  polygon.forEach(([x, y], index) => {
    const [nx, ny] = polygon[(index + 1) % polygon.length]!;
    sum += x * ny - nx * y;
  });
  return Math.abs(sum) / 2;
}

describe("foldAt", () => {
  test("splits the page into what lies flat and what has lifted, losing nothing", () => {
    for (const progress of [0.1, 0.35, 0.6, 0.9]) {
      const fold = foldAt(progress, 400, 300)!;
      expect(area(fold.flat) + area(fold.lifted)).toBeCloseTo(400 * 300, 3);
    }
  });

  test("starts from the bottom-right corner and ends laid over to the left of the spine", () => {
    expect(foldAt(0, 400, 300)).toBeNull();
    const early = foldAt(0.05, 400, 300)!;
    expect(area(early.lifted)).toBeLessThan(400 * 300 * 0.02);
    const done = foldAt(1, 400, 300)!;
    expect(area(done.flat)).toBeCloseTo(0, 3);
  });

  test("flips the lifted part over the fold without tearing it from the fold", () => {
    for (const progress of [0.15, 0.5, 0.85]) {
      const fold = foldAt(progress, 400, 300)!;
      const [a, b, c, d, e, f] = fold.flip;
      const move = ([x, y]: Point): Point => [a * x + c * y + e, b * x + d * y + f];
      const along: Point = [Math.cos((fold.angle * Math.PI) / 180), Math.sin((fold.angle * Math.PI) / 180)];
      for (const reach of [-60, 0, 90]) {
        const onFold: Point = [fold.at[0] + along[0] * reach, fold.at[1] + along[1] * reach];
        const [x, y] = move(onFold);
        expect(x).toBeCloseTo(onFold[0], 6);
        expect(y).toBeCloseTo(onFold[1], 6);
      }
      const corner = move([400, 300]);
      expect(corner[0]).toBeLessThan(400);
    }
  });
});
