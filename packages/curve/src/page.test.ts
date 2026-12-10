import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import vm from "node:vm";
import { pageScript, type InPageCurve, type TraceData, type Track } from "./index.ts";

// One seed, so every run tries the same cases and a case that fails fails every run; change it to try others.
fc.configureGlobal({ seed: 1 });

/**
 * The injected script, run as a page runs it, in a browser whose real time, frames, messages and timers the test
 * drives: frames paint after uneven waits that a seed picks, as a busy runner paints them. What the page sees must
 * not depend on the seed.
 */

const FRAME_MS = 1000 / 60;

/** Picks real waits from `seed`, the same for the same seed. */
const waits = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return 1 + (seed % 40);
};

function browser(seed: number, { paints = true } = {}) {
  const wait = waits(seed);
  let real = 5000 + wait();
  let handle = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const frames = new Map<number, (at: number) => void>();
  const idles = new Map<number, (deadline: IdleDeadline) => void>();
  const messages: (() => void)[] = [];
  const errors: unknown[] = [];
  const timeline = {};
  const animations: FakeAnimation[] = [];
  /**
   * An animation as the Web Animations spec runs one, on the real clock: its time is held, or counted from a start time
   * at its rate; it is finished at either end in the direction it plays, and play rewinds it from there.
   */
  class FakeAnimation {
    readonly effect = { getComputedTiming: () => ({ endTime: this.duration }) };
    rate = 1;
    start: number | null = null;
    hold: number | null = 0;
    paused = false;
    idle = false;
    constructor(
      readonly duration: number,
      readonly timeline: object,
    ) {}
    get currentTime(): number | null {
      if (this.idle) return null;
      const time = this.hold ?? (real - this.start!) * this.rate;
      if (this.paused || this.hold !== null) return time;
      return this.rate > 0 ? Math.min(time, this.duration) : Math.max(time, 0);
    }
    set currentTime(time: number) {
      this.idle = false;
      if (this.rate === 0 || this.paused) [this.hold, this.start] = [time, null];
      else [this.hold, this.start] = [null, real - time / this.rate];
    }
    get playbackRate() {
      return this.rate;
    }
    set playbackRate(rate: number) {
      const time = this.currentTime;
      this.rate = rate;
      if (time !== null) this.currentTime = time;
    }
    get playState(): AnimationPlayState {
      if (this.idle) return "idle";
      if (this.paused) return "paused";
      const time = this.currentTime!;
      return (this.rate > 0 && time >= this.duration) || (this.rate < 0 && time <= 0) ? "finished" : "running";
    }
    play() {
      const time = this.currentTime;
      const at = this.rate > 0 && (time === null || time < 0 || time >= this.duration) ? 0 : this.rate < 0 && (time === null || time <= 0 || time > this.duration) ? this.duration : time!;
      this.paused = false;
      this.currentTime = at;
    }
    pause() {
      const time = this.currentTime;
      this.paused = true;
      if (time !== null) this.currentTime = time;
    }
    reverse() {
      this.rate = -this.rate;
      this.play();
    }
    updatePlaybackRate(rate: number) {
      this.playbackRate = rate;
    }
    finish() {
      if (this.rate === 0) throw new Error("InvalidStateError: an animation with a playback rate of 0 can't finish.");
      this.currentTime = this.rate > 0 ? this.duration : 0;
    }
  }
  class FakeElement {
    animate(_: Keyframe[], duration: number) {
      const animation = new FakeAnimation(duration, timeline);
      animation.play();
      animations.push(animation);
      return animation;
    }
  }
  const box = { x: 0, shown: true };
  class FakeEvent {
    readonly created = real;
  }
  Object.defineProperty(FakeEvent.prototype, "timeStamp", { configurable: true, get: function (this: FakeEvent) { return this.created; } });
  const element = { getBoundingClientRect: () => ({ x: box.x, y: 0, width: 10, height: 10 }), checkVisibility: () => box.shown };
  const context = vm.createContext({
    performance: { now: () => real },
    setTimeout: (run: () => void, ms: number) => {
      timers.set(++handle, { at: real + ms, run });
      return handle;
    },
    clearTimeout: (id: number) => void timers.delete(id),
    requestAnimationFrame: (run: (at: number) => void) => {
      frames.set(++handle, run);
      return handle;
    },
    cancelAnimationFrame: (id: number) => void frames.delete(id),
    requestIdleCallback: (run: (deadline: IdleDeadline) => void) => {
      idles.set(++handle, run);
      return handle;
    },
    cancelIdleCallback: (id: number) => void idles.delete(id),
    MessageChannel: class {
      port1 = { onmessage: null as (() => void) | null, close: () => {} };
      port2 = { postMessage: () => void messages.push(() => this.port1.onmessage?.()), close: () => {} };
    },
    Event: FakeEvent,
    Animation: FakeAnimation,
    Element: FakeElement,
    reportError: (error: unknown) => void errors.push(error),
    document: {
      timeline,
      getAnimations: () => animations,
      querySelector: (selector: string) => {
        if (selector === "[") throw new SyntaxError("'[' is not a valid selector.");
        return selector === "#box" ? element : null;
      },
    },
    getComputedStyle: () => ({ opacity: "1", transform: "none", scale: "none" }),
    DOMMatrixReadOnly: class {
      a = 1;
      b = 0;
    },
  });
  context.window = context;
  // A runner may inject it twice, as an init script and again into the page it has; the second is a no-op.
  vm.runInContext(pageScript, context);
  vm.runInContext(pageScript, context);
  const page = context as {
    __curve: InPageCurve;
    performance: { now: () => number };
    Date: DateConstructor;
    setTimeout: (run: () => void, ms?: number) => number;
    setInterval: (run: () => void, ms?: number) => number;
    clearInterval: (id: number) => void;
    requestAnimationFrame: (run: (at: number) => void) => number;
    requestIdleCallback: (run: (deadline: IdleDeadline) => void) => number;
    Event: new () => { timeStamp: number };
    Element: typeof FakeElement;
  };

  /** The next thing the real browser does: deliver a message, fire a timer, or paint a frame. Returns false if there is nothing. */
  const tick = () => {
    const message = messages.shift();
    if (message) return message(), true;
    const paintAt = paints && frames.size ? real + wait() : Infinity;
    const timer = [...timers].reduce<[number, { at: number; run: () => void }] | undefined>((soonest, entry) => (!soonest || entry[1].at < soonest[1].at ? entry : soonest), undefined);
    if (timer && timer[1].at <= paintAt) {
      real = Math.max(real, timer[1].at);
      timers.delete(timer[0]);
      timer[1].run();
      return true;
    }
    if (paintAt === Infinity) return false;
    real = paintAt;
    const due = [...frames.values()];
    frames.clear();
    for (const run of due) run(real);
    const idle = [...idles];
    for (const [id, run] of idle) {
      idles.delete(id);
      run({ didTimeout: false, timeRemaining: () => 5 });
    }
    return true;
  };

  return {
    page,
    box,
    animations,
    timeline,
    errors,
    /** An animation a style change made, as the browser makes one: running from its start on the real clock, with no script calling play. */
    transition(duration: number) {
      const animation = new FakeAnimation(duration, timeline);
      [animation.hold, animation.start] = [null, real];
      animations.push(animation);
      return animation;
    },
    FakeAnimation,
    /** Real time passes, for as long as the runner takes between calls. */
    idle() {
      real += wait();
    },
    /** Runs the browser until `promise` settles, as the real one runs while the runner waits on it. */
    async run<T>(promise: Promise<T>): Promise<T> {
      let settled = false;
      promise.then(
        () => (settled = true),
        () => (settled = true),
      );
      for (let steps = 0; ; steps++) {
        await new Promise(resolve => setImmediate(resolve));
        if (settled) return promise;
        if (steps > 100_000 || !tick()) throw new Error("The page is waiting on nothing the browser will do.");
      }
    },
    /** What is still waiting on the real browser: Curve's own waits included. */
    waiting: () => ({ timers: timers.size, frames: frames.size, idles: idles.size }),
  };
}

