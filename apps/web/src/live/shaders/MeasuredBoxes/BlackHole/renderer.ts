import type { GpuSession } from "@/gpu";
import { STROKE_FLOATS } from "@/live/shaders/MeasuredBoxes/outline";
import type { Frame } from "@/live/shaders/MeasuredBoxes/startBox";
import { dot, type Vector } from "@/live/shaders/MeasuredBoxes/view";
import { CAMERA_DISTANCE, COLUMNS, HALF_ROWS, spansWithin } from "./geodesic";
import { BLEND, DISC_EDGE, DOWN, DRIFT, FINISH, FLOW, FULLSCREEN, GRAIN_SPRITES, GROW, LIGHT, LIGHT_HEIGHT, LIGHT_WIDTH, MAP_HEIGHT, MAP_WIDTH, MOST_BODIES, NOISE, NOISE_HEIGHT, NOISE_WIDTH, SHRINK, STROKE, TRACE } from "./shaders";
import { glowOf, GRAINS, type Star } from "./star";

const GLOW_LEVELS = 6;
const GAS_SECONDS = 0.06;
/** Most pixels to trace, as each follows its light round the hole. */
const MOST_PIXELS = 1_200_000;
/** Leave room around the star's widest orbit for the halo. Coordinates are tangents. */
const REACH = 19 / CAMERA_DISTANCE;
const FRESH = 0.14;
const TURNED = 0.03;
const GAP = 0.25;

/** A whole star in the picture: where, how wide, which way it is drawn out, and how bright. */
export type Body = { x: number; y: number; radius: number; along: readonly [number, number]; length: number; strength: number; swept: number };

type HoleFrame = Omit<Frame, "labels"> & {
  seconds: number;
  flare: number;
  stars: readonly Star[];
  bodies: readonly Body[];
  strokes: readonly number[];
};

type Renderer = { draw(frame: HoleFrame): boolean; dispose(): void };

async function pipelines(device: GPUDevice, format: GPUTextureFormat) {
  const module = (code: string) => device.createShaderModule({ code });
  const fullscreen = module(FULLSCREEN);
  const render = (code: string, targets: GPUColorTargetState[], buffers?: GPUVertexBufferLayout[]) => {
    const fragment = module(code);
    return device.createRenderPipelineAsync({
      layout: "auto",
      primitive: { topology: buffers ? "triangle-strip" : "triangle-list" },
      vertex: { module: buffers ? fragment : fullscreen, entryPoint: "vertex", buffers },
      fragment: { module: fragment, entryPoint: "main", targets },
    });
  };
  const compute = (code: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module: module(code), entryPoint: "main" } });
  const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
  const max: GPUBlendComponent = { ...add, operation: "max" };
  const plus = { color: add, alpha: add };
  const hdr = { format: "rgba16float" } as const;
  const red = { format: "r16float" } as const;
  const [noise, flow, light, drift, grains, trace, blend, down, mono, tile, shrink, grow, finish, stroke] = await Promise.all([
    render(NOISE, [{ format: "rgba8unorm" }]),
    compute(FLOW),
    render(LIGHT, [red]),
    compute(DRIFT),
    render(GRAIN_SPRITES, [{ ...red, blend: plus }], []),
    render(TRACE, [hdr, red]),
    render(BLEND, [hdr]),
    render(DOWN, [hdr]),
    render(DOWN, [red]),
    render(DOWN, [{ format: "rgba8unorm" }]),
    render(SHRINK, [hdr]),
    render(GROW, [{ ...hdr, blend: plus }]),
    render(FINISH, [{ format }]),
    render(STROKE, [{ format, blend: { color: max, alpha: max } }], [{
      arrayStride: STROKE_FLOATS * 4, stepMode: "instance", attributes: [
        { shaderLocation: 0, format: "float32x4", offset: 0 },
        { shaderLocation: 1, format: "float32x4", offset: 16 },
      ],
    }]),
  ]);
  return { noise, flow, light, drift, grains, trace, blend, down, mono, tile, shrink, grow, finish, stroke };
}

