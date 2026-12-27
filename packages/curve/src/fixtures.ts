import { analyze, parseTrace, type Check, type Finding, type Trace } from "./index.ts";

/** Motions and frame timings for the tests, made up so each shows one thing. */

export type Motion = (t: number) => number | null;

/** `x` sampled at each of `times`, with the action done at `actionEnd` and sampling stopped at `end`. */
export function trace(x: Motion, times: number[], actionEnd = 0, end = times.at(-1) ?? 0): Trace {
  return parseTrace({ version: 1, names: ["x"], actionEnd, end, frames: times.map(t => ({ t, values: [x(t)] })) });
}

/** Frames every `ms` to `until`, leaving out any `dropped` picks. */
export function frames(until: number, ms = 1000 / 60, dropped: (index: number) => boolean = () => false): number[] {
  return Array.from({ length: Math.floor(until / ms) + 1 }, (_, index) => index * ms).filter((_, index) => !dropped(index));
}

/** Frames 8 and 25 ms apart in turn, as a busy runner paints them. */
export function uneven(until: number): number[] {
  const times = [0];
  while (times.at(-1)! < until) times.push(times.at(-1)! + (times.length % 2 ? 8 : 25));
  return times;
}

/** Leaves out the frames from `from` to `to`, as a stalled page does. */
export const without = (times: number[], from: number, to: number) => times.filter(t => t < from || t > to);

type Shape = (t: number) => number;

export const smooth: Shape = t => t * t * (3 - 2 * t);
const clamp = (t: number) => Math.min(1, Math.max(0, t));

/** 0 to 100 over 400 ms from 100 ms, eased in and out, then held. */
export const glide: Shape = t => 100 * smooth(clamp((t - 100) / 400));
/** The same, but stopped at 40 for 150 ms on the way. */
export const stalls: Shape = t => (t < 250 ? glide(t) * (40 / glide(250)) : t < 400 ? 40 : 40 + 60 * smooth(clamp((t - 400) / 250)));
/** An underdamped spring from 0 to 100 that peaks near 106.7 at 141 ms and rings down. */
export const spring: Shape = t => 100 - 100 * Math.exp(-t / 60) * Math.cos(t / 60);
/** Eases toward 100 but stops at 95, then jumps the rest of the way. */
export const snapped: Shape = t => (t < 500 ? 95 * smooth(clamp(t / 450)) : 100);
/** A glide with its middle cut out: it teleports 40 of the way at 300 ms, at the speed it had on both sides. */
export const teleports: Shape = t => 0.6 * glide(t) + (t < 300 ? 0 : 40);
/** Out to 100 and back, stopped at 50 for 200 ms on the way back. */
export const pausedBack: Shape = t => 100 * smooth(clamp(t / 300)) - 50 * smooth(clamp((t - 300) / 150)) - 50 * smooth(clamp((t - 650) / 200));
export const still: Shape = () => 0;

/** The one finding of `check` on `x` sampled at `times`. */
export function one(x: Motion, times: number[], check: Check, actionEnd = 0): Finding {
  return analyze(trace(x, times, actionEnd), [check])[0]!;
}