type Browser = ReturnType<typeof browser>;
const TRACK: Track[] = [{ name: "x", selector: "#box", property: "x" }];

/** What a page script does when it runs: each callback it sets logs when it ran, by the page's clock. */
type Work =
  | { timeout: number; next: Work[] }
  | { interval: number; times: number }
  | { frame: Work[] }
  | { idle: Work[] }
  | { move: number }
  | { animate: number; rate: number }
  | { transition: number }
  | { reverse: number };
/** What the runner does between moves of time. */
type Act = { advance: number } | { dispatch: Work[] } | { flush: true };

const work: fc.Arbitrary<Work> = fc.letrec<{ work: Work }>(tie => ({
  work: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.record({ move: fc.integer({ min: -100, max: 100 }) }),
    fc.record({ animate: fc.integer({ min: 1, max: 200 }), rate: fc.constantFrom(1, 2, 0.5, -1.3) }),
    fc.record({ transition: fc.integer({ min: 1, max: 200 }) }),
    fc.record({ reverse: fc.nat(5) }),
    fc.record({ interval: fc.integer({ min: 0, max: 40 }), times: fc.integer({ min: 1, max: 4 }) }),
    fc.record({ timeout: fc.oneof(fc.integer({ min: 0, max: 60 }), fc.double({ min: 0, max: 60, noNaN: true })), next: fc.array(tie("work"), { maxLength: 2 }) }),
    fc.record({ frame: fc.array(tie("work"), { maxLength: 2 }) }),
    fc.record({ idle: fc.array(tie("work"), { maxLength: 2 }) }),
  ),
})).work;
const act: fc.Arbitrary<Act> = fc.oneof(
  fc.record({ advance: fc.oneof(fc.integer({ min: 0, max: 80 }), fc.double({ min: 0, max: 80, noNaN: true })) }),
  fc.record({ dispatch: fc.array(work, { minLength: 1, maxLength: 3 }) }),
  fc.constant({ flush: true as const }),
);

