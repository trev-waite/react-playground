import { useEffect, useId, useRef, useState } from "react";
import { linkProgram, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { boxCreases, boxLayout, envelopeCreases, envelopeLayout, foldPoseAt, foldYaw, type FoldPose, type FoldShape } from "./fold";
import { creaseMesh } from "./mesh";
import { paintSheet } from "./paint";
import { BOX_VERTEX, ENVELOPE_VERTEX, SHEET_FRAGMENT, SHEET_VERTEX } from "./shader";
import { camera, clamp01, poles, poseAt, RESTING, shownSpin, smoothstep, sphereRadius, stepSpin, type Frame, type Pose } from "./wrap";
import styles from "./WrapScroll.module.css";

export type Shape = "sphere" | FoldShape;

const SHAPES: readonly { id: Shape; label: string }[] = [
  { id: "sphere", label: "Sphere" },
  { id: "box", label: "Box" },
  { id: "envelope", label: "Envelope" },
];

const COPY: Record<Shape, { intro: string; verse: string; back: string }> = {
  sphere: {
    intro: "Scroll to the end and keep going. The page lets go of the screen, wraps itself around a sphere, and drifts up out of the way.",
    verse: "Every line you read here turns into a ring of words around the ball.",
    back: "Scroll back up at any point and it unwraps, the same way it came.",
  },
  box: {
    intro: "Scroll to the end and keep going. The page lets go of the screen, wraps itself around a box like a present, and drifts up out of the way.",
    verse: "Every line you read here ends up on the box, creased over its edges.",
    back: "Scroll back up at any point and it unwraps, the same way it came.",
  },
  envelope: {
    intro: "Scroll to the end and keep going. The page lets go of the screen, folds itself into an envelope, and drifts up out of the way.",
    verse: "Every line you read here folds away inside, the way a letter goes.",
    back: "Scroll back up at any point and it unfolds, the same way it came.",
  },
};

const SPHERE_UNIFORMS = ["uPage", "uHold", "uGather", "uCurl", "uRadius", "uPoles", "uSpin", "uPivot", "uScale", "uTilt", "uShiftY", "uDepth", "uCamera", "uSheet", "uDistance", "uLight", "uPaper", "uBackTone", "uInside", "uShowThrough", "uInk", "uFade", "uCorner"] as const;
const FOLD_UNIFORMS = ["uPage", "uTurned", "uLayout", "uLayout2", "uFolds", "uFolds2", "uCenter", "uRoll", "uYaw", "uTilt", "uScale", "uShiftY", "uDepth", "uCamera", "uSheet", "uDistance", "uLight", "uPaper", "uBackTone", "uInside", "uShowThrough", "uInk", "uFade", "uCorner"] as const;
type Uniforms<Name extends string> = Record<Name, WebGLUniformLocation | null>;
type Linked<Name extends string> = { program: WebGLProgram; uniforms: Uniforms<Name> };
type SphereProgram = Linked<(typeof SPHERE_UNIFORMS)[number]>;
type FoldProgram = Linked<(typeof FOLD_UNIFORMS)[number]>;

const GRID = 128;
/** The folded shapes are flat between their creases, which the mesh follows, so a coarse grid serves them. */
const FOLD_CELLS = 32;

type Mesh = { vertexArray: WebGLVertexArrayObject | null; buffers: (WebGLBuffer | null)[]; count: number; type: number; width: number; height: number };
const FOV = (38 * Math.PI) / 180;
/** Scroll travel for the whole wrap, as a share of the frame's height. */
const TRAVEL_SHARE = 1.4;
const SPIN_SPEED = 0.42;
const PAPER = [0xee / 255, 0xea / 255, 0xe1 / 255] as const;
/** Inside the ball, and the underside of folded paper, which is the same paper turned over and outside. */
const HOLLOW = [0xc9 / 255, 0xc3 / 255, 0xb6 / 255] as const;
const UNDERSIDE = [0xe4 / 255, 0xdf / 255, 0xd4 / 255] as const;
const INK = [0x16 / 255, 0x15 / 255, 0x13 / 255] as const;
/** The page beneath comes into focus from this blur, in pixels, as the sheet leaves it. */
const UNDER_BLUR = 10;
/** Under reduced motion the page fades out over this share of the wrap's scroll, then the shape and the page beneath fade in over the next. */
const STILL_FADE = 0.1;
/** Seconds the finished shape takes to reach its full turning speed, and to stop. */
const IDLE_EASE = 0.6;
/** Changing shape partway through fades the old one out and the new one in over this many milliseconds. */
const SWAP_MS = 360;

/** In the grid the card scrolls itself: down the page, through the wrap, a rest on the shape, and back, then the next shape. */
type ShowLeg = { to: "top" | "end" | "shape"; ms: number; rest: number };
const SHOW_LEGS: readonly ShowLeg[] = [
  { to: "end", ms: 1500, rest: 0 },
  { to: "shape", ms: 2600, rest: 3600 },
  { to: "end", ms: 2400, rest: 0 },
  { to: "top", ms: 1400, rest: 1600 },
];
const FIRST_SHOW_MS = 1200;

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

type Posed = { kind: "sphere"; pose: Pose } | { kind: FoldShape; pose: FoldPose };

function poseOf(shape: Shape, at: number, frame: Frame): Posed {
  const { distance } = camera(frame, FOV);
  return shape === "sphere" ? { kind: shape, pose: poseAt(at, frame, distance) } : { kind: shape, pose: foldPoseAt(shape, at, frame, distance) };
}

type WrapControls = { setShape: (shape: Shape) => void; stop: () => void };

function startWrap(root: HTMLElement, scroller: HTMLElement, page: HTMLElement, under: HTMLElement, canvas: HTMLCanvasElement, showShape: (shape: Shape) => void): WrapControls {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const on = { signal: listeners.signal };
  const sheetCanvas = document.createElement("canvas");
  const sheetContext = sheetCanvas.getContext("2d");

  let sphere: SphereProgram | null = null;
  let box: FoldProgram | null = null;
  let envelope: FoldProgram | null = null;
  let sphereMesh: Mesh | null = null;
  let foldMeshes: Partial<Record<FoldShape, Mesh>> = {};
  let texture: WebGLTexture | null = null;
  let size: CanvasSize | null = null;
  let frame: Frame = { width: scroller.clientWidth, height: scroller.clientHeight };
  /** Scroll top where the page's last screen fills the frame, and the scroll the wrap takes after it. */
  let end = 0;
  let travel = frame.height * TRAVEL_SHARE;
  let corner = 0;
  let scrolled = 0;
  let m = 0;
  let spin = 0;
  let idle = 0;
  let shape: Shape = "sphere";
  let swap: { to: Shape; start: number; swapped: boolean } | null = null;
  let fade = 1;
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
  let posed: { at: number; frame: Frame; shape: Shape; posed: Posed } | null = null;
  function poseFor(at: number): Posed {
    if (posed?.at !== at || posed.frame !== frame || posed.shape !== shape) posed = { at, frame, shape, posed: poseOf(shape, at, frame) };
    return posed.posed;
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

  function hidePage(hidden: boolean, fadeOut: number) {
    if (reduced.matches) {
      page.style.opacity = fadeOut < 1 ? `${(1 - fadeOut).toFixed(3)}` : "0";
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

  function shareUniforms(gl: WebGL2RenderingContext, uniforms: Uniforms<"uPage" | "uCamera" | "uSheet" | "uDistance" | "uLight" | "uPaper" | "uInk" | "uFade" | "uCorner">, light: number, rounded: number, still: boolean, arrive: number) {
    const view = camera(frame, FOV);
    gl.uniform1i(uniforms.uSheet, 0);
    gl.uniform2f(uniforms.uPage, frame.width, frame.height);
    gl.uniformMatrix4fv(uniforms.uCamera, false, view.matrix);
    gl.uniform1f(uniforms.uDistance, view.distance);
    gl.uniform1f(uniforms.uLight, still ? 1 : light);
    gl.uniform3f(uniforms.uPaper, ...PAPER);
    gl.uniform3f(uniforms.uInk, ...INK);
    gl.uniform1f(uniforms.uFade, (still ? arrive : 1) * fade);
    // The frame's corners round the flat page and square off as the paper leaves the frame.
    gl.uniform1f(uniforms.uCorner, corner * rounded);
  }

  function drawSphere(gl: WebGL2RenderingContext, { uniforms }: SphereProgram, pose: Pose, still: boolean, arrive: number) {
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
    gl.uniform3f(uniforms.uBackTone, ...HOLLOW);
    gl.uniform1f(uniforms.uInside, 1);
    gl.uniform1f(uniforms.uShowThrough, 0.14);
    shareUniforms(gl, uniforms, pose.light, pose.rounded, still, arrive);
  }

  function drawFolded(gl: WebGL2RenderingContext, { uniforms }: FoldProgram, kind: FoldShape, pose: FoldPose, still: boolean, arrive: number) {
    if (kind === "box") {
      const layout = boxLayout(frame);
      gl.uniform1f(uniforms.uTurned, layout.turned ? 1 : 0);
      gl.uniform4f(uniforms.uLayout, layout.width, layout.height, layout.depth, 0);
      gl.uniform4f(uniforms.uLayout2, layout.edge, layout.tuck, layout.lap, 0);
    } else {
      const layout = envelopeLayout(frame);
      gl.uniform1f(uniforms.uTurned, layout.turned ? 1 : 0);
      gl.uniform4f(uniforms.uLayout, layout.across, layout.long, layout.pocket, layout.flap);
      gl.uniform4f(uniforms.uLayout2, layout.corner, layout.crease, 0, 0);
    }
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = pose.folds;
    gl.uniform4f(uniforms.uFolds, a, b, c, d);
    gl.uniform4f(uniforms.uFolds2, e, f, g, h);
    gl.uniform3f(uniforms.uCenter, pose.center.x, pose.center.y, pose.center.z);
    gl.uniform1f(uniforms.uRoll, pose.roll);
    gl.uniform1f(uniforms.uYaw, pose.turn + (still ? 0 : foldYaw(kind, spin, pose.formed)));
    gl.uniform1f(uniforms.uTilt, pose.tilt);
    gl.uniform1f(uniforms.uScale, pose.scale);
    gl.uniform1f(uniforms.uShiftY, pose.shiftY);
    gl.uniform1f(uniforms.uDepth, pose.depth);
    gl.uniform3f(uniforms.uBackTone, ...UNDERSIDE);
    gl.uniform1f(uniforms.uInside, 0);
    // Folded paper shows its outside, where the words inside barely come through.
    gl.uniform1f(uniforms.uShowThrough, 0.06);
    shareUniforms(gl, uniforms, pose.light, pose.rounded, still, arrive);
  }

  function draw() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !sphere || !box || !envelope || !size) return;
    const still = reduced.matches;
    // Under reduced motion the page fades out and then the finished shape fades in, done before the page has scrolled far.
    const fadeOut = clamp01(m / STILL_FADE);
    const arrive = clamp01(m / STILL_FADE - 1);
    const live = m > 0 && painted;
    hidePage(live, fadeOut);
    if (!live) {
      writeUnder(still ? arrive : 0);
      if (drawnClear) return;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      drawnClear = true;
      return;
    }
    drawnClear = false;
    const current = poseFor(still ? 1 : m);
    writeUnder(still ? arrive : current.pose.under);
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const program = current.kind === "sphere" ? sphere : current.kind === "box" ? box : envelope;
    const mesh = current.kind === "sphere" ? sphereMesh : foldMesh(gl, current.kind);
    if (!mesh) return;
    gl.useProgram(program.program);
    gl.bindVertexArray(mesh.vertexArray);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (current.kind === "sphere") drawSphere(gl, sphere, current.pose, still, arrive);
    else drawFolded(gl, current.kind === "box" ? box : envelope, current.kind, current.pose, still, arrive);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
  }

  function upload(gl: WebGL2RenderingContext, uv: Float32Array, index: Uint16Array | Uint32Array, key?: Float32Array): Mesh {
    const vertexArray = gl.createVertexArray();
    gl.bindVertexArray(vertexArray);
    const buffers = [gl.createBuffer(), gl.createBuffer(), key ? gl.createBuffer() : null];
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0]!);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    // Every program reads the page point at location 0, and the folded shapes their piece's key at 1.
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    if (key) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[2]!);
      gl.bufferData(gl.ARRAY_BUFFER, key, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[1]!);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vertexArray, buffers, count: index.length, type: index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, width: frame.width, height: frame.height };
  }

  function deleteMesh(gl: WebGL2RenderingContext, mesh: Mesh | null | undefined) {
    if (!mesh) return;
    gl.deleteVertexArray(mesh.vertexArray);
    for (const buffer of mesh.buffers) gl.deleteBuffer(buffer);
  }

  /** The folded shape's mesh, cut along its creases for this frame's size; made again only when the size changes. */
  function foldMesh(gl: WebGL2RenderingContext, kind: FoldShape): Mesh {
    const kept = foldMeshes[kind];
    if (kept && kept.width === frame.width && kept.height === frame.height) return kept;
    deleteMesh(gl, kept);
    const cut = creaseMesh(frame, kind === "box" ? boxCreases(frame) : envelopeCreases(frame), FOLD_CELLS);
    const made = upload(gl, cut.uv, cut.index, cut.key);
    foldMeshes[kind] = made;
    return made;
  }

  function scrollTo(leg: ShowLeg["to"]): number {
    return leg === "top" ? 0 : leg === "end" ? end : end + travel;
  }

  function show(now: number): number | null {
    if (!showing || reduced.matches) return null;
    if (showLeg) {
      const t = Math.min(1, (now - showLeg.start) / showLeg.leg.ms);
      scroller.scrollTop = showLeg.from + (showLeg.to - showLeg.from) * easeInOut(t);
      if (t < 1) return 0;
      showAt = now + showLeg.leg.rest;
      // Back on the flat page, the next lap folds the next shape.
      if (showLeg.leg.to === "top") showShape(SHAPES[(SHAPES.findIndex(option => option.id === shape) + 1) % SHAPES.length]!.id);
      showLeg = null;
    }
    if (showAt === Infinity) showAt = now + FIRST_SHOW_MS;
    if (now < showAt) return showAt - now;
    const leg = SHOW_LEGS[showIndex % SHOW_LEGS.length]!;
    showIndex++;
    showLeg = { from: scrolled, to: scrollTo(leg.to), start: now, leg };
    return 0;
  }

  /** Swaps the shape at the middle of a change's fade, when nothing is showing, and repaints the page's new words then. */
  function stepSwap(now: number): boolean {
    if (!swap) return false;
    const t = clamp01((now - swap.start) / SWAP_MS);
    fade = t < 0.5 ? 1 - smoothstep(0, 0.5, t) : smoothstep(0.5, 1, t);
    if (t >= 0.5 && !swap.swapped) {
      swap.swapped = true;
      shape = swap.to;
      spin = 0;
      paint();
    }
    if (t < 1) return true;
    swap = null;
    fade = 1;
    return false;
  }

  const loop = visibleLoop(root, (now, delta) => {
    const wait = show(now);
    const swapping = stepSwap(now);
    const { pose } = poseFor(m);
    const seconds = Math.min(delta, 64) / 1000;
    // Only the finished shape idles round, easing in and out, so wherever the scroll stops short of it the pose holds still.
    const resting = m >= RESTING && !reduced.matches;
    idle = clamp01(idle + (resting ? seconds : -seconds) / IDLE_EASE);
    if (pose.formed > 0) spin = stepSpin(spin, pose.formed, seconds, SPIN_SPEED * idle);
    else spin = 0;
    draw();
    if (resting || idle > 0 || swapping || wait === 0) return true;
    return wait ?? false;
  });

  function link<Name extends string>(gl: WebGL2RenderingContext, vertex: string, names: readonly Name[]): Linked<Name> | null {
    const program = linkProgram(gl, vertex, SHEET_FRAGMENT);
    return program ? { program, uniforms: uniformsOf(gl, program, names) } : null;
  }

  function deletePrograms(gl: WebGL2RenderingContext) {
    for (const linked of [sphere, box, envelope]) if (linked) gl.deleteProgram(linked.program);
    sphere = box = envelope = null;
  }

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    antialias: true,
    build: gl => {
      sphere = link(gl, SHEET_VERTEX, SPHERE_UNIFORMS);
      box = link(gl, BOX_VERTEX, FOLD_UNIFORMS);
      envelope = link(gl, ENVELOPE_VERTEX, FOLD_UNIFORMS);
      if (!sphere || !box || !envelope) {
        deletePrograms(gl);
        return false;
      }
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
      sphereMesh = upload(gl, uv, indices);
      foldMeshes = {};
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
      sphere = box = envelope = null;
      sphereMesh = null;
      foldMeshes = {};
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
    root.toggleAttribute("data-showcasing", next);
    if (!next) scroller.scrollTop = 0;
    loop.wake();
  });
  reduced.addEventListener("change", () => loop.wake(), on);

  return {
    setShape: next => {
      if (next === (swap?.to ?? shape)) return;
      // On the flat page, without the sheet, or without motion, the change needs no fade.
      if (m === 0 || plain || reduced.matches) {
        swap = null;
        fade = 1;
        shape = next;
        spin = 0;
        paint();
        loop.wake();
        return;
      }
      swap = { to: next, start: performance.now(), swapped: false };
      loop.wake();
    },
    stop: () => {
      listeners.abort();
      layout.disconnect();
      stopShowing();
      loop.stop();
      if (glCanvas) {
        const gl = glCanvas.gl;
        deletePrograms(gl);
        gl.deleteTexture(texture);
        deleteMesh(gl, sphereMesh);
        for (const mesh of Object.values(foldMeshes)) deleteMesh(gl, mesh);
        glCanvas.dispose();
      }
      delete root.dataset.still;
      root.removeAttribute("data-showcasing");
    },
  };
}

