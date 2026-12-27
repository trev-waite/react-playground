import type { Trace } from "./trace.ts";

type Point = { readonly t: number; readonly x: number };

/** A wait between two samples: when it began and how long it lasted, in ms. */
export type Gap = { t: number; ms: number };

/** The longest run of frames moving slower than a limit: where it began and ended, and its slowest speed. */
type SlowRun = { start: Point; end: Point; ms: number; lowest: number };

/** What a stretch of a recording knows from outside its own samples. */
type Watched = {
  /** The usual time between samples: the median. */
  cadence: number;
  /** When the recording stopped, however long after the last sample. */
  end: number;
  maxGap: number;
  /** The longest waits without any frame before the first sample and after the last: frames showing it hidden still watch it. */
  before: Gap;
  after: Gap;
};

/**
 * One traced value, in the frames where it was seen, with what the checks ask
 * of it: its speeds from the real time between frames, and how well each
 * stretch of it was watched. A step `i` is the move from sample `i` to the
 * next. Samples are kept as two columns, so a stretch is a view of them and a
 * long trace costs 16 bytes a sample.
 */
export class Series {
  readonly t: Float64Array;
  readonly x: Float64Array;
  readonly last: number;
  readonly watched: Watched;
  /** The furthest the value got from where it started. */
  readonly travel: number;
  readonly direction: number;
  /** The fastest it was seen to move between two samples no more than `maxGap` apart. */
  readonly fastest: number;
  /** The steps longer than `maxGap`, in order. */
  readonly gaps: readonly number[];

  private constructor(t: Float64Array, x: Float64Array, watched: Watched, seen = 0) {
    this.t = t;
    this.x = x;
    this.last = t.length - 1;
    this.watched = watched;
    const gaps: number[] = [];
    let furthest = 0;
    let fastest = seen;
    for (let i = 0; i < this.last; i++) {
      const displacement = x[i + 1]! - x[0]!;
      if (Math.abs(displacement) > Math.abs(furthest)) furthest = displacement;
      if (this.wait(i) > watched.maxGap) gaps.push(i);
      else fastest = Math.max(fastest, Math.abs(this.speed(i)));
    }
    this.gaps = gaps;
    this.travel = Math.abs(furthest);
    this.direction = Math.sign(furthest);
    this.fastest = fastest;
  }

  /** The samples of `name`, or why there are too few to judge: fewer than `minSamples`, or a usual wait longer than `maxGap`. */
  static of(trace: Trace, name: string, maxGap: number, minSamples: number): Series | { seen: number; cadence: number } {
    const column = trace.names.indexOf(name);
    if (column < 0) throw new Error(`Curve: no value named "${name}" in the trace; it has ${trace.names.join(", ")}.`);
    const { frames, end } = trace;
    const t = new Float64Array(frames.length);
    const x = new Float64Array(frames.length);
    let seen = 0;
    let first = 0;
    let last = 0;
    for (let i = 0; i < frames.length; i++) {
      const value = frames[i]!.values[column];
      if (value == null) continue;
      if (!seen) first = i;
      last = i;
      t[seen] = frames[i]!.t;
      x[seen++] = value;
    }
    const waits = new Float64Array(Math.max(0, seen - 1));
    for (let i = 0; i < waits.length; i++) waits[i] = t[i + 1]! - t[i]!;
    const cadence = waits.sort()[waits.length >> 1] ?? Infinity;
    if (seen < minSamples || cadence > maxGap) return { seen, cadence };
    return new Series(t.subarray(0, seen), x.subarray(0, seen), { cadence, end, maxGap, before: longest(trace, 0, first), after: longest(trace, last, frames.length) });
  }

  /** How long step `i` took. */
  wait(i: number): number {
    return this.t[i + 1]! - this.t[i]!;
  }

  /** How far step `i` went, either way. */
  step(i: number): number {
    return Math.abs(this.x[i + 1]! - this.x[i]!);
  }

  /** The velocity of step `i`. */
  speed(i: number): number {
    return (this.x[i + 1]! - this.x[i]!) / this.wait(i);
  }

  point(i: number): Point {
    return { t: this.t[i]!, x: this.x[i]! };
  }

  /** The first sample that `holds`, or -1. */
  find(holds: (x: number) => boolean): number {
    return this.x.findIndex(holds);
  }

  /** The last sample that `holds`, or -1. */
  findLast(holds: (x: number) => boolean): number {
    return this.x.findLastIndex(holds);
  }

  /** The samples from `from` to `to` as a series of their own, held to the fastest speed seen anywhere in this one. */
  private stretch(from: number, to: number): Series {
    const [head, tail] = [from === 0, to === this.last];
    const none: Gap = { t: 0, ms: 0 };
    const watched = { ...this.watched, end: tail ? this.watched.end : this.t[to]!, before: head ? this.watched.before : none, after: tail ? this.watched.after : none };
    return new Series(this.t.subarray(from, to + 1), this.x.subarray(from, to + 1), watched, this.fastest);
  }

