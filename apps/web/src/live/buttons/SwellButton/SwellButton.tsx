import { useEffect, useRef } from "react";
import { FULLSCREEN_VERTEX, linkProgram, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { DISPLAY_FONT } from "@/live/kit/Stage/tone";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { advance, blur, drainNow, poseOf, restingMorph, swellNow, type Morph } from "./field";
import { SWELL_FRAGMENT } from "./shader";
import styles from "./SwellButton.module.css";

const WORDS = ["Restore", "the roar"] as const;
const COLOR = [0x24 / 255, 0x48 / 255, 0xd8 / 255] as const;
/** Ink still running at the edge of the flood, a shade deeper than the settled blue. */
const WET = [0x15 / 255, 0x2c / 255, 0x9c / 255] as const;
/** How far behind the press point the far side of the button floods, as a share of the whole swell. */
const SPREAD = 0.75;
/** The size of the ragged front's wobble, as a share of the font size. */
const GRAIN = 0.42;
/** Blurred levels are drawn at most this many cells on the long side; blur hides the coarser grid. */
const LEVEL_CELLS = 520;
/** Each level's blur, as a share of the font size. */
const SPREADS = [0.03, 0.07, 0.13, 0.22, 0.34] as const;
/** Where to cut through the sharp word and each level, low enough that the letters only ever grow. */
const CUTS = Float32Array.of(0.5, 0.36, 0.22, 0.15, 0.115, 0.09);
const POOLED_AT = 0.72;
/** In a grid the button presses itself after each word has rested this long, from these points in turn. */
const SHOW_REST_MS = 2600;
const SHOW_ORIGINS = [
  [0.22, 0.62],
  [0.8, 0.4],
] as const;
/** The corner as a share of the button's height: 12px on the 48px buttons elsewhere in the deck. */
const CORNER_SHARE = 0.25;
const UNIFORMS = [
  "uSharp",
  "uLevels",
  "uLevelCount",
  "uCuts",
  "uPooledAt",
  "uSize",
  "uCorner",
  "uDpr",
  "uProgress",
  "uOrigin",
  "uReach",
  "uSpread",
  "uTime",
  "uGrain",
  "uFillSoftness",
  "uColor",
  "uWetColor",
] as const;

function fontOf(size: number) {
  return `400 ${size}px ${DISPLAY_FONT}`;
}

/** Draws a word centred on its own ink, so each label sits in the middle of the button. */
function drawWord(context: CanvasRenderingContext2D, word: string, fontSize: number) {
  const { width, height } = context.canvas;
  context.clearRect(0, 0, width, height);
  context.font = fontOf(fontSize);
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  context.fillStyle = "#ffffff";
  const ink = context.measureText(word);
  context.fillText(word, width / 2, height / 2 + (ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2);
}

function startSwell(root: HTMLElement, canvas: HTMLCanvasElement, button: HTMLButtonElement, labels: HTMLElement[]) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const sharpCanvas = document.createElement("canvas");
  const sharpContext = sharpCanvas.getContext("2d");
  const levelCanvas = document.createElement("canvas");
  const levelContext = levelCanvas.getContext("2d", { willReadFrequently: true });
  let program: WebGLProgram | null = null;
  let vertexArray: WebGLVertexArrayObject | null = null;
  let sharp: WebGLTexture[] = [];
  let levels: WebGLTexture[] = [];
  let uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  let size: CanvasSize | null = null;
  let fontSize = 1;
  let drawn = false;
  let morph: Morph = restingMorph(0, performance.now());
  /** Where the last press landed, in the button's own pixels; the flood runs out from here. */
  let origin: [number, number] = [0, 0];
  let showing = false;
  let nextPressAt = 0;
  let shown = 0;

  function reachFrom([x, y]: [number, number]) {
    if (!size) return 1;
    return Math.max(1, Math.hypot(Math.max(x, size.width - x), Math.max(y, size.height - y)));
  }

  function rasterize() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !size || !sharpContext || !levelContext || sharp.length === 0) return;
    fontSize = parseFloat(getComputedStyle(button).fontSize) || 32;
    sharpCanvas.width = size.pixelWidth;
    sharpCanvas.height = size.pixelHeight;
    const scale = Math.min(1, LEVEL_CELLS / Math.max(size.width, size.height));
    const cellsX = Math.max(1, Math.round(size.width * scale));
    const cellsY = Math.max(1, Math.round(size.height * scale));
    levelCanvas.width = cellsX;
    levelCanvas.height = cellsY;
    WORDS.forEach((word, index) => {
      drawWord(sharpContext, word, fontSize * size!.dpr);
      gl.bindTexture(gl.TEXTURE_2D, sharp[index]!);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, sharpCanvas);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      drawWord(levelContext, word, fontSize * scale);
      const pixels = levelContext.getImageData(0, 0, cellsX, cellsY).data;
      const coverage = new Float32Array(cellsX * cellsY);
      for (let i = 0; i < coverage.length; i++) coverage[i] = pixels[i * 4 + 3]! / 255;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, levels[index]!);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R16F, cellsX, cellsY, SPREADS.length, 0, gl.RED, gl.FLOAT, null);
      SPREADS.forEach((spread, layer) => {
        const field = blur(coverage, cellsX, cellsY, spread * fontSize * scale);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, cellsX, cellsY, 1, gl.RED, gl.FLOAT, field);
      });
    });
    drawn = true;
    root.toggleAttribute("data-live", true);
  }

  function draw(now: number) {
    const gl = glCanvas?.gl;
    if (!gl || !program || !uniforms || !size || !drawn) return;
    const pose = poseOf(morph, now);
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sharp[pose.word]!);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, levels[pose.word]!);
    gl.uniform1i(uniforms.uSharp, 0);
    gl.uniform1i(uniforms.uLevels, 1);
    gl.uniform1f(uniforms.uLevelCount, SPREADS.length);
    gl.uniform2f(uniforms.uSize, size.width, size.height);
    gl.uniform1f(uniforms.uCorner, size.height * CORNER_SHARE);
    gl.uniform1f(uniforms.uDpr, size.dpr);
    gl.uniform1fv(uniforms.uCuts, CUTS);
    gl.uniform1f(uniforms.uPooledAt, POOLED_AT);
    gl.uniform1f(uniforms.uProgress, pose.fill);
    gl.uniform2f(uniforms.uOrigin, ...origin);
    gl.uniform1f(uniforms.uReach, reachFrom(origin));
    gl.uniform1f(uniforms.uSpread, SPREAD);
    gl.uniform1f(uniforms.uTime, now / 1000);
    gl.uniform1f(uniforms.uGrain, fontSize * GRAIN);
    gl.uniform1f(uniforms.uFillSoftness, SPREADS.at(-1)! * fontSize * 2.5);
    gl.uniform3f(uniforms.uColor, ...COLOR);
    gl.uniform3f(uniforms.uWetColor, ...WET);
    gl.bindVertexArray(vertexArray);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function tick(now: number) {
    if (reduced.matches) {
      draw(now);
      return false;
    }
    const step = advance(morph, now, WORDS.length);
    morph = step.morph;
    label(poseOf(morph, now).word);
    draw(now);
    if (morph.phase !== "hold") {
      nextPressAt = now + SHOW_REST_MS;
      return true;
    }
    if (!showing || !size) return false;
    if (now < nextPressAt) return nextPressAt - now;
    const [x, y] = SHOW_ORIGINS[shown++ % SHOW_ORIGINS.length]!;
    swellFrom([x * size.width, y * size.height], now);
    return true;
  }

  const loop = visibleLoop(root, tick, {
    onVisibleChange(visible) {
      if (visible) nextPressAt = performance.now() + SHOW_REST_MS;
    },
  });

  const glCanvas = startGlCanvas(canvas, {
    depth: false,
    maxDpr: 2,
    antialias: false,
    build: gl => {
      program = linkProgram(gl, FULLSCREEN_VERTEX, SWELL_FRAGMENT);
      if (!program) return false;
      vertexArray = gl.createVertexArray();
      uniforms = uniformsOf(gl, program, UNIFORMS);
      const texture = (target: number) => {
        const made = gl.createTexture()!;
        gl.bindTexture(target, made);
        gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return made;
      };
      sharp = WORDS.map(() => texture(gl.TEXTURE_2D));
      levels = WORDS.map(() => texture(gl.TEXTURE_2D_ARRAY));
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      return true;
    },
    resize: next => {
      const resized = size !== next;
      size = next;
      // A font that loads while the button is resized off screen draws its words at that size.
      if (resized || fontSize !== parseFloat(getComputedStyle(button).fontSize)) rasterize();
      draw(performance.now());
      loop.wake();
    },
    lost: () => {
      program = null;
      drawn = false;
      loop.sleep();
      root.toggleAttribute("data-live", false);
    },
  });

  if (!glCanvas) {
    loop.stop();
    const swap = () => {
      morph = restingMorph((morph.word + 1) % WORDS.length);
      label(morph.word);
    };
    button.addEventListener("click", swap);
    return () => button.removeEventListener("click", swap);
  }

  /** The button's name follows the word it is becoming. */
  function label(word: number) {
    labels.forEach((element, index) => element.toggleAttribute("data-current", index === word));
  }

  function press(event: MouseEvent) {
    const now = performance.now();
    const bounds = button.getBoundingClientRect();
    const width = size?.width ?? bounds.width;
    const height = size?.height ?? bounds.height;
    const pointed = event.detail > 0 && bounds.width > 0;
    swellFrom(
      pointed
        ? [((event.clientX - bounds.left) / bounds.width) * width, ((event.clientY - bounds.top) / bounds.height) * height]
        : [width / 2, height / 2],
      now,
    );
    loop.wake();
  }

  function swellFrom(at: [number, number], now: number) {
    if (morph.phase === "hold") origin = at;
    if (reduced.matches) {
      morph = restingMorph((morph.word + 1) % WORDS.length, now);
      label(morph.word);
    } else {
      morph = swellNow(advance(morph, now, WORDS.length).morph, now);
    }
  }

  function settle() {
    const now = performance.now();
    morph = restingMorph(poseOf(morph, now).word, now);
    loop.wake();
  }

  /** A hidden page can drop the canvas's last frame without losing the context, and a resting word queues no frame of its own. */
  function reshow() {
    if (!document.hidden && program) loop.wake();
  }

  function repaint() {
    rasterize();
    draw(performance.now());
  }

  const stopShowing = watchShowcase(button, next => {
    showing = next;
    if (!next) morph = drainNow(morph, performance.now(), WORDS.length);
    nextPressAt = performance.now() + SHOW_REST_MS;
    if (program) loop.wake();
  });
  reduced.addEventListener("change", settle);
  document.fonts.addEventListener("loadingdone", repaint);
  void document.fonts.load(fontOf(32)).then(repaint, () => {});
  button.addEventListener("click", press);
  document.addEventListener("visibilitychange", reshow);
  document.addEventListener("resume", reshow);

  return () => {
    loop.stop();
    stopShowing();
    reduced.removeEventListener("change", settle);
    document.fonts.removeEventListener("loadingdone", repaint);
    button.removeEventListener("click", press);
    document.removeEventListener("visibilitychange", reshow);
    document.removeEventListener("resume", reshow);
    const gl = glCanvas.gl;
    gl.deleteProgram(program);
    gl.deleteVertexArray(vertexArray);
    for (const texture of [...sharp, ...levels]) gl.deleteTexture(texture);
    glCanvas.dispose();
    delete root.dataset.live;
  };
}

export function SwellButton() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const button = buttonRef.current;
    if (!root || !canvas || !button) return;
    return startSwell(root, canvas, button, Array.from(button.querySelectorAll<HTMLElement>("[data-word]")));
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <button ref={buttonRef} type="button" className={styles.button}>
        <span className={styles.label}>
          {WORDS.map((word, index) => (
            <span key={word} className={styles.word} data-word={index} data-current={index === 0 || undefined}>
              {word}
            </span>
          ))}
        </span>
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      </button>
    </div>
  );
}
