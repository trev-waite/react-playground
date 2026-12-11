import { largest, type Gap, type Point, type Series } from "./series.ts";

/**
 * Every check names one track. `maxGapMs` (default 50) is the longest
 * wait between samples that still counts as watching: a defect that could
 * fall inside a longer one is inconclusive, never a pass or a fail.
 */
type On = { track: string; maxGapMs?: number };

/** Speed along the motion, measured over `windowMs` (or `forMs`, if shorter), stays below `slowerThan` of its average pace for less than `forMs` between two moves that each cover `minMoveShare` of the travel. */
export type Stall = On & { check: "stall"; slowerThan?: number; forMs?: number; minMoveShare?: number; windowMs?: number };
/** The last step into `to ± within` is no bigger than `allowedStep`, or than `allowedSpeedup` what the speed over the `windowMs` before it covers in a normal frame. */
export type Snap = On & { check: "snap"; to: number; within: number; allowedStep?: number; allowedSpeedup?: number; windowMs?: number };
/** The value is in `to ± within` at the first frame at or after `byMs` (when the action resolved, unless set) and stays there to the end. */
export type Settle = On & { check: "settle"; to: number; within: number; byMs?: number };
/** The value goes no further than `max` past `to`. */
export type Overshoot = On & { check: "overshoot"; to: number; max: number };

/** One question about one track; `check` names which. */
export type Check = Stall | Snap | Settle | Overshoot;

type NumberKeys<C> = C extends unknown ? { [K in keyof C]-?: NonNullable<C[K]> extends number ? K : never }[keyof C] : never;

/** What each number a check takes must be. The type makes every new option say. */
const OPTIONS = {
  maxGapMs: [v => v > 0, "more than 0 ms"],
  slowerThan: [v => v > 0 && v < 1, "between 0 and 1"],
  forMs: [v => v > 0, "more than 0 ms"],
  minMoveShare: [v => v > 0 && v <= 0.5, "more than 0 and at most 0.5"],
  windowMs: [v => v > 0, "more than 0 ms"],
  to: [() => true, "a number"],
  within: [v => v >= 0, "0 or more"],
  allowedStep: [v => v >= 0, "0 or more"],
  allowedSpeedup: [v => v > 0, "more than 0"],
  byMs: [v => v >= 0, "a time of 0 ms or later"],
  max: [v => v >= 0, "0 or more"],
} satisfies Record<NumberKeys<Check>, [(value: number) => boolean, string]>;

/** Throws on an option no motion could meet, naming it, rather than judging with it. */
export function validate(check: Check): void {
  for (const [name, [holds, expected]] of Object.entries(OPTIONS)) {
    const value: unknown = check[name as keyof Check];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || !holds(value)) {
      throw new Error(`Curve: ${check.check} on "${check.track}" needs ${name} ${expected}; got ${String(value)}.`);
    }
  }
}

/** Why a check failed: the defect it saw. */
export type FailReason = "stall" | "snap" | "overshoot" | "outside-band" | "late" | "never-moved";
/** Why a check could not tell: what it was missing. */
export type InconclusiveReason = "few-samples" | "coarse-frames" | "gap" | "dropped-frame" | "never-landed" | "started-on-target" | "unseen-at-deadline";

/** Whether a check held, and if not, why: a status that can't carry the wrong kind of reason. */
export type Outcome = { status: "pass" } | { status: "fail"; reason: FailReason } | { status: "inconclusive"; reason: InconclusiveReason };

/** The numbers behind an outcome: when (ms since the first sample), what was observed, and the limit it was held to. */
export type Measure = { at: number | null; observed: number | null; limit: number | null };

/** What a check found, and `says`, the explanation that becomes the finding's message. */
export type Verdict = Outcome & Measure & { says: string };

const pass = (at: number | null, observed: number | null, limit: number | null, says: string): Verdict => ({ status: "pass", at, observed, limit, says });
const fail = (reason: FailReason, at: number | null, observed: number | null, limit: number | null, says: string): Verdict => ({ status: "fail", reason, at, observed, limit, says });
const unsure = (reason: InconclusiveReason, at: number | null, observed: number | null, limit: number | null, says: string): Verdict => ({ status: "inconclusive", reason, at, observed, limit, says });

const unseen = (series: Series, gap: Gap, where: string) =>
  unsure("gap", gap.t, gap.ms, series.maxGap, `no sample for ${ms(gap.ms)} from ${ms(gap.t)}, longer than ${ms(series.maxGap)}, where ${where}`);
