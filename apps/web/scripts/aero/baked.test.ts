import { expect, test } from "bun:test";
import { measured } from "../../src/live/shaders/F1Aero/bodyShapeData";
import { bodyShape } from "./bodyShape";
import { bakedWakeShape, wakeShape } from "./wakeShape";

// Rounding moves about a dozen of some 6,000 cells between computers. A reshaped sidepod or floor moves hundreds.
const rounding = 25;

test("the wake was solved around the car as it is now", async () => {
  const [now, baked] = [await wakeShape(), await bakedWakeShape()];
  const moved = Math.max(...now.masks.map((mask, i) => mask.reduce((sum, cell, k) => sum + (cell === baked.masks[i]![k] ? 0 : 1), 0)));
  if (moved > rounding) throw new Error(`The car has changed shape since its wake was solved (${moved} cells). Run "bun run --cwd apps/web aero:bake", about 15 minutes.`);
  if (now.solver !== baked.solver) throw new Error('wake.cpp has changed since the wake was solved. Run "bun run --cwd apps/web aero:bake", about 15 minutes.');
});

test("body drag is reckoned from the car as it is now", () => {
  const now = bodyShape();
  for (const part of ["skin", "base", "struts"] as const)
    for (const size of ["area", "height"] as const)
      if (Math.abs(now[part][size] / measured[part][size] - 1) > 0.01)
        throw new Error(`The car's ${part} ${size} is ${now[part][size]}, not ${measured[part][size]}. Run "bun run --cwd apps/web aero:bake body", a few seconds.`);
  // The drawn car is about 5 m long. Its outside cannot be much more or less than this.
  expect(now.skin.area).toBeGreaterThan(12);
  expect(now.skin.area).toBeLessThan(25);
}, 60_000);
