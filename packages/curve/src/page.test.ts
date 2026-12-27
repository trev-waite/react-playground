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
/** Curve keeps held times on whole multiples of 1/GRID ms. */
const GRID = 2 ** 16;

/** Picks real waits from `seed`, the same for the same seed. */
const waits = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return 1 + (seed % 40);
};

function browser(seed: number, { paints = true, origin }: { paints?: boolean; origin?: number } = {}) {
  const wait = waits(seed);
  let real = origin ?? 5000 + wait();
  let handle = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const frames = new Map<number, (at: number) => void>();
  const idles = new Map<number, (deadline: IdleDeadline) => void>();
  const messages: (() => void)[] = [];
  // The rest of the frame being painted, one step per task.
  const painting: (() => void)[] = [];
  // Transitions a style change made since the last frame, which start at the next.
  const starting: FakeAnimation[] = [];
  const errors: unknown[] = [];
  let painted = 0;
  class FakeTimeline {
    get currentTime() {
      return real;
    }
  }
  const timeline = new FakeTimeline();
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
    readonly duration: number;
    readonly timeline: FakeTimeline;
    constructor(duration: number, timeline: FakeTimeline) {
      this.duration = duration;
      this.timeline = timeline;
    }
    get currentTime(): number | null {
      if (this.idle) return null;
      const time = this.hold ?? (real - this.start!) * this.rate;
      if (this.paused || this.hold !== null) return time;
      return this.rate > 0 ? Math.min(time, this.duration) : Math.max(time, 0);
    }
    set currentTime(time: number) {
      this.idle = false;
      // Sought to its end in the direction it plays, it is finished, and holds there.
      const ended = (this.rate > 0 && time >= this.duration) || (this.rate < 0 && time <= 0);
      if (this.rate === 0 || this.paused || ended) [this.hold, this.start] = [time, null];
      else [this.hold, this.start] = [null, real - time / this.rate];
    }
    get playbackRate() {
      return this.rate;
    }
    set playbackRate(rate: number) {
      this.#setRate(rate);
    }
    // A browser's own methods call each other directly, never through what a script put on the prototype, so these
    // are what they call.
    #setRate(rate: number) {
      if (!Number.isFinite(rate)) throw new TypeError(`${rate} is not a finite number.`);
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
      this.begin();
    }
    /** Play, as the browser's own methods start an animation. */
    begin() {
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
      this.begin();
    }
    updatePlaybackRate(rate: number) {
      this.#setRate(rate);
    }
    finish() {
      if (this.rate === 0 || (this.rate > 0 && this.duration === Infinity)) throw new Error("InvalidStateError: this animation can't finish.");
      this.currentTime = this.rate > 0 ? this.duration : 0;
    }
    addEventListener() {}
  }
  /** A port of a channel: a message posted to one is a task that delivers it to the other. */
  class FakePort {
    #handler: ((event: { data: unknown }) => void) | null = null;
    partner: FakePort | null = null;
    get onmessage() {
      return this.#handler;
    }
    set onmessage(handler: ((event: { data: unknown }) => void) | null) {
      this.#handler = handler;
    }
    start() {}
    postMessage(data: unknown) {
      const to = this.partner;
      if (to) messages.push(() => to.#handler?.({ data }));
    }
    dispatchEvent(event: { data: unknown }) {
      this.#handler?.(event);
      return true;
    }
    close() {}
  }
  class FakeElement {
    animate(_: Keyframe[], duration: number) {
      const animation = new FakeAnimation(duration, timeline);
      animation.begin();
      animations.push(animation);
      return animation;
    }
  }
  const box = { x: 0, shown: true };
  class FakeEvent {
    readonly created = real;
    readonly type: string;
    readonly init: EventInit;
    constructor(type = "", init: EventInit = {}) {
      this.type = type;
      this.init = init;
    }
  }
  // The listeners Curve put on the window, by event type.
  const listeners = new Map<string, (event: unknown) => void>();
  const observers: { callback: (entries: unknown[], observer: unknown) => void }[] = [];
  class FakeObserver {
    readonly callback: (entries: unknown[], observer: unknown) => void;
    constructor(callback: (entries: unknown[], observer: unknown) => void) {
      this.callback = callback;
      observers.push(this);
    }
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
    requestIdleCallback: (run: (deadline: IdleDeadline) => void, _options?: IdleRequestOptions) => {
      idles.set(++handle, run);
      return handle;
    },
    cancelIdleCallback: (id: number) => void idles.delete(id),
    MessageChannel: class {
      port1 = new FakePort();
      port2 = new FakePort();
      constructor() {
        [this.port1.partner, this.port2.partner] = [this.port2, this.port1];
      }
    },
    MessagePort: FakePort,
    MessageEvent: class {
      readonly type: string;
      readonly data: unknown;
      constructor(type: string, init: { data: unknown }) {
        this.type = type;
        this.data = init.data;
      }
    },
    structuredClone,
    crypto,
    IntersectionObserver: class extends FakeObserver {},
    ResizeObserver: class extends FakeObserver {},
    IntersectionObserverEntry: class {
      readonly made = real;
      get time() {
        return this.made;
      }
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    EventTarget: class {
      addEventListener(this: unknown, type: string, listener: (event: unknown) => void) {
        if (!(this instanceof FakeAnimation)) listeners.set(type, listener);
      }
    },
    Event: FakeEvent,
    AnimationEvent: class extends FakeEvent {},
    TransitionEvent: class extends FakeEvent {},
    Animation: FakeAnimation,
    AnimationTimeline: FakeTimeline,
    Element: FakeElement,
    reportError: (error: unknown) => void errors.push(error),
    queueMicrotask,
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
    requestIdleCallback: (run: (deadline: IdleDeadline) => void, options?: IdleRequestOptions) => number;
    Event: new (type?: string) => { timeStamp: number; type: string };
    IntersectionObserver: new (callback: (entries: unknown[]) => void) => object;
    ResizeObserver: new (callback: (entries: unknown[]) => void) => object;
    IntersectionObserverEntry: new () => { time: number };
    Element: typeof FakeElement;
    queueMicrotask: (run: () => void) => void;
    cancelAnimationFrame: (id: number) => void;
    MessageChannel: new () => { port1: FakePort; port2: FakePort };
  };

  /** The next thing the real browser does: go on with a frame, deliver a message, fire a timer, or paint a frame. Returns false if there is nothing. */
  const tick = () => {
    const step = painting.shift();
    if (step) return step(), true;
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
    painted++;
    real = paintAt;
    for (const animation of starting.splice(0)) if (animation.hold !== null && !animation.paused && animation.rate !== 0) [animation.start, animation.hold] = [real - animation.hold / animation.rate, null];
    // Each callback asked for before the frame runs as a task of its own, so the microtasks it queues run before the
    // next; one an earlier one cancelled does not run. Idle work runs once the frame has painted.
    for (const id of frames.keys())
      painting.push(() => {
        const run = frames.get(id);
        if (run && frames.delete(id)) run(real);
      });
    painting.push(() => {
      // Idle work asked for from here on waits for the next frame.
      const due = [...idles];
      for (const [id, run] of due) {
        idles.delete(id);
        run({ didTimeout: false, timeRemaining: () => 5 });
      }
    });
    return true;
  };

  return {
    page,
    box,
    listeners,
    observers,
    /** How many frames the real browser has painted. */
    painted: () => painted,
    /** The real browser's clock. */
    real: () => real,
    animations,
    timeline,
    errors,
    /** An animation a style change made, as the browser makes one: running from its start at the next frame, with no script calling play. */
    transition(duration: number) {
      const animation = new FakeAnimation(duration, timeline);
      starting.push(animation);
      animations.push(animation);
      return animation;
    },
    FakeAnimation,
    FakeTimeline,
    /** Real time passes, for as long as the runner takes between calls. */
    idle() {
      real += wait();
    },
    /** Real time passes by `ms`, which need not be whole. */
    pass(ms: number) {
      real += ms;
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
  | { reverse: number }
  | { message: Work[] };
/** What the runner does between moves of time. */
type Act = { advance: number } | { dispatch: Work[] } | { until: number };

const work: fc.Arbitrary<Work> = fc.letrec<{ work: Work }>(tie => ({
  work: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.record({ move: fc.integer({ min: -100, max: 100 }) }),
    fc.record({ animate: fc.integer({ min: 1, max: 200 }), rate: fc.constantFrom(1, 2, 0.5, -1.3) }),
    fc.record({ transition: fc.integer({ min: 1, max: 200 }) }),
    fc.record({ reverse: fc.nat(5) }),
    fc.record({ message: fc.array(tie("work"), { maxLength: 2 }) }),
    fc.record({ interval: fc.integer({ min: 0, max: 40 }), times: fc.integer({ min: 1, max: 4 }) }),
    fc.record({ timeout: fc.oneof(fc.integer({ min: 0, max: 60 }), fc.double({ min: 0, max: 60, noNaN: true })), next: fc.array(tie("work"), { maxLength: 2 }) }),
    fc.record({ frame: fc.array(tie("work"), { maxLength: 2 }) }),
    fc.record({ idle: fc.array(tie("work"), { maxLength: 2 }) }),
  ),
})).work;
const act: fc.Arbitrary<Act> = fc.oneof(
  fc.record({ advance: fc.oneof(fc.integer({ min: 0, max: 80 }), fc.double({ min: 0, max: 80, noNaN: true })) }),
  fc.record({ dispatch: fc.array(work, { minLength: 1, maxLength: 3 }) }),
  fc.record({ until: fc.integer({ min: 0, max: 4 }) }),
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
    } else if ("message" in each) {
      // A message the page posts to itself, as React's scheduler does, comes as a task at the time it was sent.
      const channel = new page.MessageChannel();
      channel.port1.onmessage = () => {
        log.push({ what: "message", at: now(), expected: [at, at] });
        for (const next of each.message) perform(next, 0);
      };
      channel.port2.postMessage(null);
    } else if ("frame" in each) {
      page.requestAnimationFrame(stamp => {
        // A frame runs at the first frame from when it was asked for, and is handed its own time.
        log.push({ what: "frame", at: now(), expected: [at, at + FRAME_MS] });
        // Exactly on the frame grid from the recording's start, as Curve counts it, to the nearest step of its time grid.
        expect(stamp - since).toBe(now());
        expect(stamp).toBe(Math.round((since + grid(now())) * GRID) / GRID);
        for (const next of each.frame) perform(next, 0);
      });
    } else {
      page.requestIdleCallback(() => {
        log.push({ what: "idle", at: now(), expected: [at, at + FRAME_MS] });
        for (const next of each.idle) perform(next, 0);
      });
    }
  };

  const id = await real.run(page.__curve.start(TRACK, FRAME_MS));
  since = page.performance.now();
  for (const each of acts) {
    real.idle();
    if ("advance" in each) await real.run(page.__curve.advance(id, each.advance));
    else if ("until" in each) {
      let asked = 0;
      expect(await real.run(page.__curve.until(id, () => asked++ === each.until, 1000))).toBe(true);
    }
    else {
      // An input event: its time is the page's time when it came, however late the page reads it.
      const event = new page.Event();
      log.push({ what: "event", at: event.timeStamp - since, expected: [now(), now()] });
      for (const next of each.dispatch) perform(next, 0);
    }
  }
  real.idle();
  await real.run(page.__curve.advance(id, 30));
  // Read while time is held: once it is handed back, the animations run on the real clock again.
  const animations = real.animations.map(({ currentTime, playState, playbackRate }) => [currentTime, playState, playbackRate]);
  const trace = await real.run(page.__curve.finish(id, 0));
  return { since, trace, log, animations };
}

describe("on Curve's clock", () => {
  test("a page sees the same times and records the same trace however unevenly, and from whenever, the real browser runs", async () => {
    // Real time when the recording starts, as a fraction of a millisecond anywhere in the first 2 hours a page is open.
    const origin = fc.double({ min: 0, max: 2 ** 23, noNaN: true });
    await fc.assert(
      fc.asyncProperty(fc.array(act, { maxLength: 25 }), fc.nat(), origin, fc.nat(), origin, async (acts, one, from, other, to) => {
        const first = await recording(browser(one, { origin: from }), acts);
        expect(await recording(browser(other, { origin: to }), acts)).toEqual(first);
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
          // Within the grid Curve keeps held times on.
          expect({ what, at: at >= from - 1 / GRID && at <= to + 1 / GRID }).toEqual({ what, at: true });
        }
        expect(log.map(({ at }) => at)).toEqual(log.map(({ at }) => at).toSorted((a, b) => a - b));
        expect(trace.frames.map(({ t }) => t)).toEqual(Array.from({ length: Math.floor(trace.end / FRAME_MS + 1e-9) + 1 }, (_, index) => index * FRAME_MS));
        expect(real.errors).toEqual([]);
      }),
      { numRuns: 150 },
    );
  });

  test("waiting with until records what advancing as far does, and takes no more of the browser's frames to do it", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(act, { maxLength: 25 }), fc.nat(), async (acts, seed) => {
        const advanced = acts.map(each => ("until" in each ? { advance: each.until * FRAME_MS } : each));
        const [waited, moved] = [await recording(browser(seed), acts), await recording(browser(seed), advanced)];
        const rounded = ({ log }: { log: Entry[] }) => log.map(({ what, at }) => [what, Math.round(at * 1000)]);
        expect(waited.trace.frames).toEqual(moved.trace.frames);
        expect(rounded(waited)).toEqual(rounded(moved));
      }),
      { numRuns: 150 },
    );
    const paints = async (move: (page: Browser["page"], id: string) => Promise<unknown>) => {
      const real = browser(31);
      const id = await real.run(real.page.__curve.start(TRACK, FRAME_MS));
      const before = real.painted();
      await real.run(move(real.page, id));
      return real.painted() - before;
    };
    let asked = 0;
    const waiting = await paints((page, id) => page.__curve.until(id, () => asked++ === 60, 2000));
    expect(waiting).toBeLessThanOrEqual((await paints((page, id) => page.__curve.advance(id, 60 * FRAME_MS))) + 1);
  });

  test("the document's timeline reads the frame last rendered while time is held, and never steps back after", async () => {
    const real = browser(32);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const start = page.performance.now();
    const seen: number[] = [];
    const step = (at: number) => {
      seen.push(at - start, real.timeline.currentTime - start);
      if (seen.length < 6) page.requestAnimationFrame(step);
    };
    page.requestAnimationFrame(step);
    await real.run(page.__curve.advance(id, 35));
    expect(seen).toEqual([10, 10, 20, 20, 30, 30]);
    expect([real.timeline.currentTime - start, page.performance.now() - start]).toEqual([30, 35]);
    await real.run(page.__curve.finish(id, 0));
    expect(real.timeline.currentTime).toBeGreaterThanOrEqual(start + 30);
    real.pass(100);
    expect(real.timeline.currentTime).toBe(page.performance.now());
  });

  test("work that outgrows a browser frame gets twice the room in each that follows", async () => {
    const real = browser(33);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    let ran = 0;
    for (let index = 0; index < 1000; index++) page.setTimeout(() => ran++, 5);
    const before = real.painted();
    await real.run(page.__curve.advance(id, 10));
    expect(ran).toBe(1000);
    // One for what the input caused, then 32, 64, 128, 256, 512 and 1024 at a time.
    expect(real.painted() - before).toBe(7);
  });

  test("a recording starts at the same time however long the page ran first, as a tab coming back from the background", async () => {
    const starts = await Promise.all(
      [0.3, 1023.75, 4096.125, 2 ** 23 + 0.5].map(async origin => {
        const real = browser(9, { origin });
        await real.run(real.page.__curve.start(TRACK, FRAME_MS));
        return real.page.performance.now();
      }),
    );
    expect(new Set(starts)).toEqual(new Set([2 ** 24]));
    // One open longer than that starts at the next later start, where the page's arithmetic still rounds alike.
    const older = browser(9, { origin: 2 ** 24 + 5 });
    await older.run(older.page.__curve.start(TRACK, FRAME_MS));
    expect(older.page.performance.now()).toBe(2 ** 24 + 2 ** 18);
  });
});

