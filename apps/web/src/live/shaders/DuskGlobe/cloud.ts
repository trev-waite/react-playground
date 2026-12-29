import { SKY_SHADES, skyRamp } from "./sky";
import { TABLE } from "./glass";
import { ballIn, type Vector, type View } from "./view";
import type { Kernel } from "./device";
import { CORNERS } from "./cloudGlass";
import { kernels } from "./kernels";
import { CAST, CASTS, CAUSTIC_CELLS, CAUSTIC_SAMPLES, netCorners, SEEN_CELLS, THROWN_CELLS } from "./light";
import { MOTE_GROUPS, MOTES, scatter } from "./motes";
import { COLOR_CELLS, FLOW_CELLS } from "./space";
import { RING_CELLS, SWELL_CELLS, SWELL_LEVELS } from "./water";

const PRESS_ROUNDS = 6;
/** How many of the picture's pixels, each way, share one look through the air. */
const COARSE = 2.8;
const DRAG = 0.55;
/** How fast colors that mixed come apart again, a second, just after a stir and once it has long been left alone. */
const HEAL = 0.24;
const HEAL_LATE = 1;
const HEAL_AFTER = 3.5;
const GLOW_FADES = 0.8;
/** Left alone this long, the sky is back where it was, to less than a shade, and the water flat. */
const CALM_SECONDS = 11;
const RINGS_SECONDS = 5;
/** Rings run at one speed however fast the screen draws. */
const RING_STEP = 1 / 60;
const MIRRORED_CELLS = 96;
const SUNKEN_CELLS = 256;
const FRAME_FLOATS = 44;
const COLOR_GROUPS = COLOR_CELLS.map(cells => Math.ceil(cells / 4)) as [number, number, number];

/** What a hand does to the liquid: the ray through it, how deep along that it holds on, and how fast it moves. */
type Stir = { from: Vector; way: Vector; depth: number; speed: Vector; grip: number };
export type Drop = { at: readonly [number, number]; size: number; depth: number };
type Touch = { stir: Stir | null; puff: Vector | null; drop: Drop | null };

const REACH = 0.23;
const PUFF = { size: 0.2, speed: 1.5 };

