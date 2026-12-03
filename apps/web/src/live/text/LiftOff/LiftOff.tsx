import { useEffect, useRef } from "react";
import { linkProgram, showLive, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { DISPLAY_FONT } from "@/live/kit/Stage/tone";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { glyphsOf, layoutWords, packAtlas, type Box, type Glyph, type Layout } from "./layout";
import { advanceLetter, liftLetter, pressLetter, restingLetter, waveDelays, type LetterState } from "./lift";
import { peelAt, spanOf, type Peel } from "./peel";
import { LETTER_FRAGMENT, LETTER_VERTEX, SEGMENTS } from "./shader";
import styles from "./LiftOff.module.css";

const QUOTE = "Nature does not hurry, yet everything is accomplished.";
const OPENING_DELAY_MS = 700;
/** Blur radius of each pre-blurred copy of the letters, in ems, and the share of the atlas resolution it keeps. */
const LEVELS = [
  { blur: 0, scale: 1 },
  { blur: 0.07, scale: 1 },
  { blur: 0.2, scale: 0.75 },
  { blur: 0.36, scale: 0.5 },
] as const;
/** Space kept around each letter's ink, in ems, for its blur and the mesh that carries it. */
const PAD = 0.55;
const ATLAS_GAP = 0.9;
/** Letters rise toward the viewer, so the atlas is drawn a little sharper than the page. */
const ATLAS_SHARPNESS = 1.35;
const GRAIN_FPS = 24;
const INK = [0.93, 0.94, 0.965] as const;
const LIGHT = normalize([0.38, -0.5, 0.78]);
const WAVE_STEP_MS = 26;
const SWEEP_STEP_MS = 34;
const FLOATS = 20;
const TOUCH_SLOP = 6;
/** A letter lying on the page: peel along +x with the hinge far behind it, nothing turned, lifted, or faded. */
const FLAT = new Float32Array([1, 0, -1e6, 1, 0, 0, 0, 1, 0, 0]);
/** How much ink-free margin a still, sharp letter's mesh keeps, in ems; the rest of its pad is only for blur. */
const SHARP_MARGIN = 0.05;
const UNIFORMS = ["uSize", "uFocal", "uPass", "uLight", "uAtlas0", "uAtlas1", "uAtlas2", "uAtlas3", "uLevels", "uAtlasSize", "uFont", "uDpr", "uFrame", "uInk"] as const;

function normalize(v: readonly number[]): [number, number, number] {
  const length = Math.hypot(...v);
  return [v[0]! / length, v[1]! / length, v[2]! / length];
}

function fontOf(size: number) {
  return `400 ${size}px ${DISPLAY_FONT}`;
}

function seedOf(index: number) {
  const value = Math.sin(index * 91.7 + 13.1) * 43758.5453;
  return value - Math.floor(value) - 0.5;
}

/** Up and to the right, turned a little per letter, so a line never peels in lockstep. */
function waveDirection(seed: number): [number, number] {
  const angle = -0.42 + seed * 0.5;
  return [Math.cos(angle), Math.sin(angle)];
}

function padded(ink: Box, pad: number): Box {
  return { left: ink.left - pad, top: ink.top - pad, right: ink.right + pad, bottom: ink.bottom + pad };
}

function startLiftOff(root: HTMLElement, canvas: HTMLCanvasElement, button: HTMLButtonElement) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const measurer = document.createElement("canvas").getContext("2d");
  const levelCanvas = document.createElement("canvas");
  const levelContext = levelCanvas.getContext("2d");
  const sharpCanvas = document.createElement("canvas");
  const sharpContext = sharpCanvas.getContext("2d");
  let program: WebGLProgram | null = null;
  let vertexArray: WebGLVertexArrayObject | null = null;
  let instances: WebGLBuffer | null = null;
  let atlases: WebGLTexture[] = [];
  let uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  let size: CanvasSize | null = null;
  let layout: Layout | null = null;
  let glyphs: Glyph[] = [];
  let boxes: Box[] = [];
  let shifts: [number, number][] = [];
  let atlasSize = { width: 1, height: 1 };
  let states: LetterState[] = [];
  let data = new Float32Array(0);
  let inset = 0;
  let opened = false;
  let waveAt = -Infinity;
  let riding = new Set<LetterState>();
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let pressed: { id: number; x: number; y: number; at: number; swept: boolean; peeling: boolean } | null = null;
  let last: [number, number] | null = null;

  const measure = (text: string, fontSize: number) => {
    if (!measurer) return text.length * fontSize * 0.45;
    measurer.font = fontOf(fontSize);
    return measurer.measureText(text).width;
  };

  const inkOf = (char: string, fontSize: number): Box => {
    if (!measurer) return { left: 0, top: -fontSize * 0.7, right: fontSize * 0.45, bottom: 0 };
    measurer.font = fontOf(fontSize);
    const metrics = measurer.measureText(char);
    return { left: -metrics.actualBoundingBoxLeft, top: -metrics.actualBoundingBoxAscent, right: metrics.actualBoundingBoxRight, bottom: metrics.actualBoundingBoxDescent };
  };

  /** The blurred copies are the letters' shadows, cast from just off the canvas: Safari has no canvas `filter`. */
  function paintAtlas() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || atlases.length === 0 || !levelContext || !sharpContext || !size) return;
    layout = layoutWords(QUOTE, size.width, size.height, measure);
    glyphs = glyphsOf(layout, measure, inkOf);
    if (states.length !== glyphs.length) states = glyphs.map(() => restingLetter());
    data = new Float32Array(glyphs.length * FLOATS);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    const font = layout.fontSize;
    const pad = font * PAD;
    inset = pad - font * SHARP_MARGIN;
    const chars = [...new Set(glyphs.map(glyph => glyph.char))];
    const inks = chars.map(char => inkOf(char, font));
    const sizes = inks.map(ink => ({ width: ink.right - ink.left + pad * 2, height: ink.bottom - ink.top + pad * 2 }));
    const limit = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    let scale = size.dpr * ATLAS_SHARPNESS;
    let packed = packAtlas(sizes, font * ATLAS_GAP, limit / scale);
    while (packed.height * scale > limit && scale > 0.5) {
      scale *= 0.8;
      packed = packAtlas(sizes, font * ATLAS_GAP, limit / scale);
    }
    atlasSize = { width: packed.width, height: packed.height };
    sharpCanvas.width = Math.ceil(packed.width * scale);
    sharpCanvas.height = Math.ceil(packed.height * scale);
    sharpContext.clearRect(0, 0, sharpCanvas.width, sharpCanvas.height);
    sharpContext.fillStyle = "#ffffff";
    sharpContext.font = fontOf(font * scale);
    sharpContext.textBaseline = "alphabetic";
    chars.forEach((char, index) => {
      const cell = packed.cells[index]!;
      const ink = inks[index]!;
      sharpContext.fillText(char, (cell.x + pad - ink.left) * scale, (cell.y + pad - ink.top) * scale);
    });
    boxes = glyphs.map(glyph => padded(glyph.ink, pad));
    shifts = glyphs.map((glyph, index) => {
      const cell = packed.cells[chars.indexOf(glyph.char)]!;
      return [cell.x - boxes[index]!.left, cell.y - boxes[index]!.top];
    });
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    LEVELS.forEach((level, index) => {
      gl.bindTexture(gl.TEXTURE_2D, atlases[index]!);
      if (index === 0) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, sharpCanvas);
        return;
      }
      levelCanvas.width = Math.max(1, Math.ceil(sharpCanvas.width * level.scale));
      levelCanvas.height = Math.max(1, Math.ceil(sharpCanvas.height * level.scale));
      levelContext.shadowColor = "#ffffff";
      levelContext.shadowBlur = level.blur * font * scale * level.scale * 2;
      levelContext.shadowOffsetX = levelCanvas.width;
      levelContext.drawImage(sharpCanvas, -levelCanvas.width, 0, levelCanvas.width, levelCanvas.height);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, levelCanvas);
    });
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    configure(gl, font);
    showLive(root, button, true);
  }

  function configure(gl: WebGL2RenderingContext, font: number) {
    if (!program || !uniforms || !size) return;
    gl.useProgram(program);
    atlases.forEach((texture, index) => {
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    });
    gl.uniform1i(uniforms.uAtlas0, 0);
    gl.uniform1i(uniforms.uAtlas1, 1);
    gl.uniform1i(uniforms.uAtlas2, 2);
    gl.uniform1i(uniforms.uAtlas3, 3);
    gl.uniform4f(uniforms.uLevels, ...(LEVELS.map(level => level.blur * font) as [number, number, number, number]));
    gl.uniform2f(uniforms.uAtlasSize, atlasSize.width, atlasSize.height);
    gl.uniform2f(uniforms.uSize, size.width, size.height);
    gl.uniform1f(uniforms.uFocal, Math.max(size.width, size.height) * 1.15);
    gl.uniform3f(uniforms.uLight, ...LIGHT);
    gl.uniform1f(uniforms.uFont, font);
    gl.uniform1f(uniforms.uDpr, size.dpr);
    gl.uniform3f(uniforms.uInk, ...INK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
  }

  function write(slot: number, index: number, peel: Peel | null, back: number) {
    const box = boxes[index]!;
    const shift = shifts[index]!;
    const at = slot * FLOATS;
    data[at] = box.left;
    data[at + 1] = box.top;
    data[at + 2] = box.right - box.left;
    data[at + 3] = box.bottom - box.top;
    if (peel) {
      data[at + 4] = peel.direction[0];
      data[at + 5] = peel.direction[1];
      data[at + 6] = peel.hinge;
      data[at + 7] = peel.curl;
      data[at + 8] = peel.angle;
      data[at + 9] = peel.spin;
      data[at + 10] = peel.lift;
      data[at + 11] = peel.fade;
      data[at + 12] = peel.drift[0];
      data[at + 13] = peel.drift[1];
      data[at + 14] = 0;
    } else {
      data.set(FLAT, at + 4);
      data[at + 14] = back >= 1 ? inset : 0;
    }
    data[at + 16] = shift[0];
    data[at + 17] = shift[1];
    data[at + 18] = back;
    data[at + 19] = peel ? peel.haze : 0;
  }

  function pointInstances(gl: WebGL2RenderingContext, first: number) {
    for (let attribute = 0; attribute < 5; attribute++) gl.vertexAttribPointer(attribute, 4, gl.FLOAT, false, FLOATS * 4, (first * FLOATS + attribute * 4) * 4);
  }

  function draw(now: number) {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !program || !uniforms || !layout || !size || glyphs.length === 0) return;
    const font = layout.fontSize;
    const lifting: number[] = [];
    let slot = 0;
    glyphs.forEach((_glyph, index) => {
      const state = states[index] ?? restingLetter();
      if (state.phase !== "rest") advanceLetter(state, now);
      if (state.phase === "lifting" || state.phase === "pressing") lifting.push(index);
      else if (state.phase !== "gone") write(slot++, index, null, state.back);
    });
    lifting.sort((a, b) => states[a]!.away - states[b]!.away);
    const settled = slot;
    for (const index of lifting) {
      const state = states[index]!;
      write(slot++, index, peelAt(state.away, glyphs[index]!.ink, font, state.direction, seedOf(index)), state.back);
    }

    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (slot === 0) return;
    gl.bindVertexArray(vertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, slot * FLOATS);
    gl.uniform1f(uniforms.uFrame, Math.floor((now / 1000) * GRAIN_FPS) % 97);
    const vertices = SEGMENTS * 6;

    pointInstances(gl, 0);
    gl.uniform1i(uniforms.uPass, 0);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, slot);
    const moving = slot - settled;
    if (moving === 0) return;
    pointInstances(gl, settled);
    gl.uniform1i(uniforms.uPass, 1);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, moving);
    gl.uniform1i(uniforms.uPass, 2);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, moving);
  }

  function tick(now: number) {
    draw(now);
    return states.some(state => state.phase !== "rest");
  }

  const loop = visibleLoop(root, tick);

  function forget() {
    pressed = null;
    last = null;
  }

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    build: gl => {
      program = linkProgram(gl, LETTER_VERTEX, LETTER_FRAGMENT);
      if (!program) return false;
      vertexArray = gl.createVertexArray();
      instances = gl.createBuffer();
      gl.bindVertexArray(vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      for (let attribute = 0; attribute < 5; attribute++) {
        gl.enableVertexAttribArray(attribute);
        gl.vertexAttribDivisor(attribute, 1);
      }
      gl.bindVertexArray(null);
      uniforms = uniformsOf(gl, program, UNIFORMS);
      atlases = LEVELS.map(() => {
        const texture = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
      });
      gl.disable(gl.DEPTH_TEST);
      return true;
    },
    resize: next => {
      size = next;
      paintAtlas();
      draw(performance.now());
      loop.wake();
    },
    lost: () => {
      program = null;
      loop.sleep();
      forget();
      showLive(root, button, false);
    },
  });

  if (!glCanvas) {
    loop.stop();
    root.dataset.still = "";
    return () => delete root.dataset.still;
  }

  /**
   * Runs a wave of peels through the line. A tap that began after a wave did presses that wave's letters still
   * clinging back down instead, and leaves the ones already free to fly on.
   */
  function wave(at: number, began = at) {
    if (!layout || !glCanvas?.ready || reduced.matches) return;
    if (waveAt < began && [...riding].filter(state => pressLetter(state, at)).length > 0) {
      loop.wake();
      return;
    }
    waveAt = at;
    riding = new Set(states.filter(state => state.phase !== "lifting" && state.phase !== "gone"));
    const delays = waveDelays(
      glyphs.map(glyph => glyph.line * 1e5 + glyph.x),
      WAVE_STEP_MS,
    );
    states.forEach((state, index) => liftLetter(state, at, delays[index]!, waveDirection(seedOf(index))));
    loop.wake();
  }

  const opening = new IntersectionObserver(
    entries => {
      if (opened || !entries.some(entry => entry.isIntersecting)) return;
      opened = true;
      opening.disconnect();
      if (!reduced.matches) openTimer = setTimeout(() => wave(performance.now()), OPENING_DELAY_MS);
    },
    { threshold: 0.4 },
  );
  opening.observe(root);

  function pagePoint(clientX: number, clientY: number): [number, number] {
    const box = canvas.getBoundingClientRect();
    const scale = size ? size.width / Math.max(1, box.width) : 1;
    return [(clientX - box.left) * scale, (clientY - box.top) * scale];
  }

  function wordAt([x, y]: [number, number]): number {
    if (!layout) return -1;
    const font = layout.fontSize;
    return layout.words.findIndex(word => x >= word.x - 4 && x <= word.x + word.width + 4 && y >= word.y - font * 0.95 && y <= word.y + font * 0.3);
  }

  function sweep(event: PointerEvent) {
    if (!glCanvas?.ready || reduced.matches) return;
    const point = pagePoint(event.clientX, event.clientY);
    const from = last ?? point;
    last = point;
    if (pressed?.id === event.pointerId && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 8) pressed.swept = true;
    if (event.pointerType !== "mouse" && (pressed?.id !== event.pointerId || !peels(event.clientX, event.clientY))) return;
    peelWord(point, point[0] - from[0], point[1] - from[1]);
  }

  function peelWord(point: [number, number], dx: number, dy: number) {
    const word = wordAt(point);
    if (word < 0) return;
    const letters = glyphs.flatMap((glyph, index) => (glyph.word === word && states[index]!.phase !== "lifting" && states[index]!.phase !== "gone" ? [index] : []));
    if (letters.length === 0) return;
    const travel = Math.hypot(dx, dy);
    const lean: [number, number] = travel > 1 ? [dx / travel, dy / travel - 0.6] : [1, -0.45];
    const length = Math.hypot(...lean);
    const direction: [number, number] = [lean[0] / length, lean[1] / length];
    const delays = waveDelays(
      letters.map(index => spanOf(glyphs[index]!.ink, direction)[0]),
      SWEEP_STEP_MS,
    );
    const now = performance.now();
    letters.forEach((index, rank) => {
      riding.delete(states[index]!);
      liftLetter(states[index]!, now, delays[rank]!, direction);
    });
    loop.wake();
  }

  function down(event: PointerEvent) {
    if (!glCanvas?.ready || reduced.matches || !event.isPrimary || event.button !== 0) return;
    pressed = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now(), swept: false, peeling: event.pointerType === "mouse" };
    last = pagePoint(event.clientX, event.clientY);
  }

  /** Whether the press is a peel by the time it reaches this point. One that heads up or down is a scroll, and is let go. */
  function peels(clientX: number, clientY: number): boolean {
    if (!pressed || pressed.peeling) return pressed !== null;
    const dx = clientX - pressed.x;
    const dy = clientY - pressed.y;
    if (Math.hypot(dx, dy) < TOUCH_SLOP) return false;
    if (Math.abs(dy) >= Math.abs(dx)) {
      forget();
      return false;
    }
    pressed.peeling = true;
    pressed.swept = true;
    peelWord(pagePoint(pressed.x, pressed.y), dx, dy);
    return true;
  }

  /** Safari scrolls the page on a diagonal swipe even under `touch-action: pan-y`, unless its first moves are cancelled. */
  function touchMove(event: TouchEvent) {
    const touch = event.touches[0];
    if (event.touches.length > 1) forget();
    else if (touch && peels(touch.clientX, touch.clientY) && event.cancelable) event.preventDefault();
  }

  function up(event: PointerEvent) {
    if (pressed?.id !== event.pointerId) return;
    const { swept, at } = pressed;
    pressed = null;
    if (!swept && event.type === "pointerup") wave(performance.now(), at);
  }

  function leave() {
    last = null;
  }

  function activate(event: MouseEvent) {
    if (event.detail === 0) wave(performance.now());
  }

  function repaint() {
    paintAtlas();
    draw(performance.now());
  }

  const motionChanged = () => {
    forget();
    if (reduced.matches) {
      states = states.map(() => restingLetter());
      riding.clear();
    }
    draw(performance.now());
  };
  reduced.addEventListener("change", motionChanged);
  document.fonts.addEventListener("loadingdone", repaint);
  void document.fonts.load(fontOf(32)).then(repaint, () => {});
  root.addEventListener("pointermove", sweep);
  root.addEventListener("pointerdown", down);
  root.addEventListener("pointerup", up);
  root.addEventListener("pointercancel", up);
  root.addEventListener("pointerleave", leave);
  root.addEventListener("touchmove", touchMove, { passive: false });
  button.addEventListener("click", activate);

  return () => {
    loop.stop();
    opening.disconnect();
    clearTimeout(openTimer);
    reduced.removeEventListener("change", motionChanged);
    document.fonts.removeEventListener("loadingdone", repaint);
    root.removeEventListener("pointermove", sweep);
    root.removeEventListener("pointerdown", down);
    root.removeEventListener("pointerup", up);
    root.removeEventListener("pointercancel", up);
    root.removeEventListener("pointerleave", leave);
    root.removeEventListener("touchmove", touchMove);
    button.removeEventListener("click", activate);
    const gl = glCanvas.gl;
    gl.deleteProgram(program);
    gl.deleteVertexArray(vertexArray);
    gl.deleteBuffer(instances);
    for (const texture of atlases) gl.deleteTexture(texture);
    glCanvas.dispose();
    delete root.dataset.live;
    delete root.dataset.still;
  };
}

export function LiftOff() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const button = buttonRef.current;
    if (!root || !canvas || !button) return;
    return startLiftOff(root, canvas, button);
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <p className={styles.quote}>{QUOTE}</p>
      <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      <button ref={buttonRef} type="button" className={styles.lift} disabled aria-label="Peel the letters off the page" />
    </div>
  );
}
