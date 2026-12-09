import type { Trace } from "./trace.ts";

/**
 * Every check names one traced value. `maxGapMs` is the longest wait between
 * samples that still counts as watching: a defect that falls inside a longer
 * one is inconclusive, never a pass or a fail.
 */
type On = { value: string; maxGapMs?: number };

export type Check =
  /** Speed along the motion, measured over `windowMs`, stays below `dipBelow` of its average pace for less than `dipMs` between two moves that each cover `share` of the travel. */
  | (On & { check: "two-stage"; dipBelow?: number; dipMs?: number; share?: number; windowMs?: number })
  /** The last step into `to ± within` is no bigger than `minStep`, or than `times` the speed over the `windowMs` before it would carry the value. */
  | (On & { check: "snap"; to: number; within: number; minStep?: number; times?: number; windowMs?: number })
  /** The value is in `to ± within` by `by` (when the action resolved, unless set) and stays there to the end. */
  | (On & { check: "settle"; to: number; within: number; by?: number })
  /** The value goes no further than `max` past `to`. */
  | (On & { check: "overshoot"; to: number; max: number });

export type Finding = {
  status: "pass" | "fail" | "inconclusive";
  check: Check["check"];
  value: string;
  /** Milliseconds since the first sample. */
  at: number | null;
  observed: number | null;
  limit: number | null;
  /** One line that says all of the above. */
  message: string;
};

type Point = { t: number; x: number };

const MIN_SAMPLES = 4;

