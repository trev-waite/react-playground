import type { GpuSession } from "@/gpu";
import { createFlick } from "@/live/kit/flick";
import { renderScale, showLive, startGlCanvas, type CanvasSize } from "@/live/kit/glCanvas";
import { createPace } from "@/live/kit/pace";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { blankLabels, extent, type Box, type Label } from "./outline";
import { viewFrom, type Place, type View } from "./view";

const TURN_PER_PIXEL = 0.0065;
/** Radians a second it turns by itself, and how fast it comes back to that after a push. */
const DRIFT = 0.045;
const EASE_BACK = 1.6;
const MAX_FLING = 1400;
const NUDGE = 0.9;
const NUDGE_STEP = 0.12;
const TAP_SLOP = 6;
/** The share of the canvas the box may take, leaving room for its marks. */
const FILL_WIDTH = 0.9;
const FILL_HEIGHT = 0.82;
/** A card this much taller than wide opens tipped further, so the box and what is in it fill more of it. */
const TALL = 1.4;
/** Room beside the box for a label. Where there is less, the upright edge's label goes inside it. */
const LABEL_ROOM = 64;
const LABEL_INSET = 24;
/** A finger this near the box is on it. */
const FINGER_ROOM = 16;
const HINT_GAP = 24;
const HINT_HEIGHT = 24;
/** Room under the box for the picker, given up in a tile, which has none, and how fast it opens and closes. */
const FOOT = 64;
const FOOT_EASE = 12;
/** How long a box takes to fade out for the next, and that to fade in. */
const LEAVE_MS = 105;
const ENTER_MS = 235;
/** Under reduced motion, time runs to the still picture in steps this long, for this much of each frame. */
const STILL_STEP = 1 / 36;
const STILL_BUDGET_MS = 8;

export type Frame = {
  size: CanvasSize;
  view: View;
  /** CSS pixels per tangent of the angle from the box's middle. */
  scale: number;
  /** Where the box's middle is, in CSS pixels from the canvas's lower left. */
  center: readonly [number, number];
  /** The share of its usual detail to draw at, lower while frames come late. */
  detail: number;
  /** One for each edge, for the scene to place. */
  labels: Label[];
};

/** `draw` gives true when a picture that keeps still is owed another drawing. */
export type Painter = { draw(frame: Frame): boolean | void; dispose(): void };

/** What a tap did, in words for a screen reader, and how many seconds later a picture that keeps still shows it best. */
type Outcome = { said: string; stillAfter: number };

/** What is in the box. It knows nothing of the page, only of time, taps, and how to draw itself. */
export type Scene = {
  /** Releases simulation resources that survive a WebGL context loss. */
  disconnect?(): void;
  box: Box;
  opening: { yaw: number; pitch: number; tallPitch: number };
  /** How far down and up the box may be tipped. */
  pitches: readonly [lowest: number, highest: number];
  /** Seconds until the first event nobody asked for, and between those after it, until someone taps. */
  unasked: { first: number; every: number };
  /** Starts on what it draws with, yielding while the page should not be held. Null where the browser cannot draw it. */
  build(gl: WebGL2RenderingContext, gpu: FlightSession): Generator<undefined, Painter | null, undefined> | null;
  advance(seconds: number): void;
  /** Someone's tap. `at` is where in the picture, or null from a keyboard. `still` when only one picture will show it. */
  tap(view: View, at: Place | null, still: boolean): Outcome;
  /** The same event, happening by itself. */
  show(view: View): void;
  /** A mouse over the picture, or null once it leaves. */
  hover?(view: View, at: Place | null): void;
};

type Point = { x: number; y: number };
/** `kept` when a finger landed on the box, so it turns the box whichever way it goes. */
type Grip = Point & { id: number; startX: number; startY: number; kept: boolean; moved: boolean };

/** A box and how it was left, so that coming back to it finds it so. */
type Shown = {
  scene: Scene;
  painter: Painter | null;
  building: ReturnType<Scene["build"]>;
  pace: ReturnType<typeof createPace>;
  yaw: number;
  pitch: number;
  turn: number;
  tilt: number;
  untilShow: number;
  touched: boolean;
  /** Seconds still to run before the still picture is drawn. */
  settling: number;
};

type FlightSession = { current: GpuSession | null | undefined };
type BoxParts = { gpu: FlightSession; root: HTMLElement; surface: HTMLButtonElement; canvas: HTMLCanvasElement; marks: readonly HTMLElement[]; prompt: HTMLElement; status: HTMLElement };

/**
 * How wide to work a picture out, as a share of the canvas's own pixels, for one of at most `most` pixels. With a
 * `finest`, a screen with big pixels gets up to that many to each CSS pixel, which smooths its edges.
 */
