import { HOLD_MS } from "./shards";
import type { Point } from "./voronoi";

const HOLD_SLOP = 9;

export function leftHoldSlop(origin: Point, point: Point): boolean {
  return Math.hypot(point.x - origin.x, point.y - origin.y) > HOLD_SLOP;
}

export function bindHold(
  root: HTMLElement,
  media: MediaQueryList,
  start: (panel: HTMLElement, point: Point) => void,
  release: () => void,
  finish: (panel: HTMLElement, point: Point) => void,
) {
  const listeners = new AbortController();
  let active: { id: number; touch: boolean; point: Point } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    if (!active) return;
    active = null;
    clearTimeout(timer);
    release();
  }

  function press(event: Event, id: number, touch: boolean, point: Point) {
    const target = event.target;
    if (active || media.matches || !(target instanceof Element) || target.closest("button")) return;
    const panel = target.closest("[data-shatter-hold]")?.closest<HTMLElement>("[data-shatter-panel]");
    if (!panel) return;
    active = { id, touch, point };
    start(panel, point);
    timer = setTimeout(() => {
      active = null;
      if (panel.isConnected && !panel.closest("[inert]") && !media.matches) finish(panel, point);
    }, HOLD_MS);
  }

  function move(id: number, touch: boolean, point: Point) {
    if (active?.id !== id || active.touch !== touch) return;
    if (leftHoldSlop(active.point, point)) cancel();
  }

  const point = (event: MouseEvent | Touch) => ({ x: event.clientX, y: event.clientY });
  const options = { signal: listeners.signal };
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
  window.addEventListener("touchmove", event => {
    const finger = Array.from(event.changedTouches).find(touch => touch.identifier === active?.id);
    if (finger) move(finger.identifier, true, point(finger));
  }, { ...options, passive: true });
  for (const event of ["touchend", "touchcancel"] as const) {
    window.addEventListener(event, touch => {
      if (active?.touch && Array.from(touch.changedTouches).some(finger => finger.identifier === active?.id)) cancel();
    }, options);
  }
  root.addEventListener("contextmenu", event => {
    if (active?.touch) event.preventDefault();
  }, options);
  window.addEventListener("blur", cancel, options);
  return {
    cancel,
    stop() {
      cancel();
      listeners.abort();
    },
  };
}
