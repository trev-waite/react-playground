import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { glide, pausedBack, snapped, spring, stalls, teleports, type Motion } from "./fixtures.ts";
import { analyze, parseTrace, type Check, type Finding, type TraceData } from "./index.ts";
import { Series } from "./series.ts";

// One seed, so every run tries the same cases and a case that fails fails every run; change it to try others.
fc.configureGlobal({ seed: 1 });

// Laws every trace and check must keep, tried on made-up motions, frame timings and options.

type Segment = { ms: number; to: number; ease: "linear" | "smooth" | "step" | "spring" };
type Case = { data: TraceData; check: Check };

const EASES = { linear: (p: number) => p, smooth: (p: number) => p * p * (3 - 2 * p), step: (p: number) => (p < 1 ? 0 : 1), spring: (p: number) => 1 - Math.exp(-5 * p) * Math.cos(8 * p) };

/** A motion through `segments` from `from`, each eased its own way: pauses, jumps, springs and glides in any order. */
function piecewise(from: number, segments: Segment[]): Motion {
  return t => {
    let x = from;
    let start = 0;
    for (const { ms, to, ease } of segments) {
      if (t < start + ms) return x + (to - x) * EASES[ease]((t - start) / ms);
      [x, start] = [to, start + ms];
    }
    return x;
  };
}

const segment = fc.record({ ms: fc.integer({ min: 1, max: 400 }), to: fc.integer({ min: -200, max: 200 }), ease: fc.constantFrom("linear", "smooth", "step", "spring") });
/** Waits between frames: mostly a frame or two, now and then a stall. */
const waits = fc.array(fc.oneof({ arbitrary: fc.integer({ min: 4, max: 34 }), weight: 9 }, { arbitrary: fc.integer({ min: 35, max: 250 }), weight: 1 }), { minLength: 2, maxLength: 90 });

const caseOf = fc
  .record({
    from: fc.integer({ min: -200, max: 200 }),
    segments: fc.array(segment, { minLength: 1, maxLength: 4 }),
    waits,
    hidden: fc.array(fc.nat(19), { maxLength: 90 }),
    actionEnd: fc.nat(900),
    tail: fc.nat(300),
    check: fc.oneof(
      fc.record({ check: fc.constant("stall" as const), slowerThan: fc.double({ min: 0.05, max: 0.5, noNaN: true }), forMs: fc.integer({ min: 16, max: 120 }), minMoveShare: fc.double({ min: 0.05, max: 0.5, noNaN: true }), windowMs: fc.integer({ min: 8, max: 100 }) }),
      fc.record({ check: fc.constant("jump" as const), allowedShare: fc.double({ min: 0.01, max: 0.5, noNaN: true }), allowedSpeedup: fc.integer({ min: 1, max: 5 }) }),
      fc.record({ check: fc.constant("snap" as const), within: fc.double({ min: 0, max: 5, noNaN: true }), allowedStep: fc.double({ min: 0, max: 10, noNaN: true }), allowedSpeedup: fc.integer({ min: 1, max: 5 }), windowMs: fc.integer({ min: 8, max: 100 }) }),
      fc.record({ check: fc.constant("settle" as const), within: fc.double({ min: 0, max: 5, noNaN: true }), byMs: fc.option(fc.nat(1200), { nil: undefined }) }),
      fc.record({ check: fc.constant("overshoot" as const), max: fc.double({ min: 0, max: 10, noNaN: true }) }),
    ),
    maxGapMs: fc.integer({ min: 20, max: 120 }),
    aimOff: fc.oneof(fc.constant(0), fc.integer({ min: -20, max: 20 })),
  })
  .map(({ from, segments, waits, hidden, actionEnd, tail, check, maxGapMs, aimOff }): Case & { x: Motion } => {
    const x = piecewise(from, segments);
    const times = waits.reduce((at, wait) => [...at, at.at(-1)! + wait], [0]);
    const frames = times.map((t, index) => ({ t, values: [hidden[index] === 0 ? null : x(t)] }));
    const to = segments.at(-1)!.to + aimOff;
    const end = times.at(-1)! + tail;
    const options = check.check === "settle" && check.byMs === undefined ? { check: check.check, within: check.within } : check;
    return { x, data: { version: 1, names: ["x"], actionEnd: Math.min(actionEnd, end), end, frames }, check: { ...options, track: "x", to, maxGapMs } as Check };
  });

const judge = ({ data, check }: Case): Finding => analyze(parseTrace(data), [check])[0]!;
const verdict = (finding: Finding) => ({ status: finding.status, reason: "reason" in finding ? finding.reason : undefined });