describe("recordings in one document", () => {
  test("a later one starts at the next epoch, and the page's arithmetic on its times comes out as the first's did", async () => {
    const real = browser(15);
    const { page } = real;
    const steps = async () => {
      const id = await real.run(page.__curve.start(TRACK, FRAME_MS));
      const start = page.performance.now();
      const seen: number[] = [];
      const step = (at: number) => {
        seen.push(at - start, (at - start) / 1000, page.performance.now() - start, at + 0.2 - at, at + 1 / 3 - start);
        if (seen.length < 30) page.requestAnimationFrame(step);
      };
      page.requestAnimationFrame(step);
      page.setTimeout(() => seen.push(page.performance.now() - start), 0.1 + 0.2);
      await real.run(page.__curve.advance(id, 200));
      await real.run(page.__curve.finish(id, 0));
      return { start, seen };
    };
    const first = await steps();
    real.idle();
    const second = await steps();
    expect([first.start, second.start]).toEqual([2 ** 24, 2 ** 24 + 2 ** 18]);
    expect(second.seen).toEqual(first.seen);
  });

  test("each has an id of its own, so a call from one in another document never matches", async () => {
    const [one, other] = [browser(16), browser(16)];
    const ids = [await one.run(one.page.__curve.start(TRACK, FRAME_MS)), await other.run(other.page.__curve.start(TRACK, FRAME_MS))];
    expect(ids[0]).not.toBe(ids[1]);
    await expect(other.run(other.page.__curve.advance(ids[0]!, 10))).rejects.toThrow("that recording has ended; another one is running now");
    other.page.__curve.cancel(ids[0]!);
    await expect(other.run(other.page.__curve.finish(ids[1]!, 10))).resolves.toMatchObject({ end: 10 });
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
    const scrolling = new FakeAnimation(1000, new real.FakeTimeline());
    scrolling.play();
    real.animations.push(scrolling);
    const id = await real.run(page.__curve.start(TRACK, 10));
    // Until time is held, it runs on the real clock.
    const heldAt = running.currentTime!;
    const startedAt = scrolling.currentTime!;
    await real.run(page.__curve.advance(id, 25));
    const later = new page.Element().animate([], 1000);
    later.playbackRate = 2;
    const made = real.transition(1000);
    real.idle();
    await real.run(page.__curve.advance(id, 15));
    expect([running.currentTime, paused.currentTime, later.currentTime, made.currentTime, later.playbackRate]).toEqual([heldAt + 40, 50, 20, 10, 2]);
    // An animation on another timeline keeps its own.
    expect(scrolling.currentTime).toBeGreaterThan(startedAt);
    await real.run(page.__curve.finish(id, 0));
    expect(new Set([running, later, made].map(each => each.rate))).toEqual(new Set([1, 2]));
    expect(timeline).toBe(running.timeline);
  });

  test("one a style change made starts at its beginning with the next frame, though the page listened to it first", async () => {
    const real = browser(23);
    const { page, FakeAnimation, timeline } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    // As WebKit makes one: already running on the real clock when the page finds it.
    const made = new FakeAnimation(1000, timeline);
    made.begin();
    real.animations.push(made);
    made.addEventListener();
    real.idle();
    await real.run(page.__curve.advance(id, 20));
    expect(made.currentTime).toBe(10);
    await real.run(page.__curve.finish(id, 0));
  });

  test("one held and sought to its end plays again from its beginning, as play rewinds it at the rate the page set", async () => {
    const real = browser(24);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const replayed = new page.Element().animate([], 100);
    await real.run(page.__curve.advance(id, 20));
    replayed.currentTime = 100;
    replayed.play();
    await real.run(page.__curve.advance(id, 20));
    expect([replayed.playState, replayed.currentTime]).toEqual(["running", 10]);
    await real.run(page.__curve.finish(id, 0));
  });

  test("finish at their end and go back to their own clock, so one reversed from there plays back from its end", async () => {
    const real = browser(2);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const opening = new page.Element().animate([], 100);
    await real.run(page.__curve.advance(id, 120));
    expect([opening.playState, opening.currentTime, opening.playbackRate]).toEqual(["finished", 100, 1]);
    opening.updatePlaybackRate(-1.3);
    opening.play();
    real.idle();
    await real.run(page.__curve.advance(id, 20));
    expect([opening.playState, opening.currentTime, opening.playbackRate]).toEqual(["running", 100 - 1.3 * 10, -1.3]);
    opening.finish();
    expect([opening.playState, opening.currentTime]).toEqual(["finished", 0]);
    opening.reverse();
    await real.run(page.__curve.advance(id, 10));
    expect([opening.playState, opening.currentTime, opening.playbackRate]).toEqual(["running", 0, 1.3]);
    await real.run(page.__curve.advance(id, 20));
    opening.pause();
    await real.run(page.__curve.advance(id, 15));
    // Played again between frames, it moves on from the frame after.
    opening.play();
    await real.run(page.__curve.advance(id, 15));
    expect(opening.currentTime).toBeCloseTo(1.3 * 30, 9);
    opening.finish();
    opening.play();
    expect(opening.currentTime).toBe(0);
    await real.run(page.__curve.finish(id, 0));
    expect(opening.rate).toBe(1.3);
  });

  test("a rate asked for with updatePlaybackRate applies from the next frame, as the browser applies it", async () => {
    const real = browser(10);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const sliding = new page.Element().animate([], 1000);
    await real.run(page.__curve.advance(id, 20));
    expect(sliding.currentTime).toBe(10);
    sliding.updatePlaybackRate(3);
    expect(sliding.playbackRate).toBe(1);
    await real.run(page.__curve.advance(id, 10));
    expect([sliding.currentTime, sliding.playbackRate]).toEqual([20, 3]);
    await real.run(page.__curve.advance(id, 10));
    expect(sliding.currentTime).toBe(50);
    await real.run(page.__curve.finish(id, 0));
  });

  test("a finished animation set to play forward again stays finished, and a rate that is not finite is refused without stopping the recording", async () => {
    const real = browser(11);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const done = new page.Element().animate([], 1000);
    const going = new page.Element().animate([], 1000);
    await real.run(page.__curve.advance(id, 20));
    done.finish();
    done.playbackRate = 1;
    expect(done.playState).toBe("finished");
    for (const refused of [() => (going.playbackRate = Infinity), () => going.updatePlaybackRate(Number.NaN), () => (done.playbackRate = -Infinity)]) expect(refused).toThrow("is not a finite number");
    await real.run(page.__curve.advance(id, 20));
    expect([done.playState, done.currentTime, going.playState, going.currentTime, going.playbackRate]).toEqual(["finished", 1000, "running", 30, 1]);
    await real.run(page.__curve.finish(id, 0));
    expect([going.rate, real.errors]).toEqual([1, []]);
  });
});

