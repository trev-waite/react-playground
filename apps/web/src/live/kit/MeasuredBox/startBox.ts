import { createFlick } from "@/live/kit/flick";
import { showLive, startGlCanvas, type CanvasSize } from "@/live/kit/glCanvas";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { blankLabels, extent, type Box, type Label } from "./outline";
import { createPace } from "./pace";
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

export type Painter = { draw(frame: Frame): void; dispose(): void };

/** What a tap did, in words for a screen reader, and how many seconds later a picture that keeps still shows it best. */
type Outcome = { said: string; stillAfter: number };

/** What is in the box. It knows nothing of the page, only of time, taps, and how to draw itself. */
export type Scene = {
  box: Box;
  opening: { yaw: number; pitch: number; tallPitch: number };
  /** How far down and up the box may be tipped. */
  pitches: readonly [lowest: number, highest: number];
  /** Seconds until the first event nobody asked for, and between those after it, until someone taps. */
  unasked: { first: number; every: number };
  /** Starts on what it draws with, yielding while the page should not be held. Null where the browser cannot draw it. */
  build(gl: WebGL2RenderingContext): Generator<undefined, Painter | null, undefined> | null;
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

type BoxParts = { root: HTMLElement; surface: HTMLButtonElement; canvas: HTMLCanvasElement; marks: readonly HTMLElement[]; prompt: HTMLElement; status: HTMLElement };

/**
 * How wide to work a picture out, as a share of the canvas's own pixels, for one of at most `most` pixels. With a
 * `finest`, a screen with big pixels gets up to that many to each CSS pixel, which smooths its edges.
 */
export function shareOf(size: CanvasSize, most: number, detail: number, finest = 1) {
  const finer = Math.max(1, (finest * size.width) / size.pixelWidth);
  return Math.min(finer, Math.sqrt(most / (size.pixelWidth * size.pixelHeight))) * detail;
}

export function startBox({ root, surface, canvas, marks, prompt, status }: BoxParts, scene: Scene): () => void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const [lowest, highest] = scene.pitches;
  const labels = blankLabels();
  const flick = createFlick();
  const pace = createPace();
  let painter: Painter | null = null;
  let building: ReturnType<Scene["build"]> = null;
  let size: CanvasSize | null = null;
  let grip: Grip | null = null;
  let { yaw, pitch } = scene.opening;
  let turn = DRIFT;
  let tilt = 0;
  let untilShow = scene.unasked.first;
  let touched = false;
  /** Seconds still to run before the still picture is drawn. */
  let settling = 0;
  /** The press just ended was a drag, so the click that follows it is not a tap. */
  let dragged = false;

  const tipped = (to: number) => Math.min(highest, Math.max(lowest, to));

  /** Holds the whole box at any turn, and keeps it in the middle as it tips toward the camera. */
  function framing({ width, height }: CanvasSize) {
    const { top, bottom, side } = extent(scene.box, pitch);
    const scale = Math.min((width * FILL_WIDTH) / (2 * side), (height * FILL_HEIGHT) / (top - bottom));
    const reach = ((top - bottom) / 2) * scale;
    return {
      scale,
      center: [width / 2, height / 2 - ((top + bottom) / 2) * scale] as const,
      across: side * scale,
      reach,
      hint: Math.min(height / 2 + reach + HINT_GAP, height - HINT_HEIGHT),
      roomy: width / 2 - side * scale > LABEL_ROOM,
    };
  }

  function onBox({ x, y }: Point) {
    if (!size) return false;
    const { across, reach } = framing(size);
    return Math.abs(x - size.width / 2) < across + FINGER_ROOM && Math.abs(y - size.height / 2) < reach + FINGER_ROOM;
  }

  /** Whether the scene can be drawn; the first time it can, the picture is shown. */
  function prepared(): boolean {
    if (painter) return true;
    const next = building?.next();
    if (!next?.done) return false;
    building = null;
    painter = next.value;
    showLive(root, surface, painter !== null);
    return painter !== null;
  }

  function draw() {
    if (!size || !glCanvas?.ready || !prepared()) return;
    const { scale, center, hint, roomy } = framing(size);
    painter!.draw({ size, view: viewFrom(yaw, pitch), scale, center, detail: pace.detail, labels });
    const { height } = size;
    labels.forEach((label, index) => {
      const mark = marks[index]!;
      mark.style.opacity = label.strength.toFixed(3);
      if (label.strength === 0) return;
      const inside = label.upright && !roomy;
      const x = center[0] + label.x + (inside ? LABEL_INSET : 0);
      mark.style.transform = `translate(${x.toFixed(2)}px, ${(height - center[1] - label.y).toFixed(2)}px) translate(${inside ? 0 : (-100 * label.before).toFixed(1)}%, -50%)`;
    });
    prompt.style.transform = `translate(-50%, ${hint.toFixed(1)}px)`;
  }

  /** Runs time on toward the still picture, a slice a frame so the page is never held. True while there is more. */
  function settle(): boolean {
    const until = performance.now() + STILL_BUDGET_MS;
    while (settling > 0 && performance.now() < until) {
      scene.advance(Math.min(settling, STILL_STEP));
      settling -= STILL_STEP;
    }
    return settling > 0;
  }

  function tick(_now: number, elapsed: number) {
    if (!painter) {
      draw();
      return building !== null || painter !== null;
    }
    if (reduced.matches) {
      if (settle()) return true;
      draw();
      return;
    }
    const step = Math.min(elapsed / 1000, 0.05);
    if (elapsed > 0) pace.frame(elapsed);
    scene.advance(step);
    if (!grip) {
      const back = Math.exp(-EASE_BACK * step);
      turn = DRIFT + (turn - DRIFT) * back;
      tilt *= back;
      yaw += turn * step;
      pitch += tilt * step;
    }
    pitch = tipped(pitch);
    untilShow -= step;
    if (!touched && untilShow <= 0) {
      untilShow = scene.unasked.every;
      scene.show(viewFrom(yaw, pitch));
    }
    if (pace.due()) glCanvas?.afterLayout(draw);
    return true;
  }

  const loop = visibleLoop(surface, tick);

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    depth: false,
    build: gl => {
      building = scene.build(gl);
      return building !== null;
    },
    resize: next => {
      if (!size && next.height > next.width * TALL) pitch = scene.opening.tallPitch;
      size = next;
      draw();
      loop.wake();
    },
    lost: () => {
      painter = null;
      building = null;
      letGo();
      loop.sleep();
      showLive(root, surface, false);
    },
  });

  if (!glCanvas) {
    loop.stop();
    root.dataset.still = "";
    return () => delete root.dataset.still;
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
    if (!grip && size && event.pointerType === "mouse") scene.hover?.(viewFrom(yaw, pitch), placeOf(pointIn(event), size));
    if (grip?.id !== event.pointerId) return;
    const point = pointIn(event);
    if (!grip.moved) {
      const [across, along] = [Math.abs(point.x - grip.startX), Math.abs(point.y - grip.startY)];
      if (Math.hypot(across, along) < TAP_SLOP) return;
      dragged = true;
      // A finger that lands beside the box and sets off up or down is paging the deck.
      if (event.pointerType === "touch" && !grip.kept && along > across) return letGo();
      grip.moved = true;
      grip.x = point.x;
      grip.y = point.y;
      surface.dataset.dragging = "";
    }
    yaw -= (point.x - grip.x) * TURN_PER_PIXEL;
    pitch = tipped(pitch + (point.y - grip.y) * TURN_PER_PIXEL);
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
    turn = -fling.x * TURN_PER_PIXEL;
    tilt = fling.y * TURN_PER_PIXEL;
  }

  const leave = () => scene.hover?.(viewFrom(yaw, pitch), null);

  /** A tap, the keyboard, or an assistive tool pressing the button. Only a pointer says where. */
  function click(event: MouseEvent) {
    const placed = event.detail > 0;
    if (!size || !painter || (placed && dragged)) return;
    // Once someone has tapped, they know how, and nothing more happens by itself.
    touched = true;
    root.dataset.touched = "";
    const { said, stillAfter } = scene.tap(viewFrom(yaw, pitch), placed ? placeOf(pointIn(event), size) : null, reduced.matches);
    status.textContent = said;
    if (reduced.matches) settling = stillAfter;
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
      yaw += across * NUDGE_STEP;
      pitch = tipped(pitch + upward * NUDGE_STEP);
    } else {
      turn = across ? across * NUDGE : turn;
      tilt = upward ? upward * NUDGE * 0.7 : tilt;
    }
    loop.wake();
  }

  const stopShowing = watchShowcase(surface, showing => {
    root.toggleAttribute("data-showing", showing);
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

  return () => {
    loop.stop();
    stopShowing();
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
    building?.return(null);
    painter?.dispose();
    glCanvas.dispose();
    for (const name of ["live", "still", "touched", "showing"]) delete root.dataset[name];
    delete surface.dataset.dragging;
  };
}
