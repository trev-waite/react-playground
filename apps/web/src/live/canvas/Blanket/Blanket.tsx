import { useEffect, useRef } from "react";
import { FULLSCREEN_VERTEX, linkProgram, showLive, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { watchTone } from "@/live/kit/Stage/tone";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { createCloth, nearestPoint, pushCloth, refitCloth, slideCloth, stepCloth, stillCloth, type Cloth } from "./cloth";
import { CLOTH_FRAGMENT, CLOTH_VERTEX, SHADE_FRAGMENT, SHADOW_FRAGMENT, SHADOW_VERTEX, SOFTEN_FRAGMENT } from "./shaders";
import { fillSurface, STRIDE, SURFACE_COUNT, surfaceIndices } from "./surface";
import { COLUMNS, COUNT, ROWS } from "./weave";
import styles from "./Blanket.module.css";

const SHADOW_SCALE = 0.25;
const RESTING_ANGLE = -0.09;

type Tones = Record<"deep" | "midA" | "midB" | "high" | "under", string>;

/** `hem` darkens the blanket's edge toward its deep tone, so it holds its outline against a pale page. */
function paletteOf(tones: Tones, shadow: number, hem: number) {
  const parsed = Object.fromEntries(Object.entries(tones).map(([name, hex]) => [name, rgb(hex)])) as Record<keyof Tones, [number, number, number]>;
  return { ...parsed, shadow, hem };
}

const PALETTES = {
  light: paletteOf({ deep: "#b8432a", midA: "#ee7650", midB: "#f49a6e", high: "#ffd8c2", under: "#f6c3a8" }, 0.42, 0.85),
  dark: paletteOf({ deep: "#7a2a1b", midA: "#d9603d", midB: "#e8845a", high: "#ffcfb5", under: "#e7a787" }, 0, 0),
};

type Palette = (typeof PALETTES)[keyof typeof PALETTES];

/** Limits drawing to `box` (CSS pixels, top-left origin) on a target `scale` device pixels per CSS pixel and `height` device pixels tall. */
function scissorTo(gl: WebGL2RenderingContext, box: Float64Array, scale: number, height: number) {
  const left = Math.max(0, Math.floor(box[0]! * scale));
  const bottom = Math.max(0, Math.floor(height - box[3]! * scale));
  const right = Math.ceil(box[2]! * scale);
  const top = Math.min(height, Math.ceil(height - box[1]! * scale));
  gl.scissor(left, bottom, Math.max(0, right - left), Math.max(0, top - bottom));
}

function rgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

type Programs = {
  cloth: WebGLProgram;
  shadow: WebGLProgram;
  soften: WebGLProgram;
  shade: WebGLProgram;
  clothArray: WebGLVertexArrayObject;
  shadowArray: WebGLVertexArrayObject;
  emptyArray: WebGLVertexArrayObject;
  vertexBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  target: WebGLFramebuffer;
  shadowTexture: WebGLTexture;
  softTarget: WebGLFramebuffer;
  softTexture: WebGLTexture;
  clothUniforms: Record<string, WebGLUniformLocation | null>;
  shadowUniforms: Record<string, WebGLUniformLocation | null>;
  softenUniforms: Record<string, WebGLUniformLocation | null>;
  shadeUniforms: Record<string, WebGLUniformLocation | null>;
  indexCount: number;
};

function bindAttributes(gl: WebGL2RenderingContext, program: WebGLProgram, withShading: boolean) {
  const attribute = (name: string, size: number, offset: number) => {
    const location = gl.getAttribLocation(program, name);
    if (location < 0) return;
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
  };
  attribute("aPosition", 3, 0);
  if (!withShading) return;
  attribute("aNormal", 3, 3);
  attribute("aUv", 2, 6);
  attribute("aFlow", 2, 8);
}

function buildPrograms(gl: WebGL2RenderingContext): Programs | null {
  const cloth = linkProgram(gl, CLOTH_VERTEX, CLOTH_FRAGMENT);
  const shadow = linkProgram(gl, SHADOW_VERTEX, SHADOW_FRAGMENT);
  const soften = linkProgram(gl, FULLSCREEN_VERTEX, SOFTEN_FRAGMENT);
  const shade = linkProgram(gl, FULLSCREEN_VERTEX, SHADE_FRAGMENT);
  const clothArray = gl.createVertexArray();
  const shadowArray = gl.createVertexArray();
  const emptyArray = gl.createVertexArray();
  const vertexBuffer = gl.createBuffer();
  const indexBuffer = gl.createBuffer();
  const target = gl.createFramebuffer();
  const shadowTexture = gl.createTexture();
  const softTarget = gl.createFramebuffer();
  const softTexture = gl.createTexture();
  if (!cloth || !shadow || !soften || !shade || !clothArray || !shadowArray || !emptyArray || !vertexBuffer || !indexBuffer || !target || !shadowTexture || !softTarget || !softTexture) return null;
  const indices = surfaceIndices();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, SURFACE_COUNT * STRIDE * 4, gl.DYNAMIC_DRAW);
  for (const [array, program, shading] of [[clothArray, cloth, true], [shadowArray, shadow, false]] as const) {
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    bindAttributes(gl, program, shading);
  }
  gl.bindVertexArray(clothArray);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  for (const texture of [shadowTexture, softTexture]) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  return {
    cloth,
    shadow,
    soften,
    shade,
    clothArray,
    shadowArray,
    emptyArray,
    vertexBuffer,
    indexBuffer,
    target,
    shadowTexture,
    softTarget,
    softTexture,
    clothUniforms: uniformsOf(gl, cloth, ["uSize", "uFocal", "uDepth", "uDeep", "uMidA", "uMidB", "uHigh", "uUnder", "uReach", "uHem"]),
    shadowUniforms: uniformsOf(gl, shadow, ["uSize", "uFocal", "uReach"]),
    softenUniforms: uniformsOf(gl, soften, ["uShadow", "uTarget"]),
    shadeUniforms: uniformsOf(gl, shade, ["uSoft", "uCanvas", "uStrength"]),
    indexCount: indices.length,
  };
}