describe("animations at their ends", () => {
  test("one turned back as it reaches its end turns there, at the rate it had, and stays held", async () => {
    const real = browser(17);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const turning = new page.Element().animate([], 15);
    await real.run(page.__curve.advance(id, 20));
    expect(turning.currentTime).toBe(10);
    // The next frame takes it 10 ms on at its old rate, past its end, where it turns.
    turning.updatePlaybackRate(-1);
    await real.run(page.__curve.advance(id, 10));
    expect([turning.currentTime, turning.playState, turning.playbackRate, (turning as unknown as { rate: number }).rate]).toEqual([15, "running", -1, 0]);
    await real.run(page.__curve.advance(id, 10));
    expect(turning.currentTime).toBe(5);
    await real.run(page.__curve.finish(id, 0));
  });

  test("one that can't finish, as one that never ends, stays held where it was", async () => {
    const real = browser(18);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const endless = new page.Element().animate([], Infinity);
    await real.run(page.__curve.advance(id, 20));
    expect(() => endless.finish()).toThrow("can't finish");
    expect([endless.currentTime, (endless as unknown as { rate: number }).rate]).toEqual([10, 0]);
    real.idle();
    await real.run(page.__curve.advance(id, 10));
    expect([endless.currentTime, (endless as unknown as { rate: number }).rate]).toEqual([20, 0]);
    await real.run(page.__curve.finish(id, 0));
  });
});

