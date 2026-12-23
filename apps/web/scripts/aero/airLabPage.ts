import { finest, grow, plan } from "../../src/live/shaders/AirLab/grid";
import { frontalArea } from "../../src/live/shaders/AirLab/mesh";
import { createSolver, solverPipelines } from "../../src/live/shaders/AirLab/solver";
import { cases } from "./airLabCases";

/** Mean coefficients of each run, the cells solved and seconds per model length of travel. */
export type Solved = { cd: number[]; cl: number[]; cells: number; pace: number };

declare global {
  interface Window {
    runAirLab(name: string): Promise<Solved>;
  }
}

/** Solves one shape flat out and returns its mean coefficients over the last part of each run. */
window.runAirLab = async name => {
  const c = cases.find(k => k.name === name)!;
  const adapter = (await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }))!;
  const { maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage } = adapter.limits;
  const f16 = adapter.features.has("shader-f16");
  const device = await adapter.requestDevice({ requiredFeatures: f16 ? ["shader-f16"] : [], requiredLimits: { maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage } });
  const pipes = await solverPipelines(device, f16);
  const mesh = c.mesh();
  const area = c.area ?? frontalArea(mesh);
  const unit = (mesh.half ? 2 : 1) / (0.5 * 1.225 * c.speed ** 2 * area);
  const cd: number[] = [],
    cl: number[] = [];
  let cells = 0,
    pace = 0;
  for (const shift of c.shifts ?? [[0, 0]]) {
    const p = plan(mesh, { speed: c.speed, grid: c.grid, road: c.road, belt: !!mesh.axles });
    shift.forEach((s, a) => (p.origin[a] = p.origin[a]! + s * finest(p)));
    const tree = grow(mesh, p);
    const solver = await createSolver(device, p, tree, pipes);
    let drag = 0,
      lift = 0,
      count = 0,
      next = 0;
    const t0 = performance.now();
    while (solver.step < c.until * p.through) {
      const enc = device.createCommandEncoder();
      solver.encode(enc, 3e7);
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      if (solver.step < next) continue;
      next = solver.step + p.through / 8;
      const read = await solver.loads();
      if (!read || solver.step < c.from * p.through) continue;
      for (const [part, l] of read.parts) {
        if (part === 255) continue;
        drag += l.force[0] * unit;
        lift += l.force[1] * unit;
      }
      count++;
    }
    cd.push(drag / count);
    cl.push(lift / count);
    cells = tree.solved;
    pace = (performance.now() - t0) / 1000 / (solver.step / p.through);
    solver.dispose();
  }
  device.destroy();
  return { cd, cl, cells, pace };
};
