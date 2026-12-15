import type { Clip } from "./clip";

// Six bars at 120 BPM. Swing only the even sixteenths so the kick stays on the grid.
export function phrase(): Clip {
  const sampleRate = 22050;
  const samples = new Float32Array(sampleRate * 12);
  const music = new Float32Array(samples.length);
  const sine = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i * Math.PI / 2048));
  const sin = (phase: number) => sine[phase & 4095]!;
  const stack = Float32Array.from(sine, (v, i) => v + .52 * sin(2 * i) + .35 * sin(3 * i) + .24 * sin(5 * i));
  const pitch = (note: number) => 4096 * 440 * 2 ** ((note - 69) / 12) / sampleRate;
  const chords = [
    [38, 53, 60, 64, 69], [34, 53, 57, 60, 65], [41, 52, 57, 60, 67],
    [36, 52, 55, 62, 67], [34, 53, 57, 60, 65], [33, 52, 55, 61, 65],
  ];
  let seed = 83;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1);
  const beat = sampleRate / 2;
  const drums = new Float32Array(beat * 2);
  let last = 0;
  for (let i = 0; i < drums.length; i++) {
    const t = (i % beat) / sampleRate;
    const kick = sin(4096 * (48 * t + 2.4 * (1 - Math.exp(-55 * t)))) * Math.exp(-10 * t);
    const n = noise();
    const hat = (n - last) * (t < .25 ? .046 * Math.exp(-105 * t) : .145 * Math.exp(-22 * (t - .25)));
    const clap = i < beat ? 0 : (n + last) * (.13 * Math.exp(-21 * t) + (t < .036 ? .15 * Math.exp(-260 * (t % .012)) : 0));
    drums[i] = .92 * kick + hat + clap;
    last = n;
  }

  chords.forEach((chord, bar) => {
    const at = (step: number) => Math.round(sampleRate * (2 * bar + step / 8 + (step % 2) * .013));
    for (const step of [0, 3, 6, 8, 10, 13, 15]) {
      const onset = at(step);
      const octave = step === 3 || step === 10 ? 12 : step === 15 ? 7 : 0;
      const frequency = pitch(chord[0]! + octave);
      const length = Math.round(sampleRate * (step % 2 ? .108 : .217));
      for (let i = 0; i < length && onset + i < music.length; i++) {
        const p = i * frequency;
        const env = Math.min(1, i / 96, (length - i) / 420);
        music[onset + i]! += env * (.42 * sin(p) + .14 * sin(p * 2) + .112 * sin(p * 3) * (1 - i / length));
      }
    }
    for (const step of (bar % 2 ? [2, 5, 7, 10, 14] : [0, 3, 6, 11, 14])) {
      const onset = at(step);
      const length = Math.floor(sampleRate * (step === 0 || step === 6 ? .32 : .16));
      for (let j = 1; j < chord.length; j++) {
        const frequency = pitch(chord[j]!);
        for (let i = 0; i < length && onset + i < music.length; i++) {
          const p = i * frequency;
          const env = Math.min(1, i / 140, (length - i) / 800) * (1 - .6 * i / length);
          const strings = stack[p & 4095]! + .66 * sine[(1.005 * p) & 4095]!;
          music[onset + i]! += .084 * env * strings;
        }
      }
    }
    // A pair of resonances gives the answering phrase a vowel-like attack.
    const hook = bar % 2 ? [3, 2, 1, 3] : [2, 3, 4, 2];
    for (const [j, step] of [1, 4, 9, 12].entries()) {
      const onset = at(step);
      const f = pitch(chord[hook[j]!]! + 12);
      const length = Math.round((j === 3 ? .31 : .14) * sampleRate);
      for (let i = 0; i < length && onset + i < music.length; i++) {
        const env = Math.min(i / 240, 1, (length - i) / 1200);
        const p = i * f + 35 * sin(i * 1.1);
        music[onset + i]! += .103 * env * sin(p + (1 - i / length) * (520 * sin(p) + 270 * sin(p * 3)));
      }
    }
  });

  let low = 0;
  const echo = Math.round(.375 * sampleRate);
  function mixdown(i: number) {
    const pump = Math.min(1, (i % beat) / (beat * .46));
    const sweep = .5 - .5 * sin(i * 4096 / (sampleRate * 6) + 1024);
    low += (.14 + .54 * sweep + .12 * pump) * (music[i]! - low);
    const bus = (low + .17 * (music[i - echo] ?? 0)) * (.22 + .78 * pump);
    const mix = bus + drums[i % sampleRate]!;
    samples[i] = .965 * Math.tanh(1.35 * mix) * Math.min(1, (samples.length - i) / 950);
  }
  for (let i = 0; i < samples.length; i++) mixdown(i);
  return { samples, sampleRate };
}