/** Frames further apart than half of `maxGap` blur a stop or a jump into the motion beside it. */
const coarse = (series: Series) =>
  series.cadence > series.maxGap / 2
    ? unsure("coarse-frames", null, series.cadence, series.maxGap / 2, `frames came ${ms(series.cadence)} apart at the median; telling a stop or a jump from smooth motion needs them at most ${ms(series.maxGap / 2)} apart`)
    : undefined;
/** No movement is a failure only when every moment was watched: a move and its return could fit in a gap. */
const neverMoved = (series: Series, expected: string) => {
  const gap = [series.head(), series.tail()].reduce<Gap>((widest, next) => (next && next.ms > widest.ms ? next : widest), series.widest(series.first.t, series.end));
  if (gap.ms > series.maxGap) return unseen(series, gap, "a move and its return could fit");
  return fail("never-moved", series.last.t, series.first.x, null, `never moved from ${num(series.first.x)}; expected ${expected}`);
};

export function stall(series: Series, options: Stall): Verdict {
  const { points, first, last, travel, fastest, maxGap } = series;
  const slowerThan = options.slowerThan ?? 0.15;
  const far = points.reduce((best, point) => (Math.abs(point.x - first.x) > Math.abs(best.x - first.x) ? point : best));
  const direction = Math.sign(far.x - first.x);
  if (direction === 0) return neverMoved(series, "a motion");
  const blurred = coarse(series);
  if (blurred) return blurred;
  // The motion's own pace, from leaving its start to coming to rest: a stop falls far below it, a slow phase does not.
  const pairs = series.pairs();
  const departed = Math.max(0, points.findIndex(({ x }) => Math.abs(x - first.x) > travel / 100) - 1);
  const arrived = points.findLastIndex(({ x }) => Math.abs(x - last.x) > travel / 100) + 1;
  const path = pairs.slice(departed, arrived).reduce((sum, [a, b]) => sum + Math.abs(b.x - a.x), 0);
  const pace = path / (points[arrived]!.t - points[departed]!.t);
  const verdict = findStall(series, options, direction, slowerThan * pace, pace);
  if (verdict.status !== "pass") return verdict;

  // What a gap hid could change the motion itself. It could have gone further the other way than it went this way, and
  // turned it round; or moved more, or left later and come to rest sooner, so its pace was faster and more of it slow.
  const gaps = pairs.filter(([a, b]) => b.t - a.t > maxGap);
  if (!gaps.length) return verdict;
  const spare = ([a, b]: readonly [Point, Point]) => (Math.abs(b.x - a.x) / (b.t - a.t) > fastest ? Infinity : fastest * (b.t - a.t) - Math.abs(b.x - a.x));
  const back = largest(gaps.map(([a, b]) => Math.max(-(a.x - first.x) * direction, -(b.x - first.x) * direction) + spare([a, b]) / 2));
  const widest = series.widest(first.t, last.t);
  if (back >= Math.abs(far.x - first.x)) return unseen(series, widest, "the motion could have gone further the other way");
  const hidden = pairs.slice(departed, arrived).reduce((sum, pair) => sum + (pair[1].t - pair[0].t > maxGap ? spare(pair) : 0), 0);
  const [leaving, left] = [points[departed]!, points[departed + 1]!];
  const [resting, rested] = [points[arrived - 1]!, points[arrived]!];
  const start = left.t - leaving.t > maxGap ? left.t - Math.abs(left.x - leaving.x) / fastest : leaving.t;
  const stop = rested.t - resting.t > maxGap ? resting.t + Math.abs(rested.x - resting.x) / fastest : rested.t;
  const fastestPace = (path + hidden) / Math.max(stop - start, Number.MIN_VALUE);
  if (findStall(series, options, direction, slowerThan * fastestPace, fastestPace).status !== "pass") return unseen(series, widest, "the motion's pace, and so how slow a pause is, depends on what it hid");
  return verdict;
}

