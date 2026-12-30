export const FULLSCREEN_VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

export type CanvasSize = {
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
  dpr: number;
};

export function canvasSize(width: number, height: number, devicePixelRatio: number, maxDpr: number, maxSide = 2400): CanvasSize {
  const dpr = Math.min(Math.max(0.5, Math.min(devicePixelRatio || 1, maxDpr)), maxSide / Math.max(1, width, height));
  return {
    width,
    height,
    pixelWidth: Math.max(1, Math.round(width * dpr)),
    pixelHeight: Math.max(1, Math.round(height * dpr)),
    dpr,
  };
}

/** Scale an intermediate target uniformly, allowing supersampling up to the pixel budget. */
export function renderScale({ pixelWidth, pixelHeight }: CanvasSize, maxPixels: number, requested: number) {
  return Math.min(requested, Math.sqrt(maxPixels / (pixelWidth * pixelHeight)));
}

function compile(gl: WebGL2RenderingContext, stage: number, source: string): WebGLShader | null {
  const shader = gl.createShader(stage);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

/** Submit both shaders now. Call finish once when the program is needed, or dispose if superseded. */
export function beginLink(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string) {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.deleteProgram(program);
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  function dispose() {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.deleteProgram(program);
  }
  return {
    program,
    dispose,
    finish() {
      // Querying LINK_STATUS is the synchronization point. Read individual logs only on failure.
      if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
        for (const shader of [vertex, fragment]) {
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
        }
        console.error(gl.getProgramInfoLog(program));
        dispose();
        return null;
      }
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      return program;
    },
  };
}

export function linkProgram(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string): WebGLProgram | null {
  return beginLink(gl, vertexSource, fragmentSource)?.finish() ?? null;
}

export function uniformsOf<Name extends string>(gl: WebGL2RenderingContext, program: WebGLProgram, names: readonly Name[]): Record<Name, WebGLUniformLocation | null> {
  const found = {} as Record<Name, WebGLUniformLocation | null>;
  for (const name of names) found[name] = gl.getUniformLocation(program, name);
  return found;
}

/** Switches `root` between its live canvas and its still fallback. Render `surface` disabled; it works only while live. */
export function showLive(root: HTMLElement, surface: HTMLButtonElement, live: boolean) {
  root.toggleAttribute("data-live", live);
  root.toggleAttribute("data-still", !live);
  surface.disabled = !live;
}

/** How far off screen, in pixels, a canvas catches up with its size, so the first frame that shows it is already right. */
const APPROACH = 64;

function nearScreen(target: Element): boolean {
  const { top, right, bottom, left } = target.getBoundingClientRect();
  return bottom >= -APPROACH && right >= -APPROACH && top <= window.innerHeight + APPROACH && left <= window.innerWidth + APPROACH;
}

type GlCanvasOptions = {
  maxDpr: number;
  antialias?: boolean;
  /** Whether the canvas's own drawing buffer has a depth buffer; true by default. */
  depth?: boolean;
  /** Builds the GPU resources. Runs at start and after a lost context comes back; return false when it cannot. */
  build: (gl: WebGL2RenderingContext) => boolean;
  /**
   * Runs when the canvas takes a new size, after its backing store is resized. Draw here: resizing cleared it. A canvas
   * resized off screen keeps its last picture, and this runs once as it nears the screen: with the same `size` object as before
   * if it is back at its old size, when only the drawing needs doing again. The backing store always matches `size` here.
   */
  resize: (size: CanvasSize) => void;
  lost: () => void;
  /** The element whose box sets the drawing buffer's size, when the canvas is placed over only part of it; the canvas by default. */
  sizeFrom?: Element;
};

export type GlCanvas = {
  readonly gl: WebGL2RenderingContext;
  readonly ready: boolean;
  readonly size: CanvasSize | null;
  /** Let CSS scale the last frame during a transition. Zero flushes any deferred resize. */
  holdAspect(tolerance: number): void;
  /**
   * Calls `draw` once this frame is laid out, before it is shown. In a frame that resizes the canvas, `resize` draws
   * instead: anything drawn before it would be cleared unseen. Off screen, neither does.
   */
  afterLayout(draw: () => void): void;
  dispose(): void;
};