  /** The motion cut where it turned back by at least `least`: one series for each way it went, or just this one. */
  legs(least: number): Series[] {
    const { x, last } = this;
    const turns = [0];
    let [direction, low, high] = [0, 0, 0];
    for (let i = 1; i <= last; i++) {
      if (x[i]! < x[low]!) low = i;
      if (x[i]! > x[high]!) high = i;
      const turned = direction <= 0 && x[i]! - x[low]! >= least ? 1 : direction >= 0 && x[high]! - x[i]! >= least ? -1 : 0;
      if (!turned) continue;
      if (direction) turns.push(turned > 0 ? low : high);
      [direction, low, high] = [turned, i, i];
    }
    if (turns.length === 1) return [this];
    return turns.map((from, index) => this.stretch(from, turns[index + 1] ?? last));
  }

  /** Longest gap over the recording tolerance that overlaps this interval, or zero if it was fully watched. */
  widestGap(from: number, to: number): Gap {
    let gap: Gap = { t: 0, ms: 0 };
    for (let index = search(this.gaps.length, at => this.t[this.gaps[at]! + 1]! > from); index < this.gaps.length; index++) {
      const i = this.gaps[index]!;
      if (this.t[i]! >= to) break;
      if (this.wait(i) > gap.ms) gap = { t: this.t[i]!, ms: this.wait(i) };
    }
    return gap;
  }

  /** The longest wait without a frame before the first sample, if it is longer than `maxGap`: an unwatched start where the value could have moved already. */
  head(): Gap | undefined {
    return this.watched.before.ms > this.watched.maxGap ? this.watched.before : undefined;
  }

  /** The longest wait without a frame after the last sample, if it is longer than `maxGap`: an unwatched tail where the value could have moved on. */
  tail(): Gap | undefined {
    return this.watched.after.ms > this.watched.maxGap ? this.watched.after : undefined;
  }

  /** Whether step `i` went faster on average than anything seen, so nothing bounds what it hid. */
  unbounded(i: number): boolean {
    return this.step(i) / this.wait(i) > this.fastest;
  }

  /** How much further than it went the value could have gone in step `i`, at the fastest speed seen. */
  spare(i: number): number {
    return this.unbounded(i) ? Infinity : this.fastest * this.wait(i) - this.step(i);
  }

  /**
   * The first wait longer than `maxGap` that could hold a defect. Checks bound
   * what a gap hides by `fastest` in `hides(i)`, assuming nothing in it moved
   * faster than anything seen. A gap that moved faster on average than that has
   * no such bound, so it could hide anything.
   */
  blind(hides: (i: number) => boolean, from = -Infinity): Gap | undefined {
    const found = this.gaps.find(i => this.t[i]! >= from && (this.unbounded(i) || hides(i)));
    return found === undefined ? undefined : { t: this.t[found]!, ms: this.wait(found) };
  }

  /**
   * Each spell in which every window of at least `windowMs` ending at a sample moved slower along `direction` than
   * `limit`, by the real time between samples, however uneven: from the start of its first window to the end of its last.
   */
  slowSpells(windowMs: number, direction: number, limit: number): { from: number; to: number }[] {
    const { t, x, last } = this;
    const spells: { from: number; to: number }[] = [];
    let start = 0;
    let wasSlow = false;
    for (let i = 0; i <= last; i++) {
      while (start < last && t[i]! - t[start + 1]! >= windowMs) start++;
      const ms = t[i]! - t[start]!;
      if (ms < windowMs) continue;
      const slow = ((x[i]! - x[start]!) / ms) * direction < limit;
      if (slow && wasSlow) spells.at(-1)!.to = t[i]!;
      else if (slow) spells.push({ from: t[start]!, to: t[i]! });
      wasSlow = slow;
    }
    return spells;
  }

  /** Distance along the path between two samples, including reversals. */
  travelled(start: number, end: number): number {
    let distance = 0;
    for (let i = start; i < end; i++) distance += this.step(i);
    return distance;
  }

  /** The first sample at `time` or later. */
  firstAtOrAfter(time: number): number {
    return search(this.t.length, i => this.t[i]! >= time);
  }

  /** The longest run of frames from `from` to `to` whose speed along `direction` stays below `limit`. */
  longestSlow(from: number, to: number, direction: number, limit: number): SlowRun {
    const { t } = this;
    let [bestStart, bestEnd, bestLowest] = [0, 0, 0];
    let start = -1;
    let lowest = 0;
    // A noisy trace can have thousands of short slow spells, so seek directly to each one.
    for (let i = this.firstAtOrAfter(from); i < this.last && t[i + 1]! <= to; i++) {
      const speed = this.speed(i) * direction;
      if (speed >= limit) {
        start = -1;
        continue;
      }
      if (start < 0) [start, lowest] = [i, speed];
      lowest = Math.min(lowest, speed);
      if (t[i + 1]! - t[start]! > t[bestEnd]! - t[bestStart]!) [bestStart, bestEnd, bestLowest] = [start, i + 1, lowest];
    }
    return { start: this.point(bestStart), end: this.point(bestEnd), ms: t[bestEnd]! - t[bestStart]!, lowest: bestLowest };
  }
}

/** The first of `count` places in order from which `holds` is true, or `count`. */
function search(count: number, holds: (at: number) => boolean): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (holds(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** Includes the wait to the end of the recording when the range runs past the last frame. */
function longest(trace: Trace, start: number, end: number): Gap {
  let gap: Gap = { t: 0, ms: 0 };
  for (let i = start; i < end; i++) {
    const t = trace.frames[i]!.t;
    const ms = (trace.frames[i + 1]?.t ?? trace.end) - t;
    if (ms > gap.ms) gap = { t, ms };
  }
  return gap;
}