export function WrapScroll() {
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const underRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controls = useRef<WrapControls | null>(null);
  const [shape, setShape] = useState<Shape>("sphere");
  const name = useId();
  const copy = COPY[shape];

  useEffect(() => {
    const root = rootRef.current;
    const scroller = scrollerRef.current;
    const page = pageRef.current;
    const under = underRef.current;
    const canvas = canvasRef.current;
    if (!root || !scroller || !page || !under || !canvas) return;
    const started = startWrap(root, scroller, page, under, canvas, setShape);
    controls.current = started;
    return () => {
      started.stop();
      controls.current = null;
    };
  }, []);

  // After the render, so the page already carries the new shape's words when the sheet repaints them.
  useEffect(() => {
    controls.current?.setShape(shape);
  }, [shape]);

  return (
    <div ref={rootRef} className={styles.root}>
      <div ref={scrollerRef} className={styles.scroller} role="region" aria-label="Wrap Scroll. Scroll inside this frame.">
        <div ref={pageRef} className={styles.page}>
          <p className={styles.mark}>Wrap Scroll</p>
          <h2 className={styles.hero}>This page is a sheet.</h2>
          <p className={styles.intro}>{copy.intro}</p>
          <span className={styles.rule} data-rule="" />
          <p className={styles.verse}>{copy.verse}</p>
          <p className={styles.verse}>Under it, the next page was waiting all along.</p>
          <p className={styles.verse}>{copy.back}</p>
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
      <fieldset className={styles.shapes}>
        <legend className={styles.srOnly}>Shape</legend>
        {SHAPES.map(option => (
          <label key={option.id} className={styles.shape}>
            <input className={styles.radio} type="radio" name={name} value={option.id} checked={shape === option.id} onChange={() => setShape(option.id)} />
            {option.label}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
