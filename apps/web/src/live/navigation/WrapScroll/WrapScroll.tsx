import { useEffect, useRef } from "react";
import { linkProgram, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { paintSheet } from "./paint";
import { SHEET_FRAGMENT, SHEET_VERTEX } from "./shader";
import { camera, clamp01, poles, poseAt, shownSpin, smoothstep, sphereRadius, stepSpin, type Pose } from "./wrap";
import styles from "./WrapScroll.module.css";

const UNIFORMS = ["uPage", "uHold", "uGather", "uCurl", "uRadius", "uPoles", "uSpin", "uPivot", "uScale", "uTilt", "uShiftY", "uDepth", "uCamera", "uSheet", "uDistance", "uLight", "uPaper", "uBack", "uInk", "uFade", "uCorner"] as const;
const GRID = 128;
const FOV = (38 * Math.PI) / 180;
/** Scroll travel for the whole wrap, as a share of the frame's height. */
const TRAVEL_SHARE = 1.4;
const SPIN_SPEED = 0.42;
const PAPER = [0xee / 255, 0xea / 255, 0xe1 / 255] as const;
const BACK = [0xc9 / 255, 0xc3 / 255, 0xb6 / 255] as const;
const INK = [0x16 / 255, 0x15 / 255, 0x13 / 255] as const;
/** The page beneath comes into focus from this blur, in pixels, as the sheet leaves it. */
const UNDER_BLUR = 10;
/** Under reduced motion the page fades out over this share of the wrap's scroll, then the sphere and the page beneath fade in over the next. */
const STILL_FADE = 0.1;
/** Seconds the finished sphere takes to reach its full turning speed, and to stop. */
const IDLE_EASE = 0.6;

/** In the grid the card scrolls itself: down the page, through the wrap, a rest on the sphere, and back. */
type ShowLeg = { to: "top" | "end" | "sphere"; ms: number; rest: number };
const SHOW_LEGS: readonly ShowLeg[] = [
  { to: "end", ms: 1500, rest: 0 },
  { to: "sphere", ms: 2600, rest: 3600 },
  { to: "end", ms: 2400, rest: 0 },
  { to: "top", ms: 1400, rest: 1600 },
];
const FIRST_SHOW_MS = 1200;

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function startWrap(root: HTMLElement, scroller: HTMLElement, page: HTMLElement, under: HTMLElement, canvas: HTMLCanvasElement) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const on = { signal: listeners.signal };
  const sheetCanvas = document.createElement("canvas");
  const sheetContext = sheetCanvas.getContext("2d");

  let program: WebGLProgram | null = null;
  let vertexArray: WebGLVertexArrayObject | null = null;
  let buffers: WebGLBuffer[] = [];
  let texture: WebGLTexture | null = null;
  let uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  let indexCount = 0;
  let size: CanvasSize | null = null;
  let frame = { width: scroller.clientWidth, height: scroller.clientHeight };
  /** Scroll top where the page's last screen fills the frame, and the scroll the wrap takes after it. */
  let end = 0;
  let travel = frame.height * TRAVEL_SHARE;
  let corner = 0;
  let scrolled = 0;
  let m = 0;
  let spin = 0;
  let idle = 0;
  let painted = false;
  /** Drawing without the sheet: WebGL is missing, or its context was lost and has not come back. */
  let plain = false;
  let drawnClear = false;
  let underWritten = -1;
  /** Whether the paper is hidden behind the sheet, or null once reduced motion has set its opacity directly. */
  let pageHidden: boolean | null = false;
  let showing = false;
  let showIndex = 0;
  let showAt = Infinity;
  let showLeg: { from: number; to: number; start: number; leg: ShowLeg } | null = null;

  /** The pose for a point of the wrap, kept for the frame so the loop and the draw share it. */
  let posed: { at: number; frame: typeof frame; pose: Pose } | null = null;
  function poseFor(at: number): Pose {
    if (posed?.at !== at || posed.frame !== frame) posed = { at, frame, pose: poseAt(at, frame, camera(frame, FOV).distance) };
    return posed.pose;
  }

  function measure() {
    frame = { width: scroller.clientWidth, height: scroller.clientHeight };
    travel = frame.height * TRAVEL_SHARE;
    end = Math.max(0, page.offsetHeight - frame.height);
    corner = parseFloat(getComputedStyle(scroller).borderTopLeftRadius) || 0;
    root.style.setProperty("--travel", `${travel}px`);
    readScroll();
  }

  function readScroll() {
    scrolled = scroller.scrollTop;
    m = travel > 0 ? clamp01((scrolled - end) / travel) : 0;
  }

  function paint() {
    const gl = glCanvas?.gl;
    if (!gl || !sheetContext || !size || !texture) return;
    paintSheet(sheetContext, page, end, frame.width, frame.height, size.dpr);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, sheetCanvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    painted = true;
  }

  function writeUnder(amount: number) {
    const rounded = Math.round(amount * 1000) / 1000;
    if (rounded === underWritten) return;
    underWritten = rounded;
    under.style.opacity = `${rounded}`;
    under.style.visibility = rounded > 0 ? "visible" : "hidden";
    under.style.transform = rounded >= 1 ? "" : `translate3d(0, ${((1 - rounded) * 16).toFixed(2)}px, 0) scale(${(0.94 + 0.06 * rounded).toFixed(4)})`;
    under.style.filter = rounded >= 1 || reduced.matches ? "" : `blur(${((1 - rounded) * UNDER_BLUR).toFixed(2)}px)`;
  }

  function hidePage(hidden: boolean, fade: number) {
    if (reduced.matches) {
      page.style.opacity = fade < 1 ? `${(1 - fade).toFixed(3)}` : "0";
      pageHidden = null;
      return;
    }
    if (hidden === pageHidden) return;
    pageHidden = hidden;
    // Opacity rather than visibility, so the words the sheet is still showing stay readable to assistive tech.
    page.style.opacity = hidden ? "0" : "";
  }

  /** Without WebGL the page simply scrolls away, and the page beneath fades in once the paper has cleared its words. */
  function drawPlain() {
    // A lost context's canvas can paint as a blank slab, so it steps aside until the context returns.
    canvas.style.visibility = "hidden";
    page.style.opacity = "";
    pageHidden = false;
    writeUnder(smoothstep(0.4, 0.62, m));
  }

  function draw() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !program || !uniforms || !size) return;
    const still = reduced.matches;
    // Under reduced motion the page fades out and then the finished sphere fades in, done before the page has scrolled far.
    const fade = clamp01(m / STILL_FADE);
    const arrive = clamp01(m / STILL_FADE - 1);
    const live = m > 0 && painted;
    hidePage(live, fade);
    if (!live) {
      writeUnder(still ? arrive : 0);
      if (drawnClear) return;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      drawnClear = true;
      return;
    }
    drawnClear = false;
    const view = camera(frame, FOV);
    const pose = poseFor(still ? 1 : m);
    writeUnder(still ? arrive : pose.under);
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindVertexArray(vertexArray);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(uniforms.uSheet, 0);
    gl.uniform2f(uniforms.uPage, frame.width, frame.height);
    gl.uniform3f(uniforms.uHold, pose.holdX, pose.holdUp, pose.holdDown);
    gl.uniform1f(uniforms.uGather, pose.gather);
    gl.uniform1f(uniforms.uCurl, pose.curl);
    const curve = poles(frame);
    gl.uniform1f(uniforms.uRadius, sphereRadius(frame));
    gl.uniform2f(uniforms.uPoles, curve.k, curve.norm);
    gl.uniform1f(uniforms.uSpin, still ? 0 : shownSpin(spin, pose.formed));
    gl.uniform1f(uniforms.uPivot, pose.pivot);
    gl.uniform1f(uniforms.uScale, pose.scale);
    gl.uniform1f(uniforms.uTilt, pose.tilt);
    gl.uniform1f(uniforms.uShiftY, pose.shiftY);
    gl.uniform1f(uniforms.uDepth, pose.depth);
    gl.uniformMatrix4fv(uniforms.uCamera, false, view.matrix);
    gl.uniform1f(uniforms.uDistance, view.distance);
    gl.uniform1f(uniforms.uLight, still ? 1 : pose.light);
    gl.uniform3f(uniforms.uPaper, ...PAPER);
    gl.uniform3f(uniforms.uBack, ...BACK);
    gl.uniform3f(uniforms.uInk, ...INK);
    gl.uniform1f(uniforms.uFade, still ? arrive : 1);
    // The frame's corners round the flat page and square off as the paper leaves the frame.
    gl.uniform1f(uniforms.uCorner, corner * pose.rounded);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
  }

  function scrollTo(leg: "top" | "end" | "sphere"): number {
    return leg === "top" ? 0 : leg === "end" ? end : end + travel;
  }

  function show(now: number): number | null {
    if (!showing || reduced.matches) return null;
    if (showLeg) {
      const t = Math.min(1, (now - showLeg.start) / showLeg.leg.ms);
      scroller.scrollTop = showLeg.from + (showLeg.to - showLeg.from) * easeInOut(t);
      if (t < 1) return 0;
      showAt = now + showLeg.leg.rest;
      showLeg = null;
    }
    if (showAt === Infinity) showAt = now + FIRST_SHOW_MS;
    if (now < showAt) return showAt - now;
    const leg = SHOW_LEGS[showIndex % SHOW_LEGS.length]!;
    showIndex++;
    showLeg = { from: scrolled, to: scrollTo(leg.to), start: now, leg };
    return 0;
  }

  const loop = visibleLoop(root, (now, delta) => {
    const wait = show(now);
    const pose = poseFor(m);
    const seconds = Math.min(delta, 64) / 1000;
    // Only the finished sphere idles round, easing in and out, so wherever the scroll stops short of it the pose holds still.
    // The frame scrolls in whole pixels, so its very end can fall a pixel short of 1.
    const resting = m >= 0.995 && !reduced.matches;
    idle = clamp01(idle + (resting ? seconds : -seconds) / IDLE_EASE);
    if (pose.formed > 0) spin = stepSpin(spin, pose.formed, seconds, SPIN_SPEED * idle);
    else spin = 0;
    draw();
    if (resting || idle > 0 || wait === 0) return true;
    return wait ?? false;
  });

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    antialias: true,
    build: gl => {
      program = linkProgram(gl, SHEET_VERTEX, SHEET_FRAGMENT);
      if (!program) return false;
      uniforms = uniformsOf(gl, program, UNIFORMS);
      const uv = new Float32Array((GRID + 1) * (GRID + 1) * 2);
      for (let row = 0; row <= GRID; row++) {
        for (let column = 0; column <= GRID; column++) {
          const at = (row * (GRID + 1) + column) * 2;
          uv[at] = column / GRID;
          uv[at + 1] = row / GRID;
        }
      }
      const indices = new Uint16Array(GRID * GRID * 6);
      let next = 0;
      for (let row = 0; row < GRID; row++) {
        for (let column = 0; column < GRID; column++) {
          const a = row * (GRID + 1) + column;
          const b = a + 1;
          const c = a + GRID + 1;
          const d = c + 1;
          indices.set([a, c, b, b, c, d], next);
          next += 6;
        }
      }
      indexCount = indices.length;
      vertexArray = gl.createVertexArray();
      gl.bindVertexArray(vertexArray);
      const uvBuffer = gl.createBuffer();
      const indexBuffer = gl.createBuffer();
      buffers = [uvBuffer, indexBuffer];
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
      const location = gl.getAttribLocation(program, "aUv");
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const anisotropic = gl.getExtension("EXT_texture_filter_anisotropic");
      if (anisotropic) gl.texParameterf(gl.TEXTURE_2D, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      painted = false;
      plain = false;
      canvas.style.visibility = "";
      return true;
    },
    resize: next => {
      size = next;
      measure();
      paint();
      drawnClear = false;
      draw();
      loop.wake();
    },
    lost: () => {
      program = null;
      painted = false;
      plain = true;
      drawPlain();
      loop.sleep();
    },
  });

  if (!glCanvas) {
    plain = true;
    loop.stop();
    root.dataset.still = "";
    drawPlain();
  }

  scroller.addEventListener(
    "scroll",
    () => {
      readScroll();
      if (plain) drawPlain();
      else loop.wake();
    },
    { ...on, passive: true },
  );

  const layout = new ResizeObserver(() => {
    measure();
    paint();
    drawnClear = false;
    loop.wake();
  });
  layout.observe(page);
  document.fonts.ready.then(() => {
    if (listeners.signal.aborted) return;
    paint();
    loop.wake();
  });

  const stopShowing = watchShowcase(root, next => {
    showing = next;
    showLeg = null;
    showAt = Infinity;
    if (!next) scroller.scrollTop = 0;
    loop.wake();
  });
  reduced.addEventListener("change", () => loop.wake(), on);

  return () => {
    listeners.abort();
    layout.disconnect();
    stopShowing();
    loop.stop();
    if (glCanvas) {
      const gl = glCanvas.gl;
      gl.deleteProgram(program);
      gl.deleteTexture(texture);
      gl.deleteVertexArray(vertexArray);
      for (const buffer of buffers) gl.deleteBuffer(buffer);
      glCanvas.dispose();
    }
    delete root.dataset.still;
  };
}

