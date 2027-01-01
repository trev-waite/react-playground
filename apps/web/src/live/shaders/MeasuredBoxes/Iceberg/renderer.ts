import type { GpuSession } from "@/gpu";
import { outlineBox, type Box } from "@/live/shaders/MeasuredBoxes/outline";
import { shareOf, type Frame, type Painter } from "@/live/shaders/MeasuredBoxes/startBox";
import { createStrokes, strokePipeline } from "@/live/shaders/MeasuredBoxes/strokes";
import { project } from "@/live/shaders/MeasuredBoxes/view";
import { CHIPS, createDebris, debrisPipeline, DROPS, type Debris } from "./debris";
import { rowsOf, type Body } from "./floating";
import { STRIDE, type Mesh } from "./mesh";
import { grainPipelines, makeGrain } from "./noise";
import { createSea, wavePipelines, type Sea } from "./sea";
import { createWind, windPipeline } from "./wind";
import { glacier, SEA, SLOTS, SQUARES, SUNVIEW } from "./shaders";

const INK = [0.84, 0.91, 0.95] as const;
const MOST_PIXELS = 1_300_000;
const FINEST = 1.5;
const MIRROR_SHARE = 0.4;
const MIRROR_SAMPLES = 4;
const SHAFTS_SHARE = 0.16;
const DEPTH = "depth24plus-stencil8";
const VERTEX: GPUVertexBufferLayout = { arrayStride: STRIDE, attributes: [
  { shaderLocation: 0, format: "snorm16x4", offset: 0 },
  { shaderLocation: 1, format: "snorm8x4", offset: 8 },
  { shaderLocation: 2, format: "unorm8x4", offset: 12 },
] };

export type DrawnIce = Body & { melted: number; mesh: Mesh };
type IceScene = { bodies: readonly (DrawnIce | null)[]; seconds: () => number; connect: (sea: Sea | null, debris: Debris | null) => void };

async function pipelines({ gpu, surface }: GpuSession) {
  const device = gpu.gpu;
  const module = device.createShaderModule({ code: glacier });
  const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const depth: GPUDepthStencilState = { format: DEPTH, depthCompare: "less", depthWriteEnabled: true };
  const flat: GPUDepthStencilState = { format: DEPTH, depthCompare: "always", depthWriteEnabled: false };
  const back: GPUPrimitiveState = { frontFace: "cw", cullMode: "back" };
  const strip: GPUPrimitiveState = { topology: "triangle-strip" };

  function render(vertex: string, fragment: string, primitive?: GPUPrimitiveState, depthStencil?: GPUDepthStencilState, count = 1) {
    const target: GPUColorTargetState = { format: fragment === "lay" ? surface.format : "rgba8unorm" };
    if (fragment === "edge" || fragment === "dropColor") target.blend = { color: blend, alpha: blend };
    return device.createRenderPipelineAsync({
      label: "Iceberg · " + (fragment || vertex), layout: "auto", primitive, depthStencil, multisample: { count },
      vertex: { module, entryPoint: vertex, buffers: vertex === "ice" || vertex === "shade" ? [VERTEX] : [] },
      fragment: fragment ? { module, entryPoint: fragment, targets: [target] } : undefined,
    });
  }

  const [shade, ice, submerged, reflection, cut, shafts, walls, ocean, rim, lay, chip, drop, grain, waves, fall, blow, stroke] = await Promise.all([
    render("shade", "", back, { ...depth, format: "depth24plus" }),
    render("ice", "face", back, depth),
    render("ice", "face", back, depth, MIRROR_SAMPLES),
    render("ice", "face", { cullMode: "back" }, depth, MIRROR_SAMPLES),
    render("ice", "cut", { frontFace: "cw", cullMode: "front" }, { ...depth, stencilBack: { passOp: "replace" } }),
    render("cover", "beams"),
    render("walls", "sides", {}, flat),
    render("ocean", "surface", strip, { ...depth, stencilFront: { compare: "equal" }, stencilBack: { compare: "equal" } }),
    render("rim", "edge", strip, flat),
    render("cover", "lay"),
    render("chip", "chipColor", {}, depth),
    render("drop", "dropColor", strip, { ...depth, depthWriteEnabled: false }),
    grainPipelines(device),
    wavePipelines(device),
    debrisPipeline(device),
    windPipeline(device),
    strokePipeline(device, surface.format),
  ]);
  return { shade, ice, submerged, reflection, cut, shafts, walls, ocean, rim, lay, chip, drop, grain, waves, fall, blow, stroke };
}

