import type { View } from "./camera";
import type { Region } from "./renderer";
import type { Live } from "./session";

export const views: Record<Region, View> = {
  Whole: { yaw: -0.62, pitch: 0.3, zoom: 1, pan: [0, 0] },
  Front: { yaw: -0.82, pitch: 0.3, zoom: 2.3, pan: [-0.36, -0.04] },
  Floor: { yaw: -0.5, pitch: -0.62, zoom: 1.0, pan: [0.02, -0.02] },
  Rear: { yaw: 2.45, pitch: 0.3, zoom: 1.75, pan: [0.36, 0.02] },
  Wake: { yaw: 2.85, pitch: 0.5, zoom: 0.8, pan: [0.5, 0] },
};
export const aim = (view: View, region: Region) => Object.assign(view, views[region], { pan: [...views[region].pan] });

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

type Events = {
  /** The pointer moved or left, at this place in the canvas's parent. */
  onPoint: (at: { x: number; y: number } | null) => void;
  onPlay: () => void;
};

/** Lets the visitor turn, move and zoom the model, and point at its air. */
export function orbit(canvas: HTMLCanvasElement, live: { current: Live }, { onPoint, onPlay }: Events) {
  const { view } = live.current;
  const held = new Map<number, { x: number; y: number }>();
  let pinched = 1;
  const zoomTo = (zoom: number) => (view.zoom = clamp(zoom, 0.4, 8));
  function turn(yaw: number, pitch: number) {
    view.yaw += yaw;
    view.pitch = clamp(view.pitch + pitch, -1.2, 1.45);
  }
  function point(e: PointerEvent) {
    const box = canvas.getBoundingClientRect();
    const x = e.clientX - box.left,
      y = e.clientY - box.top;
    const hovering = e.pointerType === "mouse" && !held.size;
    live.current.pointer = hovering ? { x: x / box.width, y: y / box.height } : null;
    onPoint(hovering ? { x, y: y + canvas.offsetTop } : null);
  }
  function down(e: PointerEvent) {
    canvas.setPointerCapture(e.pointerId);
    held.set(e.pointerId, { x: e.clientX, y: e.clientY });
    point(e);
  }
  function move(e: PointerEvent) {
    point(e);
    const was = held.get(e.pointerId);
    if (!was) return;
    const dx = e.clientX - was.x,
      dy = e.clientY - was.y;
    const other = [...held].find(([id]) => id !== e.pointerId)?.[1];
    held.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (other) zoomTo((view.zoom * Math.hypot(e.clientX - other.x, e.clientY - other.y)) / Math.max(1, Math.hypot(was.x - other.x, was.y - other.y)));
    if (other || e.shiftKey || e.buttons === 2) {
      const s = (other ? 0.0006 : 0.0012) / view.zoom;
      view.pan = [view.pan[0] - dx * s * Math.cos(view.yaw) * 1.5, view.pan[1] + dy * s];
    } else turn(dx * 0.006, dy * 0.005);
  }
  const release = (e: PointerEvent) => void held.delete(e.pointerId);
  function leave() {
    live.current.pointer = null;
    onPoint(null);
  }
  // Plain scrolling belongs to the page around the model. Browsers report a trackpad pinch as a small turn with Ctrl held.
  function wheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const turned = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    zoomTo(view.zoom * Math.exp(-clamp(turned, -25, 25) * 0.01));
  }
  // Safari on a Mac sends its own events for a trackpad pinch. On an iPhone they arrive alongside the touches, which already zoom.
  function pinch(e: Event) {
    e.preventDefault();
    if (held.size) return;
    if (e.type === "gesturestart") pinched = view.zoom;
    else zoomTo(pinched * (e as Event & { scale: number }).scale);
  }
  // Over the whole model a finger may still scroll the page up and down. Close up it only looks around.
  function keep(e: TouchEvent) {
    if (e.cancelable && (e.touches.length > 1 || live.current.look.region !== "Whole")) e.preventDefault();
  }
  const reset = () => void aim(view, live.current.look.region);
  function press(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowLeft") turn(-0.1, 0);
    else if (e.key === "ArrowRight") turn(0.1, 0);
    else if (e.key === "ArrowUp") turn(0, 0.08);
    else if (e.key === "ArrowDown") turn(0, -0.08);
    else if (e.key === "+" || e.key === "=") zoomTo(view.zoom * 1.15);
    else if (e.key === "-") zoomTo(view.zoom / 1.15);
    else if (e.key === "Home") reset();
    else if (e.key !== " ") return;
    else if (!e.repeat) onPlay();
    e.preventDefault();
  }
  const events = new AbortController();
  const { signal } = events;
  canvas.addEventListener("pointerdown", down, { signal });
  canvas.addEventListener("pointermove", move, { signal });
  canvas.addEventListener("lostpointercapture", release, { signal });
  canvas.addEventListener("pointerleave", leave, { signal });
  canvas.addEventListener("touchmove", keep, { signal, passive: false });
  canvas.addEventListener("wheel", wheel, { signal, passive: false });
  canvas.addEventListener("gesturestart", pinch, { signal });
  canvas.addEventListener("gesturechange", pinch, { signal });
  canvas.addEventListener("keydown", press, { signal });
  canvas.addEventListener("dblclick", reset, { signal });
  canvas.addEventListener("contextmenu", e => e.preventDefault(), { signal });
  return () => events.abort();
}
