import { expect, test } from "bun:test";
import { nearestInk, type Raster } from "./glyphs";

function mask() {
  const alpha = new Uint8Array(9 * 9);
  alpha[4 * 9 + 4] = 255;
  alpha[4 * 9 + 3] = 127;
  return { ink: { width: 9, height: 9 }, px: 30, py: 60, alpha } as Raster;
}

test("a near tap resolves to an ink origin while distant paper stays clear", () => {
  const glyph = mask();
  expect(nearestInk(glyph, 34.5, 64.5, 0)).toEqual({ x: 0.5, y: 0.5, distance: 0 });
  expect(nearestInk(glyph, 31, 64.5, 4)).toEqual({ x: 0.5, y: 0.5, distance: 9 });
  expect(nearestInk(glyph, 28, 64.5, 4)).toBeUndefined();
  expect(nearestInk(glyph, 33.5, 64.5, 0)).toBeUndefined();
});

test("when a burnt glyph mask exists, proximity follows its remaining ink", () => {
  const glyph = mask();
  const data = new Uint8ClampedArray(9 * 9 * 4);
  data[(5 * 9 + 6) * 4 + 3] = 255;
  const painted = { data } as ImageData;
  expect(nearestInk(glyph, 34.5, 64.5, 0, painted)).toBeUndefined();
  expect(nearestInk(glyph, 36.5, 65.5, 0, painted)).toEqual({ x: 0.75, y: 0.625, distance: 0 });
});
