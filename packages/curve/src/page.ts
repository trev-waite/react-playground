import type { Frame, Property, TraceData, Track } from "./trace.ts";

/**
 * What Curve leaves on `window.__curve`: a clock the page runs on, and a recorder that holds it. Each call after
 * `start` names the recording it is for, so a call left over from one that ended can't move another.
 */
export type InPageCurve = {
  /**
   * Holds the page's time, starting it at the same moment every recording, and takes the first sample. From here the
   * page's time moves only when `advance` moves it, one frame every `frameMs`. Resolves to the recording's id. Rejects
   * if a sample cannot be read (an invalid selector) or the page paints nothing within 2 s. One recording runs at a time.
   */
  start: (track: Track[], frameMs: number) => Promise<number>;
  /** Moves the page's time on by `ms`: due timers fire at their own times, and every frame it crosses runs and is sampled. */
  advance: (recording: number, ms: number) => Promise<void>;
  /** Lets the browser run a frame, delivering input and running resize observers, without moving the page's time. */
  flush: (recording: number) => Promise<void>;
  /** Advances `tailMs`, then hands the page's time back to the real clock and returns the trace for `readTrace` to check. */
  finish: (recording: number, tailMs: number) => Promise<TraceData>;
  /** Ends the recording and hands time back, failing a start, advance or finish still running. */
  cancel: (recording: number) => void;
};

/**
 * Runs in the page, handed over as source, so it uses nothing from outside itself: its imports are types only. It
 * replaces every clock the page's scripts can read or wait on with one that follows real time until a recording holds
 * it. Runners inject it as `pageScript`, before the page's own scripts.
 */
