import type { Frame, TraceData, Track } from "./trace.ts";

/**
 * What Curve leaves on `window.__curve`: a clock the page runs on, and a recorder that holds it. Each call after
 * `start` names the recording it is for, so a call left over from one that ended, in this document or one before it,
 * can't move another.
 */
export type InPageCurve = {
  /**
   * Holds the page's time and takes the first sample. From here the page's time moves only when `advance` moves it, one
   * frame every `frameMs`. Resolves to the recording's id. Rejects if a sample cannot be read (an invalid selector) or
   * the page paints nothing within 2 s. One recording runs at a time.
   */
  start: (tracks: Track[], frameMs: number) => Promise<string>;
  /** Moves the page's time on by `ms`: due timers fire at their own times, and every frame it crosses runs and is sampled. */
  advance: (recording: string, ms: number) => Promise<void>;
  /**
   * Moves time on a frame at a time until the read-only `predicate` returns true, asking it first at the current time:
   * each time after what the browser delivered by then, such as input, an observer's report or a finish event, has run.
   * Resolves to whether it did within `withinMs` of page time. An error it throws rejects, and leaves the recording as it is.
   */
  until: (recording: string, predicate: () => unknown, withinMs: number) => Promise<boolean>;
  /** Advances `tailMs`, then hands the page's time back to the real clock and returns the trace for `parseTrace` to check. */
  finish: (recording: string, tailMs: number) => Promise<TraceData>;
  /** Ends the recording and hands time back, failing a start, advance or finish still running. */
  cancel: (recording: string) => void;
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
  // A document's first recording starts at EPOCH_MS (about 4.7 hours), however long the page ran first, and each later
  // one at the next multiple of START_MS (about 4.4 minutes) after. To the page it is a tab coming back from the
  // background. Up to 2 × EPOCH_MS, doubles are spaced alike and each start is a multiple of far more than that
  // spacing, so the page's arithmetic on its times rounds the same way in every recording: adding 0.2 ms to the time
  // 10 ms in gives the same 10.2 ms in the 64th as in the first. A float32, such as a shader's, still resolves 2 ms.
  const EPOCH_MS = 2 ** 24;
  const START_MS = 2 ** 18;
  // Held times are whole multiples of 1/GRID ms, which doubles hold exactly, so the difference between two is exact.
  const GRID = 2 ** 16;
  // How many of the page's tasks may run without its time moving on, as a loop of messages each posting the next would
  // forever. The browser's own clamp keeps a loop of timers moving.
  const STILL_TASKS = 10_000;
  // How many pieces of the page's work Curve makes room for in a browser frame. Work that outgrows it goes on in the
  // next, with twice the room each time, so a busy page renders part way through as rarely as it can.
  const SLOTS = 32;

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
    MessageChannel,
    postMessage: MessagePort.prototype.postMessage,
    start: MessagePort.prototype.start,
    close: MessagePort.prototype.close,
    onmessage: Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage")!,
    listen: EventTarget.prototype.addEventListener,
    timelineTime: Object.getOwnPropertyDescriptor(AnimationTimeline.prototype, "currentTime")!,
    MutationObserver,
  };
  const onGrid = (time: number) => Math.round(time * GRID) / GRID;

  // The page's time: while a recording holds it, `held`, which only Curve moves. Otherwise real time, `lag` behind, so
  // handing time back never makes it jump.
  let held: number | null = null;
  let lag = 0;
  const now = () => held ?? native.now() - lag;
  // Each change to the page's time, by the real clock, so an event's real time maps to the page's time it came at.
  const changes: { real: number; held: number | null; lag: number }[] = [];
  const setHeld = (to: number | null) => {
    held = to === null ? null : onGrid(to);
    const last = changes.at(-1);
    if (last?.held !== held || last.lag !== lag) changes.push({ real: native.now(), held, lag });
  };
  const pageTime = (real: number) => {
    for (let index = changes.length - 1; index >= 0; index--) {
      const change = changes[index]!;
      if (change.real <= real) return change.held ?? real - change.lag;
    }
    return real;
  };

  /** Each call is a task of its own, which runs once the browser has finished what it was doing. */
  const task = (() => {
    const waiting: (() => void)[] = [];
    const channel = new native.MessageChannel();
    channel.port1.onmessage = () => waiting.shift()?.();
    return () =>
      new Promise<void>(resolve => {
        waiting.push(resolve);
        native.postMessage.call(channel.port2, null);
      });
  })();

  /** Runs a page callback the way the browser would: an error it throws is reported, and the rest still run. */
  const call = (run: () => void) => {
    try {
      run();
    } catch (error) {
      reportError(error);
    }
  };

  // Timers, and every other task Curve runs for the page while time is held. While time runs, each waits on a native
  // timer; while it is held, Curve runs each when time reaches it.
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
      timer.due = onGrid(timer.due + timer.every);
      if (held === null) arm(id, timer);
    }
    nesting = timer.nesting;
    call(timer.run);
    // While time is held, the next piece of Curve's work starts at depth 0 again.
    if (held === null)
      void task().then(() => {
        if (nesting === timer.nesting) nesting = 0;
      });
  };
  const setTimer = (handler: TimerHandler, ms: number | undefined, args: unknown[], repeat: boolean) => {
    const level = nesting + 1;
    const delay = Math.max(0, Number(ms) || 0);
    const wait = level > 5 || repeat ? Math.max(delay, 4) : delay;
    const run = typeof handler === "function" ? () => void handler.call(window, ...args) : () => void window.eval(handler);
    const id = ++ids;
    const timer: Timer = { due: onGrid(now() + wait), every: repeat ? wait : null, nesting: level, run };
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
  /** Queues `run` as a task at the page's time now, after the tasks already due. */
  const later = (run: () => void) => void timers.set(++ids, { due: now(), every: null, nesting: 0, run });

  // Frame callbacks. While time runs, each waits on the native one; while it is held, Curve runs them in its frames.
  type FrameWait = { run: (at: number) => void; native?: number };
  const frames = new Map<number, FrameWait>();
  const askFrame = (id: number, frame: FrameWait) => {
    frame.native = native.requestAnimationFrame(stamp => {
      if (!frames.delete(id)) return;
      frame.native = undefined;
      frame.run(stamp - lag);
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

  // The document's timeline reads the time of the frame last rendered, as the browser's does. While time runs again after
  // a recording, the browser's last frame may be from just before it was handed back, which must not show as a step back.
  let framed = 0;
  Object.defineProperty(AnimationTimeline.prototype, "currentTime", {
    ...native.timelineTime,
    get(this: AnimationTimeline) {
      const time = native.timelineTime.get!.call(this) as CSSNumberish | null;
      if (this !== document.timeline || typeof time !== "number") return time;
      return held === null ? Math.max(framed, time - lag) : framed;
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
        // As the browser reads it: only a timeout of more than 0 is one.
        const idle: IdleWait = { run, due: options?.timeout ? onGrid(now() + options.timeout) : undefined };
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

  // A message between two ports of one channel the page made here is a task, like a timer's: schedulers such as React's
  // post one to run their work. While time is held, Curve delivers it as a task of its own at the page's time it was
  // sent, to a port that has started (as setting onmessage starts one) and not closed since.
  const partners = new WeakMap<MessagePort, MessagePort>();
  const started = new WeakSet<MessagePort>();
  const unpair = (port: MessagePort) => {
    const partner = partners.get(port);
    partners.delete(port);
    if (partner) partners.delete(partner);
  };
  window.MessageChannel = class MessageChannel extends native.MessageChannel {
    constructor() {
      super();
      partners.set(this.port1, this.port2);
      partners.set(this.port2, this.port1);
    }
  };
  MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, options?: Transferable[] | StructuredSerializeOptions) {
    const transfer = Array.isArray(options) ? options : (options?.transfer ?? []);
    // A port sent elsewhere delivers there, on that side's clock.
    const ports = transfer.filter(each => each instanceof MessagePort);
    for (const port of ports) unpair(port);
    const partner = partners.get(this);
    // One that has not started keeps its messages until it does, as the browser keeps them.
    if (held === null || !partner || ports.length > 0 || !started.has(partner)) return Reflect.apply(native.postMessage, this, [message, options]);
    // Cloned now, as the browser clones it, so what it transfers is gone from here at once.
    const data = structuredClone(message, { transfer });
    later(() => {
      // One closed since, or sent elsewhere, has no partner here any more.
      if (partners.has(partner)) partner.dispatchEvent(new MessageEvent("message", { data }));
    });
  };
  MessagePort.prototype.start = function (this: MessagePort) {
    started.add(this);
    native.start.call(this);
  };
  Object.defineProperty(MessagePort.prototype, "onmessage", {
    ...native.onmessage,
    set(this: MessagePort, handler: ((event: MessageEvent) => void) | null) {
      started.add(this);
      native.onmessage.set!.call(this, handler);
    },
  });
  MessagePort.prototype.close = function (this: MessagePort) {
    unpair(this);
    native.close.call(this);
  };

  // What the browser delivers as it renders a frame (animation and transition events, scrolls) comes in whichever frame
  // it renders next, which while time is held may be one Curve didn't ask for. Curve stops each such event before the page
  // sees it and delivers a copy as a task at the page's time it came, so the page sees it in the same place every run.
  const copy = (event: Event): Event => {
    const init = { bubbles: event.bubbles, cancelable: event.cancelable, composed: event.composed };
    if (event instanceof AnimationEvent) return new AnimationEvent(event.type, { ...init, animationName: event.animationName, elapsedTime: event.elapsedTime, pseudoElement: event.pseudoElement });
    if (event instanceof TransitionEvent) return new TransitionEvent(event.type, { ...init, propertyName: event.propertyName, elapsedTime: event.elapsedTime, pseudoElement: event.pseudoElement });
    if (typeof AnimationPlaybackEvent === "function" && event instanceof AnimationPlaybackEvent) return new AnimationPlaybackEvent(event.type, { ...init, currentTime: atRest(event.target as Animation, event.currentTime), timelineTime: event.timelineTime === null ? null : now() });
    return new Event(event.type, init);
  };
  const defer = (event: Event) => {
    // The page's own dispatchEvent runs its listeners there and then, as it always does.
    if (held === null || !event.isTrusted) return;
    event.stopImmediatePropagation();
    const [target, again] = [event.composedPath()[0] ?? event.target!, copy(event)];
    later(() => target.dispatchEvent(again));
  };
  const RENDERED = ["animationstart", "animationiteration", "animationend", "animationcancel", "transitionrun", "transitionstart", "transitionend", "transitioncancel", "scroll", "scrollend"];
  // Curve's listeners go on before the page's own scripts run, so they come first. document.open, as Playwright's
  // setContent calls, takes every listener off the window, so each recording puts them back; one already there stays.
  const intercept = () => {
    for (const type of RENDERED) native.listen.call(window, type, defer, { capture: true });
  };
  intercept();
  // Observers report as the browser renders a frame, which may also be one Curve didn't ask for, and a resize observer
  // that resizes what it watches reports again in the next. While time is held each report comes as a task at the page
  // time it came, so what its callback changes renders in the next frame Curve asks for.
  const report =
    <Entry, Observer>(callback: (entries: Entry[], observer: Observer) => void) =>
    (entries: Entry[], observer: Observer) =>
      held === null ? callback.call(observer, entries, observer) : later(() => callback.call(observer, entries, observer));
  const NativeResize = ResizeObserver;
  window.ResizeObserver = class ResizeObserver extends NativeResize {
    constructor(callback: ResizeObserverCallback) {
      super(report(callback));
    }
  };
  if ("IntersectionObserver" in window) {
    const NativeIntersection = IntersectionObserver;
    window.IntersectionObserver = class IntersectionObserver extends NativeIntersection {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super(report(callback), options);
      }
    };
    const entryTime = Object.getOwnPropertyDescriptor(IntersectionObserverEntry.prototype, "time")!.get!;
    Object.defineProperty(IntersectionObserverEntry.prototype, "time", {
      configurable: true,
      get(this: IntersectionObserverEntry) {
        return pageTime(entryTime.call(this));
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
    time: Object.getOwnPropertyDescriptor(Animation.prototype, "currentTime")!,
  };
  const nativeRate = (animation: Animation) => nativeAnimation.rate.get!.call(animation) as number;
  const setNativeRate = (animation: Animation, rate: number) => nativeAnimation.rate.set!.call(animation, rate);
  const endOf = (animation: Animation) => Number(animation.effect?.getComputedTiming().endTime ?? 0);
  // One that finishes goes back to its own clock, which works out where it stands from two real times, so it can come out
  // a rounding error from the end it is at, by an amount that changes from run to run.
  const atRest = (animation: Animation, time: CSSNumberish | null) => (typeof time === "number" ? ([0, endOf(animation)].find(end => Math.abs(time - end) < 1e-6) ?? time) : time);
  Object.defineProperty(Animation.prototype, "currentTime", {
    ...nativeAnimation.time,
    get(this: Animation) {
      return atRest(this, nativeAnimation.time.get!.call(this) as CSSNumberish | null);
    },
  });
  // The page time of the next frame, where an animation started now begins, as a browser starts it at its next frame.
  const upcoming = () => (recording ? onGrid(recording.since + (recording.count + 1) * recording.frameMs) : held!);
  /** A playback rate as the browser takes one: a finite number, or a TypeError. */
  const finite = (rate: number) => {
    const value = Number(rate);
    if (!Number.isFinite(value)) throw new TypeError(`Failed to set the playback rate of an Animation: ${rate} is not a finite number.`);
    return value;
  };
  // Each animation's own events go through Curve first, like a frame's, so Curve listens before any listener the page adds.
  const heard = new WeakSet<Animation>();
  const hear = (animation: Animation) => {
    if (heard.has(animation)) return;
    heard.add(animation);
    for (const type of ["finish", "cancel", "remove"]) native.listen.call(animation, type, defer);
  };
  Animation.prototype.addEventListener = function (this: Animation, ...args: Parameters<Animation["addEventListener"]>) {
    hear(this);
    native.listen.apply(this, args);
  };
  for (const type of ["finish", "cancel", "remove"]) {
    const handler = Object.getOwnPropertyDescriptor(Animation.prototype, `on${type}`);
    if (handler?.set)
      Object.defineProperty(Animation.prototype, `on${type}`, {
        ...handler,
        set(this: Animation, value: unknown) {
          hear(this);
          handler.set!.call(this, value);
        },
      });
  }

  /**
   * Holds `animation` still from page time `from`, if time is held and it is running on the document's timeline; one
   * that is not running, Curve notes where it stands.
   */
  const take = (animation: Animation, from: number) => {
    met.add(animation);
    hear(animation);
    const state = animations.get(animation);
    if (state || held === null || animation.timeline !== document.timeline) return state;
    if (animation.playState !== "running") {
      if (typeof animation.currentTime === "number") resting.set(animation, animation.currentTime);
      return undefined;
    }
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
      if (animations.has(animation)) continue;
      const [fresh, back] = [!met.has(animation), resting.get(animation)];
      if (!take(animation, upcoming())) continue;
      if (fresh) animation.currentTime = 0;
      else if (back !== undefined) animation.currentTime = back;
    }
  };
  /**
   * Brings every held animation up to page time `at`, at the rate it ran at since it was last moved, then applies a
   * rate asked for since. One at its end in the direction it now plays goes back to its own clock there, and finishes.
   */
  const animate = (at: number) => {
    meet();
    for (const [animation, state] of animations) {
      const from = state.seen;
      state.seen = Math.max(at, from);
      const rate = state.rate;
      if (state.next !== undefined) [state.rate, state.next] = [state.next, undefined];
      if (animation.playState !== "running") continue;
      const current = animation.currentTime;
      if (typeof current !== "number") continue;
      const end = endOf(animation);
      const time = Math.min(end, Math.max(0, current + Math.max(0, at - from) * rate));
      if ((state.rate > 0 && time >= end) || (state.rate < 0 && time <= 0)) {
        letGo(animation, state);
        animation.currentTime = state.rate > 0 ? end : 0;
      } else if (time !== current) animation.currentTime = time;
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
    if (!state) return nativeAnimation.finish.call(this);
    const time = this.currentTime;
    letGo(this, state);
    try {
      nativeAnimation.finish.call(this);
    } catch (error) {
      // One that can't finish, such as one that never ends, stays held where it was.
      animations.set(this, state);
      setNativeRate(this, 0);
      this.currentTime = time;
      throw error;
    }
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

  // What the runner does between moves, its input or a script it runs, can start an animation: by changing the document,
  // or by what it hovers, presses or focuses. WebKit runs one on its own clock from the moment styles are next worked
  // out, however long before the browser's next frame. So while time is held Curve meets one as soon as a browser could
  // render it, holding it at its beginning: once the task that changed the document or brought the input ends, and in
  // each frame the browser renders. Curve's own frames meet them at their end.
  const outside = () => {
    if (held !== null && !rendering) call(meet);
  };
  let soon = false;
  const meetSoon = () => {
    if (soon || held === null || rendering) return;
    soon = true;
    void task().then(() => {
      soon = false;
      outside();
    });
  };
  const INPUT = ["pointermove", "pointerdown", "pointerup", "keydown", "keyup", "focusin", "focusout", "touchstart", "touchend"];
  const changed = new native.MutationObserver(meetSoon);
  let guard = 0;
  const watch = () => {
    guard = native.requestAnimationFrame(() => {
      outside();
      watch();
    });
  };

  /** Stops every native wait, moves the page's time on to the next epoch, and holds the animations running now. */
  const hold = () => {
    const from = now();
    const to = from < EPOCH_MS ? EPOCH_MS : (Math.floor(from / START_MS) + 1) * START_MS;
    dateOrigin = Math.floor(dateOrigin + from) - to;
    for (const timer of timers.values()) {
      if (timer.native !== undefined) native.clearTimeout(timer.native);
      timer.native = undefined;
      timer.due = onGrid(timer.due + to - from);
    }
    for (const frame of frames.values()) {
      if (frame.native !== undefined) native.cancelAnimationFrame(frame.native);
      frame.native = undefined;
    }
    for (const [id, idle] of idles) {
      if (idle.native !== undefined) nativeIdle!.cancel(idle.native);
      idle.native = undefined;
      if (idle.due !== undefined) idle.due = onGrid(idle.due + to - from);
      holdIdle(id, idle);
    }
    setHeld(to);
    framed = held!;
    intercept();
    for (const type of INPUT) native.listen.call(window, type, meetSoon, { capture: true });
    changed.observe(document, { subtree: true, childList: true, attributes: true });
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
    changed.disconnect();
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

  const scale = (style: CSSStyleDeclaration) => {
    const { a, b } = new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform);
    const own = style.scale === "none" ? 1 : Number.parseFloat(style.scale);
    return Math.hypot(a, b) * Math.abs(own);
  };

  // Group once, but resolve elements anew each frame so replacements and visibility changes show up.
  const sampler = (tracks: Track[]) => {
    const groups = Map.groupBy(tracks.map(({ selector, property }, index) => ({ selector, property, index })), track => track.selector);
    return () => {
      const values: Frame["values"] = tracks.map(() => null);
      for (const [selector, group] of groups) {
        const element = document.querySelector(selector);
        if (!element?.checkVisibility({ visibilityProperty: true })) continue;
        let box: DOMRect | undefined;
        let style: CSSStyleDeclaration | undefined;
        for (const { property, index } of group) {
          if (property === "opacity" || property === "scale") {
            style ??= getComputedStyle(element);
            values[index] = property === "opacity" ? Number.parseFloat(style.opacity) : scale(style);
          } else {
            box ??= element.getBoundingClientRect();
            values[index] = box[property];
          }
        }
      }
      return values;
    };
  };

  /**
   * One recording: its id, the page time it started at, how far its time has moved since, its frame count so far, the
   * idle callbacks its last frame owes and the time they have until the next, and whether an advance is moving it now.
   * Times within it are kept from its start, so its frames sit exactly on their grid.
   */
  type Recording = {
    id: string;
    names: string[];
    read: () => Frame["values"];
    frameMs: number;
    since: number;
    elapsed: number;
    count: number;
    frames: Frame[];
    owed: { ids: number[]; until: number };
    moving: boolean;
  };
  let recording: Recording | null = null;
  // The browser frames Curve has asked for and is waiting on, so ending a recording can stop them.
  let rendering: { requests: number[]; timeout: number; fail: (error: Error) => void } | null = null;

  const end = (current: Recording) => {
    if (recording !== current) return;
    recording = null;
    rendering?.fail(new Error("Curve: the recording was cancelled."));
    if (held !== null) release(held);
  };
  /** Throws once `current` has ended, so a step that was waiting, or a callback that ended it, stops there. */
  const still = (current: Recording) => {
    if (recording !== current) throw new Error("Curve: the recording was cancelled.");
  };
  const sample = (current: Recording) => {
    current.frames.push({ t: current.count * current.frameMs, values: current.read() });
  };

  type Unit = () => void;
  /**
   * Runs each unit of the page's work `units` gives in a browser frame callback of its own, so its microtasks run before
   * the next, SLOTS to a frame and on into the next; resolves once the last frame has rendered. Without units it only
   * paints. The room is never fitted to the work known beforehand: the browser delivers events, such as several
   * scrolls, as the frame begins, and running out would render the page between two of them.
   */
  const render = (units?: Iterator<Unit>) =>
    new Promise<void>((resolve, reject) => {
      const fail = (error: Error) => {
        if (rendering?.fail !== fail) return;
        for (const request of rendering.requests) native.cancelAnimationFrame(request);
        native.clearTimeout(rendering.timeout);
        rendering = null;
        reject(error);
      };
      const run = () => {
        nesting = 0;
        if (!units) return;
        try {
          const next = units.next();
          if (next.done) units = undefined;
          else next.value();
        } catch (error) {
          fail(error as Error);
        }
      };
      const frame = (count: number) => {
        const requests: number[] = [];
        const timeout = native.setTimeout(() => fail(new Error(`Curve: the page painted no frame within ${PAINT_MS} ms; is it hidden?`)), PAINT_MS);
        rendering = { requests, timeout, fail };
        for (let slot = 0; slot < count; slot++) requests.push(native.requestAnimationFrame(run));
        requests.push(
          native.requestAnimationFrame(() => {
            nesting = 0;
            native.clearTimeout(timeout);
            // An animation this frame started, such as a transition the runner's input made, is held from here.
            if (held !== null) call(meet);
            if (units) return frame(count * 2);
            // A message posted from a frame is handled once that frame has rendered.
            void task().then(() => {
              if (rendering?.fail !== fail) return;
              rendering = null;
              resolve();
            });
          }),
        );
      };
      frame(units ? SLOTS : 0);
    });

  /** Whether any of the page's work is due by `until`. */
  const due = (current: Recording, until: number) => {
    if (current.owed.ids.length > 0) return true;
    for (const timer of timers.values()) if (timer.due <= until) return true;
    return false;
  };
  /**
   * The page's work up to `until`, in order: the idle callbacks the last frame owes, then each task as it comes due, at
   * its own time; then, for a `frame`, the frame at `until`: animations move, each frame callback runs, and the browser
   * renders it.
   */
  function* work(current: Recording, until: number, frame: boolean): Generator<Unit> {
    const owed = current.owed;
    if (owed.ids.length) current.owed = { ids: [], until: 0 };
    for (const id of owed.ids) yield () => runIdle(id, { didTimeout: false, timeRemaining: () => Math.max(0, owed.until - now()) });
    for (let atOnce = 0; ; ) {
      still(current);
      let next: [number, Timer] | undefined;
      // Insertion order is the order they were set, so tasks due together run in that order.
      for (const entry of timers) if (entry[1].due <= until && (!next || entry[1].due < next[1].due)) next = entry;
      if (!next) break;
      const [id, timer] = next;
      atOnce = timer.due > held! ? 0 : atOnce + 1;
      if (atOnce > STILL_TASKS) throw new Error(`Curve: the page ran ${STILL_TASKS} tasks without its time moving on, as a loop of messages that each post the next does, and would run forever; the recording stopped.`);
      yield () => {
        setHeld(Math.max(held!, timer.due));
        fire(id);
      };
    }
    setHeld(until);
    if (!frame) return;
    framed = held!;
    const asked = frames.size ? [...frames] : null;
    yield () => animate(until);
    if (!asked) return;
    for (const [id, waiting] of asked)
      yield () => {
        if (frames.delete(id)) call(() => waiting.run(until));
      };
  }

  const active = (id: string) => {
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

  /** Lets the browser render a frame without moving the page's time. */
  const paint = async (current: Recording) => {
    await render();
    still(current);
  };

  /** The page's work up to the next frame and that frame, which moves the recording's time to it. */
  function* nextFrame(current: Recording): Generator<Unit> {
    current.elapsed = (current.count + 1) * current.frameMs;
    yield* work(current, onGrid(current.since + current.elapsed), true);
  }
  /** Counts and samples the frame just rendered. */
  const framePainted = (current: Recording) => {
    still(current);
    current.count++;
    sample(current);
    // Idle work asked for from here on waits for the next frame.
    if (idles.size) current.owed = { ids: [...idles.keys()], until: upcoming() };
  };

  const advanceBy = async (current: Recording, ms: number) => {
    // What the browser does in its next frame after the runner's input, such as resize observers, happens at the time
    // the input came, before time moves on.
    await paint(current);
    // Frames sit on a fixed grid from the start, so moving time in uneven steps never shifts one.
    const target = current.elapsed + ms;
    while ((current.count + 1) * current.frameMs <= target + 1e-9) {
      await render(nextFrame(current));
      framePainted(current);
    }
    current.elapsed = Math.max(target, current.elapsed);
    const until = onGrid(current.since + current.elapsed);
    // The rest runs in a frame too, so what it changes renders now rather than in whichever frame comes next.
    if (due(current, until)) await render(work(current, until, false));
    else setHeld(until);
    still(current);
  };

  /** An id no other recording, in this document or another, will have. */
  const newId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16)).join("-");

  const start = async (tracks: Track[], frameMs: number) => {
    if (recording) throw new Error("Curve is already recording; finish or cancel that recording first.");
    if (!(frameMs > 0 && Number.isFinite(frameMs))) throw new Error(`Curve: frameMs should be more than 0; got ${frameMs}.`);
    const current: Recording = { id: newId(), names: tracks.map(({ name }) => name), read: sampler(tracks), frameMs, since: 0, elapsed: 0, count: 0, frames: [], owed: { ids: [], until: 0 }, moving: false };
    recording = current;
    await moving(current, async () => {
      // Whatever the browser queued before the recording lands before time is held.
      await paint(current);
      hold();
      current.since = held!;
      sample(current);
    });
    return current.id;
  };

  const advance = async (id: string, ms: number) => {
    const current = active(id);
    if (!(ms >= 0 && Number.isFinite(ms))) throw new Error(`Curve: advance takes 0 ms or more; got ${ms}.`);
    return moving(current, () => advanceBy(current, ms));
  };

  const until = async (id: string, predicate: () => unknown, withinMs: number) => {
    const current = active(id);
    if (!(withinMs >= 0 && Number.isFinite(withinMs))) throw new Error(`Curve: withinMs should be 0 or more; got ${withinMs}.`);
    // Asked in a browser frame of its own turn, after the page's work due by then; when it says no, the next frame runs in
    // that same browser frame, so waiting takes no more real time than advancing as far.
    const answer: { found: boolean } | { error: unknown } = await moving(current, async () => {
      await paint(current);
      const from = current.elapsed;
      // How long after its last frame it was asked: it is asked as long after each one that follows.
      const past = from - current.count * current.frameMs;
      for (;;) {
        const target = current.count * current.frameMs + past;
        let answered: { found: boolean } | { error: unknown } | undefined;
        const step = function*(): Generator<Unit> {
          current.elapsed = target;
          yield* work(current, onGrid(current.since + target), false);
          try {
            const says = predicate();
            if (typeof (says as PromiseLike<unknown> | null)?.then === "function") throw new Error("Curve: time.until's predicate returned a promise, which could only settle while time moves; return the answer itself.");
            if (says) answered = { found: true };
            else if (target - from >= withinMs - 1e-9) answered = { found: false };
          } catch (error) {
            answered = { error };
          }
          if (!answered) yield* nextFrame(current);
        };
        await render(step());
        if (answered) {
          still(current);
          return answered;
        }
        framePainted(current);
      }
    });
    if ("error" in answer) throw answer.error;
    return answer.found;
  };

  const finish = async (id: string, tailMs: number) => {
    const current = active(id);
    if (!(tailMs >= 0 && Number.isFinite(tailMs))) throw new Error(`Curve: tailMs should be 0 or more; got ${tailMs}.`);
    const actionEnd = current.elapsed;
    return moving(current, async (): Promise<TraceData> => {
      await advanceBy(current, tailMs);
      end(current);
      return { version: 1, names: current.names, actionEnd, end: current.elapsed, frames: current.frames };
    });
  };

  const cancel = (id: string) => {
    if (recording?.id === id) end(recording);
  };

  global.__curve = { start, advance, until, finish, cancel };
}

/**
 * Curve's in-page half as a script for any runner to inject. Some TypeScript runners (tsx, or esbuild keeping names)
 * call a `__name` helper from inside the function, which the page lacks, so the script brings its own.
 */
export const pageScript = `(() => { const __name = (fn) => fn; (${installCurve})(); })();`;