export function shareOf(size: CanvasSize, most: number, detail: number, finest = 1) {
  const finer = Math.max(1, (finest * size.width) / size.pixelWidth);
  return renderScale(size, most, finer) * detail;
}

const isTall = ({ width, height }: CanvasSize) => height > width * TALL;

/** Shows one box at a time on one canvas, starting with what `first` makes. */
export function startBox({ gpu, root, surface, canvas, marks, prompt, status }: BoxParts, first: () => Scene) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const labels = blankLabels();
  const flick = createFlick();
  const visited = new Map<() => Scene, Shown>();
  let size: CanvasSize | null = null;
  let foot = 0;
  let grip: Grip | null = null;
  /** The press just ended was a drag, so the click that follows it is not a tap. */
  let dragged = false;
  let on = visit(first);

  function visit(make: () => Scene): Shown {
    const known = visited.get(make);
    if (known) return known;
    const scene = make();
    const { opening, unasked } = scene;
    const pitch = size && isTall(size) ? opening.tallPitch : opening.pitch;
    const made = { scene, painter: null, building: null, pace: createPace(), yaw: opening.yaw, pitch, turn: DRIFT, tilt: 0, untilShow: unasked.first, touched: false, settling: 0 };
    visited.set(make, made);
    return made;
  }

  const isShowing = () => "showing" in root.dataset;

  function tipped(to: number) {
    const [lowest, highest] = on.scene.pitches;
    return Math.min(highest, Math.max(lowest, to));
  }

  /** Holds the whole box at any turn, and keeps it in the middle as it tips toward the camera. */
  function framing({ width, height: whole }: CanvasSize) {
    const height = whole - foot;
    const { top, bottom, side } = extent(on.scene.box, on.pitch);
    const scale = Math.min((width * FILL_WIDTH) / (2 * side), (height * FILL_HEIGHT) / (top - bottom));
    const reach = ((top - bottom) / 2) * scale;
    // In the middle of the card, or as far above that as the hint and the picker push it.
    const middle = Math.max(height / 2, Math.min(whole / 2, height - reach - HINT_GAP - HINT_HEIGHT));
    return {
      scale,
      middle,
      center: [width / 2, whole - middle - ((top + bottom) / 2) * scale] as const,
      across: side * scale,
      reach,
      hint: Math.min(middle + reach + HINT_GAP, height - HINT_HEIGHT),
      roomy: width / 2 - side * scale > LABEL_ROOM,
    };
  }

  function onBox({ x, y }: Point) {
    if (!size) return false;
    const { across, reach, middle } = framing(size);
    return Math.abs(x - size.width / 2) < across + FINGER_ROOM && Math.abs(y - middle) < reach + FINGER_ROOM;
  }

  /** Whether the scene can be drawn; the first time it can, the picture is shown. */
  function prepared(): boolean {
    if (on.painter) return true;
    const next = on.building?.next();
    if (!next?.done) return false;
    on.building = null;
    on.painter = next.value;
    showLive(root, surface, on.painter !== null);
    return on.painter !== null;
  }

  function draw(): boolean {
    if (!size || !glCanvas?.ready || !prepared()) return false;
    const { scale, center, hint, roomy } = framing(size);
    const owed = on.painter!.draw({ size, view: viewFrom(on.yaw, on.pitch), scale, center, detail: on.pace.detail, labels });
    const { height } = size;
    labels.forEach((label, index) => {
      const mark = marks[index]!;
      const opacity = label.strength.toFixed(3);
      if (Number(mark.style.opacity) !== Number(opacity)) mark.style.opacity = opacity;
      if (label.strength === 0) return;
      const inside = label.upright && !roomy;
      const x = center[0] + label.x + (inside ? LABEL_INSET : 0);
      mark.style.transform = `translate(${x.toFixed(2)}px, ${(height - center[1] - label.y).toFixed(2)}px) translate(${inside ? 0 : (-100 * label.before).toFixed(1)}%, -50%)`;
    });
    prompt.style.transform = `translate(-50%, ${hint.toFixed(1)}px)`;
    return owed === true;
  }

  /** Runs time on toward the still picture, a slice a frame so the page is never held. True while there is more. */
  function settle(): boolean {
    const until = performance.now() + STILL_BUDGET_MS;
    while (on.settling > 0 && performance.now() < until) {
      on.scene.advance(Math.min(on.settling, STILL_STEP));
      on.settling -= STILL_STEP;
    }
    return on.settling > 0;
  }

  function tick(_now: number, elapsed: number) {
    const footed = isShowing() ? 0 : FOOT;
    const step = Math.min(elapsed / 1000, 0.05);
    foot = reduced.matches || !on.painter || Math.abs(footed - foot) < 0.1 ? footed : foot + (footed - foot) * (1 - Math.exp(-FOOT_EASE * step));
    if (!on.painter) {
      draw();
      return on.building !== null || on.painter !== null;
    }
    if (reduced.matches) {
      return settle() || draw();
    }
    if (elapsed > 0) on.pace.frame(elapsed);
    on.scene.advance(step);
    if (!grip) {
      const back = Math.exp(-EASE_BACK * step);
      on.turn = DRIFT + (on.turn - DRIFT) * back;
      on.tilt *= back;
      on.yaw += on.turn * step;
      on.pitch += on.tilt * step;
    }
    const pitch = tipped(on.pitch);
    if (pitch !== on.pitch) on.tilt = 0;
    on.pitch = pitch;
    on.untilShow -= step;
    if (!on.touched && on.untilShow <= 0) {
      on.untilShow = on.scene.unasked.every;
      on.scene.show(viewFrom(on.yaw, on.pitch));
    }
    if (on.pace.due()) glCanvas?.afterLayout(draw);
    return true;
  }

  const loop = visibleLoop(surface, tick);

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    depth: false,
    build: gl => {
      on.building = on.scene.build(gl, gpu);
      return on.building !== null;
    },
    resize: next => {
      if (!size && isTall(next)) on.pitch = on.scene.opening.tallPitch;
      size = next;
      draw();
      loop.wake();
    },
    lost: () => {
      for (const shown of visited.values()) {
        shown.building?.return(null);
        shown.painter?.dispose();
        shown.painter = shown.building = null;
      }
      letGo();
      loop.sleep();
      showLive(root, surface, false);
    },
  });

  if (!glCanvas) {
    loop.stop();
    root.dataset.still = "";
  }

  let leaving: Animation | null = null;
  let coming: { make: () => Scene; swapped: () => void } | null = null;

  function swap() {
    leaving = null;
    if (!coming) return;
    const { make, swapped } = coming;
    coming = null;
    letGo();
    on = visit(make);
    status.textContent = "";
    root.toggleAttribute("data-touched", on.touched);
    swapped();
    if (!glCanvas) return;
    root.removeAttribute("data-live");
    root.removeAttribute("data-still");
    surface.disabled = true;
    // After a lost context there is nothing to build with until it is back, which builds this one.
    if (!on.painter && glCanvas.ready) on.building ??= on.scene.build(glCanvas.gl, gpu);
    if (on.painter || !on.building) showLive(root, surface, on.painter !== null);
    if (!reduced.matches) surface.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_MS, easing: "ease-out" });
    draw();
    loop.wake();
  }

  /** Shows what `make` makes in place of the box shown now. `swapped` runs once the last is out of sight. */
  function show(make: () => Scene, swapped: () => void) {
    coming = { make, swapped };
    if (leaving) return;
    if (reduced.matches || !loop.visible || !on.painter) return swap();
    leaving = surface.animate([{ opacity: 1 }, { opacity: 0 }], { duration: LEAVE_MS, easing: "ease-in", fill: "forwards" });
    leaving.onfinish = () => {
      const left = leaving;
      swap();
      left?.cancel();
    };
  }

  function pointIn(event: MouseEvent): Point {
    const bounds = canvas.getBoundingClientRect();
    const shrunk = size ? size.width / Math.max(1, bounds.width) : 1;
    return { x: (event.clientX - bounds.left) * shrunk, y: (event.clientY - bounds.top) * shrunk };
  }

  function placeOf({ x, y }: Point, within: CanvasSize): Place {
    const { scale, center } = framing(within);
    return { x: (x - center[0]) / scale, y: (within.height - y - center[1]) / scale };
  }

  function letGo() {
    if (!grip) return;
    const { id } = grip;
    grip = null;
    delete surface.dataset.dragging;
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }

  function down(event: PointerEvent) {
    if (grip || !event.isPrimary || event.button !== 0) return;
    const point = pointIn(event);
    grip = { id: event.pointerId, ...point, startX: point.x, startY: point.y, kept: event.pointerType === "touch" && onBox(point), moved: false };
    dragged = false;
    flick.reset({ ...point, at: event.timeStamp });
    surface.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent) {
    if (!grip && size && event.pointerType === "mouse") on.scene.hover?.(viewFrom(on.yaw, on.pitch), placeOf(pointIn(event), size));
    if (grip?.id !== event.pointerId) return;
    const point = pointIn(event);
    if (!grip.moved) {
      const [across, along] = [Math.abs(point.x - grip.startX), Math.abs(point.y - grip.startY)];
      if (Math.hypot(across, along) < TAP_SLOP) return;
      dragged = true;
      // A finger that lands beside the box and sets off up or down is paging the deck.
      if (event.pointerType === "touch" && !grip.kept && along > across) return letGo();
      const slop = TAP_SLOP / Math.hypot(across, along);
      grip.x += (point.x - grip.x) * slop;
      grip.y += (point.y - grip.y) * slop;
      grip.moved = true;
      surface.dataset.dragging = "";
    }
    on.yaw -= (point.x - grip.x) * TURN_PER_PIXEL;
    on.pitch = tipped(on.pitch + (point.y - grip.y) * TURN_PER_PIXEL);
    grip.x = point.x;
    grip.y = point.y;
    flick.add({ ...point, at: event.timeStamp });
    loop.wake();
  }

  function end(event: PointerEvent) {
    if (grip?.id !== event.pointerId) return;
    const { moved } = grip;
    letGo();
    if (!moved || event.type !== "pointerup" || reduced.matches) return;
    const fling = flick.velocity(event.timeStamp, MAX_FLING);
    on.turn = -fling.x * TURN_PER_PIXEL;
    on.tilt = fling.y * TURN_PER_PIXEL;
  }

  const leave = () => on.scene.hover?.(viewFrom(on.yaw, on.pitch), null);

  /** A tap, the keyboard, or an assistive tool pressing the button. Only a pointer says where. */
  function click(event: MouseEvent) {
    const placed = event.detail > 0;
    if (!size || !on.painter || (placed && dragged)) return;
    // Once someone has tapped, they know how, and nothing more happens by itself.
    on.touched = true;
    root.dataset.touched = "";
    const { said, stillAfter } = on.scene.tap(viewFrom(on.yaw, on.pitch), placed ? placeOf(pointIn(event), size) : null, reduced.matches);
    status.textContent = said;
    if (reduced.matches) on.settling = stillAfter;
    loop.wake();
  }

  /** Safari gives a finger up only if every move is cancelled, from the first. */
  function holdPage(event: TouchEvent) {
    if (event.touches.length > 1) letGo();
    else if ((grip?.kept || grip?.moved) && event.cancelable) event.preventDefault();
  }

  function key(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" && event.repeat) event.preventDefault();
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    const [across, upward] = direction as [number, number];
    if (reduced.matches) {
      on.yaw += across * NUDGE_STEP;
      on.pitch = tipped(on.pitch + upward * NUDGE_STEP);
    } else {
      on.turn = across ? across * NUDGE : on.turn;
      on.tilt = upward ? upward * NUDGE * 0.7 : on.tilt;
    }
    loop.wake();
  }

  const stopShowing = watchShowcase(surface, showing => {
    root.toggleAttribute("data-showing", showing);
    loop.wake();
  });
  const motionChanged = () => loop.wake();
  reduced.addEventListener("change", motionChanged);
  surface.addEventListener("pointerdown", down);
  surface.addEventListener("pointermove", move);
  surface.addEventListener("pointerup", end);
  surface.addEventListener("pointercancel", end);
  surface.addEventListener("lostpointercapture", end);
  surface.addEventListener("pointerleave", leave);
  surface.addEventListener("touchmove", holdPage, { passive: false });
  surface.addEventListener("keydown", key);
  surface.addEventListener("click", click);

  function stop() {
    loop.stop();
    stopShowing();
    leaving?.cancel();
    reduced.removeEventListener("change", motionChanged);
    surface.removeEventListener("pointerdown", down);
    surface.removeEventListener("pointermove", move);
    surface.removeEventListener("pointerup", end);
    surface.removeEventListener("pointercancel", end);
    surface.removeEventListener("lostpointercapture", end);
    surface.removeEventListener("pointerleave", leave);
    surface.removeEventListener("touchmove", holdPage);
    surface.removeEventListener("keydown", key);
    surface.removeEventListener("click", click);
    for (const { scene, building, painter } of visited.values()) {
      building?.return(null);
      painter?.dispose();
      scene.disconnect?.();
    }
    glCanvas?.dispose();
    for (const name of ["live", "still", "touched", "showing"]) delete root.dataset[name];
    delete surface.dataset.dragging;
  }

  function reconnect() {
    for (const shown of visited.values()) {
      if (!shown.scene.disconnect) continue;
      shown.building?.return(null);
      shown.painter?.dispose();
      shown.scene.disconnect();
      shown.painter = shown.building = null;
      if (shown === on && glCanvas?.ready) {
        letGo();
        showLive(root, surface, false);
        on.building = on.scene.build(glCanvas.gl, gpu);
        loop.wake();
      }
    }
  }

  return { show, stop, reconnect };
}
