import { expect, test } from "bun:test";
import { layOut, NODES, refit, STEP, step } from "./cloth";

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

test("a new length keeps its shape", () => {
  const cloth = layOut(0, 0, 1, 0, LENGTH);
  for (let index = 1; index < NODES; index++) {
    const turn = index / 20;
    cloth.x[index] = cloth.x[index - 1]! + Math.cos(turn) * cloth.gap;
    cloth.y[index] = cloth.y[index - 1]! + Math.sin(turn) * cloth.gap;
  }
  const x = cloth.x.slice();
  const y = cloth.y.slice();
  refit(cloth, 30, 40, LENGTH / 2);
  for (let index = 0; index < NODES; index++) {
    expect(cloth.x[index]!).toBeCloseTo(30 + x[index]! / 2, 6);
    expect(cloth.y[index]!).toBeCloseTo(40 + y[index]! / 2, 6);
  }
});
