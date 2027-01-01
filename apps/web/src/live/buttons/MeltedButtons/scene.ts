import { FULLSCREEN_VERTEX, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { linkPrograms } from "@/live/kit/glStore";
import { glide, watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { LETTERS_HEIGHT, LETTERS_WIDTH, letterField } from "./letters";
import { BUTTON, MATERIALS, OVERHANG } from "./materials";
import { atRest, moveTowards, pressAt, restingPad, type Pad } from "./pad";
import { MELTED_FRAGMENT } from "./shader";

const UNIFORMS = ["uScale", "uLamp", "uPress", "uMaterial", "uLetters"] as const;
/** In a grid, the lamp sweeps across one button after another and presses it on the way. */
const SWEEP = { from: { x: -62, y: -34 }, to: { x: 62, y: -10 }, ms: 1300, restMs: 700 } as const;

/** How long the names may wait for their font before plain buttons stand in. */
const FONT_PATIENCE_MS = 800;

type Face = { button: HTMLButtonElement; context: CanvasRenderingContext2D; pad: Pad };

/** Fewer than there are buttons when the browser will not give every one a canvas to draw on. */
function facesOf(root: HTMLElement): Face[] {
  return Array.from(root.querySelectorAll("button"), button => {
    const context = button.querySelector("canvas")?.getContext("2d");
    return context ? { button, context, pad: restingPad() } : null;
  }).filter(face => face !== null);
}

function activates({ key }: KeyboardEvent): boolean {
  return key === " " || key === "Enter";
}

/** Lights every button in `root` from one off-screen WebGL canvas, redrawing only the one that moves. */
export function startMeltedButtons(root: HTMLElement): () => void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const faces = facesOf(root);
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const shared = document.createElement("canvas");
  if (faces.length < MATERIALS.length || !pen) {
    root.toggleAttribute("data-still", true);
    return () => {};
  }
  const listeners = new AbortController();
  const { signal } = listeners;
  let program: WebGLProgram | null = null;
  let vertexArray: WebGLVertexArrayObject | null = null;
  let letters: WebGLTexture | null = null;
  let uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  let size: CanvasSize | null = null;
  let showing = false;
  let sweep = { face: 0, startedAt: 0 };
  let build: ReturnType<typeof building> | null = null;
  let fontsReady = false;
  /** Not until the last name is lettered, so no button shows before its word. */
  let built = false;

  function draw({ context, pad }: Face, material: number) {
    if (!glCanvas || !built || !uniforms || !size) return;
    const { gl } = glCanvas;
    gl.uniform2f(uniforms.uLamp, pad.lamp.x, pad.lamp.y);
    gl.uniform1f(uniforms.uPress, pad.press);
    gl.uniform1i(uniforms.uMaterial, material);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    context.globalCompositeOperation = "copy";
    context.drawImage(shared, 0, 0);
  }

  function drawAll() {
    if (!glCanvas || !built || !uniforms || !size) return;
    const { gl } = glCanvas;
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.uniform1f(uniforms.uScale, size.pixelWidth / (BUTTON.width + OVERHANG * 2));
    for (const { context } of faces) {
      context.canvas.width = size.pixelWidth;
      context.canvas.height = size.pixelHeight;
    }
    faces.forEach(draw);
    root.toggleAttribute("data-still", false);
    root.toggleAttribute("data-live", true);
  }

  function* building(gl: WebGL2RenderingContext, pen: CanvasRenderingContext2D) {
    const linked = yield* linkPrograms(gl, { melted: [FULLSCREEN_VERTEX, MELTED_FRAGMENT] });
    if (!linked) return false;
    program = linked.melted;
    uniforms = uniformsOf(gl, program, UNIFORMS);
    vertexArray = gl.createVertexArray();
    letters = gl.createTexture();
    gl.useProgram(program);
    gl.bindVertexArray(vertexArray);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, letters);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R16F, LETTERS_WIDTH, LETTERS_HEIGHT, MATERIALS.length);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(uniforms.uLetters, 0);
    for (const [layer, material] of MATERIALS.entries()) {
      yield;
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, LETTERS_WIDTH, LETTERS_HEIGHT, 1, gl.RED, gl.FLOAT, letterField(pen, material));
    }
    return true;
  }

  /** Takes the build one step further, and says whether there is more to do. */
  function continueBuild(): boolean {
    if (!build || !fontsReady) return false;
    const step = build.next();
    if (!step.done) return true;
    build = null;
    built = step.value;
    if (built) drawAll();
    else root.toggleAttribute("data-still", true);
    return false;
  }

  function dropBuild() {
    build?.return(false);
    build = null;
    built = false;
    root.toggleAttribute("data-live", false);
  }

  /** Moves the showing lamp, and says how long until it next needs to. */
  function show(now: number): number {
    const { pad } = faces[sweep.face]!;
    const through = (now - sweep.startedAt) / SWEEP.ms;
    if (through < 1) {
      pad.aim = through < 0 ? null : glide(SWEEP.from, SWEEP.to, through);
      pad.held = through > 0.36 && through < 0.56;
      return Math.max(0, -through * SWEEP.ms);
    }
    pad.aim = null;
    pad.held = false;
    sweep = { face: (sweep.face + 1) % faces.length, startedAt: now + SWEEP.restMs };
    return SWEEP.restMs;
  }

  const loop = visibleLoop(root, (now, elapsed) => {
    if (continueBuild()) return true;
    const wait = showing && !reduced.matches ? show(now) : null;
    let moving = false;
    faces.forEach((face, material) => {
      if (atRest(face.pad)) return;
      moveTowards(face.pad, reduced.matches ? Infinity : elapsed / 1000);
      draw(face, material);
      moving ||= !atRest(face.pad);
    });
    return moving || (wait ?? false);
  });

  const glCanvas = startGlCanvas(shared, {
    depth: false,
    maxDpr: 3,
    sizeFrom: faces[0]?.context.canvas,
    build: gl => {
      build = building(gl, pen);
      return true;
    },
    resize: next => {
      size = next;
      drawAll();
      loop.wake();
    },
    lost: () => {
      dropBuild();
      root.toggleAttribute("data-still", true);
    },
  });

  if (!glCanvas) {
    loop.stop();
    root.toggleAttribute("data-still", true);
    return () => {};
  }

  for (const { button, pad } of faces) {
    const aim = (event: PointerEvent) => {
      const bounds = button.getBoundingClientRect();
      const scale = BUTTON.width / bounds.width;
      pad.aim = {
        x: (event.clientX - bounds.left - bounds.width / 2) * scale,
        y: (event.clientY - bounds.top - bounds.height / 2) * scale,
      };
      loop.wake();
    };
    const press = () => {
      pressAt(pad);
      loop.wake();
    };
    const release = () => {
      pad.held = false;
      loop.wake();
    };
    button.addEventListener("pointermove", aim, { signal });
    button.addEventListener(
      "pointerdown",
      event => {
        if (event.button !== 0) return;
        aim(event);
        press();
      },
      { signal },
    );
    button.addEventListener("pointerup", release, { signal });
    button.addEventListener("pointercancel", release, { signal });
    button.addEventListener(
      "pointerleave",
      () => {
        pad.aim = null;
        release();
      },
      { signal },
    );
    button.addEventListener("keydown", event => activates(event) && !event.repeat && press(), { signal });
    button.addEventListener("keyup", event => activates(event) && release(), { signal });
    button.addEventListener("blur", release, { signal });
  }

  function startOver() {
    for (const { pad } of faces) {
      pad.aim = null;
      pad.held = false;
    }
    sweep = { face: sweep.face, startedAt: performance.now() + SWEEP.restMs };
    loop.wake();
  }

  const stopShowing = watchShowcase(root, next => {
    showing = next;
    startOver();
  });
  reduced.addEventListener("change", startOver, { signal });
  const impatience = setTimeout(() => root.toggleAttribute("data-still", true), FONT_PATIENCE_MS);
  // A font that will not load leaves its name in the next family listed.
  void Promise.allSettled(MATERIALS.map(({ font, name }) => document.fonts.load(font, name))).then(() => {
    clearTimeout(impatience);
    fontsReady = true;
    loop.wake();
  });

  return () => {
    listeners.abort();
    clearTimeout(impatience);
    dropBuild();
    loop.stop();
    stopShowing();
    const { gl } = glCanvas;
    gl.deleteProgram(program);
    gl.deleteVertexArray(vertexArray);
    gl.deleteTexture(letters);
    glCanvas.dispose();
  };
}
