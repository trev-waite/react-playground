import { describe, expect, test } from "bun:test";
import { arrive, atRest, CUT_FROM, GAPS, launch, launchDelay, lean, restingRunner, stepRunner, STRIPES, stripeBands, trailLength, type Place, type Runner } from "./motion";

const STAGE = 1200;
const STEP = 1 / 240;
const TAIL = 260;

/** A line of letters set edge to edge, like the measured layout. */
function line(row: number, count: number, from = 140, width = 62): Place[] {
  return Array.from({ length: count }, (_, i) => ({ left: from + i * width, width: width - 4, line: row, tail: TAIL }));
}

/** How far two letters' painted boxes overlap, in pixels, if they are both on the stage. */
function overlap(a: Place, ra: Runner, b: Place, rb: Runner): number {
  const al = a.left + ra.x;
  const bl = b.left + rb.x;
  if (al > STAGE || bl > STAGE || al + a.width < 0 || bl + b.width < 0) return 0;
  return Math.min(al + a.width, bl + b.width) - Math.max(al, bl);
}

function run(places: Place[], runners: Runner[], seconds: number, each: (runners: Runner[]) => void, step = STEP) {
  for (let t = 0; t < seconds; t += step) {
    runners.forEach((runner, i) => (runners[i] = stepRunner(runner, places[i]!, STAGE, step)));
    each(runners);
  }
}

describe("speed type", () => {
  test("the stripes step down from the cut to the baseline, each thinner than the last", () => {
    const bands = stripeBands(100);
    expect(bands[0]!.top).toBeCloseTo((CUT_FROM + GAPS[0]) * 100, 9);
    expect(bands.at(-1)!.bottom).toBeCloseTo(100, 6);
    for (let i = 1; i < bands.length; i++) {
      expect(bands[i]!.top).toBeGreaterThan(bands[i - 1]!.bottom);
      expect(bands[i]!.bottom - bands[i]!.top).toBeLessThan(bands[i - 1]!.bottom - bands[i - 1]!.top);
    }
    expect(STRIPES.length).toBe(GAPS.length);
  });

  test("the front of the line goes first, and the lower line follows the upper", () => {
    const [back, front] = [line(0, 10)[0]!, line(0, 10)[9]!];
    expect(launchDelay(front, STAGE)).toBeLessThan(launchDelay(back, STAGE));
    expect(launchDelay(line(1, 10)[9]!, STAGE)).toBeGreaterThan(launchDelay(front, STAGE));
  });

  test("a lap leaves every letter back in its place, at rest", () => {
    const places = line(0, 12);
    const runners = places.map(place => launch(restingRunner(), STAGE, launchDelay(place, STAGE)));
    let wrapped = 0;
    run(places, runners, 4, now => {
      wrapped += now.filter(runner => runner.phase === "in" && runner.x < -STAGE * 0.5).length;
    });
    expect(wrapped).toBeGreaterThan(0);
    for (const runner of runners) {
      expect(atRest(runner)).toBe(true);
      expect(runner.x).toBe(0);
    }
  });

  test("no letter runs into its neighbours on the way out, round and back", () => {
    for (const row of [0, 1]) {
      const places = line(row, 14);
      const runners = places.map(place => launch(restingRunner(), STAGE, launchDelay(place, STAGE)));
      let worst = 0;
      run(places, runners, 4, now => {
        for (let i = 0; i < places.length; i++) {
          for (let j = i + 1; j < places.length; j++) worst = Math.max(worst, overlap(places[i]!, now[i]!, places[j]!, now[j]!));
        }
      });
      expect(worst).toBeLessThanOrEqual(0);
    }
  });

  test("a tap while a sweep still carries the letters starts the lap from rest, so none runs into its neighbour", () => {
    const places = line(0, 14);
    const runners = places.map((place, i) => {
      const runner = restingRunner();
      runner.v = 960 * Math.exp(-((i - 4) ** 2) / 8);
      return launch(runner, STAGE, launchDelay(place, STAGE));
    });
    let worst = 0;
    run(places, runners, 4, now => {
      for (let i = 0; i + 1 < places.length; i++) worst = Math.max(worst, overlap(places[i]!, now[i]!, places[i + 1]!, now[i + 1]!));
    });
    expect(worst).toBeLessThanOrEqual(0);
  });

  test("a lap started while a sweep is still settling never brings two letters closer than they were, at 60fps", () => {
    const frame = 1 / 60;
    for (const [centre, peak, settle] of [[7, 1600, 0.1], [10, 960, 0.05], [3, -1600, 0.2]] as const) {
      const places = line(0, 14);
      const pushed = places.map((_, i) => {
        const runner = restingRunner();
        runner.v = peak * Math.exp(-((i - centre) ** 2) / 8);
        return runner;
      });
      run(places, pushed, settle, () => {}, frame);
      const start = places.map((place, i) => (i + 1 < places.length ? Math.max(0, overlap(place, pushed[i]!, places[i + 1]!, pushed[i + 1]!)) : 0));
      const runners = pushed.map((runner, i) => launch(runner, STAGE, launchDelay(places[i]!, STAGE)));
      const worst = start.map(() => 0);
      run(places, runners, 4, now => {
        for (let i = 0; i + 1 < places.length; i++) worst[i] = Math.max(worst[i]!, overlap(places[i]!, now[i]!, places[i + 1]!, now[i + 1]!));
      }, frame);
      worst.forEach((most, i) => expect(most).toBeLessThanOrEqual(start[i]! + 1));
    }
  });

  test("a letter only comes round once its streak has left the stage", () => {
    const place = line(0, 1, 600)[0]!;
    let runner = launch(restingRunner(), STAGE, 0);
    let lastOnStage = 0;
    for (let t = 0; t < 2 && runner.phase === "out"; t += STEP) {
      lastOnStage = place.left + runner.x - trailLength(runner.v, 3, TAIL);
      runner = stepRunner(runner, place, STAGE, STEP);
    }
    expect(runner.phase).toBe("in");
    expect(lastOnStage).toBeGreaterThan(STAGE);
  });

  test.each([30, 60, 120])("braking lands on the planned overshoot at %i fps, then settles home", fps => {
    const place = line(0, 1)[0]!;
    let runner = arrive(STAGE);
    const step = 1 / fps;
    while (runner.phase === "in") runner = stepRunner(runner, place, STAGE, step);
    expect(runner.x).toBeGreaterThan(0);
    expect(runner.x).toBeCloseTo(0.012 * STAGE, 0);
  });

  test("the opening brings every letter in from the left and sets it down in its place", () => {
    const places = line(0, 8);
    const runners = places.map(place => arrive(STAGE, launchDelay(place, STAGE)));
    for (const [i, runner] of runners.entries()) expect(places[i]!.left + places[i]!.width + runner.x).toBeLessThan(0);
    run(places, runners, 4, () => {});
    for (const runner of runners) expect(atRest(runner)).toBe(true);
  });

  test("speed leans the letters forward and draws out their streaks, the lowest stripe furthest", () => {
    expect(lean(0)).toBeCloseTo(0, 9);
    expect(lean(2000)).toBeLessThan(0);
    expect(lean(-2000)).toBeGreaterThan(0);
    expect(trailLength(0, 0, TAIL)).toBe(0);
    expect(trailLength(1500, 3, TAIL)).toBeGreaterThan(trailLength(1500, 0, TAIL));
    expect(trailLength(1e6, 3, TAIL)).toBeLessThanOrEqual(TAIL);
  });
});