export function* buildRenderer(session: GpuSession, box: Box, { bodies, seconds, connect }: IceScene): Generator<undefined, Painter | null, undefined> {
  const device = session.gpu.gpu;
  const { queue } = device;
  let ready: Awaited<ReturnType<typeof pipelines>> | null | undefined;
  void pipelines(session).then(value => { ready = value; }, error => {
    console.error("Iceberg", error);
    ready = null;
  });
  while (ready === undefined) yield;
  if (!ready) return null;
  const programs = ready;
  const lines = createStrokes(device, programs.stroke, INK);
  const wave = createSea(device, programs.waves);
  const linear = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  const debris = createDebris(device, programs.fall, wave, linear);
  connect(wave, debris);
  const wind = createWind(device, programs.blow);

  const repeat = device.createSampler({ minFilter: "linear", magFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
  // The sea is mostly seen at a slant, where plain smaller levels would smear it.
  const slanted = device.createSampler({ minFilter: "linear", magFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", maxAnisotropy: 8 });
  const shadow = device.createSampler({ minFilter: "linear", magFilter: "linear", compare: "less-equal" });
  const noise = makeGrain(device, programs.grain, linear);
  const camera = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const transforms = new Float32Array(SLOTS * 24);
  const poses = device.createBuffer({ size: transforms.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const sunlit = device.createTexture({ size: [SUNVIEW, SUNVIEW], format: "depth24plus", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const sunlight = sunlit.createView();
  const skins = new Map<Mesh, { corners: GPUBuffer; triangles: GPUBuffer }>();

  function update() {
    for (const [mesh, skin] of skins) {
      if (bodies.some(body => body?.mesh === mesh)) continue;
      skin.corners.destroy();
      skin.triangles.destroy();
      skins.delete(mesh);
    }
    bodies.forEach((body, i) => {
      if (!body) return;
      if (!skins.has(body.mesh)) {
        const mesh = body.mesh;
        const corners = device.createBuffer({ size: mesh.corners.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        const triangles = device.createBuffer({ size: mesh.triangles.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
        queue.writeBuffer(corners, 0, mesh.corners);
        queue.writeBuffer(triangles, 0, mesh.triangles.buffer as ArrayBuffer, mesh.triangles.byteOffset, mesh.triangles.byteLength);
        skins.set(mesh, { corners, triangles });
      }
      const [a, b, c] = rowsOf(body.turn);
      transforms.set([a[0], b[0], c[0], 0, a[1], b[1], c[1], 0, a[2], b[2], c[2], 0,
        body.place[0], body.place[1] + SEA, body.place[2], body.melted, ...body.shape.center, 0, ...body.snow], i * 24);
    });
    queue.writeBuffer(poses, 0, transforms);
  }

  function makeRoom(width: number, height: number) {
    const targets: GPUTexture[] = [];
    function view(size: [number, number], depth = false, sampleCount = 1) {
      const t = device.createTexture({
        size, format: depth ? DEPTH : "rgba8unorm", sampleCount,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | (depth || sampleCount > 1 ? 0 : GPUTextureUsage.TEXTURE_BINDING),
      });
      targets.push(t);
      return t.createView();
    }
    const mirrorSize: [number, number] = [Math.round(width * MIRROR_SHARE), Math.round(height * MIRROR_SHARE)];
    const picture = view([width, height]);
    const depth = view([width, height], true);
    const mirrored = view(mirrorSize);
    const sunk = view(mirrorSize);
    const fine = view(mirrorSize, false, MIRROR_SAMPLES);
    const shallow = view(mirrorSize, true, MIRROR_SAMPLES);
    const beams = view([Math.round(width * SHAFTS_SHARE), Math.round(height * SHAFTS_SHARE)]);

    const groups = wave.views.map(water => {
      const resources: GPUBindingResource[] = [{ buffer: camera }, { buffer: poses }, water, linear, noise.createView(), repeat, sunlight, shadow, beams, mirrored, sunk, picture, { buffer: debris.bits }, wind.view, slanted];
      function bind(pipeline: GPURenderPipeline, ...bindings: number[]) {
        const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: bindings.map(binding => ({ binding, resource: resources[binding]! })) });
        return (pass: GPURenderPassEncoder) => {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, group);
        };
      }
      return {
        shade: bind(programs.shade, 1),
        ice: bind(programs.ice, 0, 1, 2, 3, 4, 5, 6, 7, 8),
        submerged: bind(programs.submerged, 0, 1, 2, 3, 4, 5, 6, 7, 8),
        reflection: bind(programs.reflection, 0, 1, 2, 3, 4, 5, 6, 7, 8),
        cut: bind(programs.cut, 0, 1, 2, 3, 4, 5),
        shafts: bind(programs.shafts, 0, 4, 5, 6, 7),
        walls: bind(programs.walls, 0, 2, 3, 8),
        ocean: bind(programs.ocean, 0, 2, 3, 4, 5, 6, 7, 9, 10, 13, 14),
        rim: bind(programs.rim, 0, 2, 3),
        chip: bind(programs.chip, 0, 2, 3, 6, 7, 12),
        drop: bind(programs.drop, 0, 6, 7, 12),
        lay: bind(programs.lay, 0, 3, 11),
      };
    });
    return { width, height, mirrorSize, picture, depth, mirrored, sunk, fine, shallow, beams, groups, dispose: () => targets.forEach(t => t.destroy()) };
  }
  let room: ReturnType<typeof makeRoom> | null = null;

  function fit(width: number, height: number) {
    if (room && room.width >= width && room.height >= height && room.width * room.height < width * height * 2.5) return room;
    room?.dispose();
    room = makeRoom(Math.ceil((width * 1.06) / 64) * 64, Math.ceil((height * 1.06) / 64) * 64);
    return room;
  }

  /** The part of the canvas the box shows in, in its own pixels from the lower left. */
  function crop({ size, view, scale, center }: Frame) {
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => project(view, box.distance, [(i & 1 ? 1 : -1) * box.half, (i & 2 ? 1 : -1) * box.half, (i & 4 ? 1 : -1) * box.half]));
    const dpr = size.pixelWidth / size.width;
    const spread = (values: number[], middle: number, most: number) => {
      const from = Math.max(0, Math.floor((middle + Math.min(...values) * scale) * dpr) - 2);
      return [from, Math.max(1, Math.min(most, Math.ceil((middle + Math.max(...values) * scale) * dpr) + 2) - from)] as const;
    };
    const [x, width] = spread(corners.map(corner => corner.x), center[0], size.pixelWidth);
    const [y, height] = spread(corners.map(corner => corner.y), center[1], size.pixelHeight);
    return { x, y, width, height };
  }

  const sawn = ({ place, shape }: DrawnIce) => [place[0], place[1] + SEA, place[2]].some(axis => Math.abs(axis) + shape.radius > box.half);

  function drawIce(pass: GPURenderPassEncoder, way: number, cuts = false) {
    bodies.forEach((body, slot) => {
      if (!body || (cuts && !sawn(body))) return;
      const skin = skins.get(body.mesh)!;
      pass.setVertexBuffer(0, skin.corners);
      pass.setIndexBuffer(skin.triangles, "uint32");
      pass.drawIndexed(body.mesh.triangles.length, 1, 0, 0, way * SLOTS + slot);
    });
  }

  function draw(frame: Frame) {
    const { size, view, scale, center, detail, labels } = frame;
    const part = crop(frame);
    const dpr = size.pixelWidth / size.width;
    const share = shareOf({ ...size, width: part.width / dpr, height: part.height / dpr, pixelWidth: part.width, pixelHeight: part.height }, MOST_PIXELS, detail, FINEST);
    const width = Math.max(1, Math.round(part.width * share));
    const height = Math.max(1, Math.round(part.height * share));
    const held = fit(width, height);
    const groups = held.groups[wave.current]!;
    const wide = Math.max(1, Math.round(width * MIRROR_SHARE));
    const high = Math.max(1, Math.round(height * MIRROR_SHARE));
    const few = Math.max(1, Math.round(width * SHAFTS_SHARE));
    const low = Math.max(1, Math.round(height * SHAFTS_SHARE));
    // Both water passes round their viewport and backing texture independently of the main picture.
    const waterX = wide / held.mirrorSize[0];
    const waterY = high / held.mirrorSize[1];
    const span = (2 * box.half * scale * dpr) / box.distance;
    const strokes = outlineBox(box, view, scale, labels);
    queue.writeBuffer(camera, 0, new Float32Array([
      ...view.toward, box.distance, ...view.right, seconds(), ...view.up, ((box.distance - box.half) * part.width) / (scale * dpr * width),
      (2 * scale * dpr) / part.width, (2 * scale * dpr) / part.height, (2 * (center[0] * dpr - part.x)) / part.width - 1, (2 * (center[1] * dpr - part.y)) / part.height - 1,
      waterX / width, waterY / height, 1 / held.width, 1 / held.height,
      part.x / size.pixelWidth, part.y / size.pixelHeight, part.width / width / size.pixelWidth, part.height / height / size.pixelHeight,
      size.pixelWidth, size.pixelHeight, width / held.width, height / held.height, few, low,
      (span * waterX) / part.width, (span * waterY) / part.height,
    ]));
    update();

    const encoder = device.createCommandEncoder();
    wind.blow(encoder, seconds());
    function into(target: GPUTextureView, w: number, h: number, depth?: GPUTextureView, fine?: GPUTextureView) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: fine ?? target, resolveTarget: fine && target, loadOp: "clear", storeOp: fine ? "discard" : "store", clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: depth ? {
          view: depth, depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "discard",
          stencilLoadOp: "clear", stencilClearValue: 0, stencilStoreOp: "discard",
        } : undefined,
      });
      pass.setViewport(0, 0, w, h, 0, 1);
      return pass;
    }

    const shade = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: sunlight, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" } });
    groups.shade(shade);
    drawIce(shade, 0);
    shade.end();

    const shafts = into(held.beams, few, low);
    groups.shafts(shafts);
    shafts.draw(3);
    shafts.end();

    const submerged = into(held.sunk, wide, high, held.shallow, held.fine);
    groups.submerged(submerged);
    drawIce(submerged, 2);
    submerged.end();

    const reflected = into(held.mirrored, wide, high, held.shallow, held.fine);
    groups.reflection(reflected);
    drawIce(reflected, 1);
    reflected.end();

    const picture = into(held.picture, width, height, held.depth);
    groups.walls(picture);
    picture.draw(36);
    groups.ice(picture);
    drawIce(picture, 0);
    if (bodies.some(body => body && sawn(body))) {
      // Keep the ocean out of cross sections where the ice passes through the box wall.
      groups.cut(picture);
      picture.setStencilReference(1);
      drawIce(picture, 0, true);
      picture.setStencilReference(0);
    }
    if (debris.any) {
      groups.chip(picture);
      picture.draw(24, CHIPS);
    }
    groups.ocean(picture);
    picture.draw((SQUARES + 1) * 2, SQUARES);
    groups.rim(picture);
    picture.draw((SQUARES + 1) * 2, 4);
    if (debris.any) {
      groups.drop(picture);
      picture.draw(4, DROPS, 0, CHIPS);
    }
    picture.end();

    const display = into(session.surface.context.getCurrentTexture().createView(), size.pixelWidth, size.pixelHeight);
    groups.lay(display);
    display.draw(3);
    lines.draw(display, strokes.before, size, center);
    display.end();
    queue.submit([encoder.finish()]);
  }

  return {
    draw,
    dispose() {
      connect(null, null);
      wave.dispose();
      debris.dispose();
      wind.dispose();
      room?.dispose();
      lines.dispose();
      for (const skin of skins.values()) {
        skin.corners.destroy();
        skin.triangles.destroy();
      }
      for (const resource of [noise, camera, poses, sunlit]) resource.destroy();
    },
  };
}
