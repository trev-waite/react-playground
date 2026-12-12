export type Clip = { samples: Float32Array; sampleRate: number };
export type Selection = { start: number; end: number };

// A short electric piano phrase, generated locally so the example travels with the component.
export function phrase(): Clip {
  const sampleRate = 22050;
  const samples = new Float32Array(sampleRate * 12);
  const sine = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i * Math.PI / 2048));
  const melody = [
    62, 69, 73, 76, 81, 78, 76, 73, 59, 66, 71, 74, 78, 76, 73, 69,
    55, 62, 69, 71, 74, 78, 76, 71, 57, 64, 69, 73, 76, 73, 69, 62,
  ];
  const strikes = [0, 0.5, 0.75, 1, 1.5, 1.875, 2.25, 2.5];
  const levels = [
    0.84, 0.45, 0.24, 0.52, 0.72, 0.34, 0.48, 0.18, 0.7, 0.32, 0.58, 0.74, 0.94, 0.5, 0.3, 0.12,
    0.94, 0.58, 0.7, 0.36, 0.5, 0.34, 0.54, 0.42, 0.75, 0.28, 0.47, 0.52, 0.7, 0.21, 0.16, 0.38,
  ];
  melody.forEach((note, index) => {
    const beat = index % 8;
    const onset = Math.round((Math.floor(index / 8) * 3 + strikes[beat]!) * sampleRate);
    const omega = sine.length * 440 * 2 ** ((note - 69) / 12) / sampleRate;
    let level = levels[index]! * 0.62;
    const decay = Math.exp(-(beat === 0 ? 4.3 : 7.2) / sampleRate);
    for (let i = 0; i < sampleRate * 1.5 && onset + i < samples.length; i++) {
      const phase = i * omega;
      const envelope = level * Math.min(1, i / 350, (samples.length - onset - i) / 900);
      samples[onset + i]! += envelope * (sine[phase & 4095]! + 0.32 * sine[(phase * 2.005) & 4095]! + level * sine[(phase * 3) & 4095]!);
      level *= decay;
    }
  });
  return { samples, sampleRate };
}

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
  const data = (end - start) * waveform.length < BAR_COUNT ? samples : waveform;
  let d = "";
  for (let i = 0; i < BAR_COUNT; i++) {
    const from = Math.floor((start + i / BAR_COUNT * (end - start)) * data.length);
    const to = Math.ceil((start + (i + 1) / BAR_COUNT * (end - start)) * data.length);
    let peak = 0;
    for (let j = from; j < Math.min(data.length, to); j++) peak = Math.max(peak, Math.abs(data[j]!));
    const h = Math.round(2 + 46 * Math.sqrt(Math.min(peak, 1)));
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
