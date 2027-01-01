import { linkPrograms, startGlCanvas, type CanvasSize } from "@/live/kit/glCanvas";
import { canGlow, createStore, type GlStore, type Target } from "@/live/kit/glStore";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { CAUSTIC_SOURCES, castCaustic } from "./caustic";
import { LIQUID_SOURCES, pourLiquid, type Drop, type Liquid, type Puff, type Stir } from "./liquid";
import type { Look, LookHost } from "./look";
import { framePicture, PICTURE_SOURCES } from "./picture";
import { under, type Aim } from "./view";

const SOURCES = { ...LIQUID_SOURCES, ...CAUSTIC_SOURCES, ...PICTURE_SOURCES } as const;
const REACH = 0.075;
/** The fastest the hand drags the sky, in maps a second. */
const MAX_SPEED = 1.5;
/** How soon the sky under a hand takes on its speed, a second. */
const GRIP = 85;
const PUFF = { size: 0.075, speed: 1.5 };
const DROP = { size: 0.035, depth: 0.09 };
const WAKE = { size: 0.03, depth: 0.014 };

type Scene = { store: GlStore; liquid: Liquid; paint: ReturnType<typeof framePicture> };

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
  let built: Scene | null = null;
  try {
    const caustic = yield* castCaustic(gl, store, programs.caustic);
    built = { store, liquid: pourLiquid(gl, store, programs), paint: framePicture(gl, store, programs, caustic) };
    return built;
  } finally {
    if (!built) store.dispose();
  }
}

/** The sky as liquid marbled over the inside of the glass, in WebGL2. Returns its stop. */
export function startLiquid(canvas: HTMLCanvasElement, { ready, redraw, failed }: LookHost): () => void {
  let building: ReturnType<typeof build> | null = null;
  let scene: Scene | null = null;
  /** What the ball is drawn on, then stretched, while frames come late. */
  let smaller: Target | null = null;
  let size: CanvasSize | null = null;
  /** What was under the hand a moment ago. */
  let last: Aim | null = null;

  /** Something to draw the ball on at this detail, or null for the canvas itself. */
  function drawnOn(gl: WebGL2RenderingContext, { store }: Scene, { pixelWidth, pixelHeight }: CanvasSize, detail: number): Target | null {
    const width = Math.round(pixelWidth * detail);
    const height = Math.round(pixelHeight * detail);
    if (smaller && (detail === 1 || smaller.width !== width || smaller.height !== height)) {
      store.release(smaller);
      smaller = null;
    }
    if (detail === 1) return null;
    smaller ??= store.target(width, height, gl.RGBA8);
    return smaller;
  }

  const look: Look = {
    get calm() {
      return scene === null || scene.liquid.calm;
    },

    draw({ view, time, seconds, detail, focused, hand, moved, anew, tapped }) {
      if (!scene || !size || !glCanvas?.ready) return;
      const { gl } = glCanvas;
      if (seconds > 0) {
        let stir: Stir | null = null;
        let puff: Puff | null = null;
        let drop: Drop | null = null;
        if (tapped) {
          const { on, at, scale } = under(view, tapped);
          if (on === "sky") puff = { at, size: PUFF.size * scale, speed: PUFF.speed };
          else drop = { at, ...DROP };
        }
        const before = anew ? null : last;
        const now = (last = hand && under(view, hand));
        if (now && moved && before?.on === now.on) {
          const far = Math.hypot(now.at[0] - before.at[0], now.at[1] - before.at[1]);
          if (now.on === "sky") stir = stirBetween(before, now, seconds);
          else if (far > 0.002) drop ??= { at: now.at, size: WAKE.size, depth: WAKE.depth * Math.min(1, far / 0.02) };
        }
        scene.liquid.roll(time);
        scene.liquid.step(seconds, stir, puff, drop);
      }
      const into = drawnOn(gl, scene, size, detail);
      const { width, height } = into ?? { width: size.pixelWidth, height: size.pixelHeight };
      scene.paint(into, width, height, view, focused ? (size.dpr * width) / size.pixelWidth : 0, scene.liquid);
      if (!into) return;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, into.frame);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, size.pixelWidth, size.pixelHeight, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    },
  };

  /** Links the shaders a little each frame, and gives the look once all are done. */
  const loop = visibleLoop(canvas, () => {
    // Not before the ball's size is known, or its first picture would be left to a resize that may come off screen.
    if (!building || !size) return;
    const next = building.next();
    if (!next.done) return true;
    building = null;
    scene = next.value;
    scene?.liquid.roll(0);
    if (scene) ready(look);
    else if (!glCanvas?.gl.isContextLost()) failed();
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
      redraw();
      loop.wake();
    },
    lost: () => {
      scene = null;
      building?.return(null);
      building = null;
      smaller = null;
      loop.sleep();
      ready(null);
    },
  });

  if (!glCanvas) {
    loop.stop();
    failed();
    return () => {};
  }
  return () => {
    ready(null);
    loop.stop();
    building?.return(null);
    scene?.store.dispose();
    glCanvas.dispose();
    // A page may hold only so many contexts, and one whose canvas is gone counts until it is collected.
    queueMicrotask(() => {
      if (!canvas.isConnected) glCanvas.gl.getExtension("WEBGL_lose_context")?.loseContext();
    });
  };
}
