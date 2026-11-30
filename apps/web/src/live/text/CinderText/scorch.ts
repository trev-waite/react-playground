import { burnNoise, type BurnField } from "./burn";

export type ScorchMark = { x: number; y: number; at: number; radius: number; tilt: number };

export const SCORCH_MS = 1020;

function ease(t: number): number {
  const bounded = Math.min(1, Math.max(0, t));
  return bounded * bounded * (3 - 2 * bounded);
}

export function scorchOpacity(age: number): number {
  return ease(age / 125) * (1 - ease((age - 105) / (SCORCH_MS - 105)));
}

export function scorchMarks(pixels: Uint32Array, width: number, height: number, field: BurnField): ScorchMark[] {
  const count = Math.min(6, Math.ceil(pixels.length / Math.max(16, height * 2)));
  return Array.from({ length: count }, (_, i) => {
    const grain = burnNoise(i * 2.91, 2, field.seed);
    const index = Math.floor((i + grain) * pixels.length / count);
    const pixel = pixels[index]!;
    return {
      x: (pixel % width) / width + (burnNoise(i * 4.13, 8, field.seed) - 0.48) * 0.38,
      y: Math.floor(pixel / width) / height + (burnNoise(i * 3.27, 11, field.seed) - 0.54) * 0.27,
      at: field.goneAt[index]!,
      radius: 7 + 9 * grain,
      tilt: (grain - 0.5) * 1.4,
    };
  });
}

export function scorchBrush() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const lobes = [[28, 32, 21, 0.56], [42, 24, 15, 0.34], [22, 41, 13, 0.19]] as const;
  for (const [x, y, radius, alpha] of lobes) {
    const feather = ctx.createRadialGradient(x, y, 0, x, y, radius);
    feather.addColorStop(0, "#a45521");
    feather.addColorStop(0.33, "#a45521a6");
    feather.addColorStop(1, "#a4552100");
    ctx.fillStyle = feather;
    ctx.globalAlpha = alpha;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  return canvas;
}