/** The same case with every time, and every option measured in time, mapped by `time`, and every value by `value`. */
function transform({ data, check }: Case, time: (t: number) => number, value: (x: number) => number, timeScale: number, valueScale: number): Case {
  const scaled = { ...check } as Record<string, unknown>;
  for (const key of ["maxGapMs", "forMs", "windowMs"]) if (typeof scaled[key] === "number") scaled[key] = (scaled[key] as number) * timeScale;
  for (const key of ["within", "allowedStep", "max"]) if (typeof scaled[key] === "number") scaled[key] = (scaled[key] as number) * valueScale;
  if (typeof scaled.byMs === "number") scaled.byMs = time(scaled.byMs);
  if (typeof scaled.to === "number") scaled.to = value(scaled.to);
  return {
    data: { ...data, actionEnd: time(data.actionEnd), end: time(data.end), frames: data.frames.map(({ t, values }) => ({ t: time(t), values: values.map(x => (x === null ? null : value(x))) })) },
    check: scaled as Check,
  };
}

describe("on any trace and check", () => {
  test("gives one well-formed finding: a reason only when it did not pass, numbers that are finite or missing, and a message that names the value and check", () => {
    fc.assert(
      fc.property(caseOf, c => {
        const finding = judge(c);
        expect(["pass", "fail", "inconclusive"]).toContain(finding.status);
        expect("reason" in finding).toBe(finding.status !== "pass");
        for (const number of [finding.at, finding.observed, finding.limit]) if (number !== null) expect(Number.isFinite(number)).toBe(true);
        expect(finding.message).toStartWith("x: ");
        expect(finding.message).toEndWith(` (${c.check.check})`);
        expect(finding.message).not.toContain("NaN");
      }),
      { numRuns: 500 },
    );
  });

  // Shifting time, doubling it, mirroring values and doubling them are exact in floating point, so the verdict must not move at all.
  const laws: [string, (t: number) => number, (x: number) => number, number, number][] = [
    ["shifting every time", t => t + 1000, x => x, 1, 1],
    ["slowing everything down twice over", t => t * 2, x => x, 2, 1],
    ["mirroring the motion", t => t, x => -x, 1, 1],
    ["doubling every value", t => t, x => x * 2, 1, 2],
  ];
  test.each(laws)("gives the same verdict, at the same moment, after %s", (_, time, value, timeScale, valueScale) => {
    fc.assert(
      fc.property(caseOf, c => {
        const [before, after] = [judge(c), judge(transform(c, time, value, timeScale, valueScale))];
        expect(verdict(after)).toEqual(verdict(before));
        expect(after.at).toBe(before.at === null ? null : time(before.at));
      }),
      { numRuns: 300 },
    );
  });

  /**
   * The motion recorded at an even `cadence`, and again with frames missed. `maxGapMs` is 2.5 frames, fine enough for every
   * check to judge, so a run of two or more missed frames is a gap, and a single one is a dropped frame that snap watches for.
   */
  const missing = (runs: boolean) =>
    fc.record({ c: caseOf, cadence: fc.integer({ min: 8, max: 20 }), drop: fc.array(fc.boolean(), { minLength: 60, maxLength: 60 }) }).map(({ c, cadence, drop }) => {
      const times = Array.from({ length: 60 }, (_, index) => index * cadence);
      const data = { ...c.data, end: times.at(-1)!, actionEnd: Math.min(c.data.actionEnd, times.at(-1)!), frames: times.map(t => ({ t, values: [c.x(t)] })) };
      const missed = (index: number) => (index > 0 && index < 58 && drop[index]!) || (runs && index > 1 && index < 59 && drop[index - 1]!);
      const check = { ...c.check, maxGapMs: cadence * 2.5 } as Check;
      return [{ data, check }, { data: { ...data, frames: data.frames.filter((_, index) => !missed(index)) }, check }] as const;
    });

  // A gap is judged by assuming nothing in it moved faster than anything seen: the one assumption a sampler has to make
  // about frames it missed. So the law holds wherever the missed frames moved no faster than the frames still seen.
  const fastest = ({ data, check }: Case) => {
    const series = Series.of(parseTrace(data), "x", check.maxGapMs ?? Infinity, 1);
    return series instanceof Series ? series.fastest : Infinity;
  };
  test("never lets missed frames turn a fail into a pass, when they leave a gap longer than maxGapMs", () => {
    fc.assert(
      fc.property(missing(true).filter(([seen, missed]) => fastest({ ...seen, check: { ...seen.check, maxGapMs: Infinity } }) <= fastest(missed)), ([seen, missed]) => {
        if (judge(seen).status === "fail") expect(judge(missed).status).not.toBe("pass");
      }),
      { numRuns: 1000 },
    );
  });

  test("never lets a single dropped frame turn a snap into a pass", () => {
    fc.assert(
      fc.property(missing(false).filter(([seen]) => seen.check.check === "snap"), ([seen, missed]) => {
        if (judge(seen).status === "fail") expect(judge(missed).status).not.toBe("pass");
      }),
      { numRuns: 500 },
    );
  });
});

