import { compositeShader, groundShader, meshShader, sliceShader, tapShader, tracerShader, trailShader, vortexDraw, vortexShader } from "./renderShaders";

/** Compiles what draws the model and its air without holding up the page. Every case on a device shares them. */
export async function renderPipelines(device: GPUDevice, format: GPUTextureFormat) {
  const blend: GPUColorTargetState = {
    format,
    blend: { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } },
  };
  const module = (code: string) => device.createShaderModule({ code });
  const paint = (code: string, target: GPUColorTargetState, depth: boolean, vertex?: GPUVertexBufferLayout[], topology: GPUPrimitiveTopology = "triangle-list") => {
    const m = module(code);
    return device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module: m, entryPoint: "vs", buffers: vertex },
      fragment: { module: m, entryPoint: "fs", targets: [target] },
      primitive: { topology },
      depthStencil: { format: "depth24plus", depthWriteEnabled: depth, depthCompare: "less" },
      multisample: { count: 4 },
    });
  };
  const run = (code: string, entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module: module(code), entryPoint } });
  const drawVortices = () => {
    const m = module(vortexDraw);
    return device.createRenderPipelineAsync({ layout: "auto", vertex: { module: m, entryPoint: "vs" }, fragment: { module: m, entryPoint: "fs", targets: [blend] }, primitive: { topology: "triangle-list" }, multisample: { count: 4 } });
  };
  const [mesh, ground, slice, trail, vortex, advect, tap, composite, search] = await Promise.all([
    paint(meshShader, { format }, true, [
      {
        arrayStride: 28,
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x3" },
          { shaderLocation: 1, offset: 12, format: "float32x3" },
          { shaderLocation: 2, offset: 24, format: "uint32" },
        ],
      },
    ]),
    paint(groundShader, blend, true),
    paint(sliceShader, blend, false),
    paint(trailShader, blend, false, undefined, "triangle-strip"),
    drawVortices(),
    run(tracerShader, "advect"),
    run(tapShader, "tap"),
    run(compositeShader, "composite"),
    run(vortexShader, "vortices"),
  ]);
  return { mesh, ground, slice, trail, vortex, advect, tap, composite, search };
}