export function* buildRenderer({ gpu, surface }: GpuSession, paths: Float32Array): Generator<undefined, Renderer | null, undefined> {
  const device = gpu.gpu;
  let ready: Awaited<ReturnType<typeof pipelines>> | null | undefined;
  void pipelines(device, surface.format).then(value => { ready = value; }, error => {
    console.error(error);
    ready = null;
  });
  while (ready === undefined) yield;
  if (!ready) return null;
  const programs = ready;
  const { queue } = device;
  const owned = new Set<GPUBuffer | GPUTexture>();
  function release(item: GPUBuffer | GPUTexture) {
    item.destroy();
    owned.delete(item);
  }
  function buffer(bytes: number, usage: GPUBufferUsageFlags = GPUBufferUsage.UNIFORM) {
    const buffer = device.createBuffer({ size: bytes, usage: usage | GPUBufferUsage.COPY_DST });
    owned.add(buffer);
    return buffer;
  }
  function group(pipeline: GPURenderPipeline | GPUComputePipeline, ...inputs: GPUBindingResource[]) {
    return device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: inputs.map((resource, binding) => ({ resource, binding })) });
  }
  function image(width: number, height: number, format: GPUTextureFormat, levels = 1, extra = 0) {
    const texture = device.createTexture({
      size: [width, height], format, mipLevelCount: levels, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | extra,
    });
    owned.add(texture);
    return texture;
  }
  function table(width: number, format: "r16float" | "rg16float", values: Float32Array) {
    const texture = image(width, HALF_ROWS * 2, format, 1, GPUTextureUsage.COPY_DST);
    const data = new Float16Array(values);
    queue.writeTexture({ texture }, data, { bytesPerRow: data.byteLength / texture.height }, [width, texture.height]);
    return texture.createView();
  }
  const bent = table(COLUMNS, "r16float", paths);
  const spans = table(1, "rg16float", spansWithin(paths, DISC_EDGE));
  const sampler = { magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" } as const;
  const edge = device.createSampler(sampler);
  const ring = device.createSampler({ ...sampler, addressModeU: "repeat" });
  const tile = device.createSampler({ ...sampler, addressModeU: "repeat", addressModeV: "repeat" });
  const camera = buffer(80 + MOST_BODIES * 32);
  const data = new Float32Array(camera.size / 4);
  const clock = buffer(16);
  const exposure = buffer(16);
  const screen = buffer(32);
  let wire = buffer(32_768, GPUBufferUsage.VERTEX);

  function attachment(view: GPUTextureView, loadOp: GPULoadOp = "clear"): GPURenderPassColorAttachment {
    return { view, loadOp, storeOp: "store", clearValue: [0, 0, 0, 1] };
  }
  function cover(encoder: GPUCommandEncoder, pipeline: GPURenderPipeline, target: GPUTextureView, inputs?: GPUBindGroup, add = false) {
    const pass = encoder.beginRenderPass({ colorAttachments: [attachment(target, add ? "load" : "clear")] });
    pass.setPipeline(pipeline);
    if (inputs) pass.setBindGroup(0, inputs);
    pass.draw(3);
    pass.end();
  }
  function atlas(width: number, height: number, format: GPUTextureFormat, pipeline: GPURenderPipeline, extra = 0) {
    const texture = image(width, height, format, 7, extra);
    const levels = Array.from({ length: texture.mipLevelCount }, (_, baseMipLevel) => texture.createView({ baseMipLevel, mipLevelCount: 1 }));
    const inputs = levels.slice(0, -1).map(view => group(pipeline, edge, view));
    return {
      base: levels[0]!,
      view: texture.createView(),
      filter(encoder: GPUCommandEncoder) {
        for (const [i, binding] of inputs.entries()) cover(encoder, pipeline, levels[i + 1]!, binding);
      },
    };
  }

  const noise = atlas(NOISE_WIDTH, NOISE_HEIGHT, "rgba8unorm", programs.tile);
  const light = atlas(LIGHT_WIDTH, LIGHT_HEIGHT, "r16float", programs.mono);
  const debris = atlas(MAP_WIDTH, MAP_HEIGHT, "r16float", programs.mono);
  const gas = () => atlas(MAP_WIDTH, MAP_HEIGHT, "rgba16float", programs.down, GPUTextureUsage.STORAGE_BINDING);
  const a = gas(), b = gas();
  function phase(previous: typeof a, next: typeof a) {
    const flow = group(programs.flow, { buffer: clock }, tile, ring, noise.view, previous.base, next.base);
    const shadow = group(programs.light, ring, next.view);
    return {
      trace: group(programs.trace, { buffer: camera }, edge, ring, bent, spans, next.view, light.view, debris.view),
      update(encoder: GPUCommandEncoder, seconds: number, elapsed: number) {
        queue.writeBuffer(clock, 0, new Float32Array([seconds, elapsed]));
        const pass = encoder.beginComputePass();
        pass.setPipeline(programs.flow);
        pass.setBindGroup(0, flow);
        pass.dispatchWorkgroups(Math.ceil(MAP_WIDTH / 8), Math.ceil(MAP_HEIGHT / 8));
        pass.end();
        next.filter(encoder);
        cover(encoder, programs.light, light.base, shadow);
        light.filter(encoder);
      },
    };
  }
  const first = phase(a, b), second = phase(b, a);
  let current = second;
  let mapped = -Infinity;
  const init = device.createCommandEncoder();
  cover(init, programs.noise, noise.base);
  noise.filter(init);
  queue.submit([init.finish()]);

  function orbit(seed: Float32Array) {
    const grains = buffer(seed.byteLength, GPUBufferUsage.STORAGE);
    queue.writeBuffer(grains, 0, new Float32Array(seed));
    const motion = buffer(32);
    const bind = (program: GPUComputePipeline | GPURenderPipeline) => group(program, { buffer: motion }, { buffer: grains });
    return { grains, motion, drift: bind(programs.drift), stars: bind(programs.grains), since: 0 };
  }
  const orbits = new Map<Star, ReturnType<typeof orbit>>();
  function particles(encoder: GPUCommandEncoder, stars: readonly Star[]) {
    for (const [star, state] of orbits) {
      if (stars.includes(star)) continue;
      for (const resource of [state.motion, state.grains]) release(resource);
      orbits.delete(star);
    }
    for (const star of stars) {
      if (!star.seed) continue;
      if (!orbits.has(star)) orbits.set(star, orbit(star.seed));
    }
    if (orbits.size === 0) return;
    const pass = encoder.beginComputePass();
    pass.setPipeline(programs.drift);
    for (const [star, state] of orbits) {
      const elapsed = star.torn - state.since;
      const steps = Math.max(1, Math.round(elapsed * 120));
      const size = .118 + Math.min(.4, star.torn * .03);
      queue.writeBuffer(state.motion, 0, new Float32Array([state.since, elapsed / steps, steps, (16 * glowOf(star)) / GRAINS, size]));
      pass.setBindGroup(0, state.drift);
      pass.dispatchWorkgroups(Math.ceil(GRAINS / 64));
      state.since = star.torn;
    }
    pass.end();
    const paint = encoder.beginRenderPass({ colorAttachments: [attachment(debris.base)] });
    paint.setPipeline(programs.grains);
    for (const state of orbits.values()) {
      paint.setBindGroup(0, state.stars);
      paint.draw(4, GRAINS * 2);
    }
    paint.end();
    debris.filter(encoder);
  }

  function picture(side: number) {
    const textures: GPUTexture[] = [];
    function target(width: number, format: GPUTextureFormat = "rgba16float") {
      const texture = image(width, width, format);
      textures.push(texture);
      return texture.createView();
    }
    const color = target(side);
    const depth = target(side, "r16float");
    const glow = Array.from({ length: GLOW_LEVELS }, (_, i) => target(side >> (i + 1)));
    const down = glow.slice(0, -1).map(from => group(programs.down, edge, from));
    const up = glow.slice(1).map(from => group(programs.grow, edge, from));
    const left = target(side), right = target(side);
    function history(last: GPUTextureView, next: GPUTextureView) {
      return {
        next,
        blend: group(programs.blend, { buffer: exposure }, color, last),
        shrink: group(programs.shrink, edge, next),
        finish: group(programs.finish, edge, next, glow[0]!, { buffer: screen }),
        stroke: group(programs.stroke, edge, next, depth, { buffer: screen }),
      };
    }
    const even = history(left, right), odd = history(right, left);
    let into = even;
    return {
      side,
      dispose() { for (const item of textures) release(item); },
      draw(encoder: GPUCommandEncoder, strokes: readonly number[]) {
        const pass = encoder.beginRenderPass({ colorAttachments: [attachment(color), attachment(depth)] });
        pass.setPipeline(programs.trace);
        pass.setBindGroup(0, current.trace);
        pass.draw(3);
        pass.end();
        cover(encoder, programs.blend, into.next, into.blend);
        cover(encoder, programs.shrink, glow[0]!, into.shrink);
        for (const [i, binding] of down.entries()) cover(encoder, programs.down, glow[i + 1]!, binding);
        for (let i = up.length - 1; i >= 0; i--) cover(encoder, programs.grow, glow[i]!, up[i]!, true);

        const frame = encoder.beginRenderPass({ colorAttachments: [attachment(surface.context.getCurrentTexture().createView())] });
        frame.setPipeline(programs.finish);
        frame.setBindGroup(0, into.finish);
        frame.draw(3);
        const bytes = strokes.length * 4;
        if (bytes > wire.size) {
          release(wire);
          wire = buffer(bytes * 2, GPUBufferUsage.VERTEX);
        }
        queue.writeBuffer(wire, 0, new Float32Array(strokes));
        frame.setPipeline(programs.stroke);
        frame.setBindGroup(0, into.stroke);
        frame.setVertexBuffer(0, wire);
        frame.draw(4, strokes.length / STROKE_FLOATS);
        frame.end();
        into = into === even ? odd : even;
      },
    };
  }

  let fitted: ReturnType<typeof picture> | null = null;
  let frames = 0, samples = 0;
  let last: { seconds: number; toward: Vector } | null = null;

  return {
    draw({ size, view, scale, center, detail, seconds, flare, stars, strokes, bodies }) {
      // The moving box changes the projection each frame. Quantize the crop so these turns do not reallocate the targets.
      const dpr = size.pixelWidth / size.width;
      const diameter = 2 * REACH * scale * dpr;
      const side = Math.max(128, Math.ceil((Math.min(diameter, Math.sqrt(MOST_PIXELS)) * detail) / 64) * 64);
      const changed = !fitted || side !== fitted.side;
      if (!fitted || side !== fitted.side) {
        fitted?.dispose();
        fitted = picture(side);
      }
      const elapsed = last ? seconds - last.seconds : 0;
      const turned = last ? Math.acos(Math.min(1, dot(last.toward, view.toward))) : 0;
      const restart = changed || elapsed > GAP || elapsed < 0 || turned > TURNED;
      samples = restart || elapsed !== 0 || turned > .000001 ? 1 : samples + 1;
      last = { seconds, toward: view.toward };
      const encoder = device.createCommandEncoder();
      const every = GAS_SECONDS / detail ** 3;
      if (seconds - mapped >= every) {
        current = current === first ? second : first;
        // After a longer gap than usual the gas starts afresh.
        current.update(encoder, seconds, seconds - mapped > every + GAP ? 0 : seconds - mapped);
        mapped = seconds;
      }
      if (elapsed !== 0 || changed) particles(encoder, stars);
      frames++;
      const count = Math.min(MOST_BODIES, bodies.length);
      data.set([...view.toward, side / (2 * REACH), ...view.right, side / 2, ...view.up, flare, count, orbits.size, seconds - mapped,
        (frames * .618034) % 1, (frames * .754878) % 1 - .5, (frames * .56984) % 1 - .5]);
      for (let i = 0; i < count; i++) {
        const body = bodies[i]!;
        data.set([body.x, body.y, 1 / body.radius ** 2, body.strength], 20 + i * 4);
        data.set([body.along[0], body.along[1], 1 - 1 / body.length ** 2, body.swept], 20 + (MOST_BODIES + i) * 4);
      }
      queue.writeBuffer(camera, 0, data);
      queue.writeBuffer(screen, 0, new Float32Array([size.pixelWidth, size.pixelHeight, center[0] * dpr, center[1] * dpr, dpr, diameter]));
      const still = elapsed === 0 && turned < .000001;
      const fresh = restart ? 1 : still ? 1 / samples : Math.min(1, FRESH + turned / TURNED);
      queue.writeBuffer(exposure, 0, new Float32Array([fresh, Number(still)]));
      fitted.draw(encoder, strokes);
      queue.submit([encoder.finish()]);
      return samples < 12;
    },
    dispose() { for (const item of owned) release(item); },
  };
}