describe("on real motions, however the frames fall", () => {
  // Frames up to `wobble` early or late. Within a fifth, no frame takes 1.5 times the usual one, which the checks read as a dropped frame.
  const timing = (minHz: number, wobble: number) =>
    fc.record({ hz: fc.integer({ min: minHz, max: 144 }), phase: fc.double({ min: 0, max: 1, noNaN: true }), jitter: fc.array(fc.double({ min: -wobble, max: wobble, noNaN: true }), { minLength: 400, maxLength: 400 }) });
  const sampled = (x: Motion, until: number, minHz: number, wobble: number) =>
    timing(minHz, wobble).map(({ hz, phase, jitter }) => {
      const times = [phase * (1000 / hz)];
      while (times.at(-1)! < until) times.push(times.at(-1)! + (1000 / hz) * (1 + jitter[times.length % 400]!));
      return parseTrace({ version: 1, names: ["x"], actionEnd: 0, end: times.at(-1)!, frames: times.map(t => ({ t, values: [x(t)] })) });
    });
  const cases: [string, Motion, number, Check, Finding["status"]][] = [
    ["an eased glide is one motion", glide, 900, { check: "stall", track: "x" }, "pass"],
    ["an eased glide lands softly", glide, 900, { check: "snap", track: "x", to: 100, within: 0.5 }, "pass"],
    ["an eased glide holds", glide, 900, { check: "settle", track: "x", to: 100, within: 0.5, byMs: 520 }, "pass"],
    ["an eased glide never overshoots", glide, 900, { check: "overshoot", track: "x", to: 100, max: 0.1 }, "pass"],
    ["a stop part way is two motions", stalls, 900, { check: "stall", track: "x" }, "fail"],
    ["a stop on the way back is two motions", pausedBack, 1000, { check: "stall", track: "x" }, "fail"],
    ["an eased glide never jumps", glide, 900, { check: "jump", track: "x" }, "pass"],
    ["a loose spring never jumps", spring, 1200, { check: "jump", track: "x" }, "pass"],
    ["a teleport part way is a jump", teleports, 900, { check: "jump", track: "x" }, "fail"],
    ["a jump at the end is a jump", snapped, 900, { check: "jump", track: "x" }, "fail"],
    ["a jump at the end is a snap", snapped, 900, { check: "snap", track: "x", to: 100, within: 0.5 }, "fail"],
    ["a loose spring overshoots", spring, 1200, { check: "overshoot", track: "x", to: 100, max: 2 }, "fail"],
    ["a loose spring is still one motion", spring, 1200, { check: "stall", track: "x" }, "pass"],
  ];
  test.each(cases)("%s, at 40 to 144 Hz with frames up to a fifth early or late", (_, x, until, check, status) => {
    fc.assert(
      fc.property(sampled(x, until, 40, 0.2), recorded => {
        expect(analyze(recorded, [check])[0]!.status).toBe(status);
      }),
      { numRuns: 200 },
    );
  });

  test.each(cases)("%s, or cannot tell, at 20 Hz and up with frames up to 30% early or late: never the opposite", (_, x, until, check, status) => {
    fc.assert(
      fc.property(sampled(x, until, 20, 0.3), recorded => {
        expect(analyze(recorded, [check])[0]!.status).not.toBe(status === "pass" ? "fail" : "pass");
      }),
      { numRuns: 200 },
    );
  });
});