describe("timers", () => {
  test("a timer that keeps setting itself with no delay still lets time move, as browsers make each past the fifth wait 4 ms", async () => {
    const real = browser(6);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, FRAME_MS));
    const since = page.performance.now();
    const seen: number[] = [];
    const loop = () => {
      seen.push(page.performance.now() - since);
      if (seen.length < 10) page.setTimeout(loop, 0);
    };
    page.setTimeout(loop, 0);
    await real.run(page.__curve.advance(id, 100));
    expect(seen).toEqual([0, 0, 0, 0, 0, 4, 8, 12, 16, 20]);
  });

  test("a timer calls its function with the window as this, as browsers do", async () => {
    const real = browser(1);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, FRAME_MS));
    const seen: unknown[] = [];
    page.setTimeout(function (this: unknown) {
      seen.push(this);
    }, 0);
    await real.run(page.__curve.advance(id, 10));
    // The page's own global, which the test sees through the context it made.
    expect((seen[0] as typeof page | undefined)?.__curve).toBe(page.__curve);
  });

  test("a timer set from a promise a timer settled fires in the same move, as deep in timers as if the timer set it", async () => {
    const real = browser(12);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 1000));
    const since = page.performance.now();
    const seen: number[] = [];
    const loop = () => {
      seen.push(page.performance.now() - since);
      if (seen.length < 8) void Promise.resolve().then(() => page.setTimeout(loop, 0));
    };
    page.setTimeout(loop, 0);
    await real.run(page.__curve.advance(id, 10));
    expect(seen).toEqual([0, 0, 0, 0, 0, 4, 8]);
  });

  test("timers due together fire in the order they were set, and work asked for from a frame or idle callback waits for the next frame", async () => {
    const real = browser(8);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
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
    await real.run(page.__curve.advance(id, 25));
    expect(seen).toEqual(["first 0", "second 5", "third 5", "frame 10", "idle 10", "next frame 20", "next idle 20"]);
  });

  test("frame callbacks run one at a time, each one's microtasks before the next, and one an earlier one cancelled never runs", async () => {
    const real = browser(13);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const seen: string[] = [];
    page.requestAnimationFrame(() => {
      seen.push("first");
      page.queueMicrotask(() => seen.push("first's microtask"));
      page.cancelAnimationFrame(third);
    });
    page.requestAnimationFrame(() => seen.push("second"));
    const third = page.requestAnimationFrame(() => seen.push("third"));
    await real.run(page.__curve.advance(id, 20));
    expect(seen).toEqual(["first", "first's microtask", "second"]);
  });

  test("idle work that asked for a timeout runs when it comes, if no frame came first", async () => {
    const real = browser(14);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 100));
    const since = page.performance.now();
    const seen: string[] = [];
    const idle = (what: string) => (deadline: IdleDeadline) => seen.push(`${what} ${page.performance.now() - since} ${deadline.didTimeout}`);
    page.requestIdleCallback(idle("soon"), { timeout: 30 });
    page.requestIdleCallback(idle("whenever"));
    page.requestIdleCallback(idle("late"), { timeout: 500 });
    await real.run(page.__curve.advance(id, 150));
    expect(seen).toEqual(["soon 30 true", "whenever 100 false", "late 100 false"]);
    // Run, it waits on nothing more.
    await real.run(page.__curve.advance(id, 500));
    expect(seen.length).toBe(3);
  });
});

