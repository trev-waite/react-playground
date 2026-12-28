import { useEffect, useRef } from "react";
import { createFlick } from "@/live/kit/flick";
import { showLive, startGlCanvas, type CanvasSize } from "@/live/kit/glCanvas";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { drawBox, EDGE_COUNT, extent, HALF, type Label } from "./box";
import { CAMERA_DISTANCE, tracePaths } from "./geodesic";
import { createPace } from "./pace";
import { buildRenderer, canGlow, type Body, type Renderer } from "./renderer";
import { dropStar, glowOf, LIGHT_SPEED, START, stepStar, type Star } from "./star";
import { HIGHEST, LOWEST, onPlane, see, viewFrom } from "./view";
import styles from "./BlackBox.module.css";

/** The box's side, written at the middle of an edge as a drawing gives a length. */
const SIDE_LABEL = "60 AU";
const TINT = [0.86, 0.9, 1] as const;
const OPENING = { yaw: 0.62, pitch: 0.28 };
/** A tall card opens tipped further, so the box and its disc fill more of it. */
const TALL = { ratio: 1.4, pitch: 0.46 };
/** Radians a second it turns by itself, and how fast it comes back to that after a push. */
const DRIFT = 0.045;
const EASE_BACK = 1.6;
const TURN_PER_PIXEL = 0.0065;
const MAX_FLING = 1400;
const NUDGE = 0.9;
const NUDGE_STEP = 0.12;
const TAP_SLOP = 6;
const MOST_STARS = 4;
/** A star this faint is gone. */
const LEAST_GLOW = 0.05;
const STAR_STEP = 1 / 120;
/** Coarser, for the still picture, which is worked out all at once. */
const STILL_STEP = 1 / 36;
/** The first star falls by itself, and more do for as long as nobody has touched the box. */
const FIRST_STAR_SECONDS = 1.5;
const STAR_EVERY_SECONDS = 21;
/** The hole's glow over the last moments, so its light can reach the box as late as it should. */
const ECHO_STEPS = 128;
const ECHO_SECONDS = 4;
/** The share of the canvas the box may take, leaving room for its marks. */
const FILL_WIDTH = 0.9;
const FILL_HEIGHT = 0.82;
/** Room beside the box for a label. Where there is less, the upright edge's label goes inside it. */
const LABEL_ROOM = 64;
const LABEL_INSET = 24;
/** A finger this near the box is on it. */
const FINGER_ROOM = 16;
const HINT_GAP = 24;
const HINT_HEIGHT = 24;
/** Most pixels to trace, before frames that come late lower it. */
const MOST_PIXELS = 1_300_000;
const STILL_TORN_SECONDS = 2.6;

type Point = { x: number; y: number };
/** `kept` when a finger landed on the box, so it turns the box whichever way it goes. */
type Grip = Point & { id: number; startX: number; startY: number; kept: boolean; moved: boolean };

