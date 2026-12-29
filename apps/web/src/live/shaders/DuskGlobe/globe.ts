import { FULLSCREEN_VERTEX, showLive, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { canGlow, createStore, linkPrograms, type GlStore, type Target } from "@/live/kit/glStore";
import { createPace } from "@/live/kit/pace";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { BALL } from "./glass";
import { LIQUID_SOURCES, pourLiquid, type Drop, type Puff, type Stir } from "./liquid";
import { createOrbit, type Point, type Stroke } from "./orbit";
import { ballIn, type Aim } from "./view";

const SOURCES = { ...LIQUID_SOURCES, ball: [FULLSCREEN_VERTEX, BALL] } as const;
const UNIFORMS = ["uStray", "uSky", "uSwell", "uRings", "uBall", "uSize", "uView", "uFocus"] as const;
const REACH = 0.075;
/** The fastest the hand drags the sky, in maps a second. */
const MAX_SPEED = 1.5;
/** How soon the sky under a hand takes on its speed, a second. */
const GRIP = 85;
const TAP_SLOP = 6;
const PUFF = { size: 0.075, speed: 1.5 };
const DROP = { size: 0.035, depth: 0.09 };
const WAKE = { size: 0.03, depth: 0.014 };
/** Strokes made on opening and in a grid. A round of them ends at the height it began. */
const OPENING: Stroke = { from: [-0.7, 0.25], to: [0.55, 0.5], bow: 0.2, seconds: 1.3 };
const SHOWN: readonly Stroke[] = [
  OPENING,
  { from: [0.75, 0.5], to: [-0.6, 0.2], bow: -0.2, seconds: 1.3 },
  { from: [-0.4, 0.4], to: [0.65, 0.45], bow: 0.25, seconds: 1.3 },
];
/** In a grid, the seconds between one stroke and the next: long enough to see the sky settle. */
const SHOW_EVERY = 9;
const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
/** Points up the middle of the ball. However it is tipped, there is sky under one of them. */
const RISING: readonly Point[] = [[0, 0.35], [0, 0.55], [0, 0.75], [0, 0.95]];
/** With nothing to see but the sway and the swell, the milliseconds between one picture and the next. */
const IDLE_MS = 30;

type GlobeParts = { root: HTMLElement; surface: HTMLButtonElement; canvas: HTMLCanvasElement };
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
type Scene = { store: GlStore; liquid: ReturnType<typeof pourLiquid>; ball: WebGLProgram; uniforms: Uniforms };

const onBall = ([x, y]: Point) => Math.hypot(x, y) <= 1;

function stirBetween({ at: from }: Aim, { at: to, scale }: Aim, seconds: number): Stir | null {
  const x = (to[0] - from[0]) / seconds;
  const y = (to[1] - from[1]) / seconds;
  const speed = Math.hypot(x, y);
  if (speed < 0.01) return null;
  const held = Math.min(1, MAX_SPEED / speed);
  return { from, to, speed: [x * held, y * held], grip: Math.min(1, speed / 0.25) * (1 - Math.exp(-GRIP * seconds)), reach: REACH * scale };
}

function* build(gl: WebGL2RenderingContext): Generator<undefined, Scene | null, undefined> {
  const programs = yield* linkPrograms(gl, SOURCES);
  if (!programs) return null;
  const store = createStore(gl, programs);
  const liquid = pourLiquid(gl, store, programs);
  const uniforms = uniformsOf(gl, programs.ball, UNIFORMS);
  gl.useProgram(programs.ball);
  (["uStray", "uSky", "uSwell", "uRings"] as const).forEach((name, unit) => gl.uniform1i(uniforms[name], unit));
  return { store, liquid, ball: programs.ball, uniforms };
}

export function startGlobe({ root, surface, canvas }: GlobeParts) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const pace = createPace();
  const orbit = createOrbit(reduced.matches ? null : OPENING);
  let building: ReturnType<typeof build> | null = null;
  let scene: Scene | null = null;
  /** What the ball is drawn on, then stretched, while frames come late. */
  let smaller: Target | null = null;
  let size: CanvasSize | null = null;
  let clock = 0;
  /** Milliseconds not yet drawn. */
  let owed = 0;
  let hand: { at: Point; moved: boolean } | null = null;
  /** What was under the hand, or a stroke, a frame ago. */
  let last: Aim | null = null;
  let press: { id: number; x: number; y: number; at: Point; moved: boolean } | null = null;
  let puff: Puff | null = null;
  let drop: Drop | null = null;
  let opened = false;
  let showing = false;
  let untilShow = 1;
  let shown = 0;

  /** Something to draw the ball on at the pace's detail, or null for the canvas itself. */
  function drawnOn(gl: WebGL2RenderingContext, { store }: Scene, { pixelWidth, pixelHeight }: CanvasSize): Target | null {
    const width = Math.round(pixelWidth * pace.detail);
    const height = Math.round(pixelHeight * pace.detail);
    if (smaller && (pace.detail === 1 || smaller.width !== width || smaller.height !== height)) {
      store.release(smaller);
      smaller = null;
    }
    if (pace.detail === 1) return null;
    smaller ??= store.target(width, height, gl.RGBA8);
    return smaller;
  }

  function draw() {
    if (!scene || !size || !glCanvas?.ready) return;
    const { gl } = glCanvas;
    const { store, liquid, ball, uniforms } = scene;
    const into = drawnOn(gl, scene, size);
    const { width, height } = into ?? { width: size.pixelWidth, height: size.pixelHeight };
    const { view } = orbit;
    const { right, up, forward } = view;
    const { x, y, radius } = ballIn(width, height, view);
    store.bind(ball, into, [liquid.stray, liquid.ramp, liquid.swell, liquid.rings]);
    gl.viewport(0, 0, width, height);
    gl.uniform3f(uniforms.uBall, x, height - y, radius);
    gl.uniform2f(uniforms.uSize, width, height);
    gl.uniformMatrix3fv(uniforms.uView, false, [...right, ...up, ...forward]);
    gl.uniform1f(uniforms.uFocus, surface.matches(":focus-visible") ? (size.dpr * width) / size.pixelWidth : 0);
    store.cover();
    if (!into) return;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, into.frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, size.pixelWidth, size.pixelHeight, gl.COLOR_BUFFER_BIT, gl.LINEAR);
  }

  /** What a hand or a stroke does to the liquid under it since the last frame. */
  function nextStir(stroked: Point | null, seconds: number): Stir | null {
    const at = hand?.at ?? stroked;
    const before = last;
    const now = (last = at && orbit.under(at));
    // The ball sways under a hand that rests on it, which is no reason to stir.
    const moved = !hand || hand.moved;
    if (hand) hand.moved = false;
    if (!now || !moved || before?.on !== now.on) return null;
    if (now.on === "sky") return stirBetween(before, now, seconds);
    const far = Math.hypot(now.at[0] - before.at[0], now.at[1] - before.at[1]);
    if (far > 0.002) drop ??= { at: now.at, size: WAKE.size, depth: WAKE.depth * Math.min(1, far / 0.02) };
    return null;
  }

  /** Links the shaders a little each frame, and shows the ball once all are done. */
  function prepare(): boolean {
    const next = building?.next();
    if (!next?.done) return building !== null;
    building = null;
    scene = next.value;
    scene?.liquid.roll(clock);
    draw();
    showLive(root, surface, scene !== null);
    return scene !== null;
  }

  const loop = visibleLoop(surface, (_, delta) => {
    // Not before the ball's size is known, or its first picture would be left to a resize that may come off screen.
    if (building) return size !== null && prepare();
    if (!scene || !opened) return;
    if (delta > 0) pace.frame(delta);
    owed += delta;
    const idle = scene.liquid.calm && !hand?.moved && !puff && !drop && orbit.idle;
    if (!pace.due() || (idle && owed < IDLE_MS)) return true;
    const seconds = Math.min(1 / 20, Math.max(1 / 240, owed / 1000));
    owed = 0;
    if (!reduced.matches) {
      clock += seconds;
      if (showing) untilShow -= seconds;
      if (showing && untilShow <= 0) {
        orbit.sweep(SHOWN[shown++ % SHOWN.length]!);
        untilShow = SHOW_EVERY;
      }
      scene.liquid.roll(clock);
    }
    const stir = nextStir(orbit.advance(seconds, reduced.matches), seconds);
    scene.liquid.step(seconds, stir, puff, drop);
    puff = null;
    drop = null;
    draw();
    return !reduced.matches || orbit.stroking || !scene.liquid.calm;
  });

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    depth: false,
    build: gl => {
      building = canGlow(gl) ? build(gl) : null;
      return building !== null;
    },
    resize: next => {
      size = next;
      draw();
      if (scene) showLive(root, surface, true);
      loop.wake();
    },
    lost: () => {
      scene = null;
      building?.return(null);
      building = null;
      smaller = null;
      letGo();
      loop.sleep();
      showLive(root, surface, false);
    },
  });

  if (!glCanvas) {
    loop.stop();
    root.dataset.still = "";
    return { open() {}, stop() {} };
  }

  /** Where the pointer is on the ball, as a stroke counts it. Its cursor shows whether it is over the ball. */
  function pointed(event: PointerEvent): Point | null {
    if (!size) return null;
    const box = canvas.getBoundingClientRect();
    const scale = size.width / Math.max(1, box.width);
    const ball = ballIn(size.width, size.height, orbit.view);
    const at: Point = [((event.clientX - box.left) * scale - ball.x) / ball.radius, (ball.y - (event.clientY - box.top) * scale) / ball.radius];
    surface.toggleAttribute("data-over", onBall(at));
    return at;
  }

  function lead(event: PointerEvent) {
    const at = pointed(event);
    if (at && press) {
      orbit.turn(press.at, at);
      press.at = at;
    }
    if (!hand) last = null;
    hand = at && (onBall(at) || press) ? { at, moved: true } : null;
    if (hand) orbit.cut();
    loop.wake();
  }

  function touch({ on, at, scale }: Aim) {
    if (on === "sky") puff = { at, size: PUFF.size * scale, speed: PUFF.speed };
    else drop = { at, ...DROP };
    loop.wake();
  }

  function letGo() {
    if (press) orbit.release(!press.moved);
    press = null;
    hand = null;
    loop.wake();
  }

  surface.addEventListener("pointerdown", event => {
    const at = pointed(event);
    if (press || !event.isPrimary || event.button !== 0 || !at || !onBall(at)) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, at, moved: false };
    orbit.hold();
    surface.setPointerCapture(event.pointerId);
    hand = null;
    lead(event);
  }, options);
  surface.addEventListener("pointermove", event => {
    if (!event.isPrimary) return;
    if (press) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP) press.moved = true;
    } else if (event.pointerType !== "mouse") {
      return;
    } else if (reduced.matches) {
      pointed(event);
      return;
    }
    lead(event);
  }, options);
  surface.addEventListener("pointerup", event => {
    if (event.pointerId !== press?.id) return;
    if (!press.moved) touch(orbit.under(press.at));
    letGo();
  }, options);
  for (const ended of ["pointercancel", "lostpointercapture"]) surface.addEventListener(ended, letGo, options);
  surface.addEventListener("pointerleave", () => {
    if (!press) letGo();
  }, options);
  // A finger that lands on the ball turns it whichever way it goes; one beside it scrolls the page.
  surface.addEventListener("touchmove", event => {
    if (event.touches.length > 1) letGo();
    else if (press && event.cancelable) event.preventDefault();
  }, { ...options, passive: false });
  surface.addEventListener("click", event => {
    const sky = event.detail === 0 && RISING.map(orbit.under).find(({ on }) => on === "sky");
    if (sky) touch(sky);
  }, options);
  surface.addEventListener("keydown", event => {
    const arrow = ARROWS[event.key];
    if (!arrow || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && (orbit.stroking || reduced.matches)) return;
    const [x, y] = arrow;
    hand = last = null;
    orbit.sweep({ from: [-x * 0.4, 0.45 - y * 0.2], to: [x * 0.4, 0.45 + y * 0.2], bow: 0.12, seconds: reduced.matches ? 0 : 0.7 });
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
      if (!reduced.matches) orbit.sweep(OPENING);
      loop.wake();
    },
    stop() {
      listeners.abort();
      unwatch();
      loop.stop();
      building?.return(null);
      scene?.store.dispose();
      glCanvas.dispose();
      delete root.dataset.live;
      delete root.dataset.still;
    },
  };
}