/** The ball and all in it: a sky that flows and heals, the motes it carries, water that rings and rolls, and the light through them. */
export async function pourCloud(device: GPUDevice, format: GPUTextureFormat) {
  const run = await kernels(device, format);
  const owned: (GPUTexture | GPUBuffer)[] = [];
  const own = <T extends GPUTexture | GPUBuffer>(made: T): T => {
    owned.push(made);
    return made;
  };
  const { TEXTURE_BINDING, STORAGE_BINDING, RENDER_ATTACHMENT, COPY_DST } = GPUTextureUsage;
  const texture = (size: GPUExtent3DStrict, usage = STORAGE_BINDING, format: GPUTextureFormat = "rgba16float", mipLevelCount = 1) =>
    device.createTexture({ size, format, usage: TEXTURE_BINDING | usage, dimension: Array.isArray(size) && size.length > 2 ? "3d" : "2d", mipLevelCount });
  const buffer = (size: number, usage = GPUBufferUsage.STORAGE) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });

  const cellCount = FLOW_CELLS[0] * FLOW_CELLS[1] * FLOW_CELLS[2];
  const frame = own(buffer(FRAME_FLOATS * 4, GPUBufferUsage.UNIFORM));
  const [flow, pushed] = [own(texture([...FLOW_CELLS])), own(texture([...FLOW_CELLS]))];
  const [piled, open, pressure, crowd] = [own(buffer(cellCount * 4)), own(buffer(cellCount * 4)), own(buffer(cellCount * 4)), own(buffer(cellCount * 4))];
  const colors = [own(texture([...COLOR_CELLS])), own(texture([...COLOR_CELLS]))] as const;
  const rings = [own(texture([RING_CELLS, RING_CELLS])), own(texture([RING_CELLS, RING_CELLS]))] as const;
  const swell = own(texture([SWELL_CELLS, SWELL_CELLS], STORAGE_BINDING, "rgba16float", SWELL_LEVELS));
  const thrown = own(texture([THROWN_CELLS, THROWN_CELLS]));
  const caustic = own(texture([CAUSTIC_CELLS, CAUSTIC_CELLS], RENDER_ATTACHMENT, "r16float"));
  const casts = own(texture({ width: CAUSTIC_CELLS, height: CAUSTIC_CELLS, depthOrArrayLayers: CASTS }, RENDER_ATTACHMENT, "r16float"));
  const parts = own(device.createTexture({ size: [CAUSTIC_CELLS, CAUSTIC_CELLS], format: "r16float", usage: RENDER_ATTACHMENT, sampleCount: CAUSTIC_SAMPLES }));
  const mirroredShade = own(texture([MIRRORED_CELLS, MIRRORED_CELLS]));
  const sunkenShade = own(texture([SUNKEN_CELLS, SUNKEN_CELLS]));
  const corners = netCorners();
  const net = own(buffer(corners.byteLength, GPUBufferUsage.INDEX));
  device.queue.writeBuffer(net, 0, corners);
  const motes = own(buffer(MOTES * 16));
  device.queue.writeBuffer(motes, 0, scatter());
  const sky = own(texture([SKY_SHADES, 1], COPY_DST));
  device.queue.writeTexture({ texture: sky }, halves(skyRamp()), { bytesPerRow: SKY_SHADES * 8 }, [SKY_SHADES, 1]);
  const smooth_ = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const tiled = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });

  /** What is as large as the ball on the picture. */
  let seen: { side: number; front: GPUTexture; mirror: GPUTexture; specks: GPUTexture } | null = null;
  function sized(side: number) {
    if (seen?.side === side) return seen;
    for (const old of seen ? [seen.front, seen.mirror, seen.specks] : []) old.destroy();
    for (const kernel of [run.march, run.ball]) kernel.forget();
    const half = Math.ceil(side / COARSE);
    seen = { side, front: texture([half, half]), mirror: texture([half, half]), specks: texture([side, side], RENDER_ATTACHMENT, "rgba8unorm") };
    return seen;
  }

  /** Which of each pair holds what is so now. */
  let color = 0;
  let ring = 0;
  let skyAlone = Infinity;
  let waterAlone = Infinity;
  let ringsOwed = 0;
  let primed = false;
  /** The flow and the light through the water take turns, a frame each, so no frame does the work of both. */
  let turn = 0;
  let flowOwed = 0;
  /** The next cast to make again. */
  let next = 0;
  const values = new Float32Array(FRAME_FLOATS);

  type Pass = GPUComputePassEncoder | GPURenderPassEncoder;
  const bind = <Names extends string>(pass: Pass, kernel: Kernel<Names>, key: string | number, resources: () => Record<Names, GPUTexture | GPUTextureView | GPUBuffer | GPUSampler>) => {
    if (pass instanceof GPUComputePassEncoder) pass.setPipeline(kernel.pipeline as GPUComputePipeline);
    else pass.setPipeline(kernel.pipeline as GPURenderPipeline);
    pass.setBindGroup(0, kernel.bound(key, resources));
  };

  function roll(pass: GPUComputePassEncoder) {
    for (let level = 0; level < SWELL_LEVELS; level++) {
      bind(pass, run.swell, level, () => ({ frame, level: swell.createView({ baseMipLevel: level, mipLevelCount: 1 }) }));
      pass.dispatchWorkgroups(Math.ceil((SWELL_CELLS >> level) / 8), Math.ceil((SWELL_CELLS >> level) / 8));
    }
  }

  function flowOn(pass: GPUComputePassEncoder) {
    const [x, y, z] = FLOW_CELLS.map(cells => cells / 4) as [number, number, number];
    bind(pass, run.push, color, () => ({ frame, flow, colors: colors[color]!, smooth_, crowd, pushed }));
    pass.dispatchWorkgroups(x, y, z);
    bind(pass, run.pile, 0, () => ({ pushed, piled, open }));
    pass.dispatchWorkgroups(x, y, z);
    for (let round = 0; round < PRESS_ROUNDS; round++) {
      for (const half of [run.press, run.pressOdd]) {
        bind(pass, half, 0, () => ({ piled, open, pressure }));
        pass.dispatchWorkgroups(x / 2, y, z);
      }
    }
    bind(pass, run.even, 0, () => ({ pushed, pressure, flow }));
    pass.dispatchWorkgroups(x, y, z);
  }

  function colorsOn(pass: GPUComputePassEncoder) {
    bind(pass, run.colors, color, () => ({ frame, flow, colors: colors[color]!, smooth_, carried: colors[1 - color]! }));
    pass.dispatchWorkgroups(...COLOR_GROUPS);
    color = 1 - color;
  }

  return {
    /** Whether any of the sky is away from where it belongs, or the water rings. */
    get calm() {
      return skyAlone === Infinity && waterAlone === Infinity;
    },

    /** Moves everything on by some seconds and draws it on a canvas's next picture. */
    draw(target: GPUTexture, view: View, focus: number, time: number, seconds: number, { stir, puff, drop }: Touch) {
      const { width, height } = target;
      const ball = ballIn(width, height, view);
      const side = Math.ceil(2 * ball.radius);
      const { front, mirror, specks } = sized(side);
      const fresh = skyAlone === Infinity && Boolean(stir || puff);
      skyAlone = stir || puff ? 0 : skyAlone + seconds;
      if (skyAlone > CALM_SECONDS) skyAlone = Infinity;
      waterAlone = drop ? 0 : waterAlone + seconds;
      if (waterAlone > RINGS_SECONDS) waterAlone = Infinity;
      const stirred = skyAlone < Infinity;
      turn = 1 - turn;
      const lights = turn === 1 || !primed;
      flowOwed = stirred ? flowOwed + seconds : 0;
      const flows = stirred && (turn === 0 || fresh || puff !== null);
      const heal = HEAL + (HEAL_LATE - HEAL) * Math.min(1, skyAlone / HEAL_AFTER) ** 2;
      // A sky long calm starts from nothing, whatever its last stir left behind.
      const healed = fresh ? 0 : stirred ? Math.exp(-heal * seconds) : 0;
      values.set([
        ...view.right, time,
        ...view.up, seconds,
        ...view.forward, Number(stirred),
        ball.x, ball.y, ball.radius, focus,
        width, height, side, flowOwed,
        ...(stir?.from ?? [0, 0, 0]), REACH,
        ...(stir?.way ?? [0, 0, 1]), stir?.depth ?? 0,
        ...(stir?.speed ?? [0, 0, 0]), stir?.grip ?? 0,
        ...(puff ?? [0, 0, 0]), PUFF.size,
        puff ? PUFF.speed : 0, fresh ? 0 : Math.exp(-DRAG * flowOwed), healed, fresh ? 0 : Math.exp(-GLOW_FADES * seconds),
        ...(drop?.at ?? [0, 0]), drop?.size ?? 1, drop?.depth ?? 0,
      ]);
      device.queue.writeBuffer(frame, 0, values);
      if (flows) flowOwed = 0;

      const encoder = device.createCommandEncoder();
      // The first light is cast through this very water, and there is none until it has rolled once.
      const rolled = primed;
      if (!rolled) {
        const first = encoder.beginComputePass();
        roll(first);
        first.end();
      }
      if (lights) {
        // The light through the water is a frame behind it, as turning between drawing and working things out costs more than either.
        for (let left = primed ? 1 : CASTS; left > 0; left--) {
          const cast = encoder.beginRenderPass({
            colorAttachments: [{ view: parts.createView(), resolveTarget: casts.createView({ dimension: "2d", baseArrayLayer: next, arrayLayerCount: 1 }), loadOp: "clear", storeOp: "discard" }],
          });
          bind(cast, run.caustic, ring, () => ({ smooth_, swell, tiled, rings: rings[ring]! }));
          cast.setScissorRect(...SEEN_CELLS);
          cast.setIndexBuffer(net, "uint16");
          cast.drawIndexed(corners.length, CAST * 2, 0, 0, next * CAST * 2);
          cast.end();
          next = (next + 1) % CASTS;
        }
        primed = true;
        const gather = encoder.beginRenderPass({ colorAttachments: [{ view: caustic.createView(), loadOp: "clear", storeOp: "store" }] });
        bind(gather, run.gather, 0, () => ({ casts }));
        gather.setScissorRect(...SEEN_CELLS);
        gather.draw(3);
        gather.end();
      }

      const pass = encoder.beginComputePass();
      if (rolled) roll(pass);
      if (waterAlone < Infinity) {
        ringsOwed = Math.min(ringsOwed + seconds, 4 * RING_STEP);
        // A drop falls in every step of its frame, so that frame takes one.
        for (let steps = drop ? 1 : Math.floor(ringsOwed / RING_STEP); steps > 0; steps--) {
          ringsOwed = Math.max(0, ringsOwed - RING_STEP);
          bind(pass, run.ring, ring, () => ({ rings: rings[ring]!, rung: rings[1 - ring]!, frame }));
          pass.dispatchWorkgroups(RING_CELLS / 8, RING_CELLS / 8);
          ring = 1 - ring;
        }
      }
      if (flows) flowOn(pass);
      if (stirred) {
        colorsOn(pass);
        bind(pass, run.uncrowd, 0, () => ({ crowd }));
        pass.dispatchWorkgroups(cellCount / 256);
      }
      const waves = { swell, tiled, rings: rings[ring]! };
      bind(pass, run.drift, 0, () => ({ frame, flow, smooth_, motes, crowd }));
      pass.dispatchWorkgroups(MOTE_GROUPS);
      bind(pass, run.march, 2 * color + ring, () => ({ frame, colors: colors[color]!, sky, smooth_, ...waves, front, mirror }));
      pass.dispatchWorkgroups(Math.ceil(front.width / 8), Math.ceil(front.width / 8));
      if (lights) {
        bind(pass, run.thrown, color, () => ({ frame, colors: colors[color]!, sky, smooth_, thrown }));
        pass.dispatchWorkgroups(THROWN_CELLS / 8, THROWN_CELLS / 8);
        for (const [kernel, shade] of [[run.mirrored, mirroredShade], [run.sunken, sunkenShade]] as const) {
          bind(pass, kernel, 0, () => ({ smooth_, thrown, caustic, shade_: shade }));
          pass.dispatchWorkgroups(shade.width / 8, shade.width / 8);
        }
      }
      pass.end();

      const dust = encoder.beginRenderPass({ colorAttachments: [{ view: specks.createView(), loadOp: "clear", storeOp: "store" }] });
      bind(dust, run.specks, ring, () => ({ frame, sky, rings: rings[ring]!, smooth_, motes }));
      dust.draw(MOTES);
      // Half of them show in the water, which blurs them past counting.
      dust.draw(MOTES / 2, 1, 0, 1);
      dust.end();

      const [r, g, b] = TABLE.map(channel => channel / 255) as [number, number, number];
      const picture = encoder.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: "clear", clearValue: [r, g, b, 1], storeOp: "store" }] });
      bind(picture, run.top, 0, () => ({ frame, smooth_, thrown, caustic }));
      picture.draw(CORNERS);
      bind(picture, run.ball, 2 * color + ring, () => ({ frame, colors: colors[color]!, sky, smooth_, ...waves, thrown, caustic, shade: mirroredShade, sunken: sunkenShade, front, mirror, specks }));
      picture.draw(CORNERS);
      picture.end();
      device.queue.submit([encoder.finish()]);
    },

    dispose() {
      for (const made of [...owned, ...(seen ? [seen.front, seen.mirror, seen.specks] : [])]) made.destroy();
    },
  };
}

/** Numbers as the half floats a texture that can be smoothed keeps. */
function halves(values: Float32Array): Uint16Array<ArrayBuffer> {
  const whole = new Uint32Array(1);
  const real = new Float32Array(whole.buffer);
  return Uint16Array.from(values, value => {
    real[0] = value;
    const bits = whole[0]!;
    const exponent = ((bits >>> 23) & 0xff) - 112;
    return exponent <= 0 ? 0 : (exponent << 10) | ((bits >>> 13) & 0x3ff);
  });
}