type Entry = { what: string; at: number; expected?: [number, number] };

/** Records `acts` in `real`, and logs when each callback ran and when the model says it should have. */
async function recording(real: Browser, acts: Act[]) {
  const { page } = real;
  const log: Entry[] = [];
  let since = 0;
  const now = () => page.performance.now() - since;
  const grid = (at: number) => Math.round(at / FRAME_MS) * FRAME_MS;
  // `level` is how deep in timers set by timers the work runs, which browsers clamp at 4 ms past the fifth.
  const perform = (each: Work, level: number) => {
    const at = now();
    if ("move" in each) real.box.x += each.move;
    else if ("animate" in each) new page.Element().animate([], each.animate).updatePlaybackRate(each.rate);
    else if ("transition" in each) real.transition(each.transition);
    else if ("reverse" in each) real.animations[each.reverse]?.reverse();
    else if ("timeout" in each) {
      const delay = level >= 5 ? Math.max(each.timeout, 4) : each.timeout;
      page.setTimeout(() => {
        log.push({ what: "timeout", at: now(), expected: [at + delay, at + delay] });
        for (const next of each.next) perform(next, level + 1);
      }, each.timeout);
    } else if ("interval" in each) {
      let runs = 0;
      const every = Math.max(each.interval, 4);
      const id = page.setInterval(() => {
        runs++;
        log.push({ what: "interval", at: now(), expected: [at + runs * every, at + runs * every] });
        if (runs === each.times) page.clearInterval(id);
      }, each.interval);
    } else if ("frame" in each) {
      page.requestAnimationFrame(stamp => {
        // A frame runs at the first frame from when it was asked for, and is handed its own time.
        log.push({ what: "frame", at: now(), expected: [at, at + FRAME_MS] });
        expect(stamp - since).toBe(now());
        expect(grid(now())).toBeCloseTo(now(), 9);
        for (const next of each.frame) perform(next, 0);
      });
    } else {
      page.requestIdleCallback(() => {
        log.push({ what: "idle", at: now(), expected: [at, at + FRAME_MS] });
        for (const next of each.idle) perform(next, 0);
      });
    }
  };

  await real.run(page.__curve.start(TRACK, FRAME_MS));
  since = page.performance.now();
  for (const each of acts) {
    real.idle();
    if ("advance" in each) await real.run(page.__curve.advance(each.advance));
    else if ("flush" in each) await real.run(page.__curve.flush());
    else {
      // An input event: its time is the page's time when it came, however late the page reads it.
      const event = new page.Event();
      log.push({ what: "event", at: event.timeStamp - since, expected: [now(), now()] });
      for (const next of each.dispatch) perform(next, 0);
    }
  }
  real.idle();
  const trace = await real.run(page.__curve.finish(30));
  return { trace, log, animations: real.animations.map(({ currentTime, playState, playbackRate }) => [currentTime, playState, playbackRate]) };
}