describe("the scans checks are built on agree with the slow, obvious way", () => {
  const points = fc
    .record({ waits: fc.array(fc.integer({ min: 1, max: 60 }), { minLength: 4, maxLength: 60 }), xs: fc.array(fc.integer({ min: -50, max: 50 }), { minLength: 61, maxLength: 61 }) })
    .map(({ waits, xs }) => {
      const times = waits.reduce((at, wait) => [...at, at.at(-1)! + wait], [0]);
      const series = Series.of(parseTrace({ version: 1, names: ["x"], actionEnd: 0, end: times.at(-1)!, frames: times.map((t, index) => ({ t, values: [xs[index]!] })) }), "x", Infinity, 1);
      if (!(series instanceof Series)) throw new Error("expected a series");
      return series;
    });

  test("slow spells: each sample against the latest one at least a window before it, run together", () => {
    fc.assert(
      fc.property(points, fc.integer({ min: 1, max: 200 }), fc.constantFrom(1, -1), fc.double({ min: -2, max: 2, noNaN: true }), (series, windowMs, direction, limit) => {
        const samples = Array.from(series.t, (_, index) => series.point(index));
        const slow: { from: number; to: number }[] = [];
        let wasSlow = false;
        for (const end of samples) {
          const begin = samples.findLast(point => end.t - point.t >= windowMs);
          if (!begin) continue;
          const isSlow = ((end.x - begin.x) / (end.t - begin.t)) * direction < limit;
          if (isSlow && wasSlow) slow.at(-1)!.to = end.t;
          else if (isSlow) slow.push({ from: begin.t, to: end.t });
          wasSlow = isSlow;
        }
        expect(series.slowSpells(windowMs, direction, limit)).toEqual(slow);
      }),
    );
  });

  test("widest gap: every step longer than the limit that overlaps the interval, the first widest kept", () => {
    fc.assert(
      fc.property(points, fc.nat(1500), fc.nat(1500), fc.integer({ min: 30, max: 60 }), (seen, a, b, maxGap) => {
        const [from, to] = [Math.min(a, b), Math.max(a, b)];
        const frames = Array.from(seen.t, (t, index) => ({ t, values: [seen.x[index]!] }));
        const series = Series.of(parseTrace({ version: 1, names: ["x"], actionEnd: 0, end: frames.at(-1)!.t, frames }), "x", maxGap, 1);
        if (!(series instanceof Series)) return;
        let widest = { t: 0, ms: 0 };
        for (let i = 0; i < series.last; i++) if (series.wait(i) > maxGap && series.t[i]! < to && series.t[i + 1]! > from && series.wait(i) > widest.ms) widest = { t: series.t[i]!, ms: series.wait(i) };
        expect(series.widestGap(from, to)).toEqual(widest);
      }),
    );
  });

  test("legs: they join end to end, each ends where the next turns back, and none hides a turn as big", () => {
    fc.assert(
      fc.property(points, fc.integer({ min: 1, max: 60 }), (series, least) => {
        const legs = series.legs(least);
        expect([legs[0]!.t[0], legs.at(-1)!.t.at(-1)]).toEqual([series.t[0], series.t.at(-1)]);
        for (const [index, leg] of legs.entries()) {
          if (index > 0) expect([leg.t[0], leg.x[0]]).toEqual([legs[index - 1]!.t.at(-1), legs[index - 1]!.x.at(-1)]);
          if (legs.length === 1) continue;
          const way = Math.sign(leg.x.at(-1)! - leg.x[0]!);
          if (index > 0) expect(way).toBe(-Math.sign(legs[index - 1]!.x.at(-1)! - legs[index - 1]!.x[0]!));
          let furthest = -Infinity;
          for (const x of leg.x) {
            furthest = Math.max(furthest, x * way);
            expect(furthest - x * way).toBeLessThan(least);
          }
        }
      }),
    );
  });

  test("longest slow run: every run of frames tried, the first longest kept", () => {
    fc.assert(
      fc.property(points, fc.nat(1500), fc.nat(1500), fc.constantFrom(1, -1), fc.double({ min: -2, max: 2, noNaN: true }), (series, a, b, direction, limit) => {
        const [from, to] = [Math.min(a, b), Math.max(a, b)];
        const slow = (step: number) => series.t[step]! >= from && series.t[step + 1]! <= to && series.speed(step) * direction < limit;
        let best = { start: series.point(0), end: series.point(0), ms: 0, lowest: 0 };
        for (let i = 0; i < series.last; i++) {
          let lowest = Infinity;
          for (let j = i; j < series.last && slow(j); j++) {
            const [start, end] = [series.point(i), series.point(j + 1)];
            lowest = Math.min(lowest, series.speed(j) * direction);
            if (end.t - start.t > best.ms) best = { start, end, ms: end.t - start.t, lowest };
          }
        }
        expect(series.longestSlow(from, to, direction, limit)).toEqual(best);
      }),
    );
  });
});