/** Whether the motion paused between moves, below `slowBelow` along `direction`, seen or possibly hidden in a gap. */
function findStall(series: Series, { slowerThan = 0.15, forMs = 48, minMoveShare = 0.1, windowMs = 48 }: Stall, direction: number, slowBelow: number, pace: number): Verdict {
  const { first, last, travel, fastest } = series;
  // A window longer than the dip would blur it into the motion on either side.
  const window = Math.min(windowMs, forMs);
  const speeds = series.windowed(window).map(span => ({ ...span, speed: span.speed * direction }));
  for (let index = 0; index < speeds.length; index++) {
    if (speeds[index]!.speed >= slowBelow) continue;
    let end = index;
    while (end + 1 < speeds.length && speeds[end + 1]!.speed < slowBelow) end++;
    // The windows find a slow spell; the frames time it, so it is neither stretched to a window's length
    // nor cut short where a window edge mixed a held frame in with the move beside it.
    const slow = series.longestSlow(speeds[index]!.from - window, speeds[end]!.to + window, direction, slowBelow);
    index = end;
    if (slow.ms < forMs) continue;
    // The wait before a motion and the hold after it are slow too; a dip has a real move on each side.
    const before = (slow.start.x - first.x) * direction;
    const after = (last.x - slow.end.x) * direction;
    if (before < minMoveShare * travel || after < minMoveShare * travel) continue;
    const gap = series.widest(slow.start.t, slow.end.t);
    if (gap.ms > series.maxGap) return unseen(series, gap, "the motion seemed to pause");
    const low = Math.max(0, slow.lowest / pace);
    return fail(
      "stall",
      slow.start.t,
      low,
      slowerThan,
      `speed fell to ${pct(low)} of its average at ${ms(slow.start.t)} for ${ms(slow.ms)} after moving ${num(before)}, then it moved ${num(after)} more; limit ${pct(slowerThan)} for ${ms(forMs)}`,
    );
  }
  // Where a pause could hide: slow frames count in full, and a gap for the time it had spare after moving the rest of its
  // distance at the fastest speed seen, creeping at the dip's speed (all of it, if it moved faster than anything seen).
  // A pause runs on across gaps and the slow frames between them, and needs a real move on each side of somewhere in it:
  // `high` is the furthest along the run could have been, and `low` the least.
  const along = (x: number) => (x - first.x) * direction;
  const pairs = series.pairs();
  const spares = pairs.map(([a, b]) => {
    const [dt, moved] = [b.t - a.t, Math.abs(b.x - a.x)];
    if (along(b.x) - along(a.x) < slowBelow * dt) return dt;
    return dt <= series.maxGap ? 0 : moved / dt > fastest ? dt : Math.min(dt, (fastest * dt - moved) / (fastest - slowBelow));
  });
  // The most slow time that could run on from the start of each pair: through each pair slow all through, into the next one,
  // and into an unwatched end.
  const onward = [...pairs.map(() => 0), series.tail()?.ms ?? 0];
  for (let index = pairs.length - 1; index >= 0; index--) {
    const [a, b] = pairs[index]!;
    onward[index] = spares[index]! + (spares[index] === b.t - a.t ? onward[index + 1]! : 0);
  }
  // A gap can swing past its ends, but moving backwards is slow, so a pause out there takes in the trip back. Going out at
  // the fastest speed seen, `slow` ms before the end it returns to, it gets furthest when the trip out and back meet; at least
  // `need` of the pause must fall in the gap. Without bound, if the gap moved faster than anything seen.
  const swing = (out: number, back: number, dt: number, need: number) => {
    if (need > dt) return -Infinity;
    const meet = fastest > 0 ? (out - back + fastest * dt) / (2 * fastest) : 0;
    const slow = Math.min(dt, Math.max(need, 0, meet));
    return Math.min(out + fastest * (dt - slow), back + fastest * slow);
  };
  const unbounded = (a: Point, b: Point) => Math.abs(b.x - a.x) / (b.t - a.t) > fastest;
  /** Furthest along a pause could start in a gap, holding on through what may follow it. */
  const startsBy = (a: Point, b: Point, after: number) => (unbounded(a, b) ? Infinity : swing(along(a.x), along(b.x), b.t - a.t, forMs - after));
  /** Least far along a pause could end in a gap, having run since what came before it. */
  const endsBy = (a: Point, b: Point, before: number) => (unbounded(a, b) ? -Infinity : -swing(-along(b.x), -along(a.x), b.t - a.t, forMs - before));
  type Run = { ms: number; low: number; high: number; gap?: Gap };
  let run: Run = { ms: 0, low: 0, high: 0 };
  for (const [index, [a, b]] of pairs.entries()) {
    const [dt, spare] = [b.t - a.t, spares[index]!];
    const own = dt > series.maxGap && spare > 0 ? { t: a.t, ms: dt } : undefined;
    const [low, high] = run.ms ? [run.low, run.high] : [along(a.x), along(a.x)];
    const out = own ? startsBy(a, b, onward[index + 1]!) : -Infinity;
    const reach = { low: Math.min(low, along(a.x), along(b.x), own ? endsBy(a, b, run.ms) : Infinity), high: Math.max(high, along(spare === dt ? b.x : a.x), out) };
    const gap = run.gap ?? own;
    if (gap && run.ms + spare >= forMs && Math.min(reach.high, along(last.x) - reach.low) >= minMoveShare * travel) return unseen(series, gap, "a pause between moves could hide");
    run = spare === dt ? { ms: run.ms + dt, ...reach, gap } : { ms: spare, low: Math.min(along(b.x), own ? endsBy(a, b, 0) : Infinity), high: Math.max(along(b.x), out), gap: own };
  }
  const tail = series.tail();
  if (tail && run.ms + tail.ms - (minMoveShare * travel) / fastest >= forMs && along(last.x) >= minMoveShare * travel) return unseen(series, tail, "a pause and a second move could follow");
  return pass(null, null, slowerThan, `one continuous motion: never below ${pct(slowerThan)} of its average speed for ${ms(forMs)} between moves`);
}

