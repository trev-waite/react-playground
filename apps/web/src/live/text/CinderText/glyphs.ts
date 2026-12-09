import { MOTION } from "@/live/kit/Stage/choreography";
import { DISPLAY_FONT } from "@/live/kit/Stage/tone";
import {
  CHAR_DISTANCE, FLICKER_CELLS, charProgress, heatFlicker, hotPhase, inkColor, rampOffset, rimFlicker,
  type BurnField, type BurnOrigin,
} from "./burn";
import type { createAsh } from "./ash";
import { emptyDamage, includeDamage, resetDamage } from "./damage";
import { layoutQuote, type GlyphMetrics, type GlyphPlace } from "./layout";

const SAMPLE_SIZE = 100;
const PAD = 4;
const measures = new Map<string, GlyphMetrics>();

export type Raster = GlyphPlace & {
  ink: HTMLCanvasElement;
  alpha: Uint8Array;
  pixels: Uint32Array;
  area: number;
  px: number;
  py: number;
  wick: BurnOrigin;
  rightWick: BurnOrigin;
  blur?: { canvas: HTMLCanvasElement; pad: number };
};

export function glyphLayout(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  creditHeight: number,
  creditGap: number,
  wrap?: boolean,
) {
  return layoutQuote(width, height, text => {
    let metric = measures.get(text);
    if (!metric) {
      ctx.font = `${SAMPLE_SIZE}px ${DISPLAY_FONT}`;
      const sample = ctx.measureText(text);
      metric = {
        advance: sample.width / SAMPLE_SIZE,
        left: sample.actualBoundingBoxLeft / SAMPLE_SIZE,
        right: sample.actualBoundingBoxRight / SAMPLE_SIZE,
        ascent: sample.actualBoundingBoxAscent / SAMPLE_SIZE,
        descent: sample.actualBoundingBoxDescent / SAMPLE_SIZE,
      };
      measures.set(text, metric);
    }
    return metric;
  }, creditHeight, creditGap, wrap);
}

export function rasterize(glyph: GlyphPlace, fontSize: number, dpr: number, dark: boolean): Raster {
  const ink = document.createElement("canvas");
  const px = Math.floor(glyph.left * dpr) - PAD;
  const py = Math.floor(glyph.top * dpr) - PAD;
  ink.width = Math.max(1, Math.ceil(glyph.right * dpr) - px + PAD);
  ink.height = Math.max(1, Math.ceil(glyph.bottom * dpr) - py + PAD);
  const ctx = ink.getContext("2d", { willReadFrequently: true })!;
  ctx.font = `${fontSize * dpr}px ${DISPLAY_FONT}`;
  ctx.fillStyle = inkColor(dark);
  ctx.fillText(glyph.letter, glyph.x * dpr - px, glyph.baseline * dpr - py);
  let mask: Pick<Raster, "alpha" | "pixels" | "area" | "wick" | "rightWick"> | undefined;
  function sampleInk() {
    if (mask) return mask;
    const rgba = ctx.getImageData(0, 0, ink.width, ink.height).data;
    const alpha = new Uint8Array(ink.width * ink.height);
    const occupied: number[] = [];
    let area = 0;
    let wickScore = Infinity;
    let rightScore = Infinity;
    const wick = { x: 0, y: 1 };
    const rightWick = { x: 1, y: 1 };
    for (let i = 0; i < alpha.length; i++) {
      const opacity = rgba[i * 4 + 3]!;
      if (!opacity) continue;
      alpha[i] = opacity;
      occupied.push(i);
      area += opacity / 255;
      if (opacity < 128) continue;
      const x = (i % ink.width) / (ink.width - 1);
      const y = ((i / ink.width) | 0) / (ink.height - 1);
      const low = (1 - y) ** 2;
      const score = x * x + low;
      if (score < wickScore) {
        wickScore = score;
        wick.x = x;
        wick.y = y;
      }
      const right = (1 - x) ** 2 + low;
      if (right < rightScore) {
        rightScore = right;
        rightWick.x = x;
        rightWick.y = y;
      }
    }
    mask = { alpha, pixels: Uint32Array.from(occupied), area, wick, rightWick };
    return mask;
  }
  return {
    ...glyph, ink, px, py,
    get alpha() { return sampleInk().alpha; },
    get pixels() { return sampleInk().pixels; },
    get area() { return sampleInk().area; },
    get wick() { return sampleInk().wick; },
    get rightWick() { return sampleInk().rightWick; },
  };
}

