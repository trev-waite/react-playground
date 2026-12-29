/** The sky of one evening, measured up a photograph of it: from the horizon at 0 to the top of the frame at 1. */
const EVENING = [
  [0, "#7d7176"],
  [0.024, "#a17979"],
  [0.047, "#c1857b"],
  [0.071, "#d9937e"],
  [0.094, "#e7a181"],
  [0.118, "#f0ae86"],
  [0.142, "#f2b78b"],
  [0.189, "#f2c599"],
  [0.236, "#efcea8"],
  [0.283, "#ebd3b5"],
  [0.362, "#e1d6c4"],
  [0.441, "#d9d5ce"],
  [0.52, "#cecfce"],
  [0.598, "#c3c8ce"],
  [0.677, "#b8c0cc"],
  [0.756, "#aeb9c9"],
  [0.835, "#a4b3c5"],
  [0.913, "#9cacc0"],
  [1, "#95a6bc"],
] as const;

export const SKY_SHADES = 256;

function toLinear(channel: number) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function linear(hex: string): [number, number, number] {
  return [1, 3, 5].map(at => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255)) as [number, number, number];
}

const STOPS = EVENING.map(([height, hex]) => ({ height, color: linear(hex) }));

/** The slope through a stop, from its neighbors, so the sky passes each measured color without a crease. */
function slope(index: number, channel: number) {
  const before = STOPS[Math.max(0, index - 1)]!;
  const after = STOPS[Math.min(STOPS.length - 1, index + 1)]!;
  return (after.color[channel]! - before.color[channel]!) / (after.height - before.height);
}

/** The light at `height` in the sky, as linear red, green, and blue. */
export function skyAt(height: number): [number, number, number] {
  const at = Math.min(1, Math.max(0, height));
  const next = Math.max(1, STOPS.findIndex(stop => stop.height >= at));
  const [low, high] = [STOPS[next - 1]!, STOPS[next]!];
  const span = high.height - low.height;
  const t = (at - low.height) / span;
  const rise = t * t * (3 - 2 * t);
  return [0, 1, 2].map(channel =>
    low.color[channel]! * (1 - rise) +
    high.color[channel]! * rise +
    span * (t * (1 - t) * (1 - t) * slope(next - 1, channel) - t * t * (1 - t) * slope(next, channel)),
  ) as [number, number, number];
}

/** The sky as one row of texels, red, green, blue, and one spare each. */
export function skyRamp(): Float32Array {
  const ramp = new Float32Array(SKY_SHADES * 4);
  for (let index = 0; index < SKY_SHADES; index++) ramp.set([...skyAt(index / (SKY_SHADES - 1)), 1], index * 4);
  return ramp;
}