export function analyze(trace: Trace, checks: Check[]): Finding[] {
  return checks.map(check => {
    const column = trace.names.indexOf(check.value);
    if (column < 0) throw new Error(`Curve: no value named "${check.value}" in the trace; it has ${trace.names.join(", ")}.`);
    const points = trace.frames.flatMap(({ t, values }) => (values[column] == null ? [] : [{ t, x: values[column] }]));
    const maxGap = check.maxGapMs ?? 50;
    const say = (status: Finding["status"], at: number | null, observed: number | null, limit: number | null, what: string): Finding => ({
      status,
      check: check.check,
      value: check.value,
      at,
      observed,
      limit,
      message: `${check.value}: ${what} (${check.check})`,
    });

    const gaps = points.slice(1).map((point, index) => point.t - points[index]!.t);
    const median = gaps.toSorted((a, b) => a - b)[gaps.length >> 1] ?? Infinity;
    const last = points.at(-1);
    if (points.length < MIN_SAMPLES || median > maxGap || !last) {
      return say("inconclusive", null, points.length, MIN_SAMPLES, `seen in ${points.length} samples, ${ms(median)} apart at the median; too few to judge`);
    }
    /** The longest wait between samples from `from` to `to`, and when it began. */
    const widest = (from: number, to: number) => {
      let gap = { t: 0, ms: 0 };
      for (let index = 1; index < points.length; index++) {
        const { t } = points[index - 1]!;
        if (points[index]!.t > from && t < to && points[index]!.t - t > gap.ms) gap = { t, ms: points[index]!.t - t };
      }
      return gap;
    };
    const unseen = (gap: { t: number; ms: number }, what: string) =>
      say("inconclusive", gap.t, gap.ms, maxGap, `no sample for ${ms(gap.ms)} from ${ms(gap.t)}, longer than ${ms(maxGap)}, where ${what}`);
    const first = points[0]!;
    const still = (within: number) => points.every(({ x }) => Math.abs(x - first.x) <= within);
    const neverMoved = (expected: string) => say("fail", last.t, first.x, null, `never moved from ${num(first.x)}; expected ${expected}`);
    const travel = Math.max(...points.map(({ x }) => Math.abs(x - first.x)));
    // What a gap could hide is bounded by the fastest the value was seen to move between samples close enough to trust.
    const pairs = points.slice(1).map((b, index) => [points[index]!, b] as const);
    const fastest = Math.max(0, ...pairs.filter(([a, b]) => b.t - a.t <= maxGap).map(([a, b]) => Math.abs(b.x - a.x) / (b.t - a.t)));
    /** The first gap longer than `maxGap` for which `hides(a, b)` holds. */
    const blind = (hides: (a: Point, b: Point) => boolean) => {
      const found = pairs.find(([a, b]) => b.t - a.t > maxGap && hides(a, b));
      return found && { t: found[0].t, ms: found[1].t - found[0].t };
    };

    if (check.check === "two-stage") {
      const { dipBelow = 0.15, dipMs = 48, share = 0.1, windowMs = 48 } = check;
      const far = points.reduce((best, point) => (Math.abs(point.x - first.x) > Math.abs(best.x - first.x) ? point : best));
      const direction = Math.sign(far.x - first.x);
      if (direction === 0) return neverMoved("a motion");
      // The motion's own pace, from leaving its start to coming to rest: a stop falls far below it, a slow phase does not.
      const departed = Math.max(0, points.findIndex(({ x }) => Math.abs(x - first.x) > travel / 100) - 1);
      const arrived = points.findLastIndex(({ x }) => Math.abs(x - last.x) > travel / 100) + 1;
      const path = pairs.slice(departed, arrived).reduce((sum, [a, b]) => sum + Math.abs(b.x - a.x), 0);
      const pace = path / (points[arrived]!.t - points[departed]!.t);
      const speeds = windowed(points, windowMs).map(({ from, to, speed }) => ({ from, to, speed: speed * direction }));
      const slowBelow = dipBelow * pace;
      for (let index = 0; index < speeds.length; index++) {
        if (speeds[index]!.speed >= slowBelow) continue;
        let end = index;
        while (end + 1 < speeds.length && speeds[end + 1]!.speed < slowBelow) end++;
        // The windows find a slow spell; the frames inside them time it, so it is not stretched to a window's length.
        const slow = longestSlow(points, speeds[index]!.from, speeds[end]!.to, direction, slowBelow);
        index = end;
        if (slow.ms < dipMs) continue;
        // The wait before a motion and the hold after it are slow too; a dip has a real move on each side.
        const before = (slow.start.x - first.x) * direction;
        const after = (last.x - slow.end.x) * direction;
        if (before < share * travel || after < share * travel) continue;
        const gap = widest(slow.start.t, slow.end.t);
        if (gap.ms > maxGap) return unseen(gap, "the motion seemed to pause");
        const low = Math.max(0, slow.lowest / pace);
        return say("fail", slow.start.t, low, dipBelow, `speed fell to ${pct(low)} of its average at ${ms(slow.start.t)} for ${ms(slow.end.t - slow.start.t)} after moving ${num(before)}, then it moved ${num(after)} more; limit ${pct(dipBelow)} for ${ms(dipMs)}`);
      }
      // A gap hides a dip if it has time for one and for the distance it spans, with a real move possible on each side.
      const gap = blind((a, b) => fastest * (b.t - a.t - dipMs) >= Math.abs(b.x - a.x) && Math.min((b.x - first.x) * direction, (last.x - a.x) * direction) >= share * travel);
      if (gap) return unseen(gap, "a pause between moves could hide");
      return say("pass", null, null, dipBelow, `one continuous motion: no dip below ${pct(dipBelow)} of its average speed for ${ms(dipMs)} between moves`);
    }

    const { to } = check;
    if (check.check === "overshoot") {
      const direction = Math.sign(to - first.x);
      if (direction === 0) return say("inconclusive", first.t, first.x, to, `starts at its target ${num(to)}, so it has no direction to overshoot in`);
      if (still(0)) return neverMoved(`it to move to ${num(to)}`);
      const peak = points.reduce((best, point) => ((point.x - to) * direction > (best.x - to) * direction ? point : best));
      const past = Math.max(0, (peak.x - to) * direction);
      if (past > check.max) return say("fail", peak.t, past, check.max, `went ${num(past)} past ${num(to)} at ${ms(peak.t)}; limit ${num(check.max)}`);
      // Out and back inside a gap, the value goes at most half of what the spare speed covers beyond the nearer end.
      const gap = blind((a, b) => Math.max(a.x - to, b.x - to) * direction + (fastest * (b.t - a.t) - Math.abs(b.x - a.x)) / 2 > check.max);
      if (gap) return unseen(gap, "an unseen overshoot could peak");
      return say("pass", peak.t, past, check.max, `went ${num(past)} past ${num(to)}; limit ${num(check.max)}`);
    }

    const { within } = check;
    const inside = (x: number) => Math.abs(x - to) <= within;
    const band = `${num(to)} ± ${num(within)}`;
    if (check.check === "snap") {
      const { minStep = 2 * within, times = 3, windowMs = 48 } = check;
      if (still(within)) return neverMoved(`it to move into ${band}`);
      const into = points.findLastIndex((point, index) => index > 0 && inside(point.x) && !inside(points[index - 1]!.x));
      if (into < 0) return say("inconclusive", last.t, last.x, to, `never stepped into ${band}, so there is no landing to judge`);
      const [before, landed] = [points[into - 1]!, points[into]!];
      const span = windowed(points.slice(0, into), windowMs).at(-1) ?? { from: first.t, speed: (before.x - first.x) / (before.t - first.t || 1) };
      const covered = widest(span.from, landed.t);
      if (covered.ms > maxGap) return unseen(covered, `it approached and stepped into ${band}`);
      const gap = landed.t - before.t;
      const recent = span.speed;
      const step = Math.abs(landed.x - before.x);
      const limit = Math.max(minStep, times * Math.abs(recent) * gap);
      const said = `stepped ${num(step)} into ${band} at ${ms(landed.t)}; limit ${num(limit)} (the larger of ${num(minStep)} and ${times}× the ${num(Math.abs(recent) * gap)} its speed just before would cover)`;
      if (step > limit) return say("fail", landed.t, step, limit, `snapped: ${said}`);
      // A dropped frame lets a step cover more, so a step too big for a normal frame is only allowed when samples show it.
      if (step > Math.max(minStep, times * Math.abs(recent) * median)) {
        return say("inconclusive", before.t, step, limit, `${said}, but only because ${ms(gap)} passed since the sample before, where a frame usually takes ${ms(median)}`);
      }
      return say("pass", landed.t, step, limit, said);
    }

    const deadline = check.by ?? trace.actionEnd;
    const due = points.find(({ t }) => t >= deadline);
    if (!due) return say("inconclusive", last.t, last.x, to, `last seen at ${ms(last.t)}, before the ${ms(deadline)} it had to settle by`);
    if (!inside(last.x)) {
      const entered = points.find(({ x }) => inside(x));
      const after = entered ? `, though it reached the band at ${ms(entered.t)}` : "";
      return say("fail", last.t, last.x, to, `ended at ${num(last.x)}, outside ${band}${after}`);
    }
    const leftAt = points.findLastIndex(({ x }) => !inside(x));
    const settled = points[leftAt + 1]!;
    const left = points[leftAt];
    if (settled.t > due.t) {
      return say("fail", left!.t, left!.x, to, `was at ${num(left!.x)} at ${ms(left!.t)}, outside ${band}, and only settled at ${ms(settled.t)}; it had to by ${ms(deadline)}`);
    }
    const seenBefore = left?.t ?? -Infinity;
    if (settled.t > deadline && settled.t - seenBefore > maxGap) {
      return unseen({ t: Math.max(seenBefore, 0), ms: settled.t - Math.max(seenBefore, 0) }, `it entered ${band} around the ${ms(deadline)} it had to settle by`);
    }
    const gap = widest(settled.t, last.t);
    if (trace.end - last.t > gap.ms) Object.assign(gap, { t: last.t, ms: trace.end - last.t });
    if (gap.ms > maxGap) return unseen(gap, "it could have left the band");
    return say("pass", settled.t, last.x, to, `in ${band} from ${ms(settled.t)} to the end at ${ms(last.t)}`);
  });
}

