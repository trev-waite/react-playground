import type { Page } from "playwright";
import { HALF } from "../src/live/shaders/MeasuredBoxes/Iceberg/floating.ts";
import { CELLS, STEP, waves } from "../src/live/shaders/MeasuredBoxes/Iceberg/sea.ts";

/** Pushes the middle of the Iceberg's sea down, on the GPU, and follows the waves out through the sides of the box. */
export async function checkSea(page: Page) {
  const result = await page.evaluate(async ({ code, cells, step, side }) => {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("The test browser needs a WebGPU adapter.");
    const device = await adapter.requestDevice();
    const { queue } = device;
    const module = device.createShaderModule({ code });
    const pipeline = (entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } });
    const [disturb, propagate] = await Promise.all([pipeline("disturb"), pipeline("propagate")]);
    const water = [0, 1].map(() => device.createTexture({
      size: [cells, cells], format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    }));
    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    const force = buffer(cells * cells * 8, GPUBufferUsage.STORAGE);
    const contacts = buffer(32, GPUBufferUsage.STORAGE);
    const row = Math.ceil((cells * 8) / 256) * 256;
    const read = buffer(row * cells, GPUBufferUsage.MAP_READ);
    queue.writeBuffer(contacts, 0, new Float32Array([1, 0, 0, 0, cells / 2, cells / 2, -1, 0]));
    const hit = device.createBindGroup({ layout: disturb.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: force } }, { binding: 1, resource: { buffer: contacts } }] });
    const phases = [0, 1].map(from => device.createBindGroup({ layout: propagate.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: force } }, { binding: 2, resource: water[from]!.createView() }, { binding: 3, resource: water[1 - from]!.createView() },
    ] }));
    let steps = 0;
    /** Runs the sea on, and gives how high it stands anywhere and near one side. */
    async function run(seconds: number, push = false) {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      if (push) {
        pass.setPipeline(disturb);
        pass.setBindGroup(0, hit);
        pass.dispatchWorkgroups(1);
      }
      pass.setPipeline(propagate);
      for (const end = steps + Math.round(seconds / step); steps < end; steps++) {
        pass.setBindGroup(0, phases[steps % 2]!);
        pass.dispatchWorkgroups(cells / 8, cells / 8);
      }
      pass.end();
      encoder.copyTextureToBuffer({ texture: water[steps % 2]! }, { buffer: read, bytesPerRow: row }, [cells, cells]);
      queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const heights = new Float16Array(read.getMappedRange().slice(0));
      read.unmap();
      const at = (x: number, y: number) => Math.abs(heights[(y * row) / 2 + x * 4]!);
      let most = 0;
      for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) most = Math.max(most, at(x, y));
      return { most, beside: at(side, cells / 2) };
    }
    const first = await run(0.2, true);
    let arrived = 0;
    for (let i = 0; i < 50; i++) arrived = Math.max(arrived, (await run(0.1)).beside);
    const last = await run(12);
    device.destroy();
    return { first: first.most, early: first.beside / first.most, arrived: arrived / first.most, left: last.most / first.most };
  }, { code: waves, cells: CELLS, step: STEP, side: Math.round((3.6 / HALF * 0.5 + 0.5) * (CELLS - 1)) });
  if (!(result.first > 0.005 && result.early < 0.01 && result.arrived > 0.02 && result.left < 0.02)) {
    throw new Error(`Waves should cross the Iceberg's sea, then leave through its sides. ${JSON.stringify(result)}`);
  }
}
