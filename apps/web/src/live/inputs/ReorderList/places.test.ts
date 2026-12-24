import { describe, expect, test } from "bun:test";
import { landing, move, placeBeside, withinReach } from "./places";

describe("rows beside a carried one", () => {
  test("leave its place empty, wherever it rests", () => {
    for (let carried = 0; carried < 5; carried++) {
      const places = [0, 1, 2, 3].map(index => placeBeside(index, carried));
      expect([...places, carried].sort()).toEqual([0, 1, 2, 3, 4]);
    }
  });

  test("move aside without a jump", () => {
    let last = placeBeside(2, 0);
    for (let carried = 0; carried <= 4; carried += 0.01) {
      const next = placeBeside(2, carried);
      expect(Math.abs(next - last)).toBeLessThan(0.03);
      last = next;
    }
  });
});

test("a flick lands further on, and never outside the list", () => {
  expect(landing(1.2, 0, 5)).toBe(1);
  expect(landing(1.2, 9, 5)).toBe(3);
  expect(landing(1.2, 90, 5)).toBe(4);
  expect(landing(1.2, -90, 5)).toBe(0);
});

test("a row pulled off the end lags behind the hand", () => {
  expect(withinReach(3, 5)).toBe(3);
  expect(withinReach(6, 5)).toBeGreaterThan(4);
  expect(withinReach(6, 5)).toBeLessThan(5);
  expect(withinReach(-1, 5)).toBeLessThan(0);
});

test("moving a row keeps the others in order", () => {
  expect(move(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
  expect(move(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
});
