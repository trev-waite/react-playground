export type BurnOrigin = { x: number; y: number };
type ColorStop = [distance: number, red: number, green: number, blue: number];

export const CHAR_DISTANCE = 5.8;
export const GONE_DISTANCE = 14;
export const FLICKER_CELLS = 64;
const LIGHT_INK = [33, 27, 22] as const;
const DARK_INK = [236, 228, 214] as const;

export function inkColor(dark: boolean): string {
  return dark ? "#ece4d6" : "#211b16";
}
const RAMP_STEPS = 8;
const RIM_START = -1.5;

export function burnRamp(dark: boolean, still: boolean) {
  const ink = dark ? DARK_INK : LIGHT_INK;
  const char = dark ? [88, 49, 30] as const : [42, 26, 18] as const;
  const coldEdge = dark ? [241, 147, 70] as const : [187, 78, 28] as const;
  const stops: ColorStop[] = [
    [RIM_START, ...ink],
    ...(still ? [[0.7, ...coldEdge] satisfies ColorStop] : [
      [-0.15, 255, 244, 214],
      [0.65, 255, 179, 71],
      [2.8, 224, 86, 27],
      [4.9, 122, 29, 12],
    ] satisfies ColorStop[]),
    [CHAR_DISTANCE, ...char],
    [GONE_DISTANCE, ...char],
  ];
  const count = (GONE_DISTANCE - RIM_START) * RAMP_STEPS;
  const ramp = new Uint8ClampedArray((count + 1) * 3);
  let segment = 0;
  for (let step = 0; step <= count; step++) {
    const distance = RIM_START + step / RAMP_STEPS;
    while (distance > stops[segment + 1]![0]) segment++;
    const from = stops[segment]!;
    const to = stops[segment + 1]!;
    const t = (distance - from[0]) / (to[0] - from[0]);
    for (let channel = 1; channel < from.length; channel++)
      ramp[step * 3 + channel - 1] = from[channel]! + (to[channel]! - from[channel]!) * t;
  }
  return ramp;
}

export function rampOffset(distance: number): number {
  return Math.round(Math.max(0, Math.min(GONE_DISTANCE - RIM_START, distance - RIM_START)) * RAMP_STEPS) * 3;
}

function lattice(x: number, y: number, seed: number): number {
  let hash = Math.imul(x ^ seed, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0xffffffff;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const u = smooth(x - ix);
  const v = smooth(y - iy);
  const a = lattice(ix, iy, seed);
  const b = lattice(ix + 1, iy, seed);
  const c = lattice(ix, iy + 1, seed);
  const d = lattice(ix + 1, iy + 1, seed);
  const upper = a + (b - a) * u;
  const lower = c + (d - c) * u;
  return upper + (lower - upper) * v;
}

export function burnNoise(x: number, y: number, seed: number): number {
  return valueNoise(x, y, seed) * 0.54 +
    valueNoise(2.1 * x, 2.1 * y, seed + 17) * 0.29 +
    valueNoise(4.3 * x, 4.3 * y, seed + 31) * 0.17;
}

export function heatFlicker(offsets: Float32Array, elapsed: number, seed: number) {
  const step = elapsed / 37;
  const base = Math.floor(step);
  const fraction = smooth(step - base);
  for (let cell = 0; cell < offsets.length; cell++) {
    const from = lattice(cell, base, seed);
    const to = lattice(cell, base + 1, seed);
    offsets[cell] = ((from + (to - from) * fraction) * 2 - 1) * 1.45;
  }
}

export function rimFlicker(offsets: Float32Array, x: number, y: number): number {
  const horizontal = x * 0.18;
  const vertical = y * 0.24;
  const ix = Math.floor(horizontal);
  const iy = Math.floor(vertical);
  const u = smooth(horizontal - ix);
  const v = smooth(vertical - iy);
  const cell = ix * 17 + iy * 29;
  const mask = FLICKER_CELLS - 1;
  const a = offsets[cell & mask]!;
  const b = offsets[(cell + 17) & mask]!;
  const c = offsets[(cell + 29) & mask]!;
  const d = offsets[(cell + 46) & mask]!;
  const upper = a + (b - a) * u;
  const lower = c + (d - c) * u;
  return upper + (lower - upper) * v;
}

export function hotPhase(distance: number, flicker: number): number {
  const weight = Math.max(0, 1 - Math.abs(distance - 0.8) / 3.8);
  return distance + flicker * weight;
}

export function charProgress(elapsed: number, arrival: number, expiry: number, speed: number): number {
  const charStart = arrival + CHAR_DISTANCE / speed;
  return Math.max(0, Math.min(1, (elapsed - charStart) / (expiry - charStart)));
}

function crumbleAt(grain: number): number {
  return CHAR_DISTANCE + (GONE_DISTANCE - CHAR_DISTANCE) / (1 + 0.72 * grain);
}

export type BurnField = {
  times: Float32Array;
  goneAt: Float32Array;
  grains: Uint8Array;
  speed: number;
  handoff: number;
  seed: number;
};

export function packBurnTimes(width: number, height: number, pixels: Uint32Array, alpha: Uint8Array, { times, goneAt }: BurnField) {
  const data = new Float32Array(width * height * 4);
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i]!;
    const offset = pixel * 4;
    data[offset] = times[i]!;
    data[offset + 1] = goneAt[i]!;
    data[offset + 2] = alpha[pixel]! / 255;
  }
  return data;
}