describe("on Curve's clock", () => {
  test("a page sees the same times and records the same trace however unevenly the real browser runs", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(act, { maxLength: 25 }), fc.nat(), fc.nat(), async (acts, one, other) => {
        const first = await recording(browser(one), acts);
        expect(await recording(browser(other), acts)).toEqual(first);
      }),
      { numRuns: 150 },
    );
  });

  test("timers fire at their own times, frames and idle work at the first frame due, and each frame is sampled on the grid", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(act, { maxLength: 25 }), fc.nat(), async (acts, seed) => {
        const real = browser(seed);
        const { trace, log } = await recording(real, acts);
        for (const { what, at, expected } of log) {
          const [from, to] = expected!;
          expect({ what, at: at >= from - 1e-9 && at <= to + 1e-9 }).toEqual({ what, at: true });
        }
        expect(log.map(({ at }) => at)).toEqual(log.map(({ at }) => at).toSorted((a, b) => a - b));
        expect(trace.frames.map(({ t }) => t)).toEqual(Array.from({ length: Math.floor(trace.end / FRAME_MS + 1e-9) + 1 }, (_, index) => index * FRAME_MS));
        expect(real.errors).toEqual([]);
      }),
      { numRuns: 150 },
    );
  });
});

describe("animations", () => {
  test("move by the page's time from the frame after they start, at the rate the page set, and only while running", async () => {
    const real = browser(1);
    const { page, FakeAnimation, timeline } = real;
    const running = real.transition(1000);
    running.currentTime = 100;
    const paused = real.transition(1000);
    paused.pause();
    paused.currentTime = 50;
    const scrolling = new FakeAnimation(1000, {});
    scrolling.play();
    real.animations.push(scrolling);
    await real.run(page.__curve.start(TRACK, 10));
    // Until time is held, it runs on the real clock.
    const heldAt = running.currentTime!;
    const startedAt = scrolling.currentTime!;
    await real.run(page.__curve.advance(25));
    const later = new page.Element().animate([], 1000);
    later.playbackRate = 2;
    const made = real.transition(1000);
    real.idle();
    await real.run(page.__curve.advance(15));
    expect([running.currentTime, paused.currentTime, later.currentTime, made.currentTime, later.playbackRate]).toEqual([heldAt + 40, 50, 20, 10, 2]);
    // An animation on another timeline keeps its own.
    expect(scrolling.currentTime).toBeGreaterThan(startedAt);
    await real.run(page.__curve.finish(0));
    expect(new Set([running, later, made].map(each => each.rate))).toEqual(new Set([1, 2]));
    expect(timeline).toBe(running.timeline);
  });

  test("finish at their end and go back to their own clock, so one reversed from there plays back from its end", async () => {
    const real = browser(2);
    const { page } = real;
    await real.run(page.__curve.start(TRACK, 10));
    const opening = new page.Element().animate([], 100);
    await real.run(page.__curve.advance(120));
    expect([opening.playState, opening.currentTime, opening.playbackRate]).toEqual(["finished", 100, 1]);
    opening.updatePlaybackRate(-1.3);
    opening.play();
    real.idle();
    await real.run(page.__curve.advance(20));
    expect([opening.playState, opening.currentTime, opening.playbackRate]).toEqual(["running", 100 - 1.3 * 10, -1.3]);
    opening.finish();
    expect([opening.playState, opening.currentTime]).toEqual(["finished", 0]);
    opening.reverse();
    await real.run(page.__curve.advance(10));
    expect([opening.playState, opening.currentTime, opening.playbackRate]).toEqual(["running", 0, 1.3]);
    await real.run(page.__curve.advance(20));
    opening.pause();
    await real.run(page.__curve.advance(15));
    // Played again between frames, it moves on from the frame after.
    opening.play();
    await real.run(page.__curve.advance(15));
    expect(opening.currentTime).toBeCloseTo(1.3 * 30, 9);
    opening.finish();
    opening.play();
    expect(opening.currentTime).toBe(0);
    await real.run(page.__curve.finish(0));
    expect(opening.rate).toBe(1.3);
  });
});

test("a timer that keeps setting itself with no delay still lets time move, as browsers make each past the fifth wait 4 ms", async () => {
  const real = browser(6);
  const { page } = real;
  await real.run(page.__curve.start(TRACK, FRAME_MS));
  const since = page.performance.now();
  const seen: number[] = [];
  const loop = () => {
    seen.push(page.performance.now() - since);
    if (seen.length < 10) page.setTimeout(loop, 0);
  };
  page.setTimeout(loop, 0);
  await real.run(page.__curve.advance(100));
  expect(seen).toEqual([0, 0, 0, 0, 0, 4, 8, 12, 16, 20]);
});

