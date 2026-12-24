import { createFlick } from "@/live/kit/flick";
import { linkProgram, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { watchShowcase } from "@/live/kit/showcase";
import { follow, type Spring } from "@/live/kit/spring";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { layOut, NODES, refit, STEP, step, type Cloth } from "./cloth";
import { FILAMENT_FRAGMENT, FILAMENT_VERTEX, FILAMENTS, UNIFORMS, VERTICES } from "./shader";

/** #fff4e4 */
const INK = [1, 0xf4 / 255, 0xe4 / 255] as const;
/** Half a filament's thickness, in pixels. */
const FINE = 0.4;
/** How many half turns the ribbon makes along its length at rest. */
const HALF_TURNS = 2.6;
const HAND_PULL = 16;
const HOME_PULL = 2.6;
/** A flung ribbon flies free this long before it starts to drift home. */
const COAST_SECONDS = 0.9;
const COAST_DRAG = 1.5;
const MAX_FLING = 2600;
/** A tap sends one full turn down the ribbon in this long. */
const TWIRL_SECONDS = 1.5;
const SLOP = 6;
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

type RibbonParts = { stage: HTMLElement; canvas: HTMLCanvasElement; surface: HTMLButtonElement };
type Mode = "home" | "hand" | "free";

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function startRibbon({ stage, canvas, surface }: RibbonParts) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const flick = createFlick();
  const headX: Spring = { at: 0, speed: 0 };
  const headY: Spring = { at: 0, speed: 0 };
  const goal = { x: 0, y: 0 };
  const twirls: number[] = [];
  const place = new Float32Array(NODES * 4);
  const form = new Float32Array(NODES * 3);
  let program: WebGLProgram | null = null;
  let uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  let size: CanvasSize | null = null;
  let cloth: Cloth | undefined;
  let width = 0;
  let height = 0;
  let upright = false;
  let half = 0;
  let mode: Mode = "home";
  let clock = 0;
  let owed = 0;
  let freeFor = 0;
  let opened = false;
  let showing = false;

  const home = () => (upright ? { x: width * 0.5, y: height * 0.14 } : { x: width * 0.88, y: height * 0.45 });

  /** The ribbon hangs down a tall stage and streams across a wide one, in air that rolls past it in slow waves. */
  function blow(x: number, y: number, along: number, out: { x: number; y: number }) {
    const calm = showing ? 0.25 : 1;
    const stream = 420 * calm;
    const reach = (upright ? y : -x) / half;
    const roll = Math.sin(reach * 0.42 - clock * 1.5) + 0.6 * Math.sin(reach * 0.23 - clock * 0.83 + 1.7);
    const sway = roll * half * 1.15 * (0.35 + 0.65 * along) * calm;
    out.x = upright ? sway : -stream;
    out.y = upright ? stream : sway;
  }

  function moveHead(seconds: number) {
    if (mode === "hand") {
      follow(headX, goal.x, HAND_PULL, seconds);
      follow(headY, goal.y, HAND_PULL, seconds);
      return;
    }
    if (mode === "free") {
      freeFor += seconds;
      const drag = Math.exp(-COAST_DRAG * seconds);
      headX.speed *= drag;
      headY.speed *= drag;
      headX.at += headX.speed * seconds;
      headY.at += headY.speed * seconds;
      // Past the edge it is turned back, not stopped, so it swings round instead of hitting a wall.
      headX.speed += (clamp(headX.at, half, width - half) - headX.at) * 60 * seconds;
      headY.speed += (clamp(headY.at, half, height - half) - headY.at) * 60 * seconds;
      if (freeFor > COAST_SECONDS) mode = "home";
      return;
    }
    if (showing) {
      follow(headX, width * (0.5 + 0.36 * Math.sin(clock * 1.15)), HOME_PULL * 2, seconds);
      follow(headY, height * (0.5 + 0.3 * Math.sin(clock * 2.3 + 0.5)), HOME_PULL * 2, seconds);
      return;
    }
    const at = home();
    follow(headX, at.x + half * 0.35 * Math.sin(clock * 0.61), HOME_PULL, seconds);
    follow(headY, at.y + half * 0.5 * Math.sin(clock * 0.83), HOME_PULL, seconds);
  }

  function advance(seconds: number) {
    if (!cloth) return;
    clock += seconds;
    moveHead(seconds);
    for (let index = twirls.length - 1; index >= 0; index--) {
      twirls[index]! += seconds / TWIRL_SECONDS;
      if (twirls[index]! >= 1) twirls.splice(index, 1);
    }
    step(cloth, headX.at, headY.at, blow);
  }

  function shape({ x, y, gap }: Cloth) {
    let bend = 0;
    let lastX = 0;
    let lastY = 0;
    for (let index = 0; index < NODES; index++) {
      const from = Math.max(0, index - 2);
      const to = Math.min(NODES - 1, index + 2);
      const tangentX = x[to]! - x[from]!;
      const tangentY = y[to]! - y[from]!;
      const size = Math.sqrt(tangentX * tangentX + tangentY * tangentY) || 1;
      const nextX = -tangentY / size;
      const nextY = tangentX / size;
      if (index) bend += (Math.abs(nextX * lastY - nextY * lastX) / gap - bend) * 0.4;
      lastX = nextX;
      lastY = nextY;
      place[index * 4] = x[index]!;
      place[index * 4 + 1] = y[index]!;
      place[index * 4 + 2] = nextX;
      place[index * 4 + 3] = nextY;

      const along = index / (NODES - 1);
      let turn = along * HALF_TURNS * Math.PI - clock * 0.42 + 0.7 * Math.sin(along * 5 - clock * 0.9);
      for (const twirl of twirls) turn += Math.PI * 2 * smooth(clamp((twirl * 1.35 - along) / 0.35, 0, 1));
      const facing = Math.cos(turn);
      const gathered = smooth(clamp(along / 0.22, 0, 1));
      const flat = half * (0.05 + 0.95 * gathered) * (0.82 + 0.35 * along);
      // Cloth gathers where it turns tightly, or its inner edge would fold back through itself.
      const wide = flat / Math.sqrt(1 + (flat * bend * 1.3) ** 2);
      const fade = 1 - smooth(clamp((along - 0.4) / 0.6, 0, 1)) * 0.9;
      const light = fade * (0.5 + 0.2 * facing + 0.36 * (1 - Math.abs(facing)));
      form[index * 3] = wide * facing;
      form[index * 3 + 1] = wide * 0.24 * Math.sin(turn);
      form[index * 3 + 2] = light;
    }
  }

  function draw() {
    const gl = glCanvas?.gl;
    if (!gl || !cloth || !program || !uniforms || !size) return;
    shape(cloth);
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniform4fv(uniforms.uPlace, place);
    gl.uniform3fv(uniforms.uForm, form);
    gl.uniform2f(uniforms.uSize, size.width, size.height);
    gl.uniform1f(uniforms.uHalf, FINE);
    gl.uniform1f(uniforms.uDpr, size.dpr);
    gl.uniform3f(uniforms.uColor, ...INK);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, VERTICES, FILAMENTS);
  }

  /** Where the ribbon comes to rest, for those who would rather not watch it move: always at the same moment of the air's waves. */
  function settle() {
    clock = 0;
    for (let count = 0; count < 6 / STEP; count++) advance(STEP);
    twirls.length = 0;
    draw();
  }

  const loop = visibleLoop(canvas, (_, delta) => {
    if (!opened || !glCanvas || reduced.matches) return;
    owed += Math.min(delta, 50) / 1000;
    while (owed >= STEP) {
      owed -= STEP;
      advance(STEP);
    }
    draw();
    return true;
  });

  function resize(next: CanvasSize) {
    const same = next.width === width && next.height === height;
    size = next;
    if (same) {
      draw();
      return;
    }
    const wider = next.width / (width || next.width);
    const taller = next.height / (height || next.height);
    headX.at *= wider;
    headY.at *= taller;
    goal.x *= wider;
    goal.y *= taller;
    width = next.width;
    height = next.height;
    upright = height > width * 1.15;
    half = clamp(Math.min(width, height) * 0.13, 20, 64);
    const length = Math.min(1100, (upright ? height : width) * 0.98);
    if (cloth) {
      refit(cloth, headX.at, headY.at, length);
    } else {
      headX.at = upright ? width * 0.3 : -half;
      headY.at = upright ? height + half : height * 0.72;
      cloth = layOut(headX.at, headY.at, upright ? 0 : -1, upright ? 1 : 0, length);
    }
    if (reduced.matches) settle();
    else draw();
  }

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    depth: false,
    build: gl => {
      program = linkProgram(gl, FILAMENT_VERTEX, FILAMENT_FRAGMENT);
      if (!program) return false;
      uniforms = uniformsOf(gl, program, UNIFORMS);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      return true;
    },
    resize,
    lost: () => {
      program = null;
    },
  });

  const unwatch = watchShowcase(stage, next => {
    showing = next;
  });

  function local(clientX: number, clientY: number) {
    const bounds = stage.getBoundingClientRect();
    const scale = bounds.width / Math.max(1, width);
    return { x: (clientX - bounds.left) / scale, y: (clientY - bounds.top) / scale };
  }

  function lead(clientX: number, clientY: number) {
    const at = local(clientX, clientY);
    const sample = { ...at, at: performance.now() };
    if (mode === "hand") flick.add(sample);
    else flick.reset(sample);
    goal.x = at.x;
    goal.y = at.y;
    mode = "hand";
  }

  function letGo() {
    if (mode !== "hand") return;
    const thrown = flick.velocity(performance.now(), MAX_FLING);
    if (thrown.x || thrown.y) {
      headX.speed = thrown.x;
      headY.speed = thrown.y;
    }
    mode = "free";
    freeFor = 0;
  }

  function twirl() {
    if (reduced.matches) return;
    if (twirls.length > 2) twirls.shift();
    twirls.push(0);
  }

  let press: { id: number; x: number; y: number; moved: boolean; choosing: boolean } | undefined;

  surface.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, choosing: event.pointerType === "touch" };
    surface.setPointerCapture(event.pointerId);
    lead(event.clientX, event.clientY);
  }, options);
  surface.addEventListener("pointermove", event => {
    if (!event.isPrimary) return;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > SLOP) press.moved = true;
    lead(event.clientX, event.clientY);
  }, options);
  surface.addEventListener("pointerup", event => {
    if (event.pointerId !== press?.id) return;
    if (!press.moved) twirl();
    press = undefined;
    const bounds = surface.getBoundingClientRect();
    const inside = event.clientX >= bounds.left && event.clientX <= bounds.right && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
    if (event.pointerType === "touch" || !inside) letGo();
  }, options);
  surface.addEventListener("pointercancel", () => {
    press = undefined;
    letGo();
  }, options);
  surface.addEventListener("pointerleave", () => {
    if (!press) letGo();
  }, options);
  // A finger that sets off along the ribbon's card leads it; one that sets off up or down it scrolls the page.
  surface.addEventListener("touchmove", event => {
    const finger = event.touches[0];
    if (!press || !finger || event.touches.length > 1) return;
    if (press.choosing) {
      const alongX = Math.abs(finger.clientX - press.x);
      const alongY = Math.abs(finger.clientY - press.y);
      if (Math.max(alongX, alongY) < SLOP || alongY > alongX) return;
      press.choosing = false;
    }
    event.preventDefault();
  }, { ...options, passive: false });
  surface.addEventListener("click", event => {
    if (event.detail === 0) twirl();
  }, options);
  surface.addEventListener("keydown", event => {
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    if (mode !== "hand") {
      goal.x = headX.at;
      goal.y = headY.at;
    }
    goal.x = clamp(goal.x + arrow[0] * width * 0.12, half, width - half);
    goal.y = clamp(goal.y + arrow[1] * height * 0.16, half, height - half);
    mode = "hand";
    if (reduced.matches) settle();
  }, options);
  surface.addEventListener("blur", () => {
    if (!press) letGo();
  }, options);
  reduced.addEventListener("change", () => {
    if (reduced.matches) settle();
    else loop.wake();
  }, options);

  return {
    open() {
      opened = true;
      loop.wake();
    },
    stop() {
      listeners.abort();
      unwatch();
      loop.stop();
      glCanvas?.gl.deleteProgram(program);
      glCanvas?.dispose();
    },
  };
}
