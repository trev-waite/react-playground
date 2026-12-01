export const HOLD_DELAY_MS = 420;
const HOLD_FIRST_MS = 160;
const HOLD_FASTEST_MS = 70;
const TOUCH_SLOP_PX = 10;

export type HoldTimers = {
  set: (run: () => void, ms: number) => unknown;
  clear: (timer: unknown) => void;
};

const browserTimers: HoldTimers = {
  // perf-allow: repeats only while a finger or mouse holds the button.
  set: (run, ms) => setTimeout(run, ms),
  clear: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export type WindHold = {
  press: () => void;
  release: () => void;
  cancel: () => void;
  activate: (fromKeyboard: boolean) => void;
};

export function windHold(step: () => void, timers: HoldTimers = browserTimers): WindHold {
  let timer: unknown;
  let pressed = false;
  let holding = false;
  const stop = () => {
    holding = false;
    timers.clear(timer);
  };
  return {
    press: () => {
      if (holding) return;
      holding = true;
      pressed = true;
      step();
      let wait = HOLD_FIRST_MS;
      const repeat = () => {
        step();
        wait = Math.max(HOLD_FASTEST_MS, wait * 0.85);
        timer = timers.set(repeat, wait);
      };
      timer = timers.set(repeat, HOLD_DELAY_MS);
    },
    release: stop,
    cancel: () => {
      stop();
      pressed = false;
    },
    activate: fromKeyboard => {
      const counted = pressed && !fromKeyboard;
      pressed = false;
      if (!counted) step();
    },
  };
}

/**
 * Winds `button` while it is held. A finger is followed by its touch events,
 * so its pointer events can't count the same press again; pointer events
 * follow a mouse or pen. A finger that starts to scroll lets go.
 */
export function bindWindHold(button: EventTarget, step: () => void, timers?: HoldTimers): () => void {
  const hold = windHold(step, timers);
  const fromPointer =
    (run: () => void) =>
    (event: Event): void => {
      if ((event as PointerEvent).pointerType !== "touch") run();
    };
  const pressPointer = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType !== "touch" && pointer.button === 0) hold.press();
  };
  let start: { x: number; y: number } | null = null;
  const pressTouch = (event: Event) => {
    const touch = (event as TouchEvent).touches[0];
    start = touch ? { x: touch.clientX, y: touch.clientY } : null;
    hold.press();
  };
  const moveTouch = (event: Event) => {
    const touch = (event as TouchEvent).touches[0];
    if (!start || !touch || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) <= TOUCH_SLOP_PX) return;
    start = null;
    hold.cancel();
  };
  const activate = (event: Event) => hold.activate((event as MouseEvent).detail === 0);
  const listeners: [string, (event: Event) => void, AddEventListenerOptions?][] = [
    // React's touch listeners are passive, and in Safari on iOS a press reached controls with a non-passive one when these buttons missed it.
    ["touchstart", pressTouch, { passive: false }],
    ["touchmove", moveTouch, { passive: true }],
    ["touchend", hold.release],
    ["touchcancel", hold.cancel],
    ["pointerdown", pressPointer],
    ["pointerup", fromPointer(hold.release)],
    ["pointerleave", fromPointer(hold.release)],
    ["pointercancel", hold.cancel],
    ["click", activate],
  ];
  for (const [type, listener, options] of listeners) button.addEventListener(type, listener, options);
  return () => {
    for (const [type, listener] of listeners) button.removeEventListener(type, listener);
    hold.release();
  };
}
