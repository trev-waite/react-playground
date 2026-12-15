export type Clip = { samples: Float32Array; sampleRate: number };
export type Selection = { start: number; end: number };

export function peaks(samples: Float32Array, count: number) {
  const result = new Float32Array(count);
  for (let i = 0; i < samples.length; i++) {
    const bin = Math.floor(i / samples.length * count);
    result[bin] = Math.max(result[bin]!, Math.abs(samples[i]!));
  }
  return result;
}

export const BAR_COUNT = 144;

// Keep at most 128 samples per bin so resolving a tight zoom reads at most 144 × 128 samples.
export function overviewPeaks(samples: Float32Array) {
  const bins = Math.max(BAR_COUNT * 16, Math.ceil(samples.length / 128));
  return peaks(samples, Math.min(samples.length, bins));
}

export function bars(waveform: Float32Array, start = 0, end = 1, samples = waveform) {
  const binsPerBar = (end - start) * waveform.length / BAR_COUNT;
  const data = binsPerBar < 1 ? samples : waveform;
  const samplesPerBar = (end - start) * samples.length / BAR_COUNT;
  // Blend in the mean square over four bins so zooming past a single bin doesn't flip the gain.
  const coverage = Math.max(0, Math.min(1, (binsPerBar - 1) / 3));
  const contrast = 0.8 * Math.max(0, Math.min(1, (samplesPerBar - 1) / 3));
  let d = "";
  for (let i = 0; i < BAR_COUNT; i++) {
    const from = Math.floor((start + i / BAR_COUNT * (end - start)) * data.length);
    const to = Math.min(data.length, Math.ceil((start + (i + 1) / BAR_COUNT * (end - start)) * data.length));
    let peak = 0;
    let sumSquares = 0;
    for (let j = from; j < to; j++) {
      const value = data[j]!;
      peak = Math.max(peak, Math.abs(value));
      sumSquares += value * value;
    }
    const meanSquare = sumSquares / Math.max(1, to - from);
    const energy = Math.min(1, (1 - coverage) * peak * peak + coverage * 2 * meanSquare);
    // Keep a visible trace of short attacks even between much louder sustained notes.
    const level = Math.sqrt(Math.min(peak, 1)) * (1 - contrast + contrast * energy);
    const h = Math.round(2 + 46 * level);
    d += `M${i + 0.5} ${50 - h}v${h * 2}`;
  }
  return d;
}

const MIN_SECONDS = 0.1;

export function initialSelection(duration: number) {
  const start = 0.25;
  const end = 0.625;
  return duration * (end - start) < MIN_SECONDS ? { start: 0, end: 1 } : { start, end };
}

export function trim(range: Selection, edge: keyof Selection, value: number, duration: number): Selection {
  const gap = Math.min(duration, MIN_SECONDS);
  return edge === "start"
    ? { start: Math.max(0, Math.min(range.end - gap, value)), end: range.end }
    : { start: range.start, end: Math.min(duration, Math.max(range.start + gap, value)) };
}

export function timestamp(seconds: number) {
  const ticks = Math.round(seconds * 100);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(ticks / 6000))}:${pad(Math.floor(ticks / 100) % 60)}.${pad(ticks % 100)}`;
}

export function playbackWindow({ start, end }: Selection, position: number, sampleRate: number, preview: boolean) {
  const first = Math.round(start * sampleRate);
  const last = Math.round(end * sampleRate);
  const cursor = first + Math.round((last - first) * position);
  if (!preview) return { from: cursor, to: last };
  // At the right edge, keep enough sound for the two short gain ramps.
  const from = Math.min(cursor, Math.max(first, last - Math.ceil(0.016 * sampleRate)));
  return { from, to: Math.min(last, from + Math.ceil(0.09 * sampleRate)) };
}
