import { chassis } from "../../src/live/shaders/F1Aero/bodyMesh";
import { frontAxle } from "../../src/live/shaders/F1Aero/car";
import { flaps } from "../../src/live/shaders/F1Aero/flapMesh";
import { mesher } from "../../src/live/shaders/F1Aero/mesher";
import { frontTyre, hubHeight, rearTyre, wheelCenter } from "../../src/live/shaders/F1Aero/tyres";
import { voxelize } from "../../src/live/shaders/F1Aero/volumeFlow";

/** Marks the wind tunnel's solid cells for wake.cpp: 1 for the car, 2 for a rolling tyre. */
export function tunnelMask(ride: number, front: number, rear: number) {
  const model = mesher();
  chassis(model);
  flaps(model, rear, front);
  const it = voxelize([model], ride, [160, 32, 32], [0.0625, 0.0625, 0.0625], [-5.5, 0, 0]);
  let result = it.next();
  while (!result.done) result = it.next();
  const mask = result.value;
  for (let p = 0; p < mask.length; p++) {
    // Sampling starts here, so the endplates' last 50 mm are left out.
    if (p % 160 >= 99) {
      mask[p] = 0;
      continue;
    }
    const x = ((p % 160) + 0.5) / 16 - 5.5,
      y = ((Math.floor(p / 160) % 32) + 0.5) / 16,
      z = (Math.floor(p / 5120) + 0.5) / 16;
    const tyre = x < -2 ? frontTyre : rearTyre;
    if (
      (mask[p] || Math.hypot(x < -2 ? x - frontAxle : x, y - hubHeight(tyre)) < tyre.radius) &&
      Math.abs(z - wheelCenter(tyre)) < tyre.width / 2 + 0.032 &&
      Math.hypot(x < -2 ? x - frontAxle : x, y - hubHeight(tyre)) < tyre.radius + 0.05
    )
      mask[p] = 2;
  }
  return mask;
}