function installCurve() {
  const global = window as unknown as { __curve?: InPageCurve };
  if (global.__curve) return;
  // A page that paints nothing, such as a hidden tab, would otherwise leave the runner waiting forever.
  const PAINT_MS = 2000;
  // Ids for timers and frames start here, so a native one set before Curve arrived can't share an id with one of Curve's.
  const FIRST_ID = 1_000_000_000;
  // A recording's time starts at the next multiple of this, the same number every run however long the page ran first,
  // so arithmetic on it rounds the same way every run too. To the page it is a tab coming back from the background.
  const EPOCH_MS = 2 ** 30;

  // Not every browser has idle callbacks, and a page that looks for them there should still find none.
  const nativeIdle = "requestIdleCallback" in window ? { request: window.requestIdleCallback.bind(window), cancel: window.cancelIdleCallback.bind(window) } : null;
  const native = {
    now: performance.now.bind(performance),
    Date,
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    timeStamp: Object.getOwnPropertyDescriptor(Event.prototype, "timeStamp")!.get!,
  };

  // The page's time: while a recording holds it, `held`, which only Curve moves. Otherwise real time, `lag` behind, so
  // handing time back never makes it jump.
  let held: number | null = null;
  let lag = 0;
  const now = () => held ?? native.now() - lag;
  // Each change to the page's time, by the real clock, so an event's real time maps to the page's time it came at.
  const changes: { real: number; held: number | null; lag: number }[] = [];
  const setHeld = (to: number | null) => {
    held = to;
    changes.push({ real: native.now(), held, lag });
    // An event read this many changes after it came is read long after; the oldest give way.
    if (changes.length > 10_000) changes.splice(0, 5_000);
  };
  const pageTime = (real: number) => {
    for (let index = changes.length - 1; index >= 0; index--) {
      const change = changes[index]!;
      if (change.real <= real) return change.held ?? real - change.lag;
    }
    return real;
  };

  /** Each call is a task of its own, so the microtasks one queues run before the next, as they would between real tasks. */
  const task = (() => {
    const waiting: (() => void)[] = [];
    const channel = new MessageChannel();
    channel.port1.onmessage = () => waiting.shift()?.();
    return () =>
      new Promise<void>(resolve => {
        waiting.push(resolve);
        channel.port2.postMessage(null);
      });
  })();

  /** Runs each of `steps` as a callback of its own in the browser's next frame, in order, and resolves once that frame has painted. */
  const paint = (steps: (() => void)[]) =>
    new Promise<void>((resolve, reject) => {
      const requests = steps.map(step => native.requestAnimationFrame(step));
      const timeout = native.setTimeout(() => {
        for (const request of requests) native.cancelAnimationFrame(request);
        reject(new Error(`Curve: the page painted no frame within ${PAINT_MS} ms; is it hidden?`));
      }, PAINT_MS);
      // A message posted from a frame is handled once that frame has painted.
      requests.push(
        native.requestAnimationFrame(() =>
          task().then(() => {
            native.clearTimeout(timeout);
            resolve();
          }),
        ),
      );
    });

  /** Runs a page callback the way the browser would: an error it throws is reported, and the rest still run. */
  const call = (run: () => void) => {
    try {
      run();
    } catch (error) {
      reportError(error);
    }
  };

  // Timers. While time runs, each waits on a native timer; while it is held, Curve fires them as it moves time.
  type Timer = { due: number; every: number | null; nesting: number; run: () => void; native?: number };
  const timers = new Map<number, Timer>();
  let ids = FIRST_ID;
  // How deep in timers set by timers the running task is; browsers make a deep one wait at least 4 ms. It lasts until
  // the task ends, so a timer set from a promise the callback settled counts as set from the timer.
  let nesting = 0;
  const arm = (id: number, timer: Timer) => {
    timer.native = native.setTimeout(() => fire(id), Math.max(0, timer.due - now()));
  };
  const fire = (id: number) => {
    const timer = timers.get(id);
    if (!timer) return;
    timer.native = undefined;
    if (timer.every === null) timers.delete(id);
    else {
      timer.due += timer.every;
      if (held === null) arm(id, timer);
    }
    nesting = timer.nesting;
    call(timer.run);
    void task().then(() => {
      if (nesting === timer.nesting) nesting = 0;
    });
  };
  const setTimer = (handler: TimerHandler, ms: number | undefined, args: unknown[], repeat: boolean) => {
    const level = nesting + 1;
    const delay = Math.max(0, Number(ms) || 0);
    const wait = level > 5 || repeat ? Math.max(delay, 4) : delay;
    const run = typeof handler === "function" ? () => void handler(...args) : () => void window.eval(handler);
    const id = ++ids;
    const timer: Timer = { due: now() + wait, every: repeat ? wait : null, nesting: level, run };
    timers.set(id, timer);
    if (held === null) arm(id, timer);
    return id;
  };
  const clearTimer = (id: number | undefined) => {
    const timer = id === undefined ? undefined : timers.get(id);
    if (!timer) return native.clearTimeout(id);
    if (timer.native !== undefined) native.clearTimeout(timer.native);
    timers.delete(id!);
  };

  // Frame callbacks. While time runs, each waits on the native one; while it is held, Curve runs them in its frames.
  type FrameWait = { run: (at: number) => void; native?: number };
  const frames = new Map<number, FrameWait>();
  const askFrame = (id: number, frame: FrameWait, at?: number) => {
    frame.native = native.requestAnimationFrame(stamp => {
      if (!frames.delete(id)) return;
      frame.native = undefined;
      frame.run(at ?? stamp - lag);
    });
  };

  // Idle callbacks. While time is held they run after each frame, or when their timeout comes, on a timer of Curve's.
  type IdleWait = { run: (deadline: IdleDeadline) => void; due?: number; native?: number; timer?: number };
  const idles = new Map<number, IdleWait>();
  const askIdle = (id: number, idle: IdleWait) => {
    const timeout = idle.due === undefined ? undefined : { timeout: Math.max(0, idle.due - now()) };
    idle.native = nativeIdle!.request(deadline => {
      if (!idles.delete(id)) return;
      idle.run(deadline);
    }, timeout);
  };
  const runIdle = (id: number, deadline: IdleDeadline) => {
    const idle = idles.get(id);
    if (!idle) return;
    idles.delete(id);
    if (idle.timer !== undefined) timers.delete(idle.timer);
    call(() => idle.run(deadline));
  };
  const holdIdle = (id: number, idle: IdleWait) => {
    if (idle.due === undefined) return;
    idle.timer = ++ids;
    timers.set(idle.timer, { due: idle.due, every: null, nesting: 0, run: () => runIdle(id, { didTimeout: true, timeRemaining: () => 0 }) });
  };

  Object.defineProperty(Event.prototype, "timeStamp", {
    configurable: true,
    get(this: Event) {
      return pageTime(native.timeStamp.call(this));
    },
  });

  performance.now = now;
  // Whole milliseconds, as the real Date gives them. Read once: the two real clocks drift apart by fractions of a
  // millisecond between reads, which held time must not show. A recording's start moves it so Date never jumps.
  let dateOrigin = native.Date.now() - native.now();
  const dateNow = () => Math.floor(dateOrigin + now());
  const CurveDate = function (this: unknown, ...args: unknown[]) {
    if (!new.target) return new native.Date(dateNow()).toString();
    return Reflect.construct(native.Date, args.length ? args : [dateNow()], new.target);
  } as unknown as DateConstructor;
  Object.defineProperty(CurveDate, "prototype", { value: native.Date.prototype });
  Object.defineProperty(native.Date.prototype, "constructor", { value: CurveDate, writable: true, configurable: true });
  Object.assign(CurveDate, { now: dateNow, parse: native.Date.parse, UTC: native.Date.UTC });
  Object.assign(window, {
    Date: CurveDate,
    setTimeout: (handler: TimerHandler, ms?: number, ...args: unknown[]) => setTimer(handler, ms, args, false),
    setInterval: (handler: TimerHandler, ms?: number, ...args: unknown[]) => setTimer(handler, ms, args, true),
    clearTimeout: clearTimer,
    clearInterval: clearTimer,
    requestAnimationFrame: (run: FrameRequestCallback) => {
      const id = ++ids;
      const frame = { run };
      frames.set(id, frame);
      if (held === null) askFrame(id, frame);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      const frame = frames.get(id);
      if (!frame) return native.cancelAnimationFrame(id);
      if (frame.native !== undefined) native.cancelAnimationFrame(frame.native);
      frames.delete(id);
    },
  });
  if (nativeIdle) {
    Object.assign(window, {
      requestIdleCallback: (run: IdleRequestCallback, options?: IdleRequestOptions) => {
        const id = ++ids;
        const idle: IdleWait = { run, due: options?.timeout ? now() + options.timeout : undefined };
        idles.set(id, idle);
        if (held === null) askIdle(id, idle);
        else holdIdle(id, idle);
        return id;
      },
      cancelIdleCallback: (id: number) => {
        const idle = idles.get(id);
        if (!idle) return nativeIdle.cancel(id);
        if (idle.native !== undefined) nativeIdle.cancel(idle.native);
        if (idle.timer !== undefined) timers.delete(idle.timer);
        idles.delete(id);
      },
    });
  }

  // Animations on the document's timeline keep their own real clock, so while time is held Curve holds each running
  // one still with a playback rate of 0, which the page never sees, and moves it by the page's time. `rate` is the
  // playback rate the page set, `next` one it asked for that applies from the next frame, as updatePlaybackRate's does,
  // and `seen` the page time the animation's current time was last brought up to.
  type Held = { rate: number; next?: number; seen: number };
  const animations = new Map<Animation, Held>();
  // Every animation Curve has met: one it meets for the first time while time is held was just made by a style change.
  const met = new WeakSet<Animation>();
  // Where a met animation that was not running stood, so one a style change sets running again goes on from there.
  const resting = new WeakMap<Animation, number>();
  // A rate the page asked for with updatePlaybackRate that the browser applies at its next frame.
  const pending = new WeakMap<Animation, number>();
  const nativeAnimation = {
    animate: Element.prototype.animate,
    play: Animation.prototype.play,
    reverse: Animation.prototype.reverse,
    finish: Animation.prototype.finish,
    updatePlaybackRate: Animation.prototype.updatePlaybackRate,
    rate: Object.getOwnPropertyDescriptor(Animation.prototype, "playbackRate")!,
  };
  const nativeRate = (animation: Animation) => nativeAnimation.rate.get!.call(animation) as number;
  const setNativeRate = (animation: Animation, rate: number) => nativeAnimation.rate.set!.call(animation, rate);
  const endOf = (animation: Animation) => Number(animation.effect?.getComputedTiming().endTime ?? 0);
  // The page time of the next frame, where an animation started now begins, as a browser starts it at its next frame.
  const upcoming = () => (recording ? recording.since + (recording.count + 1) * recording.frameMs : held!);
  /** A playback rate as the browser takes one: a finite number, or a TypeError. */
  const finite = (rate: number) => {
    const value = Number(rate);
    if (!Number.isFinite(value)) throw new TypeError(`Failed to set the playback rate of an Animation: ${rate} is not a finite number.`);
    return value;
  };

  /** Holds `animation` still from page time `from`, if time is held and it is running on the document's timeline. */
  const take = (animation: Animation, from: number) => {
    met.add(animation);
    const state = animations.get(animation);
    if (state || held === null || animation.timeline !== document.timeline || animation.playState !== "running") return state;
    const taken = { rate: pending.get(animation) ?? nativeRate(animation), seen: from };
    animations.set(animation, taken);
    pending.delete(animation);
    setNativeRate(animation, 0);
    return taken;
  };
  /** Hands `animation` back to its own clock at the rate the page set. */
  const letGo = (animation: Animation, state: Held) => {
    animations.delete(animation);
    setNativeRate(animation, state.next ?? state.rate);
  };
  /** Takes every running animation Curve does not hold yet; one made while time is held starts at its beginning with the next frame. */
  const meet = () => {
    for (const animation of document.getAnimations()) {
      if (animations.has(animation) || animation.timeline !== document.timeline) continue;
      const fresh = !met.has(animation);
      met.add(animation);
      if (animation.playState !== "running") {
        if (typeof animation.currentTime === "number") resting.set(animation, animation.currentTime);
        continue;
      }
      const back = resting.get(animation);
      if (!take(animation, upcoming())) continue;
      if (fresh) animation.currentTime = 0;
      else if (back !== undefined) animation.currentTime = back;
    }
  };
  /** Brings every held animation up to page time `at`; one that reaches its end goes back to its own clock there, and finishes. */
  const animate = (at: number) => {
    meet();
    for (const [animation, state] of animations) {
      const from = state.seen;
      state.seen = Math.max(at, from);
      const running = animation.playState === "running" && typeof animation.currentTime === "number";
      const time = running ? (animation.currentTime as number) + Math.max(0, at - from) * state.rate : null;
      if (state.next !== undefined) [state.rate, state.next] = [state.next, undefined];
      if (time === null) continue;
      const end = endOf(animation);
      if ((state.rate > 0 && time >= end) || (state.rate < 0 && time <= 0)) {
        letGo(animation, state);
        animation.currentTime = state.rate > 0 ? end : 0;
      } else animation.currentTime = time;
    }
  };

  Element.prototype.animate = function (this: Element, ...args: Parameters<Element["animate"]>) {
    const animation = nativeAnimation.animate.apply(this, args);
    take(animation, upcoming());
    return animation;
  };
  Animation.prototype.play = function (this: Animation) {
    const state = animations.get(this);
    if (!state) {
      nativeAnimation.play.call(this);
      take(this, upcoming());
      return;
    }
    // As play rewinds a finished animation, by the rate the page set rather than the 0 Curve holds it at.
    const [time, end, rate] = [this.currentTime as number | null, endOf(this), state.next ?? state.rate];
    if (rate > 0 && (time === null || time < 0 || time >= end)) this.currentTime = 0;
    else if (rate < 0 && (time === null || time <= 0 || time > end)) this.currentTime = end;
    state.seen = upcoming();
    nativeAnimation.play.call(this);
  };
  Animation.prototype.reverse = function (this: Animation) {
    const state = animations.get(this);
    if (!state) {
      const rate = pending.get(this) ?? nativeRate(this);
      nativeAnimation.reverse.call(this);
      pending.set(this, -rate);
      take(this, upcoming());
      return;
    }
    state.next = -(state.next ?? state.rate);
    this.play();
  };
  Animation.prototype.updatePlaybackRate = function (this: Animation, rate: number) {
    const state = animations.get(this);
    if (state) state.next = finite(rate);
    else {
      nativeAnimation.updatePlaybackRate.call(this, rate);
      pending.set(this, rate);
      take(this, upcoming());
    }
  };
  Animation.prototype.finish = function (this: Animation) {
    const state = animations.get(this);
    if (state) letGo(this, state);
    nativeAnimation.finish.call(this);
  };
  Object.defineProperty(Animation.prototype, "playbackRate", {
    configurable: true,
    get(this: Animation) {
      return animations.get(this)?.rate ?? nativeRate(this);
    },
    set(this: Animation, rate: number) {
      const state = animations.get(this);
      if (state) [state.rate, state.next] = [finite(rate), undefined];
      else {
        setNativeRate(this, rate);
        pending.delete(this);
        take(this, upcoming());
      }
    },
  });

  // While time is held, the browser still paints when something changes; a transition a change made in between starts
  // in that frame, so each frame Curve meets it first and holds it at its beginning.
  let guard = 0;
  const watch = () => {
    guard = native.requestAnimationFrame(() => {
      meet();
      watch();
    });
  };

  /** Stops every native wait, moves the page's time to the next epoch, and holds the animations running now. */
  const hold = () => {
    const from = now();
    const to = (Math.floor(from / EPOCH_MS) + 1) * EPOCH_MS;
    dateOrigin = Math.round(dateOrigin + from) - to;
    for (const timer of timers.values()) {
      if (timer.native !== undefined) native.clearTimeout(timer.native);
      timer.native = undefined;
      timer.due += to - from;
    }
    for (const frame of frames.values()) {
      if (frame.native !== undefined) native.cancelAnimationFrame(frame.native);
      frame.native = undefined;
    }
    for (const [id, idle] of idles) {
      if (idle.native !== undefined) nativeIdle!.cancel(idle.native);
      idle.native = undefined;
      if (idle.due !== undefined) idle.due += to - from;
      holdIdle(id, idle);
    }
    setHeld(to);
    for (const animation of document.getAnimations()) take(animation, to);
    watch();
  };
  /**
   * Hands time back to the real clock from where it was held and gives everything still waiting a native wait again.
   * Each piece is handed back on its own, so one that fails leaves none of the rest held.
   */
  const release = (from: number) => {
    lag = native.now() - from;
    setHeld(null);
    native.cancelAnimationFrame(guard);
    for (const [id, idle] of idles) {
      if (idle.timer !== undefined) timers.delete(idle.timer);
      idle.timer = undefined;
      askIdle(id, idle);
    }
    for (const [id, timer] of timers) arm(id, timer);
    for (const [id, frame] of frames) askFrame(id, frame);
    for (const [animation, state] of animations) call(() => letGo(animation, state));
    animations.clear();
  };

  const read = (element: Element | null, property: Property): number | null => {
    // A hidden element's box is not what the reader saw, so it counts as missing.
    if (!element || !element.checkVisibility({ visibilityProperty: true })) return null;
    if (property === "opacity") return Number.parseFloat(getComputedStyle(element).opacity);
    if (property === "scale") {
      const style = getComputedStyle(element);
      const { a, b } = new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform);
      const own = style.scale === "none" ? 1 : Number.parseFloat(style.scale);
      return Math.hypot(a, b) * own;
    }
    return element.getBoundingClientRect()[property];
  };

  /**
   * One recording: its id, the page time it started at, how far its time has moved since, its frame count so far, and
   * whether an advance is moving it now. Times within it are kept from its start, so its frames sit exactly on their grid.
   */
  type Recording = { id: number; track: Track[]; frameMs: number; since: number; elapsed: number; count: number; frames: Frame[]; moving: boolean };
  let recording: Recording | null = null;
  let recordings = 0;

  const end = (current: Recording) => {
    if (recording !== current) return;
    recording = null;
    if (held !== null) release(held);
  };
  /** Throws once `current` has ended, so a step that was waiting, or a callback that ended it, stops there. */
  const still = (current: Recording) => {
    if (recording !== current) throw new Error("Curve: the recording was cancelled.");
  };
  const sample = (current: Recording) => {
    current.frames.push({ t: current.count * current.frameMs, values: current.track.map(({ selector, property }) => read(document.querySelector(selector), property)) });
  };

  /** Fires the timers due by `until` in order, each at its own time as a task of its own, then leaves the page's time at `until`. */
  const runTimers = async (current: Recording, until: number) => {
    for (;;) {
      // The task before each look at the timers lets the last one's microtasks run, and set timers of their own.
      await task();
      still(current);
      let next: [number, Timer] | undefined;
      // Insertion order is the order they were set, so timers due together fire in that order.
      for (const entry of timers) if (entry[1].due <= until && (!next || entry[1].due < next[1].due)) next = entry;
      if (!next) break;
      setHeld(Math.max(held!, next[1].due));
      fire(next[0]);
    }
    setHeld(until);
  };

  /**
   * Runs one frame at `at`, in a browser frame of its own: animations move, then each frame callback runs as the browser
   * runs one, with its microtasks after it; the browser paints, Curve samples, then idle callbacks run.
   */
  const frame = async (current: Recording, at: number) => {
    await runTimers(current, at);
    const due = [...frames];
    await paint([
      () => {
        if (recording === current) animate(at);
      },
      ...due.map(([id, waiting]) => () => {
        if (recording !== current || !frames.delete(id)) return;
        waiting.run(at);
      }),
      // Animations those callbacks started begin with this frame.
      () => {
        if (recording === current) meet();
      },
    ]);
    still(current);
    current.count++;
    sample(current);
    const nextFrame = at + current.frameMs;
    // Idle work asked for from here on waits for the next frame.
    const idle = [...idles.keys()];
    for (const id of idle) {
      await task();
      still(current);
      runIdle(id, { didTimeout: false, timeRemaining: () => Math.max(0, nextFrame - now()) });
    }
  };

  const active = (id: number) => {
    if (!recording) throw new Error("Curve is not recording.");
    if (recording.id !== id) throw new Error("Curve: that recording has ended; another one is running now.");
    if (recording.moving) throw new Error("Curve is already moving this recording's time; await each advance before the next.");
    return recording;
  };

  /** Runs `move` as the only thing moving `current`'s time; a failure ends the recording, so time is never left held. */
  const moving = async <R>(current: Recording, move: () => Promise<R>) => {
    current.moving = true;
    try {
      return await move();
    } catch (error) {
      end(current);
      throw error;
    } finally {
      current.moving = false;
    }
  };

  /** Lets the browser run a frame without moving the page's time. */
  const flushFor = async (current: Recording) => {
    await paint([]);
    still(current);
  };

  const advanceBy = async (current: Recording, ms: number) => {
    // What the browser does in its next frame after the runner's input, such as resize observers, happens at the time
    // the input came, before time moves on.
    await flushFor(current);
    // Frames sit on a fixed grid from the start, so moving time in uneven steps never shifts one.
    const target = current.elapsed + ms;
    while ((current.count + 1) * current.frameMs <= target + 1e-9) {
      current.elapsed = (current.count + 1) * current.frameMs;
      await frame(current, current.since + current.elapsed);
    }
    current.elapsed = Math.max(target, current.elapsed);
    await runTimers(current, current.since + current.elapsed);
  };

  const start = async (track: Track[], frameMs: number) => {
    if (recording) throw new Error("Curve is already recording; finish or cancel that recording first.");
    if (!(frameMs > 0 && Number.isFinite(frameMs))) throw new Error(`Curve: frameMs should be more than 0; got ${frameMs}.`);
    const current: Recording = { id: ++recordings, track, frameMs, since: 0, elapsed: 0, count: 0, frames: [], moving: false };
    recording = current;
    await moving(current, async () => {
      // Whatever the browser queued before the recording lands before time is held.
      await flushFor(current);
      hold();
      current.since = held!;
      sample(current);
    });
    return current.id;
  };

  const advance = async (id: number, ms: number) => {
    const current = active(id);
    if (!(ms >= 0 && Number.isFinite(ms))) throw new Error(`Curve: advance takes 0 ms or more; got ${ms}.`);
    return moving(current, () => advanceBy(current, ms));
  };

  const flush = async (id: number) => {
    const current = active(id);
    return moving(current, () => flushFor(current));
  };

  const finish = async (id: number, tailMs: number) => {
    const current = active(id);
    if (!(tailMs >= 0 && Number.isFinite(tailMs))) throw new Error(`Curve: tailMs should be 0 or more; got ${tailMs}.`);
    const actionEnd = current.elapsed;
    return moving(current, async (): Promise<TraceData> => {
      await advanceBy(current, tailMs);
      end(current);
      return { version: 1, names: current.track.map(({ name }) => name), actionEnd, end: current.elapsed, frames: current.frames };
    });
  };

  const cancel = (id: number) => {
    if (recording?.id === id) end(recording);
  };

  global.__curve = { start, advance, flush, finish, cancel };
}

/**
 * Curve's in-page half as a script for any runner to inject. Some TypeScript runners (tsx, or esbuild keeping names)
 * call a `__name` helper from inside the function, which the page lacks, so the script brings its own.
 */
export const pageScript = `(() => { const __name = (fn) => fn; (${installCurve})(); })();`;
