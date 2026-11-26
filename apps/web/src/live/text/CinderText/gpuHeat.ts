import { effect, sampler } from "vgpu";
import { pausableLoop, type GpuSession, type PausableLoop } from "@/gpu";
import { packBurnTimes, type BurnField } from "./burn";
import { MAX_FRONTS } from "./fuse";
import type { Raster } from "./glyphs";
import { HEAT_SHADER } from "./heatShader";

export type HeatFront = {
  glyph: Raster;
  field: BurnField;
  elapsed: number;
};

export type HeatFrame = {
  glyphs: readonly Raster[];
  fronts: readonly HeatFront[];
  width: number;
  height: number;
  dpr: number;
  dark: boolean;
  now: number;
};

export type HeatRenderer = (next: HeatFrame) => ReadonlySet<Raster> | undefined;

export function runHeat(
  { gpu, surface, canvas }: GpuSession,
  connect: (renderer?: HeatRenderer) => void,
) {
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT;
  let mask = gpu.gpu.createTexture({ label: "Cinder ink", size: [1, 1], format: "rgba8unorm", usage });
  const timingTexture = (width: number, height: number) => gpu.gpu.createTexture({
    label: "Cinder burn arrivals and expiries",
    size: [width, height],
    format: "rg32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let timing = timingTexture(1, 1);
  let slotWidth = 0;
  const uploaded: (BurnField | undefined)[] = [];
  let glyphs: readonly Raster[] | undefined;
  let retired: GPUTexture[] = [];
  let pending: HeatFrame | undefined;
  let loop: PausableLoop | undefined;
  let stopped = false;
  let primed = false;
  let hadFlame = false;
  const displayed = new Set<Raster>();
  const uniformSlots = () => Array.from({ length: MAX_FRONTS }, () => [0, 0, 0, 0]);
  const bounds = uniformSlots();
  const fronts = uniformSlots();
  const linear = sampler(gpu, { minFilter: "linear", magFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const paint = effect(gpu, HEAT_SHADER, {
    label: "Cinder Text heat and char",
    set: {
      glyphMask: mask,
      glyphSampler: linear,
      burnTimes: timing,
      params: { resolution: [1, 1], pointer: [0, 0], time: 0, dpr: 1, dark: 0, count: 0, bounds, fronts },
    },
  });

  function updateMask(next: HeatFrame) {
    const atlas = document.createElement("canvas");
    atlas.width = next.width;
    atlas.height = next.height;
    const draw = atlas.getContext("2d")!;
    for (const glyph of next.glyphs) draw.drawImage(glyph.ink, glyph.px, glyph.py);
    const texture = gpu.gpu.createTexture({
      label: "Cinder ink mask",
      size: [next.width, next.height],
      format: "rgba8unorm",
      usage,
    });
    gpu.gpu.queue.copyExternalImageToTexture({ source: atlas }, { texture }, { width: next.width, height: next.height });
    retired = [mask, timing];
    mask = texture;
    slotWidth = Math.max(...next.glyphs.map(glyph => glyph.ink.width));
    timing = timingTexture(slotWidth * MAX_FRONTS, Math.max(...next.glyphs.map(glyph => glyph.ink.height)));
    uploaded.length = 0;
    paint.set({ glyphMask: mask, burnTimes: timing });
    glyphs = next.glyphs;
  }

  function uploadTimes(index: number, { glyph, field }: HeatFront) {
    if (uploaded[index] === field) return;
    const { width, height } = glyph.ink;
    gpu.gpu.queue.writeTexture(
      { texture: timing, origin: [index * slotWidth, 0] },
      packBurnTimes(width, height, glyph.pixels, field),
      { bytesPerRow: width * 8 },
      { width, height },
    );
    uploaded[index] = field;
  }

  function wake() {
    if (loop || stopped) return;
    loop = pausableLoop(gpu, canvas, frame => {
      for (const texture of retired) texture.destroy();
      retired = [];
      const next = pending;
      if (next && next.fronts.length) {
        if (glyphs !== next.glyphs) updateMask(next);
        for (const [index, front] of next.fronts.entries()) {
          const { glyph, field, elapsed } = front;
          uploadTimes(index, front);
          bounds[index] = [glyph.px, glyph.py, glyph.px + glyph.ink.width, glyph.py + glyph.ink.height];
          fronts[index] = [elapsed, field.speed, index * slotWidth, (field.seed % 1009) * 0.13];
        }
        paint.set({ params: {
          resolution: [next.width, next.height],
          time: next.now / 1000, dpr: next.dpr, dark: Number(next.dark), count: next.fronts.length, bounds, fronts,
        } });
        frame.pass(surface, paint);
        primed = true;
        hadFlame = true;
        displayed.clear();
        for (const front of next.fronts) displayed.add(front.glyph);
        canvas.dataset.heat = "";
      } else {
        if (!primed || hadFlame) {
          paint.set({ params: { count: 0 } });
          frame.pass(surface, paint);
        }
        hadFlame = false;
        delete canvas.dataset.heat;
        primed = true;
        loop?.stop();
        loop = undefined;
      }
    });
  }

  const render: HeatRenderer = next => {
    if (stopped) return;
    pending = next;
    if (!next.fronts.length || glyphs !== next.glyphs) {
      delete canvas.dataset.heat;
      displayed.clear();
    }
    if (next.fronts.length || hadFlame) wake();
    return displayed;
  };

  function stop() {
    if (stopped) return;
    stopped = true;
    delete canvas.dataset.heat;
    connect();
    loop?.stop();
    unsubscribeError();
    for (const texture of retired) texture.destroy();
    mask.destroy();
    timing.destroy();
  }

  const unsubscribeError = gpu.onError(stop);
  void gpu.gpu.lost.then(stop);
  wake();
  connect(render);
  return stop;
}
