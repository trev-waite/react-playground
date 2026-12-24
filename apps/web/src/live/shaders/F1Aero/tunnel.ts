import { startGlCanvas, type GlCanvas } from "@/live/kit/glCanvas";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { airDensity } from "./car";
import { signed } from "./Controls";
import { clamp } from "./maths";
import { renderer } from "./renderer";
import { slices } from "./slices";
import { home, tile, inspectionView, perches, views, type Settings, type View } from "./views";

export type Tunnel = ReturnType<typeof tunnel>;

type Elements = { canvas: HTMLCanvasElement; probe: HTMLElement; status: HTMLElement; tags: HTMLElement; spots: HTMLElement };
type Pipeline = NonNullable<ReturnType<typeof renderer> extends Generator<unknown, infer T> ? T : never>;
/** How far the engine and cockpit are from being shown. */
export type Interior = "loading" | "ready" | "failed";
type Events = { onReduce: () => void; onPlay: () => void; onFail: () => void; onInterior: (state: Interior) => void };

const MIN_ZOOM = 0.37;
/** Pixels a press may wander and still count as a tap. */
const TAP_SLOP = 8;
/** Milliseconds between frames in the grid, where the air is scenery. */
const SHOWCASE_WAIT = 28;

/** Runs the model on its canvas, and lets the visitor turn it, zoom in and read its pressure. It starts when it first comes on screen. */
export function tunnel({ canvas, probe, status, tags, spots }: Elements, state: Settings, { onReduce, onPlay, onFail, onInterior }: Events) {
  const root = canvas.parentElement!;
  let pipeline: Pipeline | null | undefined;
  let building: ReturnType<typeof slices<Pipeline | null>> | undefined;
  let surface: GlCanvas | null = null;
  let showing = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  /** Milliseconds the picture is behind, until the next paint. */
  let owed = 0;
  function paint() {
    if (!pipeline) return;
    if (!pipeline.paint(state, owed, reduced.matches, showing)) loop.sleep();
    owed = 0;
  }
  const loop = visibleLoop(
    canvas,
    (_, delta) => {
      if (!pipeline && !assemble()) return !!building;
      owed = delta;
      surface?.afterLayout(paint);
      return showing ? SHOWCASE_WAIT : true;
    },
    {
      initiallyVisible: false,
      onVisibleChange(visible) {
        if (!visible) return;
        // Whatever moved the view while nobody could see it, there is no glide to show.
        pipeline?.face(state.view);
        if (surface) return;
        surface = startGlCanvas(canvas, {
          maxDpr: 1.65,
          depth: false,
          build(gl) {
            building = slices(renderer(gl, canvas, status, tags, spots, state.view));
            return true;
          },
          resize() {
            if (!loop.visible) pipeline?.face(state.view);
            paint();
            loop.wake();
          },
          lost() {
            pipeline?.dispose();
            pipeline = building = undefined;
            delete root.dataset.ready;
            loop.sleep();
          },
        });
        if (!surface) onFail();
      },
    },
  );
  // The grid goes on scrolling while the car is built. A page that opened on it waits less.
  function assemble() {
    if (!building?.run(showing ? 5 : 24)) return false;
    pipeline = building.result;
    building = undefined;
    if (!pipeline) onFail();
    else {
      root.dataset.ready = "";
      if (state.drive) void openUp();
    }
    return !!pipeline;
  }
  /** Loads the engine, suspension and cockpit. Until they arrive the car stays closed. */
  async function openUp() {
    if (!pipeline) return;
    onInterior("loading");
    try {
      await pipeline.openUp();
      onInterior("ready");
    } catch {
      onInterior("failed");
    }
    loop.wake();
  }
  // In the grid the whole car fills its tile. The camera returns to where the visitor left it as the card opens.
  let left: View | undefined;
  const unwatch = watchShowcase(root, value => {
    showing = value;
    if (value && !state.drive && views[state.focus] === home) {
      left = { ...state.view };
      Object.assign(state.view, tile);
    } else if (left) {
      Object.assign(state.view, left);
      left = undefined;
    }
    loop.wake();
  });

  let tap: { x: number; y: number } | undefined;
  let hold: number | undefined,
    prevX = 0,
    prevY = 0,
    spread = 0,
    spreadZoom = 1;
  const touches = new Map<number, { x: number; y: number }>();
  const seated = () => state.drive?.study === "Cockpit";
  // The road clears once the camera passes below it, so the floor can be
  // inspected from underneath.
  const lowest = () => (seated() ? -0.35 : state.drive ? 0.018 : -1.38);
  const maxZoom = () => (seated() ? 3 : state.drive ? 6 : 1.95);
  function zoomTo(value: number) {
    state.view.zoom = clamp(value, MIN_ZOOM, maxZoom());
    moved();
  }
  // Dragging turns the car around, or the driver's head inside it.
  function turn(yaw: number, pitch: number) {
    const { view, drive } = state;
    if (!seated()) {
      view.yaw += yaw;
      view.pitch = clamp(view.pitch + pitch, lowest(), 1.38);
      return;
    }
    const ahead = perches[drive!.perch].yaw;
    view.yaw = clamp(view.yaw - 0.2 * yaw, ahead - 1.3, ahead + 1.3);
    view.pitch = clamp(view.pitch - 0.2 * pitch, lowest(), 1);
  }
  const gap = () => {
    const [a, b] = [...touches.values()];
    return Math.hypot(a!.x - b!.x, a!.y - b!.y);
  };
  const hideReading = () => (probe.hidden = true);
  function moved() {
    root.dataset.moved = "";
    hideReading();
    loop.wake();
  }
  function down(e: PointerEvent) {
    if (e.pointerType !== "mouse") inspect(e);
    tap = e.button === 0 && !touches.size ? { x: e.clientX, y: e.clientY } : undefined;
    if (e.button !== 0 || touches.size > 1) return;
    canvas.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      hold = undefined;
      spread = gap();
      spreadZoom = state.view.zoom;
      return;
    }
    hold = e.pointerId;
    prevX = e.clientX;
    prevY = e.clientY;
  }
  function inspect(e: PointerEvent) {
    if (!state.pressure) return;
    const box = canvas.getBoundingClientRect();
    const left = e.clientX - box.left,
      top = e.clientY - box.top;
    const found = pipeline?.probe(left / box.width, top / box.height);
    probe.hidden = !found;
    if (!found) return;
    const q = (0.5 * airDensity * (state.speed / 3.6) ** 2) / 1000;
    const [name, value] = Array.from(probe.children);
    name!.textContent = found.region;
    value!.textContent = "Cₚ " + signed(found.cp, 2) + " · " + signed(found.cp * q, 2, "+") + " kPa";
    probe.style.left = clamp(left + 16, 8, box.width - probe.offsetWidth - 8) + "px";
    probe.style.top = canvas.offsetTop + Math.max(8, top - probe.offsetHeight - 16) + "px";
  }
  function hide(e: PointerEvent) {
    if (e.pointerType === "mouse") hideReading();
  }
  function up(e: PointerEvent) {
    if (tap) pipeline?.tapDot(e.clientX, e.clientY);
    tap = undefined;
  }
  function move(e: PointerEvent) {
    if (hold === undefined && e.pointerType === "mouse") {
      inspect(e);
      canvas.toggleAttribute("data-near", !!pipeline?.nearDot(e.clientX, e.clientY));
    }
    if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_SLOP) tap = undefined;
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2 && spread) return zoomTo((spreadZoom * gap()) / spread);
    if (hold !== e.pointerId || (e.clientX === prevX && e.clientY === prevY)) return;
    turn((prevX - e.clientX) * 0.008, (e.clientY - prevY) * 0.007);
    prevX = e.clientX;
    prevY = e.clientY;
    moved();
  }
  function release(e: PointerEvent) {
    touches.delete(e.pointerId);
    if (e.pointerId === hold) hold = undefined;
    const [rest] = touches.entries();
    if (touches.size === 1 && rest) {
      spread = 0;
      hold = rest[0];
      prevX = rest[1].x;
      prevY = rest[1].y;
    }
  }
  // Plain scrolling belongs to the page the model sits in. Browsers report a trackpad pinch as a small turn with Ctrl held.
  function wheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const turned = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    zoomTo(state.view.zoom * Math.exp(-clamp(turned, -25, 25) * 0.01));
  }
  // Safari on a Mac sends its own events for a trackpad pinch. On an iPhone
  // they arrive alongside the touches, which already zoom.
  function pinch(e: Event) {
    e.preventDefault();
    if (touches.size) return;
    if (e.type === "gesturestart") spreadZoom = state.view.zoom;
    else zoomTo(spreadZoom * (e as Event & { scale: number }).scale);
  }
  // Over the whole car a finger may still scroll the page up and down. Close up, and inside the car, it only looks around.
  function keep(e: TouchEvent) {
    if (e.cancelable && (e.touches.length > 1 || state.drive || views[state.focus] !== home)) e.preventDefault();
  }
  function recentre() {
    const { drive } = state;
    const { yaw, pitch, zoom } = !drive ? views[state.focus] : seated() ? perches[drive.perch] : inspectionView(drive.study, drive.brakes);
    Object.assign(state.view, { yaw, pitch, zoom }, !drive && { target: views[state.focus].target });
    hideReading();
    loop.wake();
  }
  function keys(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === " ") {
      e.preventDefault();
      if (!e.repeat) onPlay();
      return;
    }
    const step = seated() ? -0.6 : 0.18;
    if (e.key === "ArrowLeft") turn(step, 0);
    else if (e.key === "ArrowRight") turn(-step, 0);
    else if (e.key === "ArrowUp") turn(0, seated() ? 0.5 : 0.12);
    else if (e.key === "ArrowDown") turn(0, seated() ? -0.5 : -0.12);
    else if (e.key === "+" || e.key === "=") zoomTo(state.view.zoom + 0.12);
    else if (e.key === "-") zoomTo(state.view.zoom - 0.12);
    else if (e.key !== "Home") return;
    e.preventDefault();
    if (e.key === "Home") recentre();
    else moved();
  }
  function motion() {
    if (reduced.matches) onReduce();
    loop.wake();
  }
  const events = new AbortController();
  const { signal } = events;
  canvas.addEventListener("pointerleave", hide, { signal });
  canvas.addEventListener("pointerdown", down, { signal });
  canvas.addEventListener("pointermove", move, { signal });
  canvas.addEventListener("pointerup", up, { signal });
  canvas.addEventListener("lostpointercapture", release, { signal });
  canvas.addEventListener("touchmove", keep, { signal, passive: false });
  // The wheel's own controls lie over the canvas, and a pinch may start on one.
  for (const surface of [canvas, spots]) {
    surface.addEventListener("wheel", wheel, { signal, passive: false });
    surface.addEventListener("gesturestart", pinch, { signal });
    surface.addEventListener("gesturechange", pinch, { signal });
  }
  canvas.addEventListener("keydown", keys, { signal });
  canvas.addEventListener("dblclick", recentre, { signal });
  reduced.addEventListener("change", motion, { signal });
  return {
    wake: loop.wake,
    prepare() {
      pipeline?.prepare();
      loop.wake();
    },
    openUp,
    dispose() {
      events.abort();
      unwatch();
      loop.stop();
      pipeline?.dispose();
      surface?.dispose();
    },
  };
}