export function recolor(glyph: Raster, dark: boolean) {
  const ctx = glyph.ink.getContext("2d")!;
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = inkColor(dark);
  ctx.fillRect(0, 0, glyph.ink.width, glyph.ink.height);
  ctx.globalCompositeOperation = "source-over";
  glyph.blur = undefined;
}

export function softenedInk(glyph: Raster, dpr: number, dark: boolean) {
  if (glyph.blur) return glyph.blur;
  const canvas = document.createElement("canvas");
  const pad = Math.ceil(MOTION.riseBlur * dpr * 3);
  canvas.width = glyph.ink.width + pad * 2;
  canvas.height = glyph.ink.height + pad * 2;
  const ctx = canvas.getContext("2d")!;
  ctx.shadowBlur = MOTION.riseBlur * 2 * dpr;
  ctx.shadowColor = inkColor(dark);
  ctx.shadowOffsetX = canvas.width;
  ctx.drawImage(glyph.ink, pad - canvas.width, pad);
  glyph.blur = { canvas, pad };
  return glyph.blur;
}

export function nearestInk(glyph: Raster, x: number, y: number, radius: number, burned?: ImageData) {
  const localX = x - glyph.px;
  const localY = y - glyph.py;
  const { width, height } = glyph.ink;
  const left = Math.max(0, Math.floor(localX - radius));
  const right = Math.min(width - 1, Math.floor(localX + radius));
  const top = Math.max(0, Math.floor(localY - radius));
  const bottom = Math.min(height - 1, Math.floor(localY + radius));
  if (left > right || top > bottom) return;
  const alpha = burned?.data ?? glyph.alpha;
  const stride = burned ? 4 : 1;
  let distance = radius * radius;
  let nearestX = -1;
  let nearestY = -1;
  for (let row = top; row <= bottom; row++) {
    const dy = Math.max(0, row - localY, localY - row - 1);
    for (let column = left; column <= right; column++) {
      if (alpha[(row * width + column) * stride + stride - 1]! < 128) continue;
      const dx = Math.max(0, column - localX, localX - column - 1);
      const candidate = dx * dx + dy * dy;
      if (candidate > distance) continue;
      nearestX = column;
      nearestY = row;
      distance = candidate;
    }
  }
  if (nearestX < 0) return;
  return { x: nearestX / Math.max(1, width - 1), y: nearestY / Math.max(1, height - 1), distance };
}

export function burnLayer(glyph: Raster, field: BurnField) {
  const canvas = document.createElement("canvas");
  canvas.width = glyph.ink.width;
  canvas.height = glyph.ink.height;
  const ctx = canvas.getContext("2d")!;
  const halo = document.createElement("canvas");
  halo.width = Math.ceil(canvas.width / 2);
  halo.height = Math.ceil(canvas.height / 2);
  const haloCtx = halo.getContext("2d")!;
  const heat = haloCtx.createImageData(halo.width, halo.height);
  return { canvas, ctx, image: ctx.createImageData(canvas.width, canvas.height), field, halo, haloCtx, haloDamage: emptyDamage(), heat, flicker: new Float32Array(FLICKER_CELLS) };
}

export type BurnLayer = ReturnType<typeof burnLayer>;

