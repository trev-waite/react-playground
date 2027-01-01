import type { GpuSession } from "@/gpu";
import { outlineBox, type Box } from "@/live/shaders/MeasuredBoxes/outline";
import type { Frame } from "@/live/shaders/MeasuredBoxes/startBox";
import { createStrokes, strokePipeline } from "@/live/shaders/MeasuredBoxes/strokes";
import { landscape, evening } from "./renderer";
import { flight, GRID, wings } from "./flightShaders";
import type { Flock } from "./flock";
import { STROKES } from "./shaders";

export async function pipelines(session: GpuSession) {
  const { gpu, surface } = session;
  const device = gpu.gpu;
  const module = device.createShaderModule({ code: flight });
  const draw = device.createShaderModule({ code: wings });
  const compute = (entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } });
  const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const targets = [{ format: surface.format, blend: { color: blend, alpha: blend } }];
  return Promise.all([compute("sort"), compute("fly"), device.createRenderPipelineAsync({
    layout: "auto", vertex: { module: draw, entryPoint: "vertex" },
    fragment: { module: draw, entryPoint: "fragment", targets },
  }), landscape(session), strokePipeline(device, surface.format)]);
}

export type Flight = ReturnType<typeof launch>;

export function launch(session: GpuSession, [sort, fly, draw, scenery, stroke]: Awaited<ReturnType<typeof pipelines>>, flock: Flock, box: Box) {
  const { gpu, surface } = session;
  const device = gpu.gpu;
  const { queue } = device;
  const buffers: GPUBuffer[] = [];
  function buffer(size: number, usage: number) {
    const made = device.createBuffer({ size, usage });
    buffers.push(made);
    return made;
  }
  const { STORAGE, UNIFORM, COPY_SRC, COPY_DST, MAP_READ } = GPUBufferUsage;
  const heads = buffer(GRID ** 3 * 4, STORAGE | COPY_DST);
  const links = buffer(flock.count * 4, STORAGE);
  const weather = buffer(64, UNIFORM | COPY_DST);
  // Forming the flock and settling a still can each require many fixed steps before the next image.
  const batch = new Float32Array(32 * 16);
  const forecasts = buffer(batch.byteLength, COPY_SRC | COPY_DST);
  let queued = 0;
  const camera = buffer(112, UNIFORM | COPY_DST);
  const lines = createStrokes(device, stroke, [0.1, 0.09, 0.14]);
  const sky = evening(device, scenery, camera);
  const state = () => buffer(flock.count * 64, STORAGE | COPY_DST | COPY_SRC);
  const a = state(), b = state();
  queue.writeBuffer(a, 0, flock.seed);
  function group(p: GPUComputePipeline | GPURenderPipeline, ...inputs: GPUBuffer[]) {
    return device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: inputs.map((buffer, binding) => ({ binding, resource: { buffer } })) });
  }
  function phase(from: GPUBuffer, to: GPUBuffer) {
    return { from, sort: group(sort, from, heads, links), fly: group(fly, from, heads, links, to, weather), draw: group(draw, from, camera) };
  }
  const first = phase(a, b), second = phase(b, a);
  let current = first;
  const groups = Math.ceil(flock.count / 64);
  const sample = buffer(64 * 64, MAP_READ | COPY_DST);
  let steps = 0, reading = false, disposed = false;
  function simulate(encoder: GPUCommandEncoder) {
    if (!queued) return;
    if (queued === 1) queue.writeBuffer(weather, 0, batch, 0, 16);
    else queue.writeBuffer(forecasts, 0, batch, 0, queued * 16);
    for (let i = 0; i < queued; i++) {
      if (queued > 1) encoder.copyBufferToBuffer(forecasts, i * 64, weather, 0, 64);
      encoder.clearBuffer(heads);
      const pass = encoder.beginComputePass();
      pass.setPipeline(sort);
      pass.setBindGroup(0, current.sort);
      pass.dispatchWorkgroups(groups);
      pass.setPipeline(fly);
      pass.setBindGroup(0, current.fly);
      pass.dispatchWorkgroups(groups);
      pass.end();
      current = current === first ? second : first;
    }
    steps += queued;
    queued = 0;
  }

  return {
    advance(data: Float32Array<ArrayBuffer>) {
      batch.set(data, queued * 16);
      queued++;
      if (queued * 16 === batch.length) {
        const encoder = device.createCommandEncoder();
        simulate(encoder);
        queue.submit([encoder.finish()]);
      }
    },
    draw({ size, view, center, scale, labels }: Frame, seconds: number) {
      const { pixelWidth: width, pixelHeight: height } = size;
      const dpr = width / size.width;
      const h = flock.falcon;
      queue.writeBuffer(camera, 0, new Float32Array([...view.right, seconds, ...view.up, flock.share, ...view.toward, box.distance, center[0] * dpr, center[1] * dpr, scale * dpr, flock.count, width, height, dpr, 0, h?.x ?? 0, h?.y ?? 0, h?.z ?? 0, flock.falconShown, h?.vx ?? 0, h?.vy ?? 0, h?.vz ?? 0, h?.roll ?? 0]));
      const encoder = device.createCommandEncoder();
      simulate(encoder);
      const owed = sky.refine(encoder);
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: surface.context.getCurrentTexture().createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }] });
      const { behind, before } = outlineBox(box, view, scale, labels);
      sky.draw(pass);
      lines.draw(pass, behind, size, center);
      pass.setPipeline(draw);
      pass.setBindGroup(0, current.draw);
      pass.draw(STROKES * 6, (flock.count + (h ? 1 : 0)) * 2);
      lines.draw(pass, before, size, center, 1);
      pass.end();
      // The falcon alone flies on the CPU. Sample its targets asynchronously, never wait on a frame.
      const read = steps >= 6 && !reading;
      if (read) encoder.copyBufferToBuffer(current.from, 0, sample, 0, sample.size);
      queue.submit([encoder.finish()]);
      if (read) {
        steps = 0;
        reading = true;
        void sample.mapAsync(GPUMapMode.READ).then(() => {
          if (disposed) return;
          flock.sight(new Float32Array(sample.getMappedRange()));
          sample.unmap();
          reading = false;
        }, () => { reading = false; });
      }
      return owed;
    },
    dispose() {
      disposed = true;
      sky.dispose();
      lines.dispose();
      for (const buffer of buffers) buffer.destroy();
    },
  };
}
