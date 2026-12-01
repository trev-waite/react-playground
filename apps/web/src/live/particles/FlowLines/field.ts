export type Source = {
  x: number;
  y: number;
  angle: number;
  length: number;
  strength: number;
  curl: number;
};

const STRIDE = 4;

export type Ripple = { x: number; y: number; radius: number; width: number; strength: number; fade: number };

export type Vector = { x: number; y: number };

const SOFTENING = 6;

export const POLE_STRIDE = STRIDE;

export function polesOf(sources: readonly Source[], out: Float64Array): number {
  let count = 0;
  for (const source of sources) {
    if (source.strength === 0) continue;
    const half = source.length / 2;
    const cos = Math.cos(source.angle) * half;
    const sin = Math.sin(source.angle) * half;
    const at = count * STRIDE;
    out[at] = source.x + cos;
    out[at + 1] = source.y + sin;
    out[at + 2] = source.strength;
    out[at + 3] = source.curl;
    out[at + 4] = source.x - cos;
    out[at + 5] = source.y - sin;
    out[at + 6] = -source.strength;
    out[at + 7] = source.curl;
    count += 2;
  }
  return count;
}

export function flowAt(poles: Float64Array, count: number, x: number, y: number, out: Vector): Vector {
  let fx = 0;
  let fy = 0;
  for (let pole = 0; pole < count; pole++) {
    const at = pole * STRIDE;
    const dx = x - poles[at]!;
    const dy = y - poles[at + 1]!;
    const curl = poles[at + 3]!;
    const square = dx * dx + dy * dy + SOFTENING * SOFTENING;
    const scale = poles[at + 2]! / (square * Math.sqrt(square));
    fx += (dx - curl * dy) * scale;
    fy += (dy + curl * dx) * scale;
  }
  out.x = fx;
  out.y = fy;
  return out;
}

export function addRipple(ripple: Ripple, x: number, y: number, out: Vector, shift: Vector): number {
  const dx = x - ripple.x;
  const dy = y - ripple.y;
  const distance = Math.hypot(dx, dy) || 1;
  const band = (distance - ripple.radius) / ripple.width;
  if (band < -3 || band > 3) return 0;
  const crest = Math.exp(-band * band);
  out.x += (dx / distance) * ripple.strength * crest;
  out.y += (dy / distance) * ripple.strength * crest;
  const push = ripple.width * 0.35 * band * crest * ripple.fade;
  shift.x -= (dx / distance) * push;
  shift.y -= (dy / distance) * push;
  return crest * ripple.fade;
}

/**
 * The twist that turns a line toward the flow: half the sine of twice the angle between them, so a line has no head
 * or tail and settles either way along the flow. It is about the angle itself while the two are close.
 */
export function twist(ux: number, uy: number, fx: number, fy: number): number {
  const square = fx * fx + fy * fy;
  if (square === 0) return 0;
  return ((ux * fx + uy * fy) * (ux * fy - uy * fx)) / square;
}

export function pull(strength: number, reference: number): number {
  return strength / (strength + reference);
}

export function scatter(width: number, height: number, spacing: number, random: () => number): Float32Array<ArrayBuffer> {
  const columns = Math.max(1, Math.floor(width / spacing));
  const rows = Math.max(1, Math.floor(height / spacing));
  const offsetX = (width - columns * spacing) / 2;
  const offsetY = (height - rows * spacing) / 2;
  const points = new Float32Array(columns * rows * 2);
  let index = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      points[index++] = offsetX + (column + 0.15 + random() * 0.7) * spacing;
      points[index++] = offsetY + (row + 0.15 + random() * 0.7) * spacing;
    }
  }
  return points;
}

export function driftAt(seconds: number, index: number): { x: number; y: number; angle: number } {
  const side = index === 0 ? -1 : 1;
  const phase = index * 2.1;
  return {
    x: 0.5 + side * 0.17 + 0.035 * Math.sin(seconds * 0.21 + phase),
    y: 0.5 + 0.05 * Math.sin(seconds * 0.17 + phase * 1.7),
    angle: 0.28 * Math.sin(seconds * 0.13 + phase),
  };
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
