import { expect, test } from "bun:test";
import { measured } from "../../src/live/shaders/F1Aero/bodyShapeData";
import { bodyAir } from "../../src/live/shaders/F1Aero/bodyAir";
import { carBox } from "../../src/live/shaders/F1Aero/carField";
import { bodyField } from "./bodyField";
import { bodyShape } from "./bodyShape";
import { bakedWakeShape, wakeShape } from "./wakeShape";

// Rounding moves about a dozen of some 6,000 cells between computers. A reshaped sidepod or floor moves hundreds.
const rounding = 25;

test("the wake was solved around the car as it is now", async () => {
  const [now, baked] = [await wakeShape(), await bakedWakeShape()];
  const moved = Math.max(...now.masks.map((mask, i) => mask.reduce((sum, cell, k) => sum + (cell === baked.masks[i]![k] ? 0 : 1), 0)));
  if (moved > rounding) throw new Error(`The car has changed shape since its wake was solved (${moved} cells). Run "bun run --cwd apps/web aero:bake", about 4 minutes.`);
  if (now.solver !== baked.solver) throw new Error('wake.cpp or bake.ts has changed since the wake was solved. Run "bun run --cwd apps/web aero:bake", about 4 minutes.');
});

test("the air around the bodywork was solved around the car as it is now", async () => {
  const now = bodyField(), baked = await bodyAir();
  expect(baked.length).toBe(carBox.dims[0] * carBox.dims[1] * carBox.dims[2]);
  // Cells now open or shut, and cells whose air moves more than 1% of the car's speed differently. The same car gives none on one computer.
  let moved = 0, changed = 0;
  for (const [i, cell] of now.entries()) {
    if (cell >>> 30 !== baked[i]! >>> 30) moved++;
    if ([0, 10, 20].some(axis => Math.abs(((cell >>> axis) & 1023) - ((baked[i]! >>> axis) & 1023)) > 2)) changed++;
  }
  if (moved > 10 || changed > 100) throw new Error(`The car has changed shape since the air around it was solved (${moved} cells, ${changed} flows). Run "bun run --cwd apps/web aero:bake body", a few seconds.`);
}, 60_000);

test("the body's drag and the air it sends at the wings are reckoned from the car as it is now", () => {
  const { parts: now, upwash } = bodyShape();
  for (const wing of ["front", "rear"] as const)
    if (Math.abs(upwash[wing] - measured.upwash[wing]) > 0.004)
      throw new Error(`The car sends air at its ${wing} wing at ${upwash[wing]}, not ${measured.upwash[wing]}. Run "bun run --cwd apps/web aero:bake body", a few seconds.`);
  for (const part of ["skin", "base", "struts"] as const)
    for (const size of ["area", "height"] as const)
      if (Math.abs(now[part][size] / measured[part][size] - 1) > 0.01)
        throw new Error(`The car's ${part} ${size} is ${now[part][size]}, not ${measured[part][size]}. Run "bun run --cwd apps/web aero:bake body", a few seconds.`);
  // The drawn car is about 5 m long. Its outside cannot be much more or less than this.
  expect(now.skin.area).toBeGreaterThan(12);
  expect(now.skin.area).toBeLessThan(25);
}, 60_000);