export function WrapScroll() {
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const underRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const scroller = scrollerRef.current;
    const page = pageRef.current;
    const under = underRef.current;
    const canvas = canvasRef.current;
    if (!root || !scroller || !page || !under || !canvas) return;
    return startWrap(root, scroller, page, under, canvas);
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <div ref={scrollerRef} className={styles.scroller} role="region" aria-label="Wrap Scroll. Scroll inside this frame.">
        <div ref={pageRef} className={styles.page}>
          <p className={styles.mark}>Wrap Scroll</p>
          <h2 className={styles.hero}>This page is a sheet.</h2>
          <p className={styles.intro}>Scroll to the end and keep going. The page lets go of the screen, wraps itself around a sphere, and drifts up out of the way.</p>
          <span className={styles.rule} data-rule="" />
          <p className={styles.verse}>Every line you read here turns into a ring of words around the ball.</p>
          <p className={styles.verse}>Under it, the next page was waiting all along.</p>
          <p className={styles.verse}>Scroll back up at any point and it unwraps, the same way it came.</p>
          <span className={styles.rule} data-rule="" />
          <p className={styles.foot}>Keep scrolling</p>
        </div>
        <div className={styles.travel} aria-hidden="true" />
        <div className={styles.overlay}>
          <div ref={underRef} className={styles.under}>
            <h2 className={styles.underTitle}>Underneath.</h2>
            <p className={styles.underLine}>The page is still up there. Scroll up to bring it back.</p>
          </div>
          <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