export function overshoot(series: Series, { to, max }: Overshoot): Verdict {
  const { points, first, fastest } = series;
  const direction = Math.sign(to - first.x);
  if (direction === 0) return unsure("started-on-target", first.t, first.x, to, `starts at its target ${num(to)}, so it has no direction to overshoot in`);
  if (series.still(0)) return neverMoved(series, `it to move to ${num(to)}`);
  const peak = points.reduce((best, point) => ((point.x - to) * direction > (best.x - to) * direction ? point : best));
  const past = Math.max(0, (peak.x - to) * direction);
  if (past > max) return fail("overshoot", peak.t, past, max, `went ${num(past)} past ${num(to)} at ${ms(peak.t)}; limit ${num(max)}`);
  // Out and back inside a gap, the value goes at most half of what the spare speed covers beyond the further end.
  const gap = series.blind((a, b) => Math.max((a.x - to) * direction, (b.x - to) * direction) + (fastest * (b.t - a.t) - Math.abs(b.x - a.x)) / 2 > max);
  if (gap) return unseen(series, gap, "an unseen overshoot could peak");
  // After the last sample nothing brings it back, so an unwatched tail could carry it the whole way.
  const tail = series.tail();
  if (tail && (series.last.x - to) * direction + fastest * tail.ms > max) return unseen(series, tail, "an unseen overshoot could peak");
  return pass(peak.t, past, max, `went ${num(past)} past ${num(to)}; limit ${num(max)}`);
}

