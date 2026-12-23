import { expect, test } from "bun:test";
import { layOut, NODES, STEP, step } from "./cloth";

const LENGTH = 700;

test("it never stretches, and comes to rest downwind of the hand", () => {
  const cloth = layOut(0, 0, 0, 1, LENGTH);
  for (let count = 0; count < 5 / STEP; count++) {
    const at = count * STEP;
    step(cloth, at < 1 ? 900 * Math.sin(at * 9) : 0, 0, (_x, _y, _along, out) => {
      out.x = -400;
      out.y = 0;
    });
    for (let index = 1; index < NODES; index++) {
      const apart = Math.hypot(cloth.x[index]! - cloth.x[index - 1]!, cloth.y[index]! - cloth.y[index - 1]!);
      expect(Math.abs(apart - cloth.gap)).toBeLessThan(1e-6);
    }
  }
  expect(cloth.x[NODES - 1]!).toBeLessThan(-LENGTH * 0.98);
});
