import type { Gap, Series } from "./series.ts";

/**
 * Every check names one track. `maxGapMs` (default 50) is the longest
 * wait between samples that still counts as watching: a defect that could
 * fall inside a longer one is inconclusive, never a pass or a fail.
 */
type On = { track: string; maxGapMs?: number };

/** Speed along the motion, measured over `windowMs` (or `forMs`, if shorter), stays below `slowerThan` of its average pace for less than `forMs` between two moves that each cover `minMoveShare` of the travel. */
export type Stall = On & { check: "stall"; slowerThan?: number; forMs?: number; minMoveShare?: number; windowMs?: number };
/** No step is bigger than `allowedShare` of the travel, unless a frame beside it, going the same way, moved at least 1/`allowedSpeedup` as fast. */
export type Jump = On & { check: "jump"; allowedShare?: number; allowedSpeedup?: number };
/** The last step into `to ± within` is no bigger than `allowedStep`, or than `allowedSpeedup` what the speed over the `windowMs` before it covers in a normal frame. */
export type Snap = On & { check: "snap"; to: number; within: number; allowedStep?: number; allowedSpeedup?: number; windowMs?: number };
/** The value is in `to ± within` at the first frame at or after `byMs` (when the action resolved, unless set) and stays there to the end. */
export type Settle = On & { check: "settle"; to: number; within: number; byMs?: number };
/** The value goes no further than `max` past `to`. */
export type Overshoot = On & { check: "overshoot"; to: number; max: number };

/** One question about one track; `check` names which. */
export type Check = Stall | Jump | Snap | Settle | Overshoot;

const SLOWER_THAN = 0.15;
const MIN_MOVE_SHARE = 0.1;

type NumberKeys<C> = C extends unknown ? { [K in keyof C]-?: NonNullable<C[K]> extends number ? K : never }[keyof C] : never;

