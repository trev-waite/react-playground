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

  private constructor(
    readonly points: readonly Point[],
    /** When the recording stopped, however long after the last sample. */
    readonly end: number,
    readonly maxGap: number,
    /** The longest wait without any frame after the last sample: frames showing it hidden still watch it. */
    private readonly after: Gap,
  ) {
    this.first = points[0]!;
    this.last = points.at(-1)!;
    this.cadence = median(this.pairs().map(([a, b]) => b.t - a.t));
    this.travel = Math.max(...points.map(({ x }) => Math.abs(x - this.first.x)));
    this.fastest = Math.max(0, ...this.pairs().filter(([a, b]) => b.t - a.t <= maxGap).map(([a, b]) => Math.abs(b.x - a.x) / (b.t - a.t)));
  }

  /** The samples of `name`, or why there are too few to judge: fewer than `minSamples`, or a usual wait longer than `maxGap`. */
  static of(trace: Trace, name: string, maxGap: number, minSamples: number): Series | { seen: number; cadence: number } {
    const column = trace.names.indexOf(name);
    if (column < 0) throw new Error(`Curve: no value named "${name}" in the trace; it has ${trace.names.join(", ")}.`);
    const points = trace.frames.flatMap(({ t, values }): Point[] => {
      const x = values[column];
      return x == null ? [] : [{ t, x }];
    });
    const cadence = median(points.slice(1).map((point, index) => point.t - points[index]!.t));
    if (points.length < minSamples || cadence > maxGap) return { seen: points.length, cadence };
    const times = [...trace.frames.map(({ t }) => t).filter(t => t >= points.at(-1)!.t), trace.end];
    const after = times.slice(1).reduce((gap, t, index) => (t - times[index]! > gap.ms ? { t: times[index]!, ms: t - times[index]! } : gap), { t: 0, ms: 0 });
    return new Series(points, trace.end, maxGap, after);
  }

  /** Each sample with the one after it. */
  pairs(): (readonly [Point, Point])[] {
    return this.points.slice(1).map((b, index) => [this.points[index]!, b] as const);
  }

  /** Whether the value stayed within `within` of where it started. */
  still(within: number): boolean {
    return this.points.every(({ x }) => Math.abs(x - this.first.x) <= within);
  }

  /** The longest wait between samples that overlaps `from` to `to`. */
  widest(from: number, to: number): Gap {
    let gap: Gap = { t: 0, ms: 0 };
    for (const [a, b] of this.pairs()) if (b.t > from && a.t < to && b.t - a.t > gap.ms) gap = { t: a.t, ms: b.t - a.t };
    return gap;
  }

  /** The longest wait without a frame after the last sample, if it is longer than `maxGap`: an unwatched tail where the value could have moved on. */
  tail(): Gap | undefined {
    return this.after.ms > this.maxGap ? this.after : undefined;
  }

  /**
   * The first wait longer than `maxGap` that could hold a defect. Checks bound
   * what a gap hides by `fastest` in `hides(a, b)`, assuming nothing in it moved
   * faster than anything seen. A gap that moved faster on average than that has
   * no such bound, so it could hide anything.
   */
  blind(hides: (a: Point, b: Point) => boolean): Gap | undefined {
    const found = this.pairs().find(([a, b]) => b.t - a.t > this.maxGap && (Math.abs(b.x - a.x) / (b.t - a.t) > this.fastest || hides(a, b)));
    return found && { t: found[0].t, ms: found[1].t - found[0].t };
  }

  /** Velocity over each span of at least `windowMs` ending at a sample, from the real time between them, however uneven. */
  windowed(windowMs: number, until = this.points.length): Span[] {
    const spans: Span[] = [];
    let start = 0;
    for (const end of this.points.slice(0, until)) {
      while (start + 1 < until && end.t - this.points[start + 1]!.t >= windowMs) start++;
      const begin = this.points[start]!;
      if (end.t - begin.t >= windowMs) spans.push({ from: begin.t, to: end.t, speed: (end.x - begin.x) / (end.t - begin.t) });
    }
    return spans;
  }

  /** How long the frames ending at (`step` -1) or starting from (`step` 1) the sample `at` stay below `limit` along `direction`. */
  slowFor(at: Point, step: 1 | -1, direction: number, limit: number): number {
    let index = this.points.indexOf(at);
    for (;;) {
      const [a, b] = step > 0 ? [this.points[index], this.points[index + 1]] : [this.points[index - 1], this.points[index]];
      if (!a || !b || ((b.x - a.x) / (b.t - a.t)) * direction >= limit) return Math.abs(this.points[index]!.t - at.t);
      index += step;
    }
  }

  /** The longest run of frames from `from` to `to` whose speed along `direction` stays below `limit`. */
  longestSlow(from: number, to: number, direction: number, limit: number): SlowRun {
    let best: SlowRun = { start: this.first, end: this.first, ms: 0, lowest: 0 };
    let run: { start: Point; lowest: number } | null = null;
    for (const [a, b] of this.pairs()) {
      const speed = ((b.x - a.x) / (b.t - a.t)) * direction;
      if (a.t < from || b.t > to || speed >= limit) {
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

function median(values: number[]): number {
  return values.toSorted((a, b) => a - b)[values.length >> 1] ?? Infinity;
}
