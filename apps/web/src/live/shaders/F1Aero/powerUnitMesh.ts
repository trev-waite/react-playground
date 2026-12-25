import { cell } from "./cellMesh";
import { cooling } from "./coolingMesh";
import { engine } from "./engineMesh";
import { gearbox } from "./gearboxMesh";
import { hybrid } from "./hybridMesh";
import type { Mesher } from "./mesher";
import { jointLimit } from "./suspension";
import { turbo } from "./turboMesh";
import { unitMesher } from "./unitTools";

/** Builds everything under the bodywork that a joint can turn, in short slices, and returns its parts and their pose. */
export function* powerUnitSteps(car: Mesher) {
  const kit = unitMesher(car);
  kit.still();
  yield* engine(kit);
  yield* hybrid(kit);
  yield* gearbox(kit);
  yield* turbo(kit);
  yield* cooling(kit);
  yield* cell(kit);
  const { motion, parts } = kit;
  if (motion.length > jointLimit) throw new Error("Power unit exceeds the joint palette");
  const palette = new Float32Array(16 * motion.length);
  function pose(angle: number, output: number, selected: number, turbo = 0) {
    motion.forEach((fn, i) => {
      const [x, y, z, a, b = 0] = fn(angle, output, selected, turbo),
        c = Math.cos(a),
        s = Math.sin(a),
        u = Math.cos(b),
        v = Math.sin(b);
      palette.set([u, v, 0, 0, -v * c, u * c, s, 0, v * s, -u * s, c, 0, x, y, z, 1], 16 * i);
    });
    return palette;
  }
  return { parts, pose };
}
