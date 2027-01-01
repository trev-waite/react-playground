import { expect, test } from "bun:test";
import { distances } from "./letters";

test("measures how far each cell is from the edge, positive inside", () => {
  // A bar five cells wide, in columns 4 to 8.
  const row = Array.from({ length: 13 }, (_, x) => (x >= 4 && x <= 8 ? 1 : 0));
  const field = distances([...row, ...row, ...row], 13, 3);
  const middle = Array.from(field.subarray(13, 26));
  expect(middle).toEqual([-4, -3, -2, -1, 1, 2, 3, 2, 1, -1, -2, -3, -4]);
});

test("places a half-covered cell on the edge", () => {
  const field = distances([0, 0, 0.5, 1, 1], 5, 1);
  expect(field[2]).toBeCloseTo(0);
});
