import { expect, test } from "bun:test";
import { endplateFace } from "../../src/live/shaders/F1Aero/bodyMesh";
import { measured } from "../../src/live/shaders/F1Aero/bodyShapeData";
import { bodyAir } from "../../src/live/shaders/F1Aero/bodyAir";
import { airField } from "../../src/live/shaders/F1Aero/airField";
import { airBoxes, airDims, fieldRide, sampleCarField, samplePlate } from "../../src/live/shaders/F1Aero/carField";
import type { V } from "../../src/live/shaders/F1Aero/maths";
import { airShape, bakedAirShape } from "./airShape";
import { airKinds, packAir, sealedCar } from "./bodyField";
import { bodyShape } from "./bodyShape";
import { bakedWakeShape, wakeShape } from "./wakeShape";

// Rounding moves about a dozen of some 6,000 cells between computers. A reshaped sidepod or floor moves hundreds.
const rounding = 25;

test("the wake was solved around the car as it is now", async () => {
  const [now, baked] = [await wakeShape(), await bakedWakeShape()];
  const moved = Math.max(...now.masks.map((mask, i) => mask.reduce((sum, cell, k) => sum + (cell === baked.masks[i]![k] ? 0 : 1), 0)));
  if (moved > rounding) throw new Error(`The car has changed shape since its wake was solved (${moved} cells). Run "bun run --cwd apps/web aero:bake", about 10 minutes.`);
  if (now.solver !== baked.solver) throw new Error('wake.cpp or bake.ts has changed since the wake was solved. Run "bun run --cwd apps/web aero:bake", about 10 minutes.');
});

const again = 'Run "bun run --cwd apps/web aero:bake body", about 4 minutes.';

test("the air around the bodywork was solved around the car as it is now", async () => {
  const baked = await bodyAir();
  expect(baked.length).toBe(airDims[0] * airDims[1] * airDims[2]);
  const kinds = airKinds(sealedCar());
  let moved = 0;
  for (const { dims, layer } of airBoxes)
    for (let k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) {
      const cell = baked[i + airDims[0] * (j + airDims[1] * (layer + k))]!;
      if ((cell >>> 30 === 3) !== (kinds.next().value === 3)) moved++;
    }
  if (moved > rounding) throw new Error(`The car has changed shape since the air around it was solved (${moved} cells). ${again}`);
}, 60_000);

test("the shipped air unpacks to the cells that were packed", async () => {
  expect(packAir(await bodyAir())).toBe(airField);
}, 60_000);

test("the air beside the rear endplate runs faster over its creases than between them", async () => {
  const air = await bodyAir(), v: V = [0, 0, 0];
  const speeds = (away: number) => Array.from({ length: 40 }, (_, i) => Math.hypot(...samplePlate(air, 0.22 + 0.01 * i, 0.72, away, 0.43, v)));
  // How sharply the speed bends along the plate, over 3 cm either way.
  const ripple = (row: number[]) => Math.max(...row.slice(3, -3).map((_, i) => Math.abs(row[i]! - 2 * row[i + 3]! + row[i + 6]!)));
  expect(ripple(speeds(0))).toBeGreaterThan(0.3);
  // The swells fade within a few centimetres.
  expect(ripple(speeds(0.048))).toBeLessThan(0.4 * ripple(speeds(0)));
});

test("the air just off the rear endplate moves about as fast as the whole car's solution has it there", async () => {
  const air = await bodyAir(), v: V = [0, 0, 0];
  let gap = 0, count = 0;
  for (let x = 0.24; x < 0.66; x += 0.02) for (let y = 0.4; y < 0.82; y += 0.03) {
    gap += samplePlate(air, x, y, 0.048, 0, v)[0] - sampleCarField(air, x, y + fieldRide / 1000, endplateFace(x, y) + 0.048, v)[0];
    count++;
  }
  // The load on the plate, which only the closer solution has, slows this side by 0.09. A box with a wrong edge made that 0.15.
  expect(Math.abs(gap / count)).toBeLessThan(0.12);
});

test("the air beside the rear endplate was solved from its creases and its wing as they are now", async () => {
  const [now, solved] = [await airShape(), await bakedAirShape()];
  expect(now.plate.length).toBe(solved.plate.length);
  const moved = now.plate.filter((v, i) => Math.abs(v - solved.plate[i]!) > 2).length;
  if (moved) throw new Error(`The rear endplate or its wing has changed since the air beside it was solved (${moved} places). ${again}`);
  if (now.kept !== solved.kept) throw new Error(`The grids or the scale the air is kept in have changed since it was packed. ${again}`);
  if (now.solver !== solved.solver) throw new Error(`The programs that solve the air around the bodywork have changed since they last ran. ${again}`);
});

test("the body's drag and the air it sends at the wings are reckoned from the car as it is now", () => {
  const { parts: now, upwash } = bodyShape();
  for (const wing of ["front", "rear"] as const)
    if (Math.abs(upwash[wing] - measured.upwash[wing]) > 0.004)
      throw new Error(`The car sends air at its ${wing} wing at ${upwash[wing]}, not ${measured.upwash[wing]}. Run "bun run --cwd apps/web aero:bake body", about 4 minutes.`);
  for (const part of ["skin", "base", "struts"] as const)
    for (const size of ["area", "height"] as const)
      if (Math.abs(now[part][size] / measured[part][size] - 1) > 0.01)
        throw new Error(`The car's ${part} ${size} is ${now[part][size]}, not ${measured[part][size]}. Run "bun run --cwd apps/web aero:bake body", about 4 minutes.`);
  // The drawn car is about 5 m long. Its outside cannot be much more or less than this.
  expect(now.skin.area).toBeGreaterThan(12);
  expect(now.skin.area).toBeLessThan(25);
}, 60_000);
