import type { GpuSession } from "@/gpu";
import { BOX_FRAGMENT, FILTER, RIPPLES, RIPPLES_FRAGMENT, SHORE, SHORE_FRAGMENT, SKY, SKY_FRAGMENT } from "./shaders";

const STRIPS = 24;
const FORMAT = "rgb10a2unorm";

export function landscape({ gpu, surface }: GpuSession) {
  const device = gpu.gpu;
  function pipeline(code: string, format: GPUTextureFormat = FORMAT) {
    const module = device.createShaderModule({ code });
    return device.createRenderPipelineAsync({
      layout: "auto", vertex: { module, entryPoint: "triangle" },
      fragment: { module, entryPoint: "paint", targets: [{ format }] },
    });
  }
  return Promise.all([pipeline(SKY_FRAGMENT), pipeline(SHORE_FRAGMENT), pipeline(RIPPLES_FRAGMENT), pipeline(FILTER), pipeline(BOX_FRAGMENT, surface.format)]);
}

export function evening(device: GPUDevice, [sky, coast, waves, filter, background]: Awaited<ReturnType<typeof landscape>>, camera: GPUBuffer) {
  const { queue } = device;
  function target(width: number, height: number, mipLevelCount = 1) {
    return device.createTexture({ size: [width, height], format: FORMAT, mipLevelCount, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  }
  function bind(pipeline: GPURenderPipeline, ...inputs: GPUBindingResource[]) {
    return device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: inputs.map((resource, binding) => ({ binding, resource })) });
  }
  const linear = device.createSampler({ addressModeU: "repeat", minFilter: "linear", magFilter: "linear" });
  const repeat = device.createSampler({ addressModeU: "repeat", addressModeV: "repeat", minFilter: "linear", magFilter: "linear", mipmapFilter: "linear" });
  const shore = target(SHORE, 1);
  const ripple = target(RIPPLES, RIPPLES, Math.log2(RIPPLES) + 1);
  const level = (baseMipLevel: number) => ripple.createView({ baseMipLevel, mipLevelCount: 1 });
  const skies = [1 / 3, 1].map(scale => {
    const texture = target(SKY[0] * scale, SKY[1] * scale);
    const size = device.createBuffer({ size: 8, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    queue.writeBuffer(size, 0, new Float32Array([texture.width, texture.height]));
    const view = texture.createView();
    return { texture, size, view, build: bind(sky, { buffer: size }), display: bind(background, { buffer: camera }, view, shore.createView(), ripple.createView(), linear, repeat) };
  });
  function bake(encoder: GPUCommandEncoder, view: GPUTextureView, pipeline: GPURenderPipeline, group?: GPUBindGroup, strip?: number) {
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: strip ? "load" : "clear", storeOp: "store" }] });
    pass.setPipeline(pipeline);
    if (group) pass.setBindGroup(0, group);
    if (strip !== undefined) pass.setScissorRect(0, strip * SKY[1] / STRIPS, SKY[0], SKY[1] / STRIPS);
    pass.draw(3);
    pass.end();
  }

  const initial = device.createCommandEncoder();
  bake(initial, shore.createView(), coast);
  bake(initial, level(0), waves);
  for (let i = 1; i < ripple.mipLevelCount; i++) bake(initial, level(i), filter, bind(filter, level(i - 1), linear));
  bake(initial, skies[0]!.view, sky, skies[0]!.build);
  queue.submit([initial.finish()]);

  // The first sky is ready with the flock. Refine it out of sight, one strip per frame.
  let strips = 0;
  return {
    refine(encoder: GPUCommandEncoder) {
      if (strips < STRIPS) bake(encoder, skies[1]!.view, sky, skies[1]!.build, strips++);
      return strips < STRIPS;
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(background);
      pass.setBindGroup(0, skies[strips < STRIPS ? 0 : 1]!.display);
      pass.draw(3);
    },
    dispose() {
      shore.destroy();
      ripple.destroy();
      for (const { size, texture } of skies) {
        size.destroy();
        texture.destroy();
      }
    },
  };
}