test("timers due together fire in the order they were set, and work asked for from a frame or idle callback waits for the next frame", async () => {
  const real = browser(8);
  const { page } = real;
  await real.run(page.__curve.start(TRACK, 10));
  const since = page.performance.now();
  const seen: string[] = [];
  const at = (what: string) => () => seen.push(`${what} ${page.performance.now() - since}`);
  page.setTimeout(at("second"), 5);
  page.setTimeout(at("first"), 0);
  page.setTimeout(at("third"), 5);
  page.requestAnimationFrame(() => {
    at("frame")();
    page.requestAnimationFrame(at("next frame"));
  });
  page.requestIdleCallback(() => {
    at("idle")();
    page.requestIdleCallback(at("next idle"));
  });
  await real.run(page.__curve.advance(25));
  expect(seen).toEqual(["first 0", "second 5", "third 5", "frame 10", "idle 10", "next frame 20", "next idle 20"]);
});

describe("handing time back", () => {
  test("time never jumps or runs backwards, and what waits runs on real time again from where it was held", async () => {
    const real = browser(7);
    const { page } = real;
    const seen: number[] = [];
    const before = page.performance.now();
    page.setTimeout(() => seen.push(page.performance.now()), 100);
    await real.run(page.__curve.start(TRACK, FRAME_MS));
    const held = page.performance.now();
    real.idle();
    expect(page.performance.now()).toBe(held);
    await real.run(page.__curve.advance(40));
    expect(page.performance.now()).toBe(held + 40);
    await real.run(page.__curve.finish(0));
    expect(page.performance.now()).toBe(held + 40);
    await real.run(new Promise<void>(resolve => page.setTimeout(resolve, 200)));
    expect(seen).toEqual([before + 100]);
    expect(page.performance.now()).toBeGreaterThanOrEqual(held + 240);
    expect(real.waiting()).toEqual({ timers: 0, frames: 0, idles: 0 });
  });

  test("Date follows the page's time, and an event's time is when it came", async () => {
    const real = browser(3);
    const { page } = real;
    await real.run(page.__curve.start(TRACK, FRAME_MS));
    const date = page.Date.now();
    const event = new page.Event();
    real.idle();
    await real.run(page.__curve.advance(50));
    expect([page.Date.now() - date, new page.Date().getTime() - date, event.timeStamp]).toEqual([50, 50, page.performance.now() - 50]);
    expect(typeof page.Date()).toBe("string");
    expect(new page.Date(0).getTime()).toBe(0);
  });
});

describe("a recording settles once, however it ends, and never leaves time held", () => {
  test("refuses a second recording, a move while another runs, and calls with nothing to record", async () => {
    const real = browser(2);
    const { page } = real;
    await expect(real.run(page.__curve.advance(10))).rejects.toThrow("Curve is not recording.");
    await expect(real.run(page.__curve.finish(10))).rejects.toThrow("Curve is not recording.");
    await real.run(page.__curve.start(TRACK, FRAME_MS));
    await expect(real.run(page.__curve.start(TRACK, FRAME_MS))).rejects.toThrow("Curve is already recording; finish or cancel that recording first.");
    const moving = page.__curve.advance(50);
    await expect(real.run(page.__curve.advance(10))).rejects.toThrow("Curve is already moving this recording's time");
    await real.run(moving);
    await expect(real.run(page.__curve.advance(-1))).rejects.toThrow("advance takes 0 ms or more; got -1");
    const trace: TraceData = await real.run(page.__curve.finish(0));
    expect(trace.end).toBe(50);
  });

  test("a cancel stops a move part way and hands time back; an unreadable sample or a hidden page ends it too", async () => {
    const real = browser(4);
    const { page } = real;
    await real.run(page.__curve.start(TRACK, FRAME_MS));
    const moving = page.__curve.advance(1000);
    for (let ticks = 0; ticks < 20; ticks++) await new Promise(resolve => setImmediate(resolve));
    page.__curve.cancel();
    await expect(real.run(moving)).rejects.toThrow("Curve: the recording was cancelled.");
    page.setTimeout(() => {}, 10);
    expect(real.waiting().timers).toBe(1);

    await expect(real.run(page.__curve.start([{ name: "x", selector: "[", property: "x" }], FRAME_MS))).rejects.toThrow("'[' is not a valid selector.");
    await expect(real.run(page.__curve.start(TRACK, FRAME_MS))).resolves.toBeUndefined();
    page.__curve.cancel();

    const hidden = browser(5, { paints: false });
    await expect(hidden.run(hidden.page.__curve.start(TRACK, FRAME_MS))).rejects.toThrow("Curve: the page painted no frame within 2000 ms; is it hidden?");
    expect(hidden.waiting()).toEqual({ timers: 0, frames: 1, idles: 0 });
  });
});