function disposePrograms(gl: WebGL2RenderingContext, programs: Programs | null) {
  if (!programs) return;
  gl.deleteProgram(programs.cloth);
  gl.deleteProgram(programs.shadow);
  gl.deleteProgram(programs.soften);
  gl.deleteProgram(programs.shade);
  gl.deleteVertexArray(programs.clothArray);
  gl.deleteVertexArray(programs.shadowArray);
  gl.deleteVertexArray(programs.emptyArray);
  gl.deleteBuffer(programs.vertexBuffer);
  gl.deleteBuffer(programs.indexBuffer);
  gl.deleteFramebuffer(programs.target);
  gl.deleteTexture(programs.shadowTexture);
  gl.deleteFramebuffer(programs.softTarget);
  gl.deleteTexture(programs.softTexture);
}

type Hold = { id: number; screen: { x: number; y: number } };

function startBlanket(root: HTMLElement, surface: HTMLButtonElement, canvas: HTMLCanvasElement) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let programs: Programs | null = null;
  let size: CanvasSize | null = null;
  let cloth: Cloth | null = null;
  let palette: Palette = PALETTES.light;
  let hold: Hold | null = null;
  let still = reduced.matches;
  let shadowSize = [0, 0];
  const vertices = new Float32Array(SURFACE_COUNT * STRIDE);
  const box = new Float64Array(4);

  const focal = () => (size ? Math.max(size.width, size.height) * 2.4 : 1000);
  const reach = () => (cloth ? cloth.spacing * (ROWS - 1) * 0.5 : 100);

  function project(x: number, y: number, z: number): [number, number] {
    if (!size) return [x, y];
    const scale = focal() / (focal() - z);
    return [size.width / 2 + (x - size.width / 2) * scale, size.height / 2 + (y - size.height / 2) * scale];
  }

  function gripFloor(screenX: number, screenY: number, z: number) {
    if (!size) return { x: screenX, y: screenY };
    const scale = focal() / (focal() - z);
    return { x: size.width / 2 + (screenX - size.width / 2) / scale, y: size.height / 2 + (screenY - size.height / 2) / scale };
  }

  function ensureShadowTarget(gl: WebGL2RenderingContext, active: Programs, canvasSize: CanvasSize) {
    const width = Math.max(1, Math.round(canvasSize.pixelWidth * SHADOW_SCALE));
    const height = Math.max(1, Math.round(canvasSize.pixelHeight * SHADOW_SCALE));
    if (shadowSize[0] === width && shadowSize[1] === height) return;
    shadowSize = [width, height];
    for (const [target, texture] of [[active.target, active.shadowTexture], [active.softTarget, active.softTexture]] as const) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** The floor area the shadow can reach, in CSS pixels: where every point falls, widened by the softest blur. */
  function shadowBox(canvasSize: CanvasSize, out: Float64Array) {
    if (!cloth) return;
    const { position } = cloth;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (let offset = 0; offset < position.length; offset += 3) {
      const lift = position[offset + 2]! * 0.55;
      const x = position[offset]! + 0.42 * lift;
      const y = position[offset + 1]! + 0.62 * lift;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    const pad = canvasSize.height * 0.03 + 8;
    out[0] = left - pad;
    out[1] = top - pad;
    out[2] = right + pad;
    out[3] = bottom + pad;
  }

  function draw() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !programs || !cloth || !size) return;
    const active = programs;
    fillSurface(cloth, vertices);
    gl.bindBuffer(gl.ARRAY_BUFFER, active.vertexBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);

    if (palette.shadow > 0) {
      ensureShadowTarget(gl, active, size);
      gl.bindFramebuffer(gl.FRAMEBUFFER, active.target);
      gl.viewport(0, 0, shadowSize[0]!, shadowSize[1]!);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      gl.useProgram(active.shadow);
      gl.uniform2f(active.shadowUniforms.uSize!, size.width, size.height);
      gl.uniform1f(active.shadowUniforms.uFocal!, focal());
      gl.uniform1f(active.shadowUniforms.uReach!, reach());
      gl.bindVertexArray(active.shadowArray);
      gl.drawElements(gl.TRIANGLES, active.indexCount, gl.UNSIGNED_SHORT, 0);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);

      shadowBox(size, box);
      gl.bindFramebuffer(gl.FRAMEBUFFER, active.softTarget);
      gl.enable(gl.SCISSOR_TEST);
      scissorTo(gl, box, shadowSize[0]! / size.width, shadowSize[1]!);
      gl.useProgram(active.soften);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, active.shadowTexture);
      gl.uniform1i(active.softenUniforms.uShadow!, 0);
      gl.uniform2f(active.softenUniforms.uTarget!, shadowSize[0]!, shadowSize[1]!);
      gl.bindVertexArray(active.emptyArray);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (palette.shadow > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(active.shade);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, active.softTexture);
      gl.uniform1i(active.shadeUniforms.uSoft!, 0);
      gl.uniform2f(active.shadeUniforms.uCanvas!, size.pixelWidth, size.pixelHeight);
      gl.uniform1f(active.shadeUniforms.uStrength!, palette.shadow);
      gl.bindVertexArray(active.emptyArray);
      gl.enable(gl.SCISSOR_TEST);
      scissorTo(gl, box, size.dpr, size.pixelHeight);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.useProgram(active.cloth);
    const uniforms = active.clothUniforms;
    gl.uniform2f(uniforms.uSize!, size.width, size.height);
    gl.uniform1f(uniforms.uFocal!, focal());
    gl.uniform1f(uniforms.uDepth!, Math.max(size.width, size.height) * 4);
    gl.uniform1f(uniforms.uReach!, reach());
    gl.uniform3fv(uniforms.uDeep!, palette.deep);
    gl.uniform3fv(uniforms.uMidA!, palette.midA);
    gl.uniform3fv(uniforms.uMidB!, palette.midB);
    gl.uniform3fv(uniforms.uHigh!, palette.high);
    gl.uniform3fv(uniforms.uUnder!, palette.under);
    gl.uniform1f(uniforms.uHem!, palette.hem);
    gl.bindVertexArray(active.clothArray);
    gl.drawElements(gl.TRIANGLES, active.indexCount, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  function aim() {
    if (!cloth?.grip || !hold) return;
    const floor = gripFloor(hold.screen.x, hold.screen.y, cloth.grip.z * cloth.lift);
    cloth.grip.x = floor.x;
    cloth.grip.y = floor.y;
  }

  function tick(_now: number, elapsed: number) {
    if (!cloth) return;
    followMotion();
    if (still) {
      draw();
      return;
    }
    aim();
    const moving = stepCloth(cloth, elapsed / 1000);
    if (!moving) stillCloth(cloth);
    draw();
    return moving;
  }

  const loop = visibleLoop(surface, tick);

  function letGo() {
    if (!hold) return;
    const { id } = hold;
    hold = null;
    if (cloth) {
      cloth.grip = null;
      cloth.lift = 0;
    }
    delete surface.dataset.dragging;
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }

  /** Lays the blanket flat and folded at rest around (`x`, `y`), kept inside the card: the still pose for reduced motion. */
  function lay(x: number, y: number) {
    if (!size) return;
    const spacing = cloth?.spacing ?? 0;
    const reachX = Math.min(size.width / 2, spacing * (COLUMNS / 2 + 1));
    const reachY = Math.min(size.height / 2, spacing * (ROWS / 2 + 2));
    cloth = createCloth(size.width, size.height, Math.min(Math.max(x, reachX), size.width - reachX), Math.min(Math.max(y, reachY), size.height - reachY), RESTING_ANGLE, 0);
    stillCloth(cloth);
  }

  /** Lets go and lays the blanket down flat when the visitor turns reduced motion on, and lets go when they turn it off. */
  function followMotion() {
    if (still === reduced.matches) return;
    still = reduced.matches;
    letGo();
    if (still && cloth) lay(...centerOf(cloth));
  }

  function centerOf(target: Cloth): [number, number] {
    let x = 0;
    let y = 0;
    for (let index = 0; index < COUNT; index++) {
      x += target.position[index * 3]!;
      y += target.position[index * 3 + 1]!;
    }
    return [x / COUNT, y / COUNT];
  }

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    antialias: true,
    build: gl => {
      programs = buildPrograms(gl);
      shadowSize = [0, 0];
      return programs !== null;
    },
    resize: next => {
      size = next;
      if (!cloth) {
        cloth = createCloth(next.width, next.height, next.width / 2, next.height / 2, RESTING_ANGLE, reduced.matches ? 0 : Math.min(next.width, next.height) * 0.14);
        if (reduced.matches) stillCloth(cloth);
      } else {
        refitCloth(cloth, next.width, next.height);
      }
      draw();
      showLive(root, surface, true);
      loop.wake();
    },
    lost: () => {
      programs = null;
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
  showLive(root, surface, true);

  function pointIn(event: PointerEvent) {
    const box = canvas.getBoundingClientRect();
    const scale = size ? size.width / Math.max(1, box.width) : 1;
    return { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * scale };
  }

  function down(event: PointerEvent) {
    if (!cloth || !glCanvas?.ready || hold || !event.isPrimary || event.button !== 0) return;
    followMotion();
    const point = pointIn(event);
    const index = nearestPoint(cloth, project, point.x, point.y);
    if (index < 0) return;
    const offset = index * 3;
    const z = cloth.spacing * (ROWS - 1) * 0.3;
    hold = { id: event.pointerId, screen: point };
    surface.setPointerCapture(event.pointerId);
    surface.dataset.dragging = "";
    if (reduced.matches) return;
    cloth.grip = { index, x: cloth.position[offset]!, y: cloth.position[offset + 1]!, z };
    cloth.lift = Math.min(1, cloth.position[offset + 2]! / z);
    loop.wake();
  }

  function move(event: PointerEvent) {
    if (!cloth) return;
    followMotion();
    const point = pointIn(event);
    if (!hold) {
      if (event.pointerType === "mouse") surface.toggleAttribute("data-over", nearestPoint(cloth, project, point.x, point.y) >= 0);
      return;
    }
    if (hold.id !== event.pointerId) return;
    if (reduced.matches) {
      slideCloth(cloth, point.x - hold.screen.x, point.y - hold.screen.y);
      hold.screen = point;
      draw();
      return;
    }
    hold.screen = point;
    loop.wake();
  }

  function end(event: PointerEvent) {
    if (hold?.id !== event.pointerId) return;
    letGo();
    loop.wake();
  }

  function leave() {
    if (!hold) delete surface.dataset.over;
  }

  function holdPage(event: TouchEvent) {
    if (event.touches.length > 1) letGo();
    else if (hold && event.cancelable) event.preventDefault();
  }

  function key(event: KeyboardEvent) {
    if (!cloth) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction && event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.stopPropagation();
    const [dx, dy] = (direction ?? [0, 0]) as [number, number];
    if (reduced.matches) {
      if (direction) slideCloth(cloth, dx * cloth.spacing * 2, dy * cloth.spacing * 2);
      else lay(...centerOf(cloth));
      draw();
      return;
    }
    pushCloth(cloth, dx, dy);
    draw();
    loop.wake();
  }

  const untone = watchTone(root, dark => {
    palette = dark ? PALETTES.dark : PALETTES.light;
    draw();
  });
  const motionChanged = () => {
    followMotion();
    draw();
    loop.wake();
  };
  reduced.addEventListener("change", motionChanged);
  surface.addEventListener("pointerdown", down);
  surface.addEventListener("pointermove", move);
  surface.addEventListener("pointerup", end);
  surface.addEventListener("pointercancel", end);
  surface.addEventListener("lostpointercapture", end);
  surface.addEventListener("pointerleave", leave);
  surface.addEventListener("touchmove", holdPage, { passive: false });
  surface.addEventListener("keydown", key);

  return () => {
    loop.stop();
    untone();
    reduced.removeEventListener("change", motionChanged);
    surface.removeEventListener("pointerdown", down);
    surface.removeEventListener("pointermove", move);
    surface.removeEventListener("pointerup", end);
    surface.removeEventListener("pointercancel", end);
    surface.removeEventListener("lostpointercapture", end);
    surface.removeEventListener("pointerleave", leave);
    surface.removeEventListener("touchmove", holdPage);
    surface.removeEventListener("keydown", key);
    disposePrograms(glCanvas.gl, programs);
    glCanvas.dispose();
    delete root.dataset.live;
    delete root.dataset.still;
    delete surface.dataset.dragging;
    delete surface.dataset.over;
  };
}

export function Blanket() {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    if (!root || !surface || !canvas) return;
    return startBlanket(root, surface, canvas);
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={surfaceRef}
        type="button"
        className={styles.surface}
        disabled
        aria-label="A soft blanket. Pick it up by any part, drag it and let go. Arrow keys slide it; Enter shakes it."
      >
        <span className={styles.still} aria-hidden="true" />
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      </button>
    </div>
  );
}