export function snap(series: Series, { to, within, allowedStep = 2 * within, allowedSpeedup = 3, windowMs = 48 }: Snap): Verdict {
  const { points, first, last, cadence } = series;
  const inside = (x: number) => Math.abs(x - to) <= within;
  const band = `${num(to)} ± ${num(within)}`;
  if (series.still(within)) return neverMoved(series, `it to move into ${band}`);
  const blurred = coarse(series);
  if (blurred) return blurred;
  const into = points.findLastIndex((point, index) => index > 0 && inside(point.x) && !inside(points[index - 1]!.x));
  if (into < 0) return unsure("never-landed", last.t, last.x, to, `never stepped into ${band}, so there is no landing to judge`);
  const [before, landed] = [points[into - 1]!, points[into]!];
  const from = series.windowed(windowMs, into).at(-1)?.from ?? first.t;
  const covered = series.widest(from, landed.t);
  if (covered.ms > series.maxGap) return unseen(series, covered, `it approached and stepped into ${band}`);
  const step = Math.abs(landed.x - before.x);
  // Along its path, so an overshoot coming back in moves as fast as it went, though it ends near where the window began.
  const recent = series.travelled(from, before.t) / (before.t - from || 1);
  const gap = landed.t - before.t;
  const limit = Math.max(allowedStep, allowedSpeedup * recent * gap);
  const said = `stepped ${num(step)} into ${band} at ${ms(landed.t)}; limit ${num(limit)} (the larger of ${num(allowedStep)} and ${allowedSpeedup}× the ${num(recent * gap)} its speed just before would cover)`;
  const lookback = series.pairs().filter(([a, b]) => a.t >= from && b.t <= landed.t);
  const dropped = lookback.find(([a, b]) => b.t - a.t > 1.5 * cadence);
  if (step > limit) {
    // A frame dropped just before the landing hides where the last step began: going the rest of the way at the fastest
    // speed seen, the frame before could have been as close as that allows, leaving a step small enough to pass.
    const least = Math.max(0, step - series.fastest * (gap - cadence));
    if (gap > 1.5 * cadence && least <= limit) {
      return unsure("dropped-frame", before.t, step, limit, `${said}, but a frame was dropped before it (${ms(gap)}, where a frame usually takes ${ms(cadence)}), and the last step could have been as small as ${num(least)}`);
    }
    return fail("snap", landed.t, step, limit, `snapped: ${said}`);
  }
  // A dropped frame in the lookback gives the step more time, and the speed a longer reach back into faster motion.
  // So it earns no allowance: a step past what a normal frame at the slowest seen speed there would cover passes only if every frame was seen.
  // With no frame seen at the usual pace there, nothing bounds that speed from below.
  const seen = lookback.filter(([a, b]) => b.t - a.t <= 1.5 * cadence && b !== landed).map(([a, b]) => Math.abs(b.x - a.x) / (b.t - a.t));
  const slowest = seen.length ? seen.reduce((least, speed) => Math.min(least, speed), recent) : 0;
  if (dropped && step > Math.max(allowedStep, allowedSpeedup * slowest * cadence)) {
    const [a, b] = dropped;
    return unsure("dropped-frame", a.t, step, limit, `${said}, but a frame was dropped at ${ms(a.t)} (${ms(b.t - a.t)}, where a frame usually takes ${ms(cadence)}), and without it the step could be a snap`);
  }
  // A gap after the landing could hide the value leaving the band and snapping back in.
  const away = series.blind((a, b) => Math.max(Math.abs(a.x - to), Math.abs(b.x - to)) + (series.fastest * (b.t - a.t) - Math.abs(b.x - a.x)) / 2 > within, landed.t);
  if (away) return unseen(series, away, `it could have left ${band} and snapped back`);
  // So could an unwatched end, after the last frame.
  const tail = series.tail();
  if (tail && Math.abs(last.x - to) + (series.fastest * tail.ms) / 2 > within) return unseen(series, tail, `it could have left ${band} and snapped back`);
  return pass(landed.t, step, limit, said);
}

export function settle(series: Series, { to, within, byMs }: Settle, actionEnd: number): Verdict {
  const { points, last, end } = series;
  const inside = (x: number) => Math.abs(x - to) <= within;
  const band = `${num(to)} ± ${num(within)}`;
  const deadline = byMs ?? actionEnd;
  const due = points.find(({ t }) => t >= deadline);
  if (!due) return unsure("unseen-at-deadline", last.t, last.x, to, `last seen at ${ms(last.t)}, before the ${ms(deadline)} it had to settle by`);
  if (!inside(last.x)) {
    const entered = points.find(({ x }) => inside(x));
    return fail("outside-band", last.t, last.x, to, `ended at ${num(last.x)}, outside ${band}${entered ? `, though it reached the band at ${ms(entered.t)}` : ""}`);
  }
  const leftAt = points.findLastIndex(({ x }) => !inside(x));
  const settled = points[leftAt + 1]!;
  const left = points[leftAt];
  if (left && settled.t > due.t) {
    return fail("late", left.t, settled.t, deadline, `was at ${num(left.x)} at ${ms(left.t)}, outside ${band}, and only settled at ${ms(settled.t)}; it had to by ${ms(deadline)}`);
  }
  if (settled.t > deadline && !left) {
    return unsure("unseen-at-deadline", settled.t, settled.x, to, `first seen at ${ms(settled.t)}, after the ${ms(deadline)} it had to settle by, so whether it was in place then is unknown`);
  }
  if (left && settled.t > deadline && settled.t - left.t > series.maxGap) {
    return unseen(series, { t: left.t, ms: settled.t - left.t }, `it entered ${band} around the ${ms(deadline)} it had to settle by`);
  }
  const gap = series.widest(settled.t, last.t);
  const tail = end - last.t > gap.ms ? { t: last.t, ms: end - last.t } : gap;
  if (tail.ms > series.maxGap) return unseen(series, tail, "it could have left the band");
  return pass(settled.t, last.x, to, `in ${band} from ${ms(settled.t)} to the end at ${ms(last.t)}`);
}

/** Four figures, so a value just outside a band never reads as inside it. */
function num(value: number): string {
  return Math.abs(value) >= 1000 ? value.toFixed(0) : String(Number(value.toPrecision(4)));
}

export function ms(value: number): string {
  return `${Math.round(value)} ms`;
}

function pct(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}
