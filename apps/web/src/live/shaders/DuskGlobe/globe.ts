import { FULLSCREEN_VERTEX, linkProgram, showLive, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { canGlow, createStore } from "@/live/kit/glStore";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { globeIn, onGlobe, placeOn, type Place } from "./hand";
import { pourLiquid, type Puff, type Stir } from "./liquid";
import { DIVERGENCE, FLOW, GLOBE, HORIZON, PRESSURE, SETTLE, STRAY } from "./shaders";

const SOURCES = { flow: FLOW, divergence: DIVERGENCE, pressure: PRESSURE, settle: SETTLE, stray: STRAY, globe: GLOBE };
const UNIFORMS = ["uStray", "uSky", "uGlobe", "uGlow", "uTime", "uFocus"] as const;
const REACH = 0.075;
/** The fastest the hand drags the sky, in globes a second. */
const MAX_SPEED = 2.2;
const TAP_SLOP = 6;
const PUFF = { size: 0.075, speed: 1.5 };
/** A stroke made without a hand: by an arrow key, on opening, or in a grid. */
type Stroke = { from: Place; to: Place; bow: number; seconds: number; at: number };
const OPENING: Omit<Stroke, "at"> = { from: { x: 0.2, y: 0.42 }, to: { x: 0.74, y: 0.66 }, bow: 0.16, seconds: 1.1 };
const SHOWN: readonly Omit<Stroke, "at">[] = [
  OPENING,
  { from: { x: 0.82, y: 0.48 }, to: { x: 0.28, y: 0.7 }, bow: -0.14, seconds: 1.2 },
  { from: { x: 0.3, y: 0.78 }, to: { x: 0.62, y: 0.42 }, bow: 0.18, seconds: 1.2 },
];
/** In a grid, the seconds between one stroke and the next: long enough to see the sky settle. */
const SHOW_EVERY = 9;
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

type GlobeParts = { root: HTMLElement; surface: HTMLButtonElement; canvas: HTMLCanvasElement };

export function startGlobe({ root, surface, canvas }: GlobeParts) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let store: ReturnType<typeof createStore> | null = null;
  let liquid: ReturnType<typeof pourLiquid> | null = null;
  let program: WebGLProgram | null = null;
  let uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  let size: CanvasSize | null = null;
  let clock = 0;
  let hand: { last: [number, number]; at: [number, number] } | null = null;
  let press: { id: number; x: number; y: number; moved: boolean } | null = null;
  let stroke: Stroke | null = null;
  let puff: Puff | null = null;
  let opened = false;
  let showing = false;
  let untilShow = 1;
  let shown = 0;

  function draw() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !size || !store || !liquid || !program || !uniforms) return;
    const globe = globeIn(size.width, size.height);
    store.bind(program, null, [liquid.stray, liquid.ramp]);
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.uniform1i(uniforms.uSky, 1);
    gl.uniform3f(uniforms.uGlobe, globe.x * size.dpr, (size.height - globe.y) * size.dpr, globe.radius * size.dpr);
    gl.uniform1f(uniforms.uGlow, Math.min(size.width, size.height) / 2 / globe.radius - 1);
    gl.uniform1f(uniforms.uTime, clock);
    gl.uniform1f(uniforms.uFocus, surface.matches(":focus-visible") ? size.dpr : 0);
    store.cover();
  }

  function stirBetween(from: readonly [number, number], to: readonly [number, number], seconds: number): Stir | null {
    const x = (to[0] - from[0]) / seconds;
    const y = (to[1] - from[1]) / seconds;
    const speed = Math.hypot(x, y);
    if (speed < 0.01) return null;
    const held = Math.min(1, MAX_SPEED / speed);
    return { from, to, speed: [x * held, y * held], grip: 0.75 * Math.min(1, speed / 0.25), reach: REACH };
  }

  /** Where a stroke is, eased at both ends and bowed out from the straight line. */
  function along({ from, to, bow }: Stroke, share: number): [number, number] {
    const t = share * share * (3 - 2 * share);
    const out = Math.sin(Math.PI * t) * bow;
    return [from.x + (to.x - from.x) * t - (to.y - from.y) * out, from.y + (to.y - from.y) * t + (to.x - from.x) * out];
  }

  function nextStir(seconds: number): Stir | null {
    if (hand) {
      const stir = stirBetween(hand.last, hand.at, seconds);
      hand.last = hand.at;
      return stir;
    }
    if (!stroke) return null;
    const from = along(stroke, stroke.at);
    stroke.at = Math.min(1, stroke.at + seconds / stroke.seconds);
    const stir = stirBetween(from, along(stroke, stroke.at), seconds);
    if (stroke.at === 1) stroke = null;
    return stir;
  }

  const loop = visibleLoop(surface, (_, delta) => {
    if (!liquid || !opened) return;
    const seconds = Math.min(1 / 30, Math.max(1 / 240, delta / 1000));
    if (!reduced.matches) clock += seconds;
    if (showing && !reduced.matches) {
      untilShow -= seconds;
      if (untilShow <= 0) {
        stroke = { ...SHOWN[shown++ % SHOWN.length]!, at: 0 };
        untilShow = SHOW_EVERY;
      }
    }
    liquid.step(seconds, nextStir(seconds), puff);
    puff = null;
    draw();
    return !reduced.matches || !liquid.calm;
  });

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    depth: false,
    build: gl => {
      if (!canGlow(gl)) return false;
      const programs = {} as Record<keyof typeof SOURCES, WebGLProgram>;
      for (const [name, source] of Object.entries(SOURCES)) {
        const made = linkProgram(gl, FULLSCREEN_VERTEX, source);
        if (!made) return false;
        programs[name as keyof typeof SOURCES] = made;
      }
      store = createStore(gl, programs);
      liquid = pourLiquid(gl, store, programs);
      program = programs.globe;
      uniforms = uniformsOf(gl, program, UNIFORMS);
      return true;
    },
    resize: next => {
      size = next;
      draw();
      showLive(root, surface, true);
      loop.wake();
    },
    lost: () => {
      store = null;
      liquid = null;
      program = null;
      loop.sleep();
      showLive(root, surface, false);
    },
  });

  if (!glCanvas) {
    loop.stop();
    root.dataset.still = "";
    return { open() {}, stop() {} };
  }

  function pointIn(event: { clientX: number; clientY: number }): Place {
    const box = canvas.getBoundingClientRect();
    const scale = size ? size.width / Math.max(1, box.width) : 1;
    return { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * scale };
  }

  function lead(event: PointerEvent) {
    if (!size) return;
    const globe = globeIn(size.width, size.height);
    const point = pointIn(event);
    const over = onGlobe(globe, point);
    surface.toggleAttribute("data-over", over);
    if (!over && !press) {
      hand = null;
      return;
    }
    const at = placeOn(globe, point);
    if (hand) hand.at = at;
    else hand = { last: at, at };
    stroke = null;
    loop.wake();
  }

  function send(at: readonly [number, number]) {
    puff = { at: [at[0], Math.max((HORIZON + 1) / 2 + 0.03, at[1])], ...PUFF };
    loop.wake();
  }

  function letGo() {
    press = null;
    hand = null;
  }

  surface.addEventListener("pointerdown", event => {
    if (!size || press || !event.isPrimary || event.button !== 0) return;
    if (!onGlobe(globeIn(size.width, size.height), pointIn(event))) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    surface.setPointerCapture(event.pointerId);
    hand = null;
    lead(event);
  }, options);
  surface.addEventListener("pointermove", event => {
    if (!event.isPrimary) return;
    if (press) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP) press.moved = true;
    } else if (event.pointerType !== "mouse" || reduced.matches) {
      return;
    }
    lead(event);
  }, options);
  surface.addEventListener("pointerup", event => {
    if (event.pointerId !== press?.id) return;
    if (!press.moved && size) send(placeOn(globeIn(size.width, size.height), pointIn(event)));
    press = null;
    if (event.pointerType !== "mouse") hand = null;
  }, options);
  surface.addEventListener("pointercancel", letGo, options);
  surface.addEventListener("pointerleave", () => {
    if (!press) hand = null;
  }, options);
  // A finger that lands on the globe stirs it whichever way it goes; one beside it scrolls the page.
  surface.addEventListener("touchmove", event => {
    if (event.touches.length > 1) letGo();
    else if (press && event.cancelable) event.preventDefault();
  }, { ...options, passive: false });
  surface.addEventListener("click", event => {
    if (event.detail === 0) send([0.5, 0.45]);
  }, options);
  surface.addEventListener("keydown", event => {
    const arrow = ARROWS[event.key];
    if (!arrow || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    const [x, y] = arrow;
    stroke = { from: { x: 0.5 - x * 0.3, y: 0.62 - y * 0.2 }, to: { x: 0.5 + x * 0.3, y: 0.62 + y * 0.2 }, bow: 0.12, seconds: 0.7, at: 0 };
    loop.wake();
  }, options);
  for (const change of ["focus", "blur"]) surface.addEventListener(change, draw, options);
  reduced.addEventListener("change", () => loop.wake(), options);

  const unwatch = watchShowcase(surface, next => {
    showing = next;
    untilShow = SHOW_EVERY * 0.4;
    loop.wake();
  });

  return {
    open() {
      opened = true;
      if (!reduced.matches) stroke = { ...OPENING, at: 0 };
      loop.wake();
    },
    stop() {
      listeners.abort();
      unwatch();
      loop.stop();
      store?.dispose();
      glCanvas.dispose();
      delete root.dataset.live;
      delete root.dataset.still;
    },
  };
}
