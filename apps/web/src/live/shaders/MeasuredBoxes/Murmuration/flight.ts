import type { GpuSession } from "@/gpu";
import { outlineBox, STROKE_FLOATS, type Box } from "@/live/shaders/MeasuredBoxes/outline";
import type { Frame } from "@/live/shaders/MeasuredBoxes/startBox";
import { flight, GRID, wings } from "./flightShaders";
import type { Flock } from "./flock";
import { STROKES } from "./shaders";

export async function pipelines({ gpu, surface }: GpuSession) {
  const device = gpu.gpu;
  const module = device.createShaderModule({ code: flight });
  const draw = device.createShaderModule({ code: wings });
  const compute = (entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } });
  const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const targets = [{ format: surface.format, blend: { color: blend, alpha: blend } }];
  return Promise.all([compute("sort"), compute("fly"), device.createRenderPipelineAsync({
    layout: "auto", vertex: { module: draw, entryPoint: "vertex" },
    fragment: { module: draw, entryPoint: "fragment", targets },
  }), device.createRenderPipelineAsync({
    layout: "auto", primitive: { topology: "triangle-strip" },
    vertex: { module: draw, entryPoint: "wire", buffers: [{ arrayStride: STROKE_FLOATS * 4, stepMode: "instance", attributes: [
      { shaderLocation: 0, offset: 0, format: "float32x4" }, { shaderLocation: 1, offset: 16, format: "float32x4" },
    ] }] },
    fragment: { module: draw, entryPoint: "ink", targets },
  })]);
}

export type Flight = ReturnType<typeof launch>;

export function launch({ gpu, surface, canvas }: GpuSession, [sort, fly, draw, wire]: Awaited<ReturnType<typeof pipelines>>, flock: Flock, box: Box) {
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
  const camera = buffer(112, UNIFORM | COPY_DST);
  const frame = device.createBindGroup({ layout: wire.getBindGroupLayout(0), entries: [{ binding: 1, resource: { buffer: camera } }] });
  const lines = buffer(8192, GPUBufferUsage.VERTEX | COPY_DST);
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
  return {
    advance(data: Float32Array<ArrayBuffer>) {
      queue.writeBuffer(weather, 0, data);
      const encoder = device.createCommandEncoder();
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
      steps++;
      queue.submit([encoder.finish()]);
    },
    draw({ size, view, center, scale, labels }: Frame, seconds: number) {
      const { pixelWidth: width, pixelHeight: height } = size;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const dpr = width / size.width;
      const h = flock.falcon;
      queue.writeBuffer(camera, 0, new Float32Array([...view.right, seconds, ...view.up, flock.share, ...view.toward, box.distance, center[0] * dpr, center[1] * dpr, scale * dpr, flock.count, width, height, dpr, 0, h?.x ?? 0, h?.y ?? 0, h?.z ?? 0, flock.falconShown, h?.vx ?? 0, h?.vy ?? 0, h?.vz ?? 0, h?.roll ?? 0]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: surface.context.getCurrentTexture().createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }] });
      const { behind, before } = outlineBox(box, view, scale, labels);
      queue.writeBuffer(lines, 0, new Float32Array(behind.concat(before)));
      pass.setPipeline(wire);
      pass.setBindGroup(0, frame);
      pass.setVertexBuffer(0, lines);
      pass.draw(4, behind.length / STROKE_FLOATS);
      pass.setPipeline(draw);
      pass.setBindGroup(0, current.draw);
      pass.draw(STROKES * 6, (flock.count + (h ? 1 : 0)) * 2);
      pass.setPipeline(wire);
      pass.setBindGroup(0, frame);
      pass.draw(4, before.length / STROKE_FLOATS, 0, behind.length / STROKE_FLOATS);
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
      if (!("ready" in canvas.dataset)) canvas.dataset.ready = "";
    },
    dispose() {
      disposed = true;
      delete canvas.dataset.ready;
      for (const buffer of buffers) buffer.destroy();
    },
  };
}
