import type { Trace } from "./trace.ts";

export type Point = { readonly t: number; readonly x: number };

/** A wait between two samples: when it began and how long it lasted, in ms. */
export type Gap = { t: number; ms: number };

/** A stretch of time with the average velocity over it. */
type Span = { from: number; to: number; speed: number };

/** The longest run of frames moving slower than a limit: where it began and ended, and its slowest speed. */
type SlowRun = { start: Point; end: Point; ms: number; lowest: number };

/**
 * One traced value, in the frames where it was seen, with what the checks ask
 * of it: its speeds from the real time between frames, and how well each
 * stretch of it was watched.
 */
export class Series {
  readonly first: Point;
  readonly last: Point;
  /** The usual time between samples: the median. */
  readonly cadence: number;
  /** The furthest the value got from where it started. */
  readonly travel: number;
  /** The fastest it was seen to move between two samples no more than `maxGap` apart. */
  readonly fastest: number;

  readonly points: readonly Point[];
  readonly gaps: (readonly [Point, Point])[] = [];
  /** When the recording stopped, however long after the last sample. */
  readonly end: number;
  readonly maxGap: number;
  /** The longest waits without any frame before the first sample and after the last: frames showing it hidden still watch it. */
  private readonly unseen: { before: Gap; after: Gap };

  private constructor(points: readonly Point[], cadence: number, end: number, maxGap: number, unseen: { before: Gap; after: Gap }) {
    this.points = points;
    this.end = end;
    this.maxGap = maxGap;
    this.unseen = unseen;
    this.first = points[0]!;
    this.last = points.at(-1)!;
    this.cadence = cadence;
    let travel = 0;
    let fastest = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      travel = Math.max(travel, Math.abs(b.x - this.first.x));
      if (b.t - a.t > maxGap) this.gaps.push([a, b]);
      else fastest = Math.max(fastest, Math.abs(b.x - a.x) / (b.t - a.t));
    }
    this.travel = travel;
    this.fastest = fastest;
  }

  /** The samples of `name`, or why there are too few to judge: fewer than `minSamples`, or a usual wait longer than `maxGap`. */
  static of(trace: Trace, name: string, maxGap: number, minSamples: number): Series | { seen: number; cadence: number } {
    const column = trace.names.indexOf(name);
    if (column < 0) throw new Error(`Curve: no value named "${name}" in the trace; it has ${trace.names.join(", ")}.`);
    const points: Point[] = [];
    const intervals: number[] = [];
    let first = 0;
    let last = 0;
    for (let i = 0; i < trace.frames.length; i++) {
      const { t, values } = trace.frames[i]!;
      const x = values[column];
      if (x == null) continue;
      if (points.length) intervals.push(t - points[points.length - 1]!.t);
      else first = i;
      last = i;
      points.push({ t, x });
    }
    const cadence = intervals.sort((a, b) => a - b)[intervals.length >> 1] ?? Infinity;
    if (points.length < minSamples || cadence > maxGap) return { seen: points.length, cadence };
    const before = longest(trace, 0, first);
    const after = longest(trace, last, trace.frames.length);
    return new Series(points, cadence, trace.end, maxGap, { before, after });
  }

  /** Each sample with the one after it. */
  pairs(start = 0, end = this.points.length - 1): (readonly [Point, Point])[] {
    return this.points.slice(start, end).map((a, index) => [a, this.points[start + index + 1]!] as const);
  }

  /** Whether the value stayed within `within` of where it started. */
  still(within: number): boolean {
    return this.travel <= within;
  }

  /** The longest wait between samples that overlaps `from` to `to`. */
  widest(from: number, to: number): Gap {
    let gap: Gap = { t: 0, ms: 0 };
    for (let i = Math.max(1, this.firstAtOrAfter(from)); i < this.points.length; i++) {
      const a = this.points[i - 1]!.t;
      const b = this.points[i]!.t;
      if (a >= to) break;
      if (b > from && b - a > gap.ms) gap = { t: a, ms: b - a };
    }
    return gap;
  }

  /** The longest wait without a frame before the first sample, if it is longer than `maxGap`: an unwatched start where the value could have moved already. */
  head(): Gap | undefined {
    return this.unseen.before.ms > this.maxGap ? this.unseen.before : undefined;
  }

  /** The longest wait without a frame after the last sample, if it is longer than `maxGap`: an unwatched tail where the value could have moved on. */
  tail(): Gap | undefined {
    return this.unseen.after.ms > this.maxGap ? this.unseen.after : undefined;
  }

  /**
   * The first wait longer than `maxGap` that could hold a defect. Checks bound
   * what a gap hides by `fastest` in `hides(a, b)`, assuming nothing in it moved
   * faster than anything seen. A gap that moved faster on average than that has
   * no such bound, so it could hide anything.
   */
  blind(hides: (a: Point, b: Point) => boolean, from = -Infinity): Gap | undefined {
    const found = this.gaps.find(([a, b]) => a.t >= from && (Math.abs(b.x - a.x) / (b.t - a.t) > this.fastest || hides(a, b)));
    return found && { t: found[0].t, ms: found[1].t - found[0].t };
  }

  /** Velocity over each span of at least `windowMs` ending at a sample, from the real time between them, however uneven. */
  windowed(windowMs: number, until = this.points.length): Span[] {
    const spans: Span[] = [];
    let start = 0;
    for (let i = 0; i < until; i++) {
      const end = this.points[i]!;
      while (start + 1 < until && end.t - this.points[start + 1]!.t >= windowMs) start++;
      const begin = this.points[start]!;
      if (end.t - begin.t >= windowMs) spans.push({ from: begin.t, to: end.t, speed: (end.x - begin.x) / (end.t - begin.t) });
    }
    return spans;
  }

  /** Distance along the path between two sample indices, including reversals. */
  travelled(start: number, end: number): number {
    let distance = 0;
    for (let i = start; i < end; i++) distance += Math.abs(this.points[i + 1]!.x - this.points[i]!.x);
    return distance;
  }

  // A noisy trace can have thousands of short slow spells. Seek directly to each one.
  private firstAtOrAfter(time: number): number {
    let low = 0;
    let high = this.points.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (this.points[mid]!.t < time) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  /** The longest run of frames from `from` to `to` whose speed along `direction` stays below `limit`. */
  longestSlow(from: number, to: number, direction: number, limit: number): SlowRun {
    let best: SlowRun = { start: this.first, end: this.first, ms: 0, lowest: 0 };
    let run: { start: Point; lowest: number } | null = null;
    for (let i = this.firstAtOrAfter(from); i + 1 < this.points.length; i++) {
      const a = this.points[i]!;
      const b = this.points[i + 1]!;
      if (b.t > to) break;
      const speed = ((b.x - a.x) / (b.t - a.t)) * direction;
      if (speed >= limit) {
        run = null;
        continue;
      }
      run ??= { start: a, lowest: speed };
      run.lowest = Math.min(run.lowest, speed);
      if (b.t - run.start.t > best.ms) best = { start: run.start, end: b, ms: b.t - run.start.t, lowest: run.lowest };
    }
    return best;
  }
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
