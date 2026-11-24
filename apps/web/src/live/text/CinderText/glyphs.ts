import { MOTION } from "@/live/kit/Stage/choreography";
import {
  CHAR_DISTANCE, FLICKER_CELLS, charPhase, charTravel, heatFlicker, hotPhase, inkColor, rampOffset,
  type BurnField, type BurnOrigin,
} from "./burn";
import { layoutQuote, type GlyphPlace } from "./layout";
import { CINDER_FONT } from "./typeface";

const SAMPLE_SIZE = 100;
const PAD = 4;

export type Raster = GlyphPlace & {
  ink: HTMLCanvasElement;
  alpha: Uint8Array;
  pixels: Uint32Array;
  area: number;
  px: number;
  py: number;
  wick: BurnOrigin;
  blur?: { canvas: HTMLCanvasElement; pad: number };
  scorch?: { canvas: HTMLCanvasElement; pad: number };
};

export function glyphLayout(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.font = `${SAMPLE_SIZE}px ${CINDER_FONT}`;
  const measures = new Map<string, TextMetrics>();
  return layoutQuote(width, height, text => {
    let metric = measures.get(text);
    if (!metric) {
      metric = ctx.measureText(text);
      measures.set(text, metric);
    }
    return {
      advance: metric.width / SAMPLE_SIZE,
      left: metric.actualBoundingBoxLeft / SAMPLE_SIZE,
      right: metric.actualBoundingBoxRight / SAMPLE_SIZE,
      ascent: metric.actualBoundingBoxAscent / SAMPLE_SIZE,
      descent: metric.actualBoundingBoxDescent / SAMPLE_SIZE,
    };
  });
}

export function rasterize(glyph: GlyphPlace, fontSize: number, dpr: number, dark: boolean): Raster {
  const ink = document.createElement("canvas");
  const px = Math.floor(glyph.left * dpr) - PAD;
  const py = Math.floor(glyph.top * dpr) - PAD;
  ink.width = Math.max(1, Math.ceil(glyph.right * dpr) - px + PAD);
  ink.height = Math.max(1, Math.ceil(glyph.bottom * dpr) - py + PAD);
  const ctx = ink.getContext("2d")!;
  ctx.font = `${fontSize * dpr}px ${CINDER_FONT}`;
  ctx.fillStyle = inkColor(dark);
  ctx.fillText(glyph.letter, glyph.x * dpr - px, glyph.baseline * dpr - py);
  const rgba = ctx.getImageData(0, 0, ink.width, ink.height).data;
  const alpha = new Uint8Array(ink.width * ink.height);
  const occupied: number[] = [];
  let area = 0;
  let wickScore = Infinity;
  let wick = { x: 0, y: 1 };
  for (let i = 0; i < alpha.length; i++) {
    const opacity = rgba[i * 4 + 3]!;
    if (!opacity) continue;
    alpha[i] = opacity;
    occupied.push(i);
    area += opacity / 255;
    if (opacity < 128) continue;
    const x = (i % ink.width) / (ink.width - 1);
    const y = ((i / ink.width) | 0) / (ink.height - 1);
    const score = x * x + (1 - y) ** 2;
    if (score >= wickScore) continue;
    wickScore = score;
    wick = { x, y };
  }
  return { ...glyph, ink, alpha, pixels: Uint32Array.from(occupied), area, px, py, wick };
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

export function scorchInk(glyph: Raster, dpr: number) {
  if (glyph.scorch) return glyph.scorch;
  const canvas = document.createElement("canvas");
  const pad = Math.ceil(14 * dpr);
  canvas.width = glyph.ink.width + pad * 2;
  canvas.height = glyph.ink.height + pad * 2;
  const ctx = canvas.getContext("2d")!;
  ctx.shadowBlur = 8 * dpr;
  ctx.shadowColor = "#a55216";
  ctx.shadowOffsetX = canvas.width;
  ctx.drawImage(glyph.ink, pad - canvas.width, pad - dpr);
  glyph.scorch = { canvas, pad };
  return glyph.scorch;
}

export function inkAt(glyph: Raster, x: number, y: number): number {
  const column = Math.floor(x - glyph.px);
  const row = Math.floor(y - glyph.py);
  if (column < 0 || column >= glyph.ink.width || row < 0 || row >= glyph.ink.height) return 0;
  return glyph.alpha[row * glyph.ink.width + column]!;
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
  return { canvas, ctx, image: ctx.createImageData(canvas.width, canvas.height), field, halo, haloCtx, heat, flicker: new Float32Array(FLICKER_CELLS) };
}

export type BurnLayer = ReturnType<typeof burnLayer>;

export function shedAsh(
  glyph: Raster,
  layer: BurnLayer,
  elapsed: number,
  previous: number,
  shed: (x: number, y: number) => void,
) {
  const stride = Math.max(1, Math.floor(glyph.pixels.length / 51));
  const width = glyph.ink.width;
  let emitted = 0;
  for (let i = Math.floor(Math.random() * stride); i < glyph.pixels.length && emitted < 2; i += stride) {
    const expiry = layer.field.goneAt[i]!;
    const pixel = glyph.pixels[i]!;
    if (expiry > elapsed || expiry <= previous || glyph.alpha[pixel]! < 110) continue;
    shed(glyph.px + pixel % width, glyph.py + ((pixel / width) | 0));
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
  const { times, goneAt, grains, heatCells, speed, seed } = layer.field;
  const rgba = layer.image.data;
  const heat = layer.heat.data;
  const pixels = glyph.pixels;
  const width = glyph.ink.width;
  let glowing = false;
  rgba.fill(0);
  heat.fill(0);
  if (!still) heatFlicker(layer.flicker, elapsed, seed);
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i]!;
    const opacity = glyph.alpha[pixel]!;
    if (!still && elapsed >= goneAt[i]!) continue;
    let phase = (elapsed - times[i]!) * speed;
    let destination = pixel * 4;
    if (phase >= CHAR_DISTANCE) {
      const grain = grains[i]! / 255;
      phase = charPhase(phase, grain);
      const curl = charTravel(phase, grain);
      const side = Math.round(curl * (grain < 0.55 ? -2 : 2));
      const lift = Math.round(curl * 1.6);
      if (still) phase = Math.min(phase, 8.1);
      else destination = (pixel + side - width * lift) * 4;
      if (rgba[destination + 3]) continue;
    } else if (phase > -2.2) {
      if (!still) phase = hotPhase(phase, layer.flicker[heatCells[i]!]!);
      const intensity = Math.max(0, 1 - Math.abs(phase - 0.95) / 3.5);
      if (intensity > 0) {
        const mini = ((((pixel / width) | 0) >> 1) * layer.halo.width + ((pixel % width) >> 1)) * 4;
        heat[mini] = 255;
        heat[mini + 1] = 116;
        heat[mini + 2] = 41;
        heat[mini + 3] = Math.max(heat[mini + 3]!, opacity * intensity * (still ? 0.24 : 0.67));
        glowing = true;
      }
    }
    const offset = rampOffset(phase);
    rgba[destination] = ramp[offset]!;
    rgba[destination + 1] = ramp[offset + 1]!;
    rgba[destination + 2] = ramp[offset + 2]!;
    rgba[destination + 3] = ramp[offset + 3]! * opacity / 255;
  }
  layer.ctx.putImageData(layer.image, 0, 0);
  if (glowing) layer.haloCtx.putImageData(layer.heat, 0, 0);
  return glowing;
}
