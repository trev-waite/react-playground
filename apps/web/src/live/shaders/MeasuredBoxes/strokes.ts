import type { CanvasSize } from "@/live/kit/glCanvas";
import { STROKE_FLOATS } from "./outline";

const shader = `
struct Camera { center: vec2f, pixels: vec2f, ink: vec3f, dpr: f32 }
@group(0) @binding(0) var<uniform> cam: Camera;
struct Wire {
  @builtin(position) position: vec4f,
  @location(0) look: vec3f,
}
@vertex fn wire(@builtin(vertex_index) i:u32, @location(0) ends:vec4f, @location(1) look:vec4f) -> Wire {
  let a=ends.xy*cam.dpr;
  let b=ends.zw*cam.dpr;
  let way=(b-a)/max(length(b-a),0.0001);
  let t=f32(i&1u);
  let width=0.5*look.w*max(cam.dpr,1.0);
  let across=(f32(i>>1u)*2-1)*(width+1);
  let p=mix(a,b,t)+way*(t-0.5)+vec2f(-way.y,way.x)*across;
  return Wire(vec4f((p+cam.center)/cam.pixels*2-1,0,1),vec3f(across,width,mix(look.y,look.z,t)));
}
@fragment fn ink(in:Wire)->@location(0) vec4f {
  let alpha=clamp(in.look.y+0.5-abs(in.look.x),0.0,1.0)*min(1.0,in.look.z);
  return vec4f(cam.ink,1.0)*alpha;
}`;

const stride = STROKE_FLOATS * 4;

export function strokePipeline(device: GPUDevice, format: GPUTextureFormat) {
  const module = device.createShaderModule({ code: shader });
  const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  return device.createRenderPipelineAsync({
    layout: "auto", primitive: { topology: "triangle-strip" },
    vertex: { module, entryPoint: "wire", buffers: [{ arrayStride: stride, stepMode: "instance", attributes: [
      { shaderLocation: 0, offset: 0, format: "float32x4" }, { shaderLocation: 1, offset: 16, format: "float32x4" },
    ] }] },
    fragment: { module, entryPoint: "ink", targets: [{ format, blend: { color: blend, alpha: blend } }] },
  });
}

export function createStrokes(device: GPUDevice, pipeline: GPURenderPipeline, ink: readonly number[]) {
  const camera = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const frame = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: camera } }] });
  // The near and far edges can be in the same submission.
  const capacity = 8192;
  const lines = device.createBuffer({ size: capacity * 2, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  return {
    draw(pass: GPURenderPassEncoder, strokes: readonly number[], size: CanvasSize, center: readonly [number, number], slot = 0) {
      if (!slot) device.queue.writeBuffer(camera, 0, new Float32Array([...center.map(v => v * size.dpr), size.pixelWidth, size.pixelHeight, ...ink, size.dpr]));
      if (!strokes.length) return;
      device.queue.writeBuffer(lines, slot * capacity, new Float32Array(strokes));
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, frame);
      pass.setVertexBuffer(0, lines, slot * capacity);
      pass.draw(4, strokes.length / STROKE_FLOATS);
    },
    dispose() {
      camera.destroy();
      lines.destroy();
    },
  };
}
