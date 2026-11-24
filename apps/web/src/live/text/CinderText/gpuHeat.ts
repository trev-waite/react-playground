import { effect, sampler } from "vgpu";
import { pausableLoop, type GpuSession, type PausableLoop } from "@/gpu";
import { MAX_FRONTS } from "./fuse";
import type { Raster } from "./glyphs";
import { HEAT_SHADER } from "./heatShader";

export type HeatFront = {
  glyph: Raster;
  x: number;
  y: number;
  travelled: number;
  progress: number;
  seed: number;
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
  let glyphs: readonly Raster[] | undefined;
  let retired: GPUTexture | undefined;
  let pending: HeatFrame | undefined;
  let loop: PausableLoop | undefined;
  let stopped = false;
  let primed = false;
  let hadFlame = false;
  const displayed = new Set<Raster>();
  const uniformSlots = () => Array.from({ length: MAX_FRONTS }, () => [0, 0, 0, 0]);
  const bounds = uniformSlots();
  const fronts = uniformSlots();
  const grain = uniformSlots();
  const linear = sampler(gpu, { minFilter: "linear", magFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const paint = effect(gpu, HEAT_SHADER, {
    label: "Cinder Text heat and char",
    set: {
      glyphMask: mask,
      glyphSampler: linear,
      params: { resolution: [1, 1], pointer: [0, 0], time: 0, dpr: 1, dark: 0, count: 0, bounds, fronts, grain },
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
    retired = mask;
    mask = texture;
    paint.set({ glyphMask: texture });
    glyphs = next.glyphs;
  }

  function wake() {
    if (loop || stopped) return;
    loop = pausableLoop(gpu, canvas, frame => {
      retired?.destroy();
      retired = undefined;
      const next = pending;
      if (next && next.fronts.length) {
        if (glyphs !== next.glyphs) updateMask(next);
        for (const [index, front] of next.fronts.entries()) {
          const { glyph } = front;
          const distance = Math.max(glyph.ink.width, glyph.ink.height) / next.dpr;
          bounds[index] = [glyph.px, glyph.py, glyph.px + glyph.ink.width, glyph.py + glyph.ink.height];
          fronts[index] = [front.x, front.y, front.travelled, front.progress];
          grain[index] = [front.seed, distance, 0, 0];
        }
        paint.set({ params: {
          resolution: [next.width, next.height],
          time: next.now / 1000, dpr: next.dpr, dark: Number(next.dark), count: next.fronts.length, bounds, fronts, grain,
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
    retired?.destroy();
    mask.destroy();
  }

  const unsubscribeError = gpu.onError(stop);
  void gpu.gpu.lost.then(stop);
  wake();
  connect(render);
  return stop;
}