describe("what the browser delivers on its own", () => {
  test("a timer's depth ends with its task, so a timer a frame callback or the runner's input sets waits only as long as it asked", async () => {
    const real = browser(19);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const since = page.performance.now();
    let depth = 0;
    const deeper = () => {
      if (++depth < 8) page.setTimeout(deeper, 0);
    };
    page.setTimeout(deeper, 0);
    const seen: number[] = [];
    const at = () => seen.push(page.performance.now() - since);
    // The frame at 10 runs after timers seven deep, and its own work is no deeper for it.
    page.requestAnimationFrame(() => page.setTimeout(at, 0));
    await real.run(page.__curve.advance(id, 50));
    page.setTimeout(at, 0);
    await real.run(page.__curve.advance(id, 10));
    expect(seen).toEqual([10, 50]);
  });

  test("an animation's or a scroll's event comes as a task at the page time the browser delivered it, before later work", async () => {
    const real = browser(20);
    const { page, listeners } = real;
    // As document.open takes every listener off the window; the recording puts Curve's back.
    listeners.clear();
    const id = await real.run(page.__curve.start(TRACK, 10));
    const since = page.performance.now();
    const seen: string[] = [];
    const target = { dispatchEvent: (event: { type: string }) => seen.push(`${event.type} ${page.performance.now() - since}`) };
    const delivered = (isTrusted: boolean) => {
      let stopped = false;
      const event = { type: "scroll", isTrusted, bubbles: false, cancelable: false, composed: false, stopImmediatePropagation: () => (stopped = true), composedPath: () => [target], target };
      listeners.get("scroll")!(event);
      return stopped;
    };
    page.setTimeout(() => seen.push(`timer ${page.performance.now() - since}`), 2);
    expect([delivered(true), delivered(false)]).toEqual([true, false]);
    expect(seen).toEqual([]);
    await real.run(page.__curve.advance(id, 5));
    expect(seen).toEqual(["scroll 0", "timer 2"]);
    await real.run(page.__curve.finish(id, 0));
    expect(delivered(true)).toBe(false);
  });

  test("resize and intersection observers report as a task at the page time they came, while time is held", async () => {
    const real = browser(21);
    const { page, observers } = real;
    const since = page.performance.now();
    const seen: string[] = [];
    new page.ResizeObserver(() => seen.push(`resize ${page.performance.now() - since}`));
    new page.IntersectionObserver(() => seen.push(`intersection ${page.performance.now() - since}`));
    for (const observer of observers) observer.callback([], observer);
    expect(seen.length).toBe(2);
    const id = await real.run(page.__curve.start(TRACK, 10));
    const held = page.performance.now() - since;
    page.setTimeout(() => seen.push(`timer ${page.performance.now() - since}`), 2);
    for (const observer of observers) observer.callback([], observer);
    real.idle();
    expect(seen.length).toBe(2);
    // An intersection's time is the page's too.
    expect(new page.IntersectionObserverEntry().time).toBe(held + since);
    await real.run(page.__curve.advance(id, 5));
    expect(seen.slice(2)).toEqual([`resize ${held}`, `intersection ${held}`, `timer ${held + 2}`]);
    await real.run(page.__curve.finish(id, 0));
  });

  test("a loop of tasks that never lets time move stops the recording, and hands time back", async () => {
    const real = browser(22);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, 10));
    const channel = new page.MessageChannel();
    let runs = 0;
    channel.port1.onmessage = () => {
      runs++;
      channel.port2.postMessage(null);
    };
    channel.port2.postMessage(null);
    await expect(real.run(page.__curve.advance(id, 10))).rejects.toThrow("tasks without its time moving on");
    expect(runs).toBe(10_000);
    const handedBack = page.performance.now();
    real.idle();
    expect(page.performance.now()).toBeGreaterThan(handedBack);
    channel.port1.onmessage = null;
  });
});

