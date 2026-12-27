import { gzipSync } from "node:zlib";
import { airCells, guess } from "../../src/live/shaders/F1Aero/bodyAir";
import { chassis } from "../../src/live/shaders/F1Aero/bodyMesh";
import { bulkheads } from "../../src/live/shaders/F1Aero/bulkheads";
import { carBox, fieldRide, solveCarField, velocityRange } from "../../src/live/shaders/F1Aero/carField";
import { mesher } from "../../src/live/shaders/F1Aero/mesher";
import { slices } from "../../src/live/shaders/F1Aero/slices";

/** The air around the drawn car's bodywork, with its openings sealed. One solution rides with the body in every setup. */
export function bodyField() {
  const car = mesher();
  chassis(car);
  const sealed = slices(bulkheads());
  sealed.run();
  const body = { vertices: new Float32Array(car.vertices), indices: new Uint32Array(car.indices) };
  const solve = slices(solveCarField([body, sealed.result!], fieldRide, carBox, velocityRange));
  solve.run();
  return solve.result!.texels;
}

/** Packs the field for `unpackAir`: how far each level is from its guess, low bytes then high, then what kind of cell each is. */
export function packAir(texels: Uint32Array) {
  const bytes = new Uint8Array(7 * airCells),
    levels = new Uint16Array(airCells);
  for (let axis = 0; axis < 3; axis++)
    for (let i = 0; i < airCells; i++) {
      levels[i] = (texels[i]! >>> (10 * axis)) & 1023;
      const off = levels[i]! - guess(levels, i);
      // Wrapped to a 10-bit level's range, then folded so small steps either way are small numbers.
      const wrapped = ((((off + 512) % 1024) + 1024) % 1024) - 512;
      const folded = wrapped < 0 ? -2 * wrapped - 1 : 2 * wrapped;
      bytes[axis * airCells + i] = folded & 255;
      bytes[(3 + axis) * airCells + i] = folded >> 8;
    }
  for (let i = 0; i < airCells; i++) bytes[6 * airCells + i] = texels[i]! >>> 30;
  return gzipSync(bytes, { level: 9 }).toString("base64");
}