function startBox(root: HTMLElement, surface: HTMLButtonElement, canvas: HTMLCanvasElement, marks: readonly HTMLElement[], prompt: HTMLElement, status: HTMLElement) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const paths = tracePaths();
  const labels: Label[] = Array.from({ length: EDGE_COUNT }, () => ({ x: 0, y: 0, before: 0, strength: 0, upright: false }));
  const echoes = new Float32Array(ECHO_STEPS);
  const flick = createFlick();
  const pace = createPace();
  let renderer: Renderer | null = null;
  let building: ReturnType<typeof buildRenderer> | null = null;
  let size: CanvasSize | null = null;
  let grip: Grip | null = null;
  let { yaw, pitch } = OPENING;
  let turn = DRIFT;
  let tilt = 0;
  let seconds = 40;
  let flare = 0;
  let stars: Star[] = [];
  let nextStarAt = seconds + FIRST_STAR_SECONDS;
  let touched = false;
  /** The press just ended was a drag, so the click that follows it is not a tap. */
  let dragged = false;

  /** Holds the whole box at any turn, and keeps it in the middle as it tips toward the camera. */
  function framing({ width, height }: CanvasSize) {
    const { top, bottom, side } = extent(pitch);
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

  /** How much brighter the box is at a distance from the hole, for light that left when it was flaring. */
  function lit(distance: number): number {
    const late = Math.min(ECHO_SECONDS, distance / LIGHT_SPEED);
    const back = ((seconds - late) / ECHO_SECONDS) * ECHO_STEPS;
    const low = Math.floor(back);
    const at = (index: number) => echoes[((index % ECHO_STEPS) + ECHO_STEPS) % ECHO_STEPS]!;
    return 1 + (at(low) + (at(low + 1) - at(low)) * (back - low)) * (HALF / distance) ** 2 * 4;
  }

  function bodiesOf(view: ReturnType<typeof viewFrom>): Body[] {
    const bodies: Body[] = [];
    for (const star of stars) {
      const strength = glowOf(star) * (star.torn < 0 ? 1 : Math.exp(-star.torn * 2.4));
      if (strength < 0.01) continue;
      let { x, z } = star;
      if (star.torn >= 0) {
        x = z = 0;
        const sample = 64;
        for (let i = 0; i < sample; i++) {
          x += star.grains[i * 4]! / sample;
          z += star.grains[i * 4 + 1]! / sample;
        }
      }
      const reach = 0.02;
      for (const second of [false, true]) {
        const here = see(paths, view, [x, 0, z], second);
        const next = see(paths, view, [x + star.vx * reach, 0, z + star.vz * reach], second);
        const run = Math.hypot(next.x - here.x, next.y - here.y) || 1;
        const pull = star.torn < 0 ? 0 : star.torn * 2.4;
        bodies.push({
          x: here.x,
          y: here.y,
          radius: (second ? 0.12 : 0.34) / CAMERA_DISTANCE,
          along: [(next.x - here.x) / run, (next.y - here.y) / run],
          length: 1 + pull,
          strength: second ? strength * 0.5 : strength,
          swept: here.swept,
        });
      }
    }
    return bodies;
  }

  /** Whether the shaders are ready; the first time they are, the picture is shown. */
  function prepared(): boolean {
    if (renderer) return true;
    const next = building?.next();
    if (!next?.done) return false;
    building = null;
    renderer = next.value;
    showLive(root, surface, renderer !== null);
    return renderer !== null;
  }

  function draw() {
    if (!size || !glCanvas?.ready || !prepared()) return;
    const view = viewFrom(yaw, pitch);
    const { scale, center, hint, roomy } = framing(size);
    const { height } = size;
    const strokes = drawBox(paths, view, scale, lit, labels);
    const detail = Math.min(1, Math.sqrt(MOST_PIXELS / (size.pixelWidth * size.pixelHeight))) * pace.detail;
    renderer!.draw({ size, scale, center, detail, view, seconds, flare, stars, bodies: bodiesOf(view), strokes, tint: TINT });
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

  function advance(step: number) {
    const pieces = Math.max(1, Math.round(step / STAR_STEP));
    for (let piece = 0; piece < pieces; piece++) {
      for (const star of stars) flare += stepStar(star, step / pieces) * 13;
    }
    stars = stars.filter(star => star.torn < 0 || glowOf(star) > LEAST_GLOW);
    flare *= Math.exp(-step / 1.1);
    const was = Math.floor((seconds / ECHO_SECONDS) * ECHO_STEPS);
    seconds += step;
    const now = Math.floor((seconds / ECHO_SECONDS) * ECHO_STEPS);
    for (let index = was + 1; index <= now; index++) echoes[index % ECHO_STEPS] = flare;
  }

  function drop(angle: number) {
    if (reduced.matches) {
      const star = dropStar(angle);
      while (star.torn < STILL_TORN_SECONDS) stepStar(star, STILL_STEP);
      stars = [star];
    } else {
      stars = [...stars.slice(1 - MOST_STARS), dropStar(angle)];
    }
    loop.wake();
  }

  function tick(_now: number, elapsed: number) {
    if (!renderer) {
      draw();
      return building !== null || renderer !== null;
    }
    if (reduced.matches) {
      draw();
      return;
    }
    const step = Math.min(elapsed / 1000, 0.05);
    if (elapsed > 0 && elapsed < 200) pace.frame(elapsed);
    advance(step);
    if (!grip) {
      const back = Math.exp(-EASE_BACK * step);
      turn = DRIFT + (turn - DRIFT) * back;
      tilt *= back;
      yaw += turn * step;
      pitch += tilt * step;
    }
    pitch = Math.min(HIGHEST, Math.max(LOWEST, pitch));
    if (!touched && seconds >= nextStarAt) {
      nextStarAt = seconds + STAR_EVERY_SECONDS;
      drop(yaw + 0.9 + Math.random() * 1.2);
    }
    draw();
    return true;
  }

  const loop = visibleLoop(surface, tick);

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    depth: false,
    build: gl => {
      building = canGlow(gl) ? buildRenderer(gl, paths) : null;
      return building !== null;
    },
    resize: next => {
      if (!size && next.height > next.width * TALL.ratio) pitch = TALL.pitch;
      size = next;
      draw();
      loop.wake();
    },
    lost: () => {
      renderer = null;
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

  function pointIn(event: MouseEvent) {
    const bounds = canvas.getBoundingClientRect();
    const shrunk = size ? size.width / Math.max(1, bounds.width) : 1;
    return { x: (event.clientX - bounds.left) * shrunk, y: (event.clientY - bounds.top) * shrunk };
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
    pitch = Math.min(HIGHEST, Math.max(LOWEST, pitch + (point.y - grip.y) * TURN_PER_PIXEL));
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

  /** A tap, the keyboard, or an assistive tool pressing the button. Only a pointer says where, and the still picture always shows the thread arching over the hole. */
  function click(event: MouseEvent) {
    const placed = event.detail > 0;
    if (!size || !renderer || (placed && dragged)) return;
    let angle = yaw + Math.PI / 2 + (reduced.matches ? 0 : Math.random() - 0.5);
    if (placed && !reduced.matches) {
      const point = pointIn(event);
      const { scale, center } = framing(size);
      const place = onPlane(viewFrom(yaw, pitch), (point.x - center[0]) / scale, (size.height - point.y - center[1]) / scale);
      if (place && Math.hypot(place.x, place.z) < START * 3) angle = Math.atan2(place.x, place.z);
    }
    invite();
    drop(angle);
    status.textContent = "A star falls toward the hole and is pulled apart.";
  }

  /** Once someone has dropped a star, they know how, and stars stop falling by themselves. */
  function invite() {
    touched = true;
    root.dataset.touched = "";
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
      pitch = Math.min(HIGHEST, Math.max(LOWEST, pitch + upward * NUDGE_STEP));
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
    surface.removeEventListener("touchmove", holdPage);
    surface.removeEventListener("keydown", key);
    surface.removeEventListener("click", click);
    building?.return(null);
    renderer?.dispose();
    glCanvas.dispose();
    for (const name of ["live", "still", "touched", "showing"]) delete root.dataset[name];
    delete surface.dataset.dragging;
  };
}

export function BlackBox() {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marksRef = useRef<HTMLSpanElement>(null);
  const promptRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    const marks = marksRef.current;
    const prompt = promptRef.current;
    const status = statusRef.current;
    if (!root || !surface || !canvas || !marks || !prompt || !status) return;
    return startBox(root, surface, canvas, Array.from(marks.children) as HTMLElement[], prompt, status);
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={surfaceRef}
        type="button"
        className={styles.surface}
        disabled
        aria-label="A black hole in a measured box, 60 astronomical units on each side. Drag or use the arrow keys to turn it. Tap, or press Space, to drop in a star."
      >
        <span className={styles.still} aria-hidden="true" />
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
        <span ref={marksRef} className={styles.marks} aria-hidden="true">
          {Array.from({ length: EDGE_COUNT }, (_, index) => (
            <span key={index} className={styles.mark}>
              {SIDE_LABEL}
            </span>
          ))}
        </span>
        <span ref={promptRef} className={styles.hint} aria-hidden="true">
          Tap to drop in a star
        </span>
      </button>
      <span ref={statusRef} className={styles.status} aria-live="polite" />
    </div>
  );
}