describe("handing time back", () => {
  test("time never jumps or runs backwards, and what waits runs on real time again from where it was held", async () => {
    const real = browser(7);
    const { page } = real;
    const seen: number[] = [];
    page.setTimeout(() => seen.push(page.performance.now()), 100);
    const id = await real.run(page.__curve.start(TRACK, FRAME_MS));
    const held = page.performance.now();
    real.idle();
    expect(page.performance.now()).toBe(held);
    await real.run(page.__curve.advance(id, 40));
    expect(page.performance.now()).toBe(held + 40);
    await real.run(page.__curve.finish(id, 0));
    expect(page.performance.now()).toBe(held + 40);
    await real.run(new Promise<void>(resolve => page.setTimeout(resolve, 200)));
    // The timer's wait carried over the jump to the recording's start.
    expect(seen.length).toBe(1);
    expect(seen[0]).toBeLessThanOrEqual(held + 100);
    expect(page.performance.now()).toBeGreaterThanOrEqual(held + 240);
    expect(real.waiting()).toEqual({ timers: 0, frames: 0, idles: 0 });
  });

  test("Date follows the page's time in whole milliseconds and never jumps, and an event's time is when it came", async () => {
    const real = browser(3, { origin: 7000.375 });
    const { page } = real;
    const [before, realBefore] = [page.Date.now(), real.real()];
    real.pass(0.7);
    const id = await real.run(page.__curve.start(TRACK, FRAME_MS));
    const date = page.Date.now();
    // On by the real time the start took, in whole milliseconds, as the real Date would have read.
    expect(date - before).toBe(Math.floor(real.real() - realBefore));
    const event = new page.Event();
    real.idle();
    await real.run(page.__curve.advance(id, 50.5));
    expect([page.Date.now() - date, new page.Date().getTime() - date, event.timeStamp]).toEqual([50, 50, page.performance.now() - 50.5]);
    expect(typeof page.Date()).toBe("string");
    expect(new page.Date(0).getTime()).toBe(0);
    expect([new page.Date().constructor, page.Date.prototype.constructor, new page.Date() instanceof page.Date]).toEqual([page.Date, page.Date, true]);
  });
});

