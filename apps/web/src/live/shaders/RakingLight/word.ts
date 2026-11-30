const TYPE_HEIGHT = 0.62;
const TYPE_WIDTH = 0.34;
const FIT_WIDTH = 0.78;
export const MASK_HEIGHT = 1.6;
const MASK_SIDE = 0.35;
/** Keeps a full-screen texture near 16 MB, well inside WebGPU's 8192 limit. */
const MAX_MASK_SIDE = 4096;

export function typeSize(width: number, height: number, ratio: number): number {
  const size = Math.min(height * TYPE_HEIGHT, width * TYPE_WIDTH);
  return size * Math.min(1, (width * FIT_WIDTH) / Math.max(1e-6, ratio * size));
}

function maskShape(ratio: number): [across: number, tall: number] {
  return [ratio + MASK_SIDE * 2, MASK_HEIGHT];
}

export function wordPlacement(width: number, height: number, ratio: number): [number, number, number, number] {
  const size = typeSize(width, height, ratio);
  const [across, tall] = maskShape(ratio);
  const w = (across * size) / Math.max(1, width);
  const h = (tall * size) / Math.max(1, height);
  return [0.5 - w / 2, 0.49 - 0.49 * h, w, h];
}

export function maskSize(ratio: number, viewport: readonly [number, number], dpr: number): [number, number] {
  const [across, tall] = maskShape(ratio);
  const size = typeSize(viewport[0], viewport[1], ratio) * dpr;
  const shrink = Math.min(1, MAX_MASK_SIDE / (Math.max(across, tall) * size));
  return [Math.max(1, Math.round(across * size * shrink)), Math.max(1, Math.round(tall * size * shrink))];
}
