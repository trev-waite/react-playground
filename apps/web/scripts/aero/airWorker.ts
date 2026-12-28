import { once } from "node:events";
import { parentPort, workerData } from "node:worker_threads";
import { closeRaster, closeUps, sealedCar } from "./bodyField";
import { endplateBoxes } from "./endplateAir";
import { potentialFlow, type Raster, sampled, type Solved } from "./fineAir";

// One of the solves `bodyField` runs side by side.
type CloseUp = { raster: Raster; solved: Solved };
export type Replies = { cockpit: CloseUp; inlet: CloseUp; car: Solved; wing: Solved };
export type Job = keyof Replies;

const port = parentPort!;
const around = async () => sampled(((await once(port, "message")) as [Solved])[0]).potential;
const parts = sealedCar();

async function closeUp(box: (typeof closeUps)[number]): Promise<CloseUp> {
  const raster = closeRaster(parts, box);
  return { raster, solved: potentialFlow(raster, await around()).solved };
}
const jobs: { [J in Job]: () => Promise<Replies[J]> } = {
  cockpit: () => closeUp(closeUps[0]),
  inlet: () => closeUp(closeUps[1]),
  car: async () => endplateBoxes(parts)(await around(), 0).solved,
  wing: async () => endplateBoxes(parts)(() => 0, 1).solved,
};
port.postMessage(await jobs[workerData as Job]());
port.close();
