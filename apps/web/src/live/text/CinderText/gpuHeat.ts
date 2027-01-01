import { effect } from "vgpu";
import { pausableLoop, type GpuSession, type PausableLoop } from "@/gpu";
import { packBurnTimes, type BurnField } from "./burn";
import { emptyDamage, includeDamage, resetDamage } from "./damage";
import { MAX_FRONTS } from "./fuse";
import type { Raster } from "./glyphs";
import { HEAT_MARGIN, HEAT_SHADER } from "./heatShader";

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

export async function runHeat(
  { gpu, surface, canvas }: GpuSession,
  connect: (renderer?: HeatRenderer) => void,
) {
  const timingTexture = (width: number, height: number) => gpu.gpu.createTexture({
    label: "Cinder ink and burn times",
    size: [width, height],
    format: "rgba32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let timing = timingTexture(1, 1);
  let retired: GPUTexture | undefined;
  let slotWidth = 0;
  const uploaded: (BurnField | undefined)[] = Array(MAX_FRONTS);
  let glyphs: readonly Raster[] | undefined;
  let pending: HeatFrame | undefined;
  let loop: PausableLoop | undefined;
  let stopped = false;
  let primed = false;
  let needsFrame = false;
  const displayed = new Set<Raster>();
  const uniformSlots = () => Array.from({ length: MAX_FRONTS }, () => [0, 0, 0, 0]);
  const bounds = uniformSlots();
  const fronts = uniformSlots();
  const params = { resolution: [1, 1], pointer: [0, 0], time: 0, dpr: 1, dark: 0, count: 0, bounds, fronts };
  const uniforms = { params };
  const scissor: [number, number, number, number] = [0, 0, 1, 1];
  const pass = { target: surface, scissor };
  const damage = emptyDamage();
  const paint = effect(gpu, HEAT_SHADER, {
    label: "Cinder Text heat and char",
    set: { burnTimes: timing, params },
  });
  await paint.compile({ colors: [surface.format] });

  function prepareTexture(next: HeatFrame) {
    slotWidth = 1;
    let height = 1;
    for (let i = 0; i < next.glyphs.length; i++) {
      const ink = next.glyphs[i]!.ink;
      slotWidth = Math.max(slotWidth, ink.width);
      height = Math.max(height, ink.height);
    }
    retired = timing;
    timing = timingTexture(slotWidth * MAX_FRONTS, height);
    uploaded.fill(undefined);
    paint.set({ burnTimes: timing });
    glyphs = next.glyphs;
  }

  function uploadTimes({ glyph, field }: HeatFront, active: readonly HeatFront[]) {
    const used = uploaded.indexOf(field);
    if (used >= 0) return used;
    let slot = 0;
    for (; slot < MAX_FRONTS; slot++) {
      const cached = uploaded[slot];
      if (!cached) break;
      let i = 0;
      while (i < active.length && active[i]!.field !== cached) i++;
      if (i === active.length) break;
    }
    const { width, height } = glyph.ink;
    gpu.gpu.queue.writeTexture(
      { texture: timing, origin: [slot * slotWidth, 0] },
      packBurnTimes(width, height, glyph.pixels, glyph.alpha, field),
      { bytesPerRow: width * 16 },
      { width, height },
    );
    uploaded[slot] = field;
    return slot;
  }

  function idle() {
    if (displayed.size) {
      delete canvas.dataset.heat;
      displayed.clear();
    }
    loop?.stop();
    loop = undefined;
  }

  function wake() {
    if (loop || stopped) return;
    loop = pausableLoop(gpu, canvas, frame => {
      retired?.destroy();
      retired = undefined;
      const next = pending;
      if (!next || !next.fronts.length) {
        if (!primed) frame.pass(pass, paint);
        primed = true;
        idle();
        return;
      }
      if (!needsFrame || canvas.width !== next.width || canvas.height !== next.height) return;
      needsFrame = false;
      if (glyphs !== next.glyphs) prepareTexture(next);
      resetDamage(damage);
      const pad = Math.ceil(HEAT_MARGIN * next.dpr);
      for (let i = 0; i < next.fronts.length; i++) {
        const front = next.fronts[i]!;
        const { glyph, field, elapsed } = front;
        const slot = uploadTimes(front, next.fronts);
        const box = bounds[i]!;
        box[0] = glyph.px;
        box[1] = glyph.py;
        box[2] = glyph.px + glyph.ink.width;
        box[3] = glyph.py + glyph.ink.height;
        includeDamage(damage, box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad);
        const values = fronts[i]!;
        values[0] = elapsed;
        values[1] = field.speed;
        values[2] = slot * slotWidth;
        values[3] = (field.seed % 1009) * 0.13;
      }
      scissor[0] = Math.max(0, damage.left);
      scissor[1] = Math.max(0, damage.top);
      scissor[2] = Math.min(next.width, damage.right) - scissor[0];
      scissor[3] = Math.min(next.height, damage.bottom) - scissor[1];
      if (scissor[2] <= 0 || scissor[3] <= 0) {
        idle();
        return;
      }
      params.resolution[0] = next.width;
      params.resolution[1] = next.height;
      params.time = next.now / 1000;
      params.dpr = next.dpr;
      params.dark = Number(next.dark);
      params.count = next.fronts.length;
      paint.set(uniforms);
      frame.pass(pass, paint);
      primed = true;
      if (!displayed.size) canvas.dataset.heat = "";
      displayed.clear();
      for (let i = 0; i < next.fronts.length; i++) displayed.add(next.fronts[i]!.glyph);
    });
  }

  const render: HeatRenderer = next => {
    if (stopped) return;
    pending = next;
    needsFrame = true;
    if (!next.fronts.length) {
      if (primed) idle();
      return;
    }
    if (glyphs !== next.glyphs && displayed.size) {
      delete canvas.dataset.heat;
      displayed.clear();
    }
    wake();
    return displayed;
  };

  function stop() {
    if (stopped) return;
    stopped = true;
    idle();
    connect();
    unsubscribeError();
    retired?.destroy();
    timing.destroy();
  }

  const unsubscribeError = gpu.onError(stop);
  void gpu.gpu.lost.then(stop);
  wake();
  connect(render);
  return stop;
}
