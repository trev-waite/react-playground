import type { GpuSession } from "@/gpu";
import { outlineBox, type Box } from "@/live/shaders/MeasuredBoxes/outline";
import { shareOf, type Frame, type Painter } from "@/live/shaders/MeasuredBoxes/startBox";
import { createStrokes, strokePipeline } from "@/live/shaders/MeasuredBoxes/strokes";
import { dot, project, type Vector } from "@/live/shaders/MeasuredBoxes/view";
import { SPIKES, type Blob } from "./blob";
import { BEADS, GRID, liquid, SKIN } from "./shaders";

const SHADE = 128;
/** Samples to a pixel along the edges of the spikes. */
const SAMPLES = 4;
const INK = [0.36, 0.38, 0.42] as const;
/** How many triangles lie along each edge of the twenty sides a ball's mesh starts from. */
const FINE = 54;
const COARSE = 9;
/** Most pixels for the big drop and its spikes, how wide that is in the box, and how many at most to each CSS pixel. */
const MOST_PIXELS = 900_000;
const ROOM = 3;
const FINEST = 2.8;
/** The longest step the pressure in the liquid can take, and the most of them for one picture. */
const LONGEST_STEP = 1.25;
const MOST_STEPS = 60;

/** A ball of nearly even triangles: a twenty-sided solid with each side divided and pushed out round. */
function ball(across: number): [Float32Array<ArrayBuffer>, Uint32Array<ArrayBuffer>] {
  const long = (1 + Math.sqrt(5)) / 2;
  const points = [-1, 1].flatMap(a => [-long, long].flatMap(b => [[0, a, b], [a, b, 0], [b, 0, a]] as Vector[]));
  const near = (a: Vector, b: Vector) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 2.1;
  const places: number[] = [];
  const corners: number[] = [];
  points.forEach((a, i) =>
    points.slice(i + 1).forEach((b, j) => {
      if (!near(a, b)) return;
      for (const c of points.slice(i + j + 2)) {
        if (!near(a, c) || !near(b, c)) continue;
        const first = places.length / 3;
        const at = (row: number, column: number) => first + (row * (row + 1)) / 2 + column;
        for (let row = 0; row <= across; row++) {
          for (let column = 0; column <= row; column++) {
            const way = ([0, 1, 2] as const).map(axis => a[axis] * (across - row) + b[axis] * (row - column) + c[axis] * column);
            const size = Math.hypot(...way);
            places.push(...way.map(part => part / size));
            if (row < across) corners.push(at(row, column), at(row + 1, column), at(row + 1, column + 1));
            if (row < across && column < row) corners.push(at(row, column), at(row + 1, column + 1), at(row, column + 1));
          }
        }
      }
    }),
  );
  return [Float32Array.from(places), Uint32Array.from(corners)];
}

async function compile(device: GPUDevice, format: GPUTextureFormat) {
  const module = device.createShaderModule({ label: "Ferrofluid", code: liquid });
  const compute = (entryPoint: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } });
  const vertices: GPUVertexBufferLayout = { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] };
  const depthStencil: GPUDepthStencilState = { format: "depth24plus", depthCompare: "less", depthWriteEnabled: true };
  const mesh = (entryPoint: string) => device.createRenderPipelineAsync({
    layout: "auto", vertex: { module, entryPoint, buffers: [vertices] }, depthStencil, multisample: { count: SAMPLES },
    fragment: { module, entryPoint: "light", targets: [{ format: "rgba8unorm" }] },
  });
  const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const tile = (vertex: string, fragment: string) => device.createRenderPipelineAsync({
    layout: "auto", primitive: { topology: "triangle-strip" }, vertex: { module, entryPoint: vertex },
    fragment: { module, entryPoint: fragment, targets: [{ format, blend: { color: blend, alpha: blend } }] },
  });
  return Promise.all([
    compute("propagate"), compute("deform"), compute("horizontal"), compute("vertical"),
    mesh("body"), mesh("bead"), tile("floorTile", "floorShade"), tile("lay", "pictureColor"),
    device.createRenderPipelineAsync({
      layout: "auto", vertex: { module, entryPoint: "shade", buffers: [vertices] },
      fragment: { module, entryPoint: "mask", targets: [{ format: "r8unorm" }] },
    }),
    strokePipeline(device, format),
  ]);
}