describe("a recording settles once, however it ends, and never leaves time held", () => {
  test("refuses a second recording, a move while another runs, a call from a recording that ended, and calls with nothing to record", async () => {
    const real = browser(2);
    const { page } = real;
    await expect(real.run(page.__curve.advance("none", 10))).rejects.toThrow("Curve is not recording.");
    await expect(real.run(page.__curve.finish("none", 10))).rejects.toThrow("Curve is not recording.");
    const id = await real.run(page.__curve.start(TRACK, FRAME_MS));
    await expect(real.run(page.__curve.start(TRACK, FRAME_MS))).rejects.toThrow("Curve is already recording; finish or cancel that recording first.");
    const moving = page.__curve.advance(id, 50);
    await expect(real.run(page.__curve.advance(id, 10))).rejects.toThrow("Curve is already moving this recording's time");
    await real.run(moving);
    await expect(real.run(page.__curve.advance(id, -1))).rejects.toThrow("advance takes 0 ms or more; got -1");
    await expect(real.run(page.__curve.until(id, () => true, Number.NaN))).rejects.toThrow("withinMs should be 0 or more; got NaN");
    // An error the predicate throws is the caller's to handle, and a promise it returns could never be waited for.
    const throws = () => {
      throw new Error("no such panel");
    };
    await expect(real.run(page.__curve.until(id, throws, 100))).rejects.toThrow("no such panel");
    await expect(real.run(page.__curve.until(id, async () => false, 100))).rejects.toThrow("return the answer itself");
    expect(await real.run(page.__curve.until(id, () => false, 0))).toBe(false);
    const trace: TraceData = await real.run(page.__curve.finish(id, 0));
    expect(trace.end).toBe(50);

    const next = await real.run(page.__curve.start(TRACK, FRAME_MS));
    await expect(real.run(page.__curve.advance(id, 10))).rejects.toThrow("that recording has ended; another one is running now");
    page.__curve.cancel(id);
    await expect(real.run(page.__curve.finish(next, 0))).resolves.toMatchObject({ end: 0 });
  });

  test("a cancel stops a move part way and hands time back, whoever cancels; an unreadable sample or a hidden page ends it too", async () => {
    const real = browser(4);
    const { page } = real;
    const id = await real.run(page.__curve.start(TRACK, FRAME_MS));
    const moving = page.__curve.advance(id, 1000);
    for (let ticks = 0; ticks < 20; ticks++) await new Promise(resolve => setImmediate(resolve));
    page.__curve.cancel(id);
    // Nothing it was waiting on is left asking the browser for anything.
    expect(real.waiting()).toEqual({ timers: 0, frames: 0, idles: 0 });
    await expect(real.run(moving)).rejects.toThrow("Curve: the recording was cancelled.");
    page.setTimeout(() => {}, 10);
    expect(real.waiting().timers).toBe(1);

    const again = await real.run(page.__curve.start(TRACK, FRAME_MS));
    page.setTimeout(() => page.__curve.cancel(again), 10);
    await expect(real.run(page.__curve.advance(again, 100))).rejects.toThrow("Curve: the recording was cancelled.");
    const handedBack = page.performance.now();
    real.idle();
    expect(page.performance.now()).toBeGreaterThan(handedBack);

    await expect(real.run(page.__curve.start([{ name: "x", selector: "[", property: "x" }], FRAME_MS))).rejects.toThrow("'[' is not a valid selector.");
    const last = await real.run(page.__curve.start(TRACK, FRAME_MS));
    page.__curve.cancel(last);

    const hidden = browser(5, { paints: false });
    await expect(hidden.run(hidden.page.__curve.start(TRACK, FRAME_MS))).rejects.toThrow("Curve: the page painted no frame within 2000 ms; is it hidden?");
    expect(hidden.waiting()).toEqual({ timers: 0, frames: 0, idles: 0 });
  });
});