export function risingDistance(x: number, y: number): number {
  return Math.sqrt((x * 1.24) ** 2 + (y * (y < 0 ? 0.73 : 1.49)) ** 2);
}

export function makeBurnField(
  width: number,
  height: number,
  pixels: Uint32Array,
  origin: BurnOrigin,
  duration: number,
  seed: number,
): BurnField {
  const times = new Float32Array(pixels.length);
  const goneAt = new Float32Array(pixels.length);
  const grains = new Uint8Array(pixels.length);
  const extent = Math.max(width, height);
  const frequency = 3.5 / extent;
  const x0 = origin.x * (width - 1);
  const y0 = origin.y * (height - 1);
  const base = burnNoise(x0 * frequency, y0 * frequency, seed);
  const step = Math.max(1, Math.min(4, Math.floor(extent / 30)));
  const columns = Math.ceil(width / step) + 1;
  const rows = Math.ceil(height / step) + 1;
  const noiseGrid = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      noiseGrid[row * columns + column] = burnNoise(column * step * frequency, row * step * frequency, seed);
    }
  }
  let furthest = 0;
  for (let i = 0; i < pixels.length; i++) {
    const x = pixels[i]! % width;
    const y = (pixels[i]! / width) | 0;
    const distance = risingDistance(x - x0, y - y0);
    const col = Math.floor(x / step);
    const row = Math.floor(y / step);
    const u = x / step - col;
    const v = y / step - row;
    const cell = row * columns + col;
    const a = noiseGrid[cell]!;
    const b = noiseGrid[cell + columns]!;
    const upper = a + (noiseGrid[cell + 1]! - a) * u;
    const lower = b + (noiseGrid[cell + columns + 1]! - b) * u;
    const noise = upper + (lower - upper) * v;
    const uneven = distance + (noise - base) * Math.min(distance * 1.3, extent * 0.43);
    times[i] = uneven;
    const fibre = valueNoise(x * 0.21, y * 0.29, seed ^ 5821);
    grains[i] = Math.round(255 * (0.72 * fibre + 0.28 * lattice(x, y, seed ^ 387)));
    furthest = Math.max(furthest, uneven);
  }

  const speed = (furthest + GONE_DISTANCE) / duration;
  const histogram = new Uint32Array(100);
  for (let i = 0; i < times.length; i++) {
    times[i] = times[i]! / speed;
    goneAt[i] = times[i]! + crumbleAt(grains[i]! / 255) / speed;
    const bin = Math.min(99, Math.floor(goneAt[i]! / duration * 100));
    histogram[bin] = histogram[bin]! + 1;
  }
  let consumed = 0;
  let bin = 0;
  while (consumed < pixels.length * 0.85) consumed += histogram[bin++]!;
  return { times, goneAt, grains, speed, handoff: duration * bin / 100, seed };
}

export function burnDuration(inkArea: number, largestArea: number): number {
  return 380 + 140 * Math.sqrt(inkArea / Math.max(1, largestArea));
}