/** What each number a check takes must be. The type makes every new option say. */
const OPTIONS = {
  maxGapMs: [v => v > 0, "more than 0 ms"],
  slowerThan: [v => v > 0 && v < 1, "between 0 and 1"],
  forMs: [v => v > 0, "more than 0 ms"],
  minMoveShare: [v => v > 0 && v <= 0.5, "more than 0 and at most 0.5"],
  windowMs: [v => v > 0, "more than 0 ms"],
  allowedShare: [v => v > 0 && v < 1, "between 0 and 1"],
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
export type FailReason = "stall" | "jump" | "snap" | "overshoot" | "outside-band" | "late" | "never-moved";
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
  unsure("gap", gap.t, gap.ms, series.watched.maxGap, `no sample for ${ms(gap.ms)} from ${ms(gap.t)}, longer than ${ms(series.watched.maxGap)}, where ${where}`);
/** Frames further apart than half of `maxGap` blur a stop or a jump into the motion beside it. */
const coarse = ({ watched: { cadence, maxGap } }: Series) =>
  cadence > maxGap / 2
    ? unsure("coarse-frames", null, cadence, maxGap / 2, `frames came ${ms(cadence)} apart at the median; telling a stop or a jump from smooth motion needs them at most ${ms(maxGap / 2)} apart`)
    : undefined;
/** No movement is a failure only when every moment was watched: a move and its return could fit in a gap. */
const neverMoved = (series: Series, expected: string) => {
  const [first, last] = [series.point(0), series.point(series.last)];
  const gap = [series.head(), series.tail()].reduce<Gap>((widest, next) => (next && next.ms > widest.ms ? next : widest), series.widestGap(first.t, series.watched.end));
  if (gap.ms > series.watched.maxGap) return unseen(series, gap, "a move and its return could fit");
  return fail("never-moved", last.t, first.x, null, `never moved from ${num(first.x)}; expected ${expected}`);
};

export function stall(series: Series, options: Stall): Verdict {
  if (series.direction === 0) return neverMoved(series, "a motion");
  const blurred = coarse(series);
  if (blurred) return blurred;
  const whole = stallOneWay(series, options);
  if (whole.status !== "pass") return whole;
  // Moving back counts as slow, which would hide a pause on the way back, so a motion that turns round is judged each
  // way too. A leg needs room for a move either side of a pause, each as big as the whole motion asks for.
  const least = (options.minMoveShare ?? MIN_MOVE_SHARE) * series.travel;
  const legs = series.legs(2 * least);
  if (legs.length === 1) return whole;
  for (const leg of legs) {
    if (leg.travel < 2 * least) continue;
    const verdict = stallOneWay(leg, { ...options, minMoveShare: least / leg.travel });
    if (verdict.status !== "pass") return verdict;
  }
  return whole;
}

function stallOneWay(series: Series, options: Stall): Verdict {
  const { t, x, last, travel, direction, fastest, gaps } = series;
  const slowerThan = options.slowerThan ?? SLOWER_THAN;
  // The motion's own pace, from leaving its start to coming to rest: a stop falls far below it, a slow phase does not.
  const departed = Math.max(0, series.find(at => Math.abs(at - x[0]!) > travel / 100) - 1);
  const arrived = series.findLast(at => Math.abs(at - x[last]!) > travel / 100) + 1;
  const path = series.travelled(departed, arrived);
  const pace = path / (t[arrived]! - t[departed]!);
  const verdict = findStall(series, options, slowerThan * pace, pace);
  if (verdict.status !== "pass") return verdict;

  // What a gap hid could change the motion itself. It could have gone further the other way than it went this way, and
  // turned it round; or moved more, or left later and come to rest sooner, so its pace was faster and more of it slow.
  if (!gaps.length) return verdict;
  const back = gaps.some(i => Math.max((x[0]! - x[i]!) * direction, (x[0]! - x[i + 1]!) * direction) + series.spare(i) / 2 >= travel);
  const widest = series.widestGap(t[0]!, t[last]!);
  if (back) return unseen(series, widest, "the motion could have gone further the other way");
  const hidden = gaps.reduce((sum, i) => sum + (i >= departed && i < arrived ? series.spare(i) : 0), 0);
  const { maxGap } = series.watched;
  const start = series.wait(departed) > maxGap ? t[departed + 1]! - series.step(departed) / fastest : t[departed]!;
  const stop = series.wait(arrived - 1) > maxGap ? t[arrived - 1]! + series.step(arrived - 1) / fastest : t[arrived]!;
  const fastestPace = (path + hidden) / Math.max(stop - start, Number.MIN_VALUE);
  if (findStall(series, options, slowerThan * fastestPace, fastestPace).status !== "pass") return unseen(series, widest, "the motion's pace, and so how slow a pause is, depends on what it hid");
  return verdict;
}

/** Whether the motion paused between moves, below `slowBelow` along its direction, seen or possibly hidden in a gap. */
function findStall(series: Series, { slowerThan = SLOWER_THAN, forMs = 48, minMoveShare = MIN_MOVE_SHARE, windowMs = 48 }: Stall, slowBelow: number, pace: number): Verdict {
  const { t, x, last, travel, direction, fastest } = series;
  const { maxGap } = series.watched;
  const along = (i: number) => (x[i]! - x[0]!) * direction;
  const least = minMoveShare * travel;
  // A window longer than the dip would blur it into the motion on either side.
  const window = Math.min(windowMs, forMs);
  for (const { from, to } of series.slowSpells(window, direction, slowBelow)) {
    // The windows find a slow spell; the frames time it, so it is neither stretched to a window's length
    // nor cut short where a window edge mixed a held frame in with the move beside it.
    const slow = series.longestSlow(from - window, to + window, direction, slowBelow);
    if (slow.ms < forMs) continue;
    // The wait before a motion and the hold after it are slow too; a dip has a real move on each side.
    const before = (slow.start.x - x[0]!) * direction;
    const after = (x[last]! - slow.end.x) * direction;
    if (before < least || after < least) continue;
    const gap = series.widestGap(slow.start.t, slow.end.t);
    if (gap.ms > maxGap) return unseen(series, gap, "the motion seemed to pause");
    const low = Math.max(0, slow.lowest / pace);
    return fail(
      "stall",
      slow.start.t,
      low,
      slowerThan,
      `speed fell to ${pct(low)} of its average at ${ms(slow.start.t)} for ${ms(slow.ms)} after moving ${num(before)}, then it moved ${num(after)} more; limit ${pct(slowerThan)} for ${ms(forMs)}`,
    );
  }
  const clear = pass(null, null, slowerThan, `one continuous motion: never below ${pct(slowerThan)} of its average speed for ${ms(forMs)} between moves`);
  const tail = series.tail();
  if (!series.gaps.length && !tail) return clear;

  // Where a pause could hide: slow frames count in full, and a gap for the time it had spare after moving the rest of its
  // distance at the fastest speed seen, creeping at the dip's speed (all of it, if it moved faster than anything seen).
  // A pause runs on across gaps and the slow frames between them, and needs a real move on each side of somewhere in it:
  // `high` is the furthest along the run could have been, and `low` the least.
  const spares = new Float64Array(last);
  for (let i = 0; i < last; i++) {
    const dt = series.wait(i);
    const moved = series.step(i);
    if (along(i + 1) - along(i) < slowBelow * dt) spares[i] = dt;
    else if (dt > maxGap) spares[i] = moved / dt > fastest ? dt : Math.min(dt, (fastest * dt - moved) / (fastest - slowBelow));
  }
  // The most slow time that could run on from the start of each step: through each one slow all through, into the next,
  // and into an unwatched end.
  const onward = new Float64Array(last + 1);
  onward[last] = tail?.ms ?? 0;
  for (let i = last - 1; i >= 0; i--) onward[i] = spares[i]! + (spares[i] === series.wait(i) ? onward[i + 1]! : 0);
  // A gap can swing past its ends, but moving backwards is slow, so a pause out there takes in the trip back. Going out at
  // the fastest speed seen, `slow` ms before the end it returns to, it gets furthest when the trip out and back meet; at least
  // `need` of the pause must fall in the gap. Without bound, if the gap moved faster than anything seen.
  const swing = (out: number, back: number, dt: number, need: number) => {
    if (need > dt) return -Infinity;
    const meet = fastest > 0 ? (out - back + fastest * dt) / (2 * fastest) : 0;
    const slow = Math.min(dt, Math.max(need, 0, meet));
    return Math.min(out + fastest * (dt - slow), back + fastest * slow);
  };
  /** Furthest along a pause could start in gap `i`, holding on through what may follow it. */
  const startsBy = (i: number, after: number) => (series.unbounded(i) ? Infinity : swing(along(i), along(i + 1), series.wait(i), forMs - after));
  /** Least far along a pause could end in gap `i`, having run since what came before it. */
  const endsBy = (i: number, before: number) => (series.unbounded(i) ? -Infinity : -swing(-along(i + 1), -along(i), series.wait(i), forMs - before));
  type Run = { ms: number; low: number; high: number; gap?: Gap };
  let run: Run = { ms: 0, low: 0, high: 0 };
  for (let i = 0; i < last; i++) {
    const dt = series.wait(i);
    const spare = spares[i]!;
    const at = along(i);
    const next = along(i + 1);
    const own = dt > maxGap && spare > 0 ? { t: t[i]!, ms: dt } : undefined;
    const low = run.ms ? run.low : at;
    const high = run.ms ? run.high : at;
    const out = own ? startsBy(i, onward[i + 1]!) : -Infinity;
    const reach = { low: Math.min(low, at, next, own ? endsBy(i, run.ms) : Infinity), high: Math.max(high, spare === dt ? next : at, out) };
    const gap = run.gap ?? own;
    if (gap && run.ms + spare >= forMs && Math.min(reach.high, along(last) - reach.low) >= least) return unseen(series, gap, "a pause between moves could hide");
    run = spare === dt ? { ms: run.ms + dt, ...reach, gap } : { ms: spare, low: Math.min(next, own ? endsBy(i, 0) : Infinity), high: Math.max(next, out), gap: own };
  }
  if (tail && run.ms + tail.ms - least / fastest >= forMs && along(last) >= least) return unseen(series, tail, "a pause and a second move could follow");
  return clear;
}

export function jump(series: Series, { allowedShare = 0.02, allowedSpeedup = 3 }: Jump): Verdict {
  const { t, x, last, travel, fastest } = series;
  const { cadence, maxGap } = series.watched;
  if (travel === 0) return neverMoved(series, "a motion");
  const blurred = coarse(series);
  if (blurred) return blurred;
  const allowedStep = allowedShare * travel;
  const usual = (i: number) => series.wait(i) <= 1.5 * cadence;
  let worst: { i: number; step: number; limit: number; beside: number } | undefined;
  let dropped: { i: number; step: number; limit: number } | undefined;
  let largest: { i: number; step: number; limit: number } = { i: 0, step: 0, limit: allowedStep };
  for (let i = 0; i < last; i++) {
    const step = series.step(i);
    if (step > largest.step) largest = { i, step, limit: allowedStep };
    if (step <= allowedStep || series.wait(i) > maxGap) continue;
    // Only a frame going the same way vouches for it, so a value that flashes away for one frame and back is two jumps.
    const way = Math.sign(x[i + 1]! - x[i]!);
    const beside = Math.max(0, i > 0 ? series.speed(i - 1) * way : 0, i + 1 < last ? series.speed(i + 1) * way : 0);
    const limit = Math.max(allowedStep, allowedSpeedup * beside * series.wait(i));
    if (largest.i === i) largest.limit = limit;
    // A frame dropped here could have split the step in two, and one dropped beside it hides how fast that frame went.
    const sure = usual(i) && (i === 0 || usual(i - 1)) && (i + 1 === last || usual(i + 1));
    if (step > limit && sure) {
      if (!worst || step / limit > worst.step / worst.limit) worst = { i, step, limit, beside: beside * series.wait(i) };
    } else if (step > limit || (!usual(i) && step > Math.max(allowedStep, allowedSpeedup * beside * cadence))) {
      dropped ??= { i, step, limit };
    }
  }
  const said = (step: number, i: number, limit: number) => `${num(step)} in one frame at ${ms(t[i + 1]!)}; limit ${num(limit)}`;
  if (worst) {
    const { i, step, limit, beside } = worst;
    return fail("jump", t[i + 1]!, step, limit, `jumped ${said(step, i, limit)} (the larger of ${num(allowedStep)}, ${pct(allowedShare)} of its travel, and ${allowedSpeedup}× the ${num(beside)} the frames beside it would cover)`);
  }
  if (dropped) {
    const { i, step, limit } = dropped;
    return unsure("dropped-frame", t[i]!, step, limit, `moved ${num(step)} by ${ms(t[i + 1]!)}, past its limit of ${num(limit)}, but a frame was dropped beside it or within it, so whether it jumped is unknown`);
  }
  // A frame at the fastest speed seen is the biggest step a gap could hide.
  const hides = fastest * cadence > allowedStep;
  const gap = series.blind(() => hides) ?? (hides ? (series.head() ?? series.tail()) : undefined);
  if (gap) return unseen(series, gap, "a jump could hide");
  return pass(t[largest.i + 1]!, largest.step, largest.limit, `no jump: its largest step was ${said(largest.step, largest.i, largest.limit)}`);
}

export function overshoot(series: Series, { to, max }: Overshoot): Verdict {
  const { t, x, last, fastest } = series;
  const direction = Math.sign(to - x[0]!);
  if (direction === 0) return unsure("started-on-target", t[0]!, x[0]!, to, `starts at its target ${num(to)}, so it has no direction to overshoot in`);
  if (series.travel === 0) return neverMoved(series, `it to move to ${num(to)}`);
  const beyond = (i: number) => (x[i]! - to) * direction;
  let peak = 0;
  for (let i = 1; i <= last; i++) if (beyond(i) > beyond(peak)) peak = i;
  const past = Math.max(0, beyond(peak));
  if (past > max) return fail("overshoot", t[peak]!, past, max, `went ${num(past)} past ${num(to)} at ${ms(t[peak]!)}; limit ${num(max)}`);
  // Out and back inside a gap, the value goes at most half of what the spare speed covers beyond the further end.
  const gap = series.blind(i => Math.max(beyond(i), beyond(i + 1)) + series.spare(i) / 2 > max);
  if (gap) return unseen(series, gap, "an unseen overshoot could peak");
  // After the last sample nothing brings it back, so an unwatched tail could carry it the whole way.
  const tail = series.tail();
  if (tail && beyond(last) + fastest * tail.ms > max) return unseen(series, tail, "an unseen overshoot could peak");
  return pass(t[peak]!, past, max, `went ${num(past)} past ${num(to)}; limit ${num(max)}`);
}

export function snap(series: Series, { to, within, allowedStep = 2 * within, allowedSpeedup = 3, windowMs = 48 }: Snap): Verdict {
  const { t, x, last, fastest } = series;
  const { cadence, maxGap } = series.watched;
  const inside = (i: number) => Math.abs(x[i]! - to) <= within;
  const band = `${num(to)} ± ${num(within)}`;
  if (series.travel <= within) return neverMoved(series, `it to move into ${band}`);
  const blurred = coarse(series);
  if (blurred) return blurred;
  let landed = last;
  while (landed > 0 && !(inside(landed) && !inside(landed - 1))) landed--;
  if (landed === 0) return unsure("never-landed", t[last]!, x[last]!, to, `never stepped into ${band}, so there is no landing to judge`);
  const before = landed - 1;
  let start = before;
  while (start > 0 && t[before]! - t[start]! < windowMs) start--;
  const covered = series.widestGap(t[start]!, t[landed]!);
  if (covered.ms > maxGap) return unseen(series, covered, `it approached and stepped into ${band}`);
  const step = series.step(before);
  // Along its path, so an overshoot coming back in moves as fast as it went, though it ends near where the window began.
  const recent = series.travelled(start, before) / (t[before]! - t[start]! || 1);
  const gap = series.wait(before);
  const limit = Math.max(allowedStep, allowedSpeedup * recent * gap);
  const said = `stepped ${num(step)} into ${band} at ${ms(t[landed]!)}; limit ${num(limit)} (the larger of ${num(allowedStep)} and ${allowedSpeedup}× the ${num(recent * gap)} its speed just before would cover)`;
  if (step > limit) {
    // A frame dropped just before the landing hides where the last step began: going the rest of the way at the fastest
    // speed seen, the frame before could have been as close as that allows, leaving a step small enough to pass.
    const least = Math.max(0, step - fastest * (gap - cadence));
    if (gap > 1.5 * cadence && least <= limit) {
      return unsure("dropped-frame", t[before]!, step, limit, `${said}, but a frame was dropped before it (${ms(gap)}, where a frame usually takes ${ms(cadence)}), and the last step could have been as small as ${num(least)}`);
    }
    return fail("snap", t[landed]!, step, limit, `snapped: ${said}`);
  }
  // A dropped frame in the lookback gives the step more time, and the speed a longer reach back into faster motion.
  // So it earns no allowance: a step past what a normal frame at the slowest seen speed there would cover passes only if every frame was seen.
  // With no frame seen at the usual pace there, nothing bounds that speed from below.
  let dropped = -1;
  let slowest = Infinity;
  for (let i = start; i < landed; i++) {
    if (series.wait(i) > 1.5 * cadence) dropped = dropped < 0 ? i : dropped;
    else if (i < before) slowest = Math.min(slowest, recent, Math.abs(series.speed(i)));
  }
  // One dropped in the landing step itself may not have moved at all, which slows the window before the last step by its
  // share of the frames the window reaches back over.
  const hidden = gap > 1.5 * cadence ? gap / cadence - 1 : 0;
  const sure = slowest === Infinity ? 0 : slowest * Math.max(0, 1 - hidden / Math.ceil(windowMs / cadence));
  if (dropped >= 0 && step > Math.max(allowedStep, allowedSpeedup * sure * cadence)) {
    return unsure("dropped-frame", t[dropped]!, step, limit, `${said}, but a frame was dropped at ${ms(t[dropped]!)} (${ms(series.wait(dropped))}, where a frame usually takes ${ms(cadence)}), and without it the step could be a snap`);
  }
  // A gap after the landing could hide the value leaving the band and snapping back in.
  const away = series.blind(i => Math.max(Math.abs(x[i]! - to), Math.abs(x[i + 1]! - to)) + series.spare(i) / 2 > within, t[landed]!);
  if (away) return unseen(series, away, `it could have left ${band} and snapped back`);
  // So could an unwatched end, after the last frame.
  const tail = series.tail();
  if (tail && Math.abs(x[last]! - to) + (fastest * tail.ms) / 2 > within) return unseen(series, tail, `it could have left ${band} and snapped back`);
  return pass(t[landed]!, step, limit, said);
}

export function settle(series: Series, { to, within, byMs }: Settle, actionEnd: number): Verdict {
  const { t, x, last } = series;
  const { end, maxGap } = series.watched;
  const inside = (value: number) => Math.abs(value - to) <= within;
  const band = `${num(to)} ± ${num(within)}`;
  const deadline = byMs ?? actionEnd;
  const due = series.firstAtOrAfter(deadline);
  if (due > last) return unsure("unseen-at-deadline", t[last]!, x[last]!, to, `last seen at ${ms(t[last]!)}, before the ${ms(deadline)} it had to settle by`);
  if (!inside(x[last]!)) {
    const entered = series.find(inside);
    return fail("outside-band", t[last]!, x[last]!, to, `ended at ${num(x[last]!)}, outside ${band}${entered < 0 ? "" : `, though it reached the band at ${ms(t[entered]!)}`}`);
  }
  const left = series.findLast(value => !inside(value));
  const settled = series.point(left + 1);
  if (left >= 0 && settled.t > t[due]!) {
    return fail("late", t[left]!, settled.t, deadline, `was at ${num(x[left]!)} at ${ms(t[left]!)}, outside ${band}, and only settled at ${ms(settled.t)}; it had to by ${ms(deadline)}`);
  }
  if (settled.t > deadline && left < 0) {
    return unsure("unseen-at-deadline", settled.t, settled.x, to, `first seen at ${ms(settled.t)}, after the ${ms(deadline)} it had to settle by, so whether it was in place then is unknown`);
  }
  if (left >= 0 && settled.t > deadline && series.wait(left) > maxGap) {
    return unseen(series, { t: t[left]!, ms: series.wait(left) }, `it entered ${band} around the ${ms(deadline)} it had to settle by`);
  }
  const gap = series.widestGap(settled.t, t[last]!);
  const tail = end - t[last]! > gap.ms ? { t: t[last]!, ms: end - t[last]! } : gap;
  if (tail.ms > maxGap) return unseen(series, tail, "it could have left the band");
  return pass(settled.t, x[last]!, to, `in ${band} from ${ms(settled.t)} to the end at ${ms(t[last]!)}`);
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
