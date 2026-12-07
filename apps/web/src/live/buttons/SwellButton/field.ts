/** One pass of a running-mean blur along rows or columns; cells past the edge count as empty. */
function boxPass(from: Float32Array, to: Float32Array, width: number, height: number, radius: number, vertical: boolean) {
  const lines = vertical ? width : height;
  const length = vertical ? height : width;
  const stride = vertical ? width : 1;
  const step = vertical ? 1 : width;
  const scale = 1 / (radius * 2 + 1);
  for (let line = 0; line < lines; line++) {
    const base = line * step;
    let sum = 0;
    for (let i = 0; i <= radius && i < length; i++) sum += from[base + i * stride]!;
    for (let i = 0; i < length; i++) {
      to[base + i * stride] = sum * scale;
      const enter = i + radius + 1;
      const leave = i - radius;
      if (enter < length) sum += from[base + enter * stride]!;
      if (leave >= 0) sum -= from[base + leave * stride]!;
    }
  }
}

/** A Gaussian blur of `sigma` cells, close enough from three box blurs each way. */
export function blur(coverage: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.max(0, Math.round((Math.sqrt((12 * sigma * sigma) / 3 + 1) - 1) / 2));
  let a = Float32Array.from(coverage);
  let b = new Float32Array(a.length);
  for (let pass = 0; pass < 3; pass++) {
    boxPass(a, b, width, height, radius, false);
    [a, b] = [b, a];
    boxPass(a, b, width, height, radius, true);
    [a, b] = [b, a];
  }
  return a;
}

export const SWELL_MS = 780;
export const FULL_MS = 140;
export const SETTLE_MS = 1050;

type Phase = "hold" | "swell" | "full" | "settle";

/** Where the morph stands: `fill` 0 is the word itself, 1 the whole button. */
export type Morph = { word: number; phase: Phase; at: number; from: number };

export type Pose = { word: number; fill: number };

/** Fast from the first frame, so the ink is already moving while the pressed button springs back. */
const burst = (t: number) => 1 - (1 - t) ** 2;
const easeOut = (t: number) => 1 - (1 - t) ** 4;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

export function restingMorph(word = 0, at = 0): Morph {
  return { word, phase: "hold", at, from: 0 };
}

export function poseOf(morph: Morph, now: number): Pose {
  const elapsed = Math.max(0, now - morph.at);
  if (morph.phase === "hold") return { word: morph.word, fill: 0 };
  if (morph.phase === "full") return { word: morph.word, fill: 1 };
  if (morph.phase === "swell") {
    const span = SWELL_MS * (1 - morph.from);
    const t = span > 0 ? clamp01(elapsed / span) : 1;
    return { word: morph.word, fill: morph.from + (1 - morph.from) * burst(t) };
  }
  const t = clamp01(elapsed / (SETTLE_MS * morph.from));
  return { word: morph.word, fill: morph.from * (1 - easeOut(t)) };
}

/** Moves the morph on to its next phase once the current one has run. A word holds until the next press. */
export function advance(morph: Morph, now: number, words: number): { morph: Morph; waitMs: number } {
  let next = morph;
  for (;;) {
    const elapsed = now - next.at;
    if (next.phase === "hold") {
      return { morph: next, waitMs: Infinity };
    } else if (next.phase === "swell") {
      const span = SWELL_MS * (1 - next.from);
      if (elapsed < span) return { morph: next, waitMs: 0 };
      next = { word: next.word, phase: "full", at: next.at + span, from: 1 };
    } else if (next.phase === "full") {
      if (elapsed < FULL_MS) return { morph: next, waitMs: 0 };
      next = { word: (next.word + 1) % words, phase: "settle", at: next.at + FULL_MS, from: 1 };
    } else {
      const span = SETTLE_MS * next.from;
      if (elapsed < span) return { morph: next, waitMs: 0 };
      next = restingMorph(next.word, next.at + span);
    }
  }
}

/** A press swells the word from wherever the fill stands now, so the shape never jumps. */
export function swellNow(morph: Morph, now: number): Morph {
  if (morph.phase === "swell" || morph.phase === "full") return morph;
  const { fill } = poseOf(morph, now);
  return { word: morph.word, phase: "swell", at: now, from: fill };
}

/** Turns a swell back from wherever it stands into the drain toward the next word, so a press can take hold again. */
export function drainNow(morph: Morph, now: number, words: number): Morph {
  const current = advance(morph, now, words).morph;
  if (current.phase !== "swell" && current.phase !== "full") return current;
  return { word: (current.word + 1) % words, phase: "settle", at: now, from: poseOf(current, now).fill };
}
