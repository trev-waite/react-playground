import type { Frame, Property, TraceData, Track } from "./trace.ts";

/** What Curve leaves on `window.__curve`: a clock the page runs on, and a recorder that holds it. */
export type InPageCurve = {
  /**
   * Holds the page's time and takes the first sample. From here the page's time moves only when `advance` moves it, one
   * frame every `frameMs`. Rejects if a sample cannot be read (an invalid selector) or the page paints nothing within 2 s.
   * Only one recording runs at a time.
   */
  start: (track: Track[], frameMs: number) => Promise<void>;
  /** Moves the page's time on by `ms`: due timers fire at their own times, and every frame it crosses runs and is sampled. */
  advance: (ms: number) => Promise<void>;
  /** Lets the browser run a frame, delivering input and running resize observers, without moving the page's time. */
  flush: () => Promise<void>;
  /** Advances `tailMs`, then hands the page's time back to the real clock and returns the trace for `readTrace` to check. */
  finish: (tailMs: number) => Promise<TraceData>;
  /** Ends the recording and hands time back, failing a start, advance or finish still running. */
  cancel: () => void;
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

  /** Runs `during` in the browser's next frame, and resolves once that frame has painted. */
  const paint = (during: () => void) =>
    new Promise<void>((resolve, reject) => {
      const timeout = native.setTimeout(() => reject(new Error(`Curve: the page painted no frame within ${PAINT_MS} ms; is it hidden?`)), PAINT_MS);
      native.requestAnimationFrame(() => {
        try {
          during();
        } catch (error) {
          native.clearTimeout(timeout);
          reject(error);
          return;
        }
        // A message posted from a frame is handled once that frame has painted.
        void task().then(() => {
          native.clearTimeout(timeout);
          resolve();
        });
      });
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
  // How deep in timers set by timers the running code is; browsers make a deep one wait at least 4 ms.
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
    const outer = nesting;
    nesting = timer.nesting;
    try {
      call(timer.run);
    } finally {
      nesting = outer;
    }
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

  // Frame and idle callbacks. While time runs, each waits on the native one; while it is held, Curve runs them per frame.
  type Waiting<A> = { run: (arg: A) => void; native?: number };
  const frames = new Map<number, Waiting<number>>();
  const askFrame = (id: number, frame: Waiting<number>) => {
    frame.native = native.requestAnimationFrame(at => {
      frames.delete(id);
      frame.run(at - lag);
    });
  };
  const idles = new Map<number, Waiting<IdleDeadline> & { options?: IdleRequestOptions }>();
  const askIdle = (id: number, idle: Waiting<IdleDeadline> & { options?: IdleRequestOptions }) => {
    idle.native = nativeIdle!.request(deadline => {
      idles.delete(id);
      idle.run(deadline);
    }, idle.options);
  };

  Object.defineProperty(Event.prototype, "timeStamp", {
    configurable: true,
    get(this: Event) {
      return pageTime(native.timeStamp.call(this));
    },
  });

  performance.now = now;
  // Read once: the two real clocks drift apart by fractions of a millisecond between reads, which held time must not show.
  const dateOrigin = native.Date.now() - native.now();
  const dateNow = () => dateOrigin + now();
  const CurveDate = function (this: unknown, ...args: unknown[]) {
    if (!new.target) return new native.Date(dateNow()).toString();
    return Reflect.construct(native.Date, args.length ? args : [dateNow()], new.target);
  } as unknown as DateConstructor;
  Object.setPrototypeOf(CurveDate, native.Date);
  Object.defineProperty(CurveDate, "prototype", { value: native.Date.prototype });
  CurveDate.now = dateNow;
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
  if (nativeIdle) Object.assign(window, {
    requestIdleCallback: (run: IdleRequestCallback, options?: IdleRequestOptions) => {
      const id = ++ids;
      const idle = { run, options };
      idles.set(id, idle);
      if (held === null) askIdle(id, idle);
      return id;
    },
    cancelIdleCallback: (id: number) => {
      const idle = idles.get(id);
      if (!idle) return nativeIdle.cancel(id);
      if (idle.native !== undefined) nativeIdle.cancel(idle.native);
      idles.delete(id);
    },
  });

  /** Stops every native wait, so nothing the page asked for runs until Curve moves time. */
  const hold = () => {
    setHeld(now());
    for (const timer of timers.values()) if (timer.native !== undefined) native.clearTimeout(timer.native);
    for (const frame of frames.values()) if (frame.native !== undefined) native.cancelAnimationFrame(frame.native);
    for (const idle of idles.values()) if (idle.native !== undefined) nativeIdle!.cancel(idle.native);
    for (const waiting of [...timers.values(), ...frames.values(), ...idles.values()]) waiting.native = undefined;
    for (const animation of document.getAnimations()) take(animation, held!);
    watch();
  };
  /** Hands time back to the real clock from where it was held, and gives everything still waiting a native wait again. */
  const release = (from: number) => {
    lag = native.now() - from;
    setHeld(null);
    native.cancelAnimationFrame(guard);
    for (const [animation, state] of animations) letGo(animation, state);
    for (const [id, timer] of timers) arm(id, timer);
    for (const [id, frame] of frames) askFrame(id, frame);
    for (const [id, idle] of idles) askIdle(id, idle);
  };

  // Animations on the document's timeline keep their own real clock, so while time is held Curve holds each one still
  // with a playback rate of 0, which the page never sees, and moves it by the page's time. `rate` is the playback rate
  // the page set; `seen` is the page time the animation's current time was last brought up to.
  type Held = { rate: number; seen: number };
  const animations = new Map<Animation, Held>();
  // Every animation Curve has met: one it meets for the first time while time is held was just made by a style change.
  const met = new WeakSet<Animation>();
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

  /** Holds `animation` still from page time `from`, if it runs on the document's timeline and time is held. */
  const take = (animation: Animation, from: number) => {
    met.add(animation);
    let state = animations.get(animation);
    if (!state && held !== null && animation.timeline === document.timeline) {
      animations.set(animation, (state = { rate: nativeRate(animation), seen: from }));
      setNativeRate(animation, 0);
    }
    return state;
  };
  /** Hands `animation` back to its own clock at the rate the page set. */
  const letGo = (animation: Animation, state: Held) => {
    animations.delete(animation);
    setNativeRate(animation, state.rate);
  };
  /** Takes every animation Curve has not met yet; one made while time is held starts at its beginning with the next frame. */
  const meet = () => {
    for (const animation of document.getAnimations()) {
      if (met.has(animation)) continue;
      const state = take(animation, upcoming());
      if (state && animation.playState === "running") animation.currentTime = 0;
    }
  };
  /** Brings every held animation up to page time `at`; one that reaches its end goes back to its own clock there, and finishes. */
  const animate = (at: number) => {
    meet();
    for (const [animation, state] of animations) {
      const from = state.seen;
      state.seen = Math.max(at, from);
      if (animation.playState !== "running" || typeof animation.currentTime !== "number" || from >= at) continue;
      const time = animation.currentTime + (at - from) * state.rate;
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
    const state = take(this, upcoming());
    if (state) {
      // As play rewinds a finished animation, by the rate the page set rather than the 0 Curve holds it at.
      const [time, end] = [this.currentTime as number | null, endOf(this)];
      if (state.rate > 0 && (time === null || time < 0 || time >= end)) this.currentTime = 0;
      else if (state.rate < 0 && (time === null || time <= 0 || time > end)) this.currentTime = end;
      state.seen = upcoming();
    }
    nativeAnimation.play.call(this);
  };
  Animation.prototype.reverse = function (this: Animation) {
    const state = take(this, upcoming());
    if (!state) return nativeAnimation.reverse.call(this);
    state.rate = -state.rate;
    this.play();
  };
  Animation.prototype.updatePlaybackRate = function (this: Animation, rate: number) {
    const state = take(this, upcoming());
    if (state) state.rate = rate;
    else nativeAnimation.updatePlaybackRate.call(this, rate);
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
      const state = take(this, upcoming());
      if (state) state.rate = rate;
      else setNativeRate(this, rate);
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
   * One recording: the page time it started at, how far its time has moved since, its frame count so far, and whether
   * an advance is moving it now. Times within it are kept from its start, so its frames sit exactly on their grid.
   */
  type Recording = { track: Track[]; frameMs: number; since: number; elapsed: number; count: number; frames: Frame[]; moving: boolean };
  let recording: Recording | null = null;

  const end = (current: Recording) => {
    if (recording !== current) return;
    recording = null;
    if (held !== null) release(held);
  };
  /** Throws once `current` has ended, so a step that was waiting stops there. */
  const still = (current: Recording) => {
    if (recording !== current) throw new Error("Curve: the recording was cancelled.");
  };
  const sample = (current: Recording) => {
    current.frames.push({ t: current.count * current.frameMs, values: current.track.map(({ selector, property }) => read(document.querySelector(selector), property)) });
  };

  /** Fires the timers due by `until` in order, each at its own time, then leaves the page's time at `until`. */
  const runTimers = async (current: Recording, until: number) => {
    for (;;) {
      let next: [number, Timer] | undefined;
      // Insertion order is the order they were set, so timers due together fire in that order.
      for (const entry of timers) if (entry[1].due <= until && (!next || entry[1].due < next[1].due)) next = entry;
      if (!next) break;
      setHeld(Math.max(held!, next[1].due));
      await task();
      still(current);
      fire(next[0]);
    }
    setHeld(until);
  };

  /** Runs one frame at `at`: animations move, frame callbacks run, the browser paints, Curve samples, then idle callbacks run. */
  const frame = async (current: Recording, at: number) => {
    await runTimers(current, at);
    await paint(() => {
      still(current);
      animate(at);
      const due = [...frames];
      frames.clear();
      for (const [, waiting] of due) call(() => waiting.run(at));
      // Animations those callbacks started begin with this frame.
      meet();
    });
    still(current);
    current.count++;
    sample(current);
    const nextFrame = at + current.frameMs;
    // Idle work asked for from here on waits for the next frame.
    const due = [...idles];
    for (const [id, idle] of due) {
      await task();
      still(current);
      if (!idles.delete(id)) continue;
      call(() => idle.run({ didTimeout: false, timeRemaining: () => Math.max(0, nextFrame - now()) }));
    }
  };

  const active = () => {
    if (!recording) throw new Error("Curve is not recording.");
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

  const advanceBy = async (current: Recording, ms: number) => {
    // What the browser does in its next frame after the runner's input, such as resize observers, happens at the time
    // the input came, before time moves on.
    await paint(() => still(current));
    still(current);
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
    const current: Recording = { track, frameMs, since: 0, elapsed: 0, count: 0, frames: [], moving: false };
    recording = current;
    await moving(current, async () => {
      // Whatever the browser queued before the recording lands before time is held.
      await paint(() => still(current));
      still(current);
      hold();
      current.since = held!;
      sample(current);
    });
  };

  const advance = async (ms: number) => {
    const current = active();
    if (!(ms >= 0 && Number.isFinite(ms))) throw new Error(`Curve: advance takes 0 ms or more; got ${ms}.`);
    return moving(current, () => advanceBy(current, ms));
  };

  const flush = async () => {
    const current = active();
    return moving(current, async () => {
      await paint(() => still(current));
      still(current);
    });
  };

  const finish = async (tailMs: number) => {
    const current = active();
    if (!(tailMs >= 0 && Number.isFinite(tailMs))) throw new Error(`Curve: tailMs should be 0 or more; got ${tailMs}.`);
    const actionEnd = current.elapsed;
    return moving(current, async (): Promise<TraceData> => {
      await advanceBy(current, tailMs);
      end(current);
      return { version: 1, names: current.track.map(({ name }) => name), actionEnd, end: current.elapsed, frames: current.frames };
    });
  };

  const cancel = () => {
    if (recording) end(recording);
  };

  global.__curve = { start, advance, flush, finish, cancel };
}

/**
 * Curve's in-page half as a script for any runner to inject. Some TypeScript runners (tsx, or esbuild keeping names)
 * call a `__name` helper from inside the function, which the page lacks, so the script brings its own.
 */
export const pageScript = `(() => { const __name = (fn) => fn; (${installCurve})(); })();`;