export function* buildRenderer(session: GpuSession, box: Box, blob: Blob): Generator<undefined, Painter | null, undefined> {
  const device = session.gpu.gpu;
  const { queue } = device;
  let ready: Awaited<ReturnType<typeof compile>> | null | undefined;
  void compile(device, session.surface.format).then(result => { ready = result; }, error => {
    console.error(error);
    ready = null;
  });
  const detailed = ball(FINE);
  const simple = ball(COARSE);
  while (ready === undefined) yield;
  if (!ready) return null;
  const [propagate, deform, horizontal, vertical, body, bead, floor, lay, shade, stroke] = ready;
  const lines = createStrokes(device, stroke, INK);
  const owned: (GPUTexture | GPUBuffer)[] = [];
  const { RENDER_ATTACHMENT, TEXTURE_BINDING, STORAGE_BINDING } = GPUTextureUsage;
  function map(format: GPUTextureFormat, side: number, usage: number, depth = 1) {
    const texture = device.createTexture({
      format, size: [side, side, depth], dimension: depth === 1 ? "2d" : "3d", usage: TEXTURE_BINDING | usage,
    });
    owned.push(texture);
    return texture.createView();
  }
  const data = new Float32Array((13 + BEADS + SPIKES) * 4);
  const beads = data.subarray(52, 52 + BEADS * 4);
  const spikes = data.subarray(52 + BEADS * 4);
  const params = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  owned.push(params);
  const camera = { buffer: params };
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const skin = map("rgba16float", SKIN, STORAGE_BINDING);
  const mask = map("r8unorm", SHADE, RENDER_ATTACHMENT);
  const across = map("rgba8unorm", SHADE, STORAGE_BINDING);
  const shadow = map("rgba8unorm", SHADE, STORAGE_BINDING);
  const volumes = [map("rgba16float", GRID, STORAGE_BINDING, GRID), map("rgba16float", GRID, STORAGE_BINDING, GRID)] as const;

  function bind(pipeline: GPUComputePipeline | GPURenderPipeline, resources: Record<number, GPUBindingResource>) {
    return device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: Object.entries(resources).map(([binding, resource]) => ({ binding: Number(binding), resource })),
    });
  }
  const common = { 0: camera, 1: linear, 2: skin };
  function phase(from: GPUTextureView, to: GPUTextureView) {
    return { step: bind(propagate, { ...common, 3: from, 4: to }), shape: bind(deform, { 0: camera, 1: linear, 3: to, 5: skin }) };
  }
  const first = phase(volumes[0], volumes[1]);
  const second = phase(volumes[1], volumes[0]);
  let current = first;
  const fluid = bind(body, common);
  const loose = bind(bead, common);
  const thrown = bind(shade, common);
  const softenX = bind(horizontal, { 6: mask, 8: across });
  const softenY = bind(vertical, { 6: across, 8: shadow });
  const floorLight = bind(floor, { 0: camera, 1: linear, 6: shadow });

  function upload(source: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number) {
    const buffer = device.createBuffer({ size: source.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    queue.writeBuffer(buffer, 0, source);
    owned.push(buffer);
    return buffer;
  }
  function mesh([places, corners]: ReturnType<typeof ball>) {
    const vertices = upload(places, GPUBufferUsage.VERTEX);
    const indices = upload(corners, GPUBufferUsage.INDEX);
    return (pass: GPURenderPassEncoder, count = 1, first = 0) => {
      pass.setVertexBuffer(0, vertices);
      pass.setIndexBuffer(indices, "uint32");
      pass.drawIndexed(corners.length, count, 0, 0, first);
    };
  }
  const fine = mesh(detailed);
  const coarse = mesh(simple);

  function target(w: number, h: number) {
    const width = Math.ceil(w * 1.15 / 128) * 128;
    const height = Math.ceil(h * 1.15 / 128) * 128;
    const size: GPUExtent3D = [width, height];
    const color = device.createTexture({ size, format: "rgba8unorm", usage: RENDER_ATTACHMENT | TEXTURE_BINDING });
    const fine = device.createTexture({ size, format: "rgba8unorm", sampleCount: SAMPLES, usage: RENDER_ATTACHMENT });
    const depth = device.createTexture({ size, format: "depth24plus", sampleCount: SAMPLES, usage: RENDER_ATTACHMENT });
    const view = color.createView();
    return {
      width, height, view, fine: fine.createView(), depth: depth.createView(),
      lay: bind(lay, { 0: camera, 1: linear, 7: view }),
      dispose() { color.destroy(); fine.destroy(); depth.destroy(); },
    };
  }
  let picture: ReturnType<typeof target> | undefined;
  /** The part of the canvas that any of it shows in, in its own pixels from the lower left. */
  function crop({ size, view, scale, center }: Frame, tallest: number) {
    let [left, bottom, wide, high] = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (place: Vector, radius: number) => {
      if (radius <= 0) return;
      const seen = project(view, box.distance, place);
      const across = ((radius * 1.04) / (box.distance - dot(place, view.toward) - radius)) * scale;
      const [x, y] = [center[0] + seen.x * scale, center[1] + seen.y * scale];
      [left, bottom, wide, high] = [Math.min(left, x - across), Math.min(bottom, y - across), Math.max(wide, x + across), Math.max(high, y + across)];
    };
    add(blob.place, tallest);
    for (let i = 0; i <= blob.drops.length; i++) add([beads[i * 4]!, beads[i * 4 + 1]!, beads[i * 4 + 2]!], beads[i * 4 + 3]!);
    const dpr = size.pixelWidth / size.width;
    const [x0, y0] = [Math.max(0, Math.floor(left * dpr) - 1), Math.max(0, Math.floor(bottom * dpr) - 1)];
    return { x: x0, y: y0, width: Math.max(1, Math.min(size.pixelWidth, Math.ceil(wide * dpr) + 1) - x0), height: Math.max(1, Math.min(size.pixelHeight, Math.ceil(high * dpr) + 1) - y0) };
  }

  function shape() {
    let tallest = 0;
    for (let i = 0; i < SPIKES; i++) {
      const { way } = blob.spikes[i]!;
      const height = blob.heightAt(i);
      spikes.set(way, i * 4);
      spikes[i * 4 + 3] = height;
      if (height > 0.02) tallest = Math.max(tallest, blob.surfaceAt(way));
    }
    beads.set(blob.magnet.place);
    beads[3] = blob.girth;
    blob.drops.forEach((drop, i) => {
      beads.set(drop.place, (i + 1) * 4);
      beads[(i + 1) * 4 + 3] = drop.radius;
    });
    data.set(blob.place, 24);
    data[27] = blob.body;
    data.set(blob.reach.way, 28);
    data[31] = blob.reach.height;
    data.set(blob.egg, 32);
    data.set(blob.pear, 38);
    data[50] = tallest;
    const swell = Math.hypot(...blob.egg, ...blob.pear);
    return Math.max(tallest, blob.body + blob.reach.height + swell) + 0.085;
  }
  function cameraAt(offset: number, { size, scale, center }: Frame, x: number, y: number, width: number, height: number) {
    const dpr = size.pixelWidth / size.width;
    data.set([2 * scale * dpr / width, 2 * scale * dpr / height, 2 * (center[0] * dpr - x) / width - 1, 2 * (center[1] * dpr - y) / height - 1], offset);
  }

  const clear = (view: GPUTextureView): GPURenderPassColorAttachment => ({ view, clearValue: [0, 0, 0, 0], loadOp: "clear", storeOp: "store" });
  let tallest = 0;
  let shaped = -1;
  let time = 0;
  function draw(frame: Frame) {
    const { size, view, scale, center, labels, detail } = frame;
    const changed = shaped !== blob.revision;
    if (changed) tallest = shape();
    const count = blob.drops.length + 1;
    const part = crop(frame, tallest);
    const room = (ROOM / box.distance) * scale;
    const dpr = size.pixelWidth / size.width;
    const footprint = { ...size, width: room, height: room, pixelWidth: room * dpr, pixelHeight: room * dpr };
    const share = shareOf(footprint, MOST_PIXELS, detail, Math.max(FINEST, dpr));
    const width = Math.max(1, Math.round(part.width * share));
    const height = Math.max(1, Math.round(part.height * share));
    if (!picture || picture.width < width || picture.height < height || picture.width * picture.height > width * height * 9) {
      picture?.dispose();
      picture = target(width, height);
    }
    data.set([...view.toward, box.distance, ...view.right, tallest, ...view.up, count]);
    cameraAt(12, frame, part.x, part.y, part.width, part.height);
    cameraAt(16, frame, 0, 0, size.pixelWidth, size.pixelHeight);
    data[20] = width / picture.width;
    data[21] = height / picture.height;
    // Late frames, and the run to a still picture, take several steps, as a longer one would not hold together.
    const owed = (blob.time - time) * 120;
    const steps = changed ? Math.min(MOST_STEPS, Math.max(1, Math.ceil(owed / LONGEST_STEP))) : 0;
    data[48] = Math.min(LONGEST_STEP, owed / Math.max(1, steps));
    data[49] = blob.girth > 0 ? 1 : 0;
    queue.writeBuffer(params, 0, data);

    const encoder = device.createCommandEncoder();
    if (changed) {
      const step = encoder.beginComputePass();
      step.setPipeline(propagate);
      let shape = current.shape;
      for (let i = 0; i < steps; i++) {
        step.setBindGroup(0, current.step);
        step.dispatchWorkgroups(GRID / 4, GRID / 4, GRID / 4);
        shape = current.shape;
        current = current === first ? second : first;
      }
      step.setPipeline(deform);
      step.setBindGroup(0, shape);
      step.dispatchWorkgroups(SKIN / 8, SKIN / 8);
      step.end();
      time = blob.time;
      shaped = blob.revision;
    }
    const silhouette = encoder.beginRenderPass({ colorAttachments: [clear(mask)] });
    silhouette.setPipeline(shade);
    silhouette.setBindGroup(0, thrown);
    fine(silhouette);
    coarse(silhouette, count, 1);
    silhouette.end();
    const blur = encoder.beginComputePass();
    blur.setPipeline(horizontal);
    blur.setBindGroup(0, softenX);
    blur.dispatchWorkgroups(SHADE / 8, SHADE / 8);
    blur.setPipeline(vertical);
    blur.setBindGroup(0, softenY);
    blur.dispatchWorkgroups(SHADE / 8, SHADE / 8);
    blur.end();

    const studio = encoder.beginRenderPass({
      colorAttachments: [{ ...clear(picture.fine), resolveTarget: picture.view, storeOp: "discard" }],
      depthStencilAttachment: { view: picture.depth, depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "discard" },
    });
    studio.setViewport(0, 0, width, height, 0, 1);
    studio.setPipeline(body);
    studio.setBindGroup(0, fluid);
    fine(studio);
    studio.setPipeline(bead);
    studio.setBindGroup(0, loose);
    coarse(studio, count);
    studio.end();

    const strokes = outlineBox(box, view, scale, labels);
    const pass = encoder.beginRenderPass({ colorAttachments: [clear(session.surface.context.getCurrentTexture().createView())] });
    lines.draw(pass, strokes.behind, size, center);
    pass.setPipeline(floor);
    pass.setBindGroup(0, floorLight);
    pass.draw(4);
    pass.setViewport(part.x, size.pixelHeight - part.y - part.height, part.width, part.height, 0, 1);
    pass.setPipeline(lay);
    pass.setBindGroup(0, picture.lay);
    pass.draw(4);
    pass.setViewport(0, 0, size.pixelWidth, size.pixelHeight, 0, 1);
    lines.draw(pass, strokes.before, size, center, 1);
    pass.end();
    queue.submit([encoder.finish()]);
  }
  return {
    draw,
    dispose() {
      picture?.dispose();
      lines.dispose();
      for (const resource of owned) resource.destroy();
    },
  };
}
