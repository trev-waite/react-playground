import { join } from "node:path";
import { airBoxes, fieldRide, plateBox, velocityRange } from "../../src/live/shaders/F1Aero/carField";
import { endplateShape } from "./endplateAir";

const record = join(import.meta.dir, "airShape.json");
const component = join(import.meta.dir, "../../src/live/shaders/F1Aero");
const programs = [
  ...["airWorker.ts", "bodyField.ts", "endplateAir.ts", "fineAir.ts", "pocketGrid.ts", "wallLayer.ts"].map(file => join(import.meta.dir, file)),
  ...["boundaryLayer.ts", "bulkheads.ts", "voxelize.ts"].map(file => join(component, file)),
];

/** What the baked air was solved from beyond the cells of its own grids: the endplate's creases and the wing's load, in tenths of a millimetre, the grids and scale it is kept in, and the programs. */
export async function airShape() {
  const solver = new Bun.CryptoHasher("sha256");
  for (const file of programs) solver.update(await Bun.file(file).text());
  return { solver: solver.digest("hex"), kept: JSON.stringify({ airBoxes, plateBox, velocityRange, fieldRide }), plate: endplateShape().map(v => Math.round(1e4 * v)) };
}
type AirShape = Awaited<ReturnType<typeof airShape>>;

export const saveAirShape = (shape: AirShape) => Bun.write(record, JSON.stringify(shape) + "\n");
/** What the air in the app was solved from. */
export const bakedAirShape = (): Promise<AirShape> => Bun.file(record).json();
