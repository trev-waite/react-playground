import { HOLD_MS } from "./shards";
import type { Point } from "./voronoi";

const HOLD_SLOP = 9;

export function leftHoldSlop(origin: Point, point: Point): boolean {
  return Math.hypot(point.x - origin.x, point.y - origin.y) > HOLD_SLOP;
}

export function bindHold(
  root: HTMLElement,
  media: MediaQueryList,
  start: (panel: HTMLElement, point: Point | HTMLButtonElement) => void,
  release: () => void,
  finish: (panel: HTMLElement, point: Point) => void,
) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let active: { id: number; touch: AbortController | null; point: Point; committed: boolean } | null = null;
  let keyboard: HTMLButtonElement | null = null;
  let escaped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    active?.touch?.abort();
    active = null;
    clearTimeout(timer);
  }

  function cancel() {
    if (keyboard && !escaped) {
      escaped = true;
      release();
    }
    if (active && !active.committed) {
      clear();
      release();
    }
  }

  function press(event: Event, id: number, touch: boolean, point: Point) {
    const target = event.target;
    if (active || keyboard || media.matches || !(target instanceof HTMLElement) || target.closest("button")) return;
    const panel = target.closest("[data-shatter-hold]")?.closest<HTMLElement>("[data-shatter-panel]");
    if (!panel) return;
    const gesture = touch ? new AbortController() : null;
    active = { id, touch: gesture, point, committed: false };
    if (gesture) {
      const options = { signal: gesture.signal };
      target.addEventListener("touchmove", onTouchMove, { ...options, passive: false });
      target.addEventListener("touchend", onTouchEnd, options);
      target.addEventListener("touchcancel", onTouchEnd, options);
      target.addEventListener("contextmenu", event => event.preventDefault(), options);
    }
    start(panel, point);
    timer = setTimeout(() => {
      if (!active) return;
      if (!panel.isConnected || panel.closest("[inert]") || media.matches) {
        cancel();
        return;
      }
      if (touch) active.committed = true;
      else clear();
      finish(panel, point);
    }, HOLD_MS);
  }

  function move(id: number, touch: boolean, point: Point) {
    if (active?.id !== id || Boolean(active.touch) !== touch) return;
    if (leftHoldSlop(active.point, point)) cancel();
  }

  const point = (event: MouseEvent | Touch) => ({ x: event.clientX, y: event.clientY });

  function onTouchMove(event: TouchEvent) {
    if (!active) return;
    const finger = Array.from(event.changedTouches).find(touch => touch.identifier === active?.id);
    if (!finger) return;
    if (active.committed) {
      if (event.cancelable) event.preventDefault();
    } else {
      move(finger.identifier, true, point(finger));
    }
  }

  function onTouchEnd(event: TouchEvent) {
    if (!active || !Array.from(event.changedTouches).some(finger => finger.identifier === active?.id)) return;
    if (active.committed) clear();
    else cancel();
  }

  root.addEventListener("keydown", event => {
    if (event.key === "Escape" && keyboard) {
      event.preventDefault();
      cancel();
      return;
    }
    const button = event.target;
    if (event.key !== " " || event.repeat || active || keyboard || media.matches ||
      !(button instanceof HTMLButtonElement) || !button.matches("[data-shatter-dismiss]")) return;
    const panel = button.closest<HTMLElement>("[data-shatter-panel]");
    if (!panel?.querySelector("[data-shatter-hold]")) return;
    keyboard = button;
    escaped = false;
    start(panel, button);
  }, options);
  root.addEventListener("keyup", event => {
    if (event.key !== " " || event.target !== keyboard || !keyboard) return;
    if (escaped) event.preventDefault();
    else release();
    keyboard = null;
  }, options);
  root.addEventListener("focusout", event => {
    if (!keyboard || event.target !== keyboard) return;
    cancel();
    keyboard = null;
  }, options);

  root.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch" && event.button === 0) press(event, event.pointerId, false, point(event));
  }, options);
  window.addEventListener("pointermove", event => move(event.pointerId, false, point(event)), options);
  for (const event of ["pointerup", "pointercancel"] as const) {
    window.addEventListener(event, pointer => {
      if (active?.id === pointer.pointerId && !active.touch) cancel();
    }, options);
  }
  root.addEventListener("touchstart", event => {
    const finger = event.changedTouches[0];
    if (event.touches.length === 1 && finger) press(event, finger.identifier, true, point(finger));
    else cancel();
  }, { ...options, passive: false });
  window.addEventListener("blur", cancel, options);
  return {
    cancel,
    stop() {
      cancel();
      clear();
      listeners.abort();
    },
  };
}
