import { layOut, tileCase } from "../../../src/live/shaders/AirLab/cases";
import { grow } from "../../../src/live/shaders/AirLab/grid";
import { pack } from "../../../src/live/shaders/AirLab/pack";
import { createSolver, solverPipelines } from "../../../src/live/shaders/AirLab/solver";
import { packTile, tilePlan } from "./packTile";

// Lengths of travel before the air is averaged, and when it ends.
const FROM = 4,
  UNTIL = 10;
/** What `packTile` made of the solved mean, in base64, and what `unpackTile` needs beside it. */
export type Tile = { bytes: string; shape: object };
declare global {
  interface Window {
    tile(): Promise<Tile>;
  }
}
window.tile = async () => {
  const adapter = (await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }))!;
  const { maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage } = adapter.limits;
  const device = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage } });
  device.onuncapturederror = e => console.error(e.error.message);
  const laid = layOut(tileCase),
    plan = tilePlan(laid),
    grid = pack(grow(laid.mesh, plan), plan);
  const solver = await createSolver(device, plan, grid, await solverPipelines(device));
  for (let seen = 0; solver.step < UNTIL * plan.through; ) {
    const enc = device.createCommandEncoder();
    solver.encode(enc, 2e7);
    if (solver.step > FROM * plan.through) solver.average(enc, 1 / ++seen);
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
  }
  const out = device.createBuffer({ size: solver.mean.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const enc = device.createCommandEncoder();
  enc.copyBufferToBuffer(solver.mean, 0, out, 0, out.size);
  device.queue.submit([enc.finish()]);
  await out.mapAsync(GPUMapMode.READ);
  const mean = new Uint32Array(out.getMappedRange().slice(0));
  const bytes = packTile({ grid, mean, plan });
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return { bytes: btoa(text), shape: { windows: grid.windows, origin: plan.origin, dx0: plan.dx0 } };
};