/** Velocity over each span of at least `windowMs`, ending at each sample: the real time between them, however uneven. */
function windowed(points: Point[], windowMs: number) {
  const spans: { from: number; to: number; speed: number }[] = [];
  let start = 0;
  for (const end of points) {
    while (start + 1 < points.length && end.t - points[start + 1]!.t >= windowMs) start++;
    const begin = points[start]!;
    if (end.t - begin.t >= windowMs) spans.push({ from: begin.t, to: end.t, speed: (end.x - begin.x) / (end.t - begin.t) });
  }
  return spans;
}

/** The longest run of frames from `from` to `to` whose speed along `direction` stays below `limit`, and the slowest speed in it. */
function longestSlow(points: Point[], from: number, to: number, direction: number, limit: number) {
  let best = { start: points[0]!, end: points[0]!, ms: 0, lowest: 0 };
  let run: { start: Point; lowest: number } | null = null;
  for (let index = 1; index < points.length; index++) {
    const [a, b] = [points[index - 1]!, points[index]!];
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

function num(value: number) {
  return Math.abs(value) >= 100 ? value.toFixed(0) : String(Number(value.toPrecision(3)));
}

function ms(value: number) {
  return `${Math.round(value)} ms`;
}

function pct(share: number) {
  return `${Math.round(share * 100)}%`;
}