/** A WebGL2 canvas that tracks its CSS box and pixel ratio, and rebuilds after a lost context. */
export function startGlCanvas(canvas: HTMLCanvasElement, options: GlCanvasOptions): GlCanvas | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: options.antialias ?? false,
    depth: options.depth ?? true,
    stencil: false,
    powerPreference: "default",
  });
  if (!gl) return null;
  let ready = options.build(gl);
  if (!ready) return null;
  let size: CanvasSize | null = null;
  let cssWidth = 0;
  let cssHeight = 0;
  let tolerance = 0;
  /** What draws this frame, unless a resize does first. */
  let queued: (() => void) | null = null;
  const box = options.sizeFrom ?? canvas;
  /** Watches for the canvas to come near the screen, while it owes a resize. */
  let approach: IntersectionObserver | null = null;

  const settle = () => {
    approach?.disconnect();
    approach = null;
  };

  const apply = (near?: boolean) => {
    if (!ready || !cssWidth || !cssHeight) return;
    const next = canvasSize(cssWidth, cssHeight, window.devicePixelRatio, options.maxDpr);
    const same =
      size !== null && next.pixelWidth === size.pixelWidth && next.pixelHeight === size.pixelHeight && next.width === size.width && next.height === size.height;
    if (same && !approach) return;
    if (size && tolerance > 0 && Math.abs((next.width * size.height) / (next.height * size.width) - 1) <= tolerance) return;
    // The first size is drawn wherever the canvas is: a card mounts in a quiet moment so that scrolling to it costs nothing.
    if (size && !near && !nearScreen(box)) {
      awaitApproach();
      return;
    }
    settle();
    queued = null;
    if (!size || !same) size = next;
    // A card may have cropped its own backing store since; setting it clears it, so only when it differs.
    if (canvas.width !== size.pixelWidth) canvas.width = size.pixelWidth;
    if (canvas.height !== size.pixelHeight) canvas.height = size.pixelHeight;
    options.resize(size);
  };

  function awaitApproach() {
    if (approach) return;
    // The deck scrolls inside the window, where only scrollMargin looks past the scroller's edge. A browser without it
    // catches up as the canvas enters.
    const margins = { rootMargin: `${APPROACH}px`, scrollMargin: `${APPROACH}px` };
    approach = new IntersectionObserver(entries => {
      if (entries.at(-1)?.isIntersecting) apply(true);
    }, margins);
    approach.observe(box);
  }

  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    cssWidth = entry.contentRect.width;
    cssHeight = entry.contentRect.height;
    apply();
  });
  observer.observe(box);

  let laidOut: ResizeObserver | null = null;
  /** Runs before the canvas takes a size that changed in this frame, so its box may be ahead of `size`. */
  const drawLaidOut = () => {
    const draw = queued;
    queued = null;
    if (!draw || !ready || !size || !nearScreen(box)) return;
    if (tolerance === 0 && (Math.abs(box.clientWidth - size.width) > 1 || Math.abs(box.clientHeight - size.height) > 1)) return;
    draw();
  };

  const ratio = () => apply();
  window.addEventListener("resize", ratio);

  const lost = (event: Event) => {
    event.preventDefault();
    ready = false;
    options.lost();
  };
  const restored = () => {
    ready = options.build(gl);
    size = null;
    apply();
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);

  return {
    gl,
    get ready() {
      return ready;
    },
    get size() {
      return size;
    },
    holdAspect(value) {
      tolerance = value;
      if (!value) apply();
    },
    afterLayout(draw) {
      queued = draw;
      // An observer reports a box it has just begun to watch in the same frame, after everything that moves layout.
      laidOut ??= new ResizeObserver(drawLaidOut);
      laidOut.unobserve(box);
      laidOut.observe(box);
    },
    dispose() {
      observer.disconnect();
      laidOut?.disconnect();
      settle();
      window.removeEventListener("resize", ratio);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
    },
  };
}