export function shedAsh(
  glyph: Raster,
  layer: BurnLayer,
  elapsed: number,
  previous: number,
  shed: ReturnType<typeof createAsh>["shed"],
  index: number,
  dpr: number,
) {
  const { pixels, alpha } = glyph;
  const stride = Math.max(1, Math.floor(pixels.length / 51));
  const width = glyph.ink.width;
  let emitted = 0;
  for (let i = Math.floor(Math.random() * stride); i < pixels.length && emitted < 2; i += stride) {
    const expiry = layer.field.goneAt[i]!;
    const pixel = pixels[i]!;
    if (expiry > elapsed || expiry <= previous || alpha[pixel]! < 110) continue;
    shed(index, glyph, (glyph.px + pixel % width) / dpr, (glyph.py + ((pixel / width) | 0)) / dpr);
    emitted++;
  }
}

export function paintBurn(
  glyph: Raster,
  layer: BurnLayer,
  ramp: Uint8ClampedArray,
  elapsed: number,
  still = false,
) {
  const { times, goneAt, grains, speed, seed } = layer.field;
  const rgba = layer.image.data;
  const heat = layer.heat.data;
  const { pixels, alpha } = glyph;
  const width = glyph.ink.width;
  const { haloDamage, halo } = layer;
  const haloWidth = halo.width;
  resetDamage(haloDamage);
  rgba.fill(0);
  heat.fill(0);
  if (!still) heatFlicker(layer.flicker, elapsed, seed);
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i]!;
    const opacity = alpha[pixel]!;
    const arrival = times[i]!;
    const expiry = goneAt[i]!;
    if (elapsed >= expiry) continue;
    let phase = (elapsed - arrival) * speed;
    let opacityScale = 1;
    if (phase >= CHAR_DISTANCE) {
      const char = charProgress(elapsed, arrival, expiry, speed);
      opacityScale = 1 - char * char;
      phase += (grains[i]! / 255 - 0.5) * 2.4;
    } else if (phase > -4.5) {
      const grain = grains[i]! / 255;
      const x = pixel % width;
      const y = (pixel / width) | 0;
      if (!still) {
        phase = hotPhase(phase, rimFlicker(layer.flicker, x, y) * (0.9 + grain * 0.58));
        const shoulder = Math.max(0, 1 - Math.abs(phase - 0.9) / 5.3);
        phase -= shoulder * (0.3 + phase * (0.27 + 0.22 * grain));
      }
      const intensity = Math.max(0, 1 - Math.abs(phase - 0.8) / (3.9 + grain * 1.65));
      if (intensity > 0) {
        const column = x >> 1;
        const row = y >> 1;
        const mini = (row * haloWidth + column) * 4;
        heat[mini] = 255;
        heat[mini + 1] = 116;
        heat[mini + 2] = 41;
        heat[mini + 3] = Math.max(heat[mini + 3]!, opacity * intensity ** 1.45 * (still ? 0.29 : 0.76));
        includeDamage(haloDamage, column, row, column + 1, row + 1);
      }
    }
    const offset = rampOffset(phase);
    const destination = pixel * 4;
    rgba[destination] = ramp[offset]!;
    rgba[destination + 1] = ramp[offset + 1]!;
    rgba[destination + 2] = ramp[offset + 2]!;
    rgba[destination + 3] = opacity * opacityScale;
  }
  layer.ctx.putImageData(layer.image, 0, 0);
  if (haloDamage.left === Infinity) return false;
  haloDamage.left = Math.max(0, haloDamage.left - 2);
  haloDamage.top = Math.max(0, haloDamage.top - 2);
  haloDamage.right = Math.min(halo.width, haloDamage.right + 2);
  haloDamage.bottom = Math.min(halo.height, haloDamage.bottom + 2);
  layer.haloCtx.putImageData(layer.heat, 0, 0, haloDamage.left, haloDamage.top,
    haloDamage.right - haloDamage.left, haloDamage.bottom - haloDamage.top);
  return true;
}
