import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { boxCreases, boxLayout, envelopeContact, envelopeCreases, envelopeLayout, foldPoseAt, foldYaw, hemUniform, readyFold, type FoldPose, type FoldShape } from "./fold";
import { creaseMesh } from "./mesh";
import { paintSheet } from "./paint";
import { isStageReady, readyStage, stageAt } from "./stage";
import { BOX_VERTEX, CORE_FRAGMENT, CORE_VERTEX, ENVELOPE_VERTEX, SHEET_FRAGMENT, SHEET_VERTEX } from "./shader";
import { camera, clamp01, poles, poseAt, RESTING, shownSpin, smoothstep, sphereRadius, stepSpin, type Frame, type Pose } from "./wrap";
import styles from "./WrapScroll.module.css";

type Shape = "sphere" | FoldShape;

const SHAPES: readonly { id: Shape; label: string }[] = [
  { id: "sphere", label: "Sphere" },
  { id: "box", label: "Box" },
  { id: "envelope", label: "Envelope" },
];

const COPY: Record<Shape, { intro: string; verse: string; back: string }> = {
  sphere: {
    intro: "Scroll past the end to wrap these words around a sphere.",
    verse: "Every line you read here turns into a ring of words around the ball.",
    back: "Scroll back up at any point and it unwraps, the same way it came.",
  },
  box: {
    intro: "Scroll past the end to wrap a box in this page.",
    verse: "Every line you read here ends up on the box, creased over its edges.",
    back: "Scroll back up at any point and it unwraps, the same way it came.",
  },
  envelope: {
    intro: "Scroll past the end to fold this page into an envelope.",
    verse: "Every line you read here folds away inside, the way a letter goes.",
    back: "Scroll back up at any point and it unfolds, the same way it came.",
  },
};

const SPHERE_UNIFORMS = ["uPage", "uHold", "uGather", "uCurl", "uRadius", "uPoles", "uSpin", "uPivot", "uScale", "uTilt", "uShiftY", "uDepth", "uCamera", "uSheet", "uDistance", "uLight", "uPaper", "uBackTone", "uInside", "uShowThrough", "uInk", "uCorner"] as const;
const FOLD_UNIFORMS = ["uPage", "uTurned", "uLayout", "uLayout2", "uFolds", "uFolds2", "uHems", "uCenter", "uRoll", "uYaw", "uTilt", "uScale", "uShiftY", "uDepth", "uCamera", "uSheet", "uDistance", "uLight", "uPaper", "uBackTone", "uInside", "uShowThrough", "uInk", "uCorner", "uContact", "uContact2", "uTucks"] as const;
const CORE_UNIFORMS = ["uBox", "uTurned", "uCenter", "uRoll", "uYaw", "uTilt", "uScale", "uShiftY", "uDepth", "uCamera", "uDistance", "uLight", "uColor"] as const;
type Uniforms<Name extends string> = Record<Name, WebGLUniformLocation | null>;
type Linked<Name extends string> = { program: WebGLProgram; uniforms: Uniforms<Name> };
type SphereProgram = Linked<(typeof SPHERE_UNIFORMS)[number]>;
type FoldProgram = Linked<(typeof FOLD_UNIFORMS)[number]>;
type CoreProgram = Linked<(typeof CORE_UNIFORMS)[number]>;

const GRID = 96;
/** The folded shapes are flat between their creases, which the mesh follows, so a coarse grid serves them. */
const FOLD_CELLS = 32;

type Mesh = { vertexArray: WebGLVertexArrayObject | null; buffers: (WebGLBuffer | null)[]; count: number; type: number; width: number; height: number };

/** The unit cube's six faces, each as two triangles of corners with the face's outward normal after them. */
const CUBE = (() => {
  const data: number[] = [];
  for (const [axis, a, b] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]] as const) {
    for (const sign of [1, -1]) {
      const corner = (u: number, v: number) => {
        const at = [0, 0, 0];
        at[axis] = sign;
        at[a] = u;
        at[b] = v;
        const face = [0, 0, 0];
        face[axis] = sign;
        data.push(...at, ...face);
      };
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) corner(u, v);
    }
  }
  return new Float32Array(data);
})();
const FOV = (38 * Math.PI) / 180;
/** Scroll travel for the whole wrap, as a share of the frame's height. */
const TRAVEL_SHARE = 1.4;
const SPIN_SPEED = 0.42;
const PAPER = [0xee / 255, 0xea / 255, 0xe1 / 255] as const;
/** Inside the ball, and the underside of folded paper, which is the same paper turned over and outside. */
const HOLLOW = [0xc9 / 255, 0xc3 / 255, 0xb6 / 255] as const;
const UNDERSIDE = [0xe4 / 255, 0xdf / 255, 0xd4 / 255] as const;
const INK = [0x16 / 255, 0x15 / 255, 0x13 / 255] as const;
/** The box under the gift wrap, plain kraft board. */
const CARDBOARD = [0xb3 / 255, 0x9b / 255, 0x76 / 255] as const;
/** The page beneath comes into focus from this blur, in pixels, as the sheet leaves it. */
const UNDER_BLUR = 10;
/** Under reduced motion the page gives way at once to the finished shape and the page beneath, this far into the wrap's scroll. */
const STILL_SWITCH = 0.05;
/** A keyboard scroll's length; its own rather than the browser's, so a resize partway re-aims it instead of stopping it. */
const GLIDE_MS = 420;
/** Seconds the finished shape takes to reach its full turning speed, and to stop. */
const IDLE_EASE = 0.6;
/** Changing shape on a finished one unwraps it to the flat page and wraps the new one over this many milliseconds; partway, over a share of them. */
const SWAP_MS = 900;
/** A sheet about to show may take a few frames to send while the real page still covers this much of the frame; past it, it sends at once. */
const PAGE_COVERS = 0.85;
/** The page beneath reads in full once it is this far into its reveal; the rest of the reveal only settles it. */
const UNDER_READABLE = 0.45;
/** The scroll left before the wrap, as a share of the frame's height, from which the folded shape's mesh is made ready. */
const READY_SHARE = 1;
/** The longest the sheet waits for an idle moment to repaint, or a shape to ready itself: inside a swap's fade out. */
const READY_WAIT = 150;
const FRAME_MS = 16;
const SHEET_BANDS = 8;
const BANDS_PER_FRAME = 2;
/** Antialiasing samples per pixel, as the browser's own antialiased canvas takes. */
const SAMPLES = 4;
/**
 * From this far into the wrap the canvas covers only what the finished shape can reach, so while it idles the
 * browser clears and composites only that much of the frame. A new canvas size costs a few milliseconds, so it
 * happens only on the way into and out of the end of the wrap.
 */
const SETTLED = 0.85;

function later(run: () => void) {
  if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: READY_WAIT });
  else setTimeout(run, READY_WAIT);
}

/** In the grid the card scrolls itself: down the page, through the wrap, a rest on the shape, and back, then the next shape. */
type ShowLeg = { to: "top" | "end" | "shape"; ms: number; rest: number };
const SHOW_LEGS: readonly ShowLeg[] = [
  { to: "end", ms: 1500, rest: 0 },
  { to: "shape", ms: 2600, rest: 3600 },
  { to: "end", ms: 2400, rest: 0 },
  { to: "top", ms: 1400, rest: 1600 },
];
const FIRST_SHOW_MS = 1200;

function easeOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

type Posed = { kind: "sphere"; pose: Pose } | { kind: FoldShape; pose: FoldPose };

function poseOf(shape: Shape, at: number, frame: Frame, distance: number): Posed {
  return shape === "sphere" ? { kind: shape, pose: poseAt(at, frame, distance) } : { kind: shape, pose: foldPoseAt(shape, at, frame, distance) };
}

type WrapControls = { setShape: (shape: Shape) => void; scrollKey: (key: string) => boolean; stop: () => void };

function startWrap(root: HTMLElement, scroller: HTMLElement, page: HTMLElement, under: HTMLElement, canvas: HTMLCanvasElement, showShape: (shape: Shape) => void): WrapControls {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const on = { signal: listeners.signal };
  const sheetCanvas = document.createElement("canvas");
  // Kept on the CPU: Safari reads a GPU canvas back before every upload, which costs twice as much.
  const sheetContext = sheetCanvas.getContext("2d", { willReadFrequently: true });

  let sphere: SphereProgram | null = null;
  let box: FoldProgram | null = null;
  let envelope: FoldProgram | null = null;
  let core: CoreProgram | null = null;
  let sphereMesh: Mesh | null = null;
  let coreMesh: Mesh | null = null;
  let foldMeshes: Partial<Record<FoldShape, Mesh>> = {};
  let texture: WebGLTexture | null = null;
  let size: CanvasSize | null = null;
  /**
   * Where the drawing is made, antialiased, before only the part of the frame it reaches is resolved onto the canvas:
   * a canvas antialiased by the browser clears and resolves all of itself every frame, however little it shows.
   */
  let target: { framebuffer: WebGLFramebuffer | null; color: WebGLRenderbuffer | null; depth: WebGLRenderbuffer | null; width: number; height: number } | null = null;
  /** The part of the frame the canvas covers once the shape has settled, in drawing-buffer pixels, and the camera that fills it; null while it covers the whole frame. */
  let settled: { left: number; top: number; right: number; bottom: number; shape: Shape; frame: Frame; size: CanvasSize; camera: Float32Array } | null = null;
  let frame: Frame = { width: scroller.clientWidth, height: scroller.clientHeight };
  /** Scroll top where the page's last screen fills the frame, and the scroll the wrap takes after it. */
  let end = 0;
  let travel = frame.height * TRAVEL_SHARE;
  let corner = 0;
  let scrolled = 0;
  let m = 0;
  let measuredPage = 0;
  let spin = 0;
  let idle = 0;
  let shape: Shape = "sphere";
  /** The shape asked for; while it differs from the one drawn, the drawn one unwraps to the flat page, and the new one wraps. */
  let wanted: Shape = "sphere";
  /** How far the drawn shape is wrapped, as a share of the scroll's progress: below 1 only during a swap. */
  let wrapped = 1;
  let canvasOpacity = "";
  let painted = false;
  /** The page's words are newer than the sheet's picture of them; of that picture, how many bands the GPU has. */
  let stale = true;
  let sentBands = SHEET_BANDS;
  let textureWidth = 0;
  let textureHeight = 0;
  let paintedFor = "";
  let readyQueued = false;
  /** Drawing without the sheet: WebGL is missing, or its context was lost and has not come back. */
  let plain = false;
  let drawnClear = false;
  /** The sheet showed last frame; and whether this frame left part of a new sheet still to send. */
  let wasLive = false;
  let owed = false;
  let underWritten = -1;
  /** Whether the paper is hidden behind the sheet, or null once reduced motion has set its opacity directly. */
  let pageHidden: boolean | null = false;
  let showing = false;
  let showIndex = 0;
  let showAt = Infinity;
  let showLeg: { from: number; start: number; leg: ShowLeg } | null = null;
  /** A keyboard scroll under way, its destination read afresh each frame so a resize can't strand it. */
  let keyGlide: { from: number; to: () => number; start: number } | null = null;

  /** The pose for a point of the wrap, kept for the frame so the loop and the draw share it. */
  let posed: { at: number; frame: Frame; shape: Shape; posed: Posed } | null = null;
  function poseFor(at: number): Posed {
    if (posed?.at !== at || posed.frame !== frame || posed.shape !== shape) posed = { at, frame, shape, posed: poseOf(shape, at, frame, viewFor().distance) };
    return posed.posed;
  }

  let view: { frame: Frame; camera: ReturnType<typeof camera> } | null = null;
  function viewFor(): ReturnType<typeof camera> {
    if (view?.frame !== frame) view = { frame, camera: camera(frame, FOV) };
    return view.camera;
  }

  function measure() {
    // A wrap underway keeps its progress through a resize rather than its scroll offset, which would mean another point of it.
    const kept = m > 0 ? m : null;
    frame = { width: scroller.clientWidth, height: scroller.clientHeight };
    travel = frame.height * TRAVEL_SHARE;
    measuredPage = page.offsetHeight;
    end = Math.max(0, measuredPage - frame.height);
    corner = parseFloat(getComputedStyle(scroller).borderTopLeftRadius) || 0;
    root.style.setProperty("--travel", `${travel}px`);
    if (kept !== null) scroller.scrollTop = end + kept * travel;
    readScroll();
    // A scroll under way carries on from where the resize put it, toward its destination as it now stands.
    const now = performance.now();
    if (keyGlide) keyGlide.from = rebase(scrolled, keyGlide.to(), easeOut(Math.min(1, (now - keyGlide.start) / GLIDE_MS)));
    if (showLeg) showLeg.from = rebase(scrolled, scrollTo(showLeg.leg.to), easeInOut(Math.min(1, (now - showLeg.start) / showLeg.leg.ms)));
  }

  /** The start that puts an eased scroll, this far along toward `to`, at `at`. */
  function rebase(at: number, to: number, eased: number): number {
    return eased < 0.999 ? (at - to * eased) / (1 - eased) : at;
  }

  /** The point of the wrap drawn: the scroll's, unless a swap has the shape partway unwrapped. */
  function drawnAt() {
    return m * smoothstep(0, 1, wrapped);
  }

  function readScroll() {
    scrolled = scroller.scrollTop;
    m = travel > 0 ? clamp01((scrolled - end) / travel) : 0;
  }

  /** Asks for the page's words to be drawn into the sheet again, once, in an idle moment or as the fold nears. */
  function paint() {
    stale = true;
    readySoon();
  }

  function nearFold() {
    return scrolled > end - frame.height * READY_SHARE;
  }

  /** What the sheet's picture of the page depends on besides its words. */
  function sheetFor() {
    return `${page.offsetWidth} ${page.offsetHeight} ${frame.width} ${frame.height} ${size?.dpr}`;
  }

  function repaint() {
    if (stale) drawSheet();
    while (sentBands < SHEET_BANDS) sendBand();
  }

  function sheetDone() {
    return !stale && sentBands === SHEET_BANDS;
  }

  /** The old shape is unwrapping: it keeps the old words, and the new ones wait for the flat page. */
  function holding() {
    return wanted !== shape && !plain;
  }

  function drawSheet() {
    if (!sheetContext || !size) return;
    paintSheet(sheetContext, page, end, frame.width, frame.height, size.dpr);
    stale = false;
    sentBands = 0;
    paintedFor = sheetFor();
  }

  /** Sends the GPU the next band of rows of the sheet's picture, so an idle moment never has to take all of it. */
  function sendBand() {
    const gl = glCanvas?.gl;
    if (!gl || !texture) {
      sentBands = SHEET_BANDS;
      return;
    }
    const { width, height } = sheetCanvas;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (width !== textureWidth || height !== textureHeight) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      textureWidth = width;
      textureHeight = height;
    }
    const rows = Math.ceil(height / SHEET_BANDS);
    const top = sentBands * rows;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, top, width, Math.max(0, Math.min(rows, height - top)), gl.RGBA, gl.UNSIGNED_BYTE, sheetCanvas);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    sentBands++;
    if (sentBands < SHEET_BANDS) return;
    gl.generateMipmap(gl.TEXTURE_2D);
    painted = true;
  }

  function writeUnder(amount: number) {
    const rounded = Math.round(smoothstep(0, UNDER_READABLE, amount) * 1000) / 1000;
    if (rounded === underWritten) return;
    underWritten = rounded;
    under.style.opacity = `${rounded}`;
    under.style.visibility = rounded > 0 ? "visible" : "hidden";
    under.style.transform = rounded >= 1 || reduced.matches ? "" : `translate3d(0, ${((1 - rounded) * 16).toFixed(2)}px, 0) scale(${(0.94 + 0.06 * rounded).toFixed(4)})`;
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

  function shareUniforms(gl: WebGL2RenderingContext, uniforms: Uniforms<"uPage" | "uCamera" | "uSheet" | "uDistance" | "uLight" | "uPaper" | "uInk" | "uCorner">, light: number, rounded: number, still: boolean) {
    gl.uniform1i(uniforms.uSheet, 0);
    gl.uniform2f(uniforms.uPage, frame.width, frame.height);
    const { matrix, distance } = viewFor();
    gl.uniformMatrix4fv(uniforms.uCamera, false, settled?.camera ?? matrix);
    gl.uniform1f(uniforms.uDistance, distance);
    gl.uniform1f(uniforms.uLight, still ? 1 : light);
    gl.uniform3f(uniforms.uPaper, ...PAPER);
    gl.uniform3f(uniforms.uInk, ...INK);
    // The frame's corners round the flat page and square off as the paper leaves the frame.
    gl.uniform1f(uniforms.uCorner, corner * rounded);
  }

  function drawSphere(gl: WebGL2RenderingContext, { uniforms }: SphereProgram, pose: Pose, still: boolean) {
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
    shareUniforms(gl, uniforms, pose.light, pose.rounded, still);
  }

  /** Places a folded shape's scene: the same for its paper and, for the box, the board inside. */
  function placeUniforms(gl: WebGL2RenderingContext, uniforms: Uniforms<"uTurned" | "uCenter" | "uRoll" | "uYaw" | "uTilt" | "uScale" | "uShiftY" | "uDepth">, kind: FoldShape, pose: FoldPose, still: boolean, turned: boolean) {
    gl.uniform1f(uniforms.uTurned, turned ? 1 : 0);
    gl.uniform3f(uniforms.uCenter, pose.center.x, pose.center.y, pose.center.z);
    gl.uniform1f(uniforms.uRoll, pose.roll);
    gl.uniform1f(uniforms.uYaw, pose.turn + (still ? 0 : foldYaw(kind, spin, pose.formed)));
    gl.uniform1f(uniforms.uTilt, pose.tilt);
    gl.uniform1f(uniforms.uScale, pose.scale);
    gl.uniform1f(uniforms.uShiftY, pose.shiftY);
    gl.uniform1f(uniforms.uDepth, pose.depth);
  }

  function drawCore(gl: WebGL2RenderingContext, { program, uniforms }: CoreProgram, mesh: Mesh, pose: FoldPose, still: boolean) {
    const layout = boxLayout(frame);
    gl.useProgram(program);
    gl.bindVertexArray(mesh.vertexArray);
    placeUniforms(gl, uniforms, "box", pose, still, layout.turned);
    // A sheet's thickness inside the paper all round, the front just behind it.
    gl.uniform4f(uniforms.uBox, layout.width / 2 - layout.tuck, layout.height / 2 - layout.tuck, layout.depth - 2 * layout.tuck, layout.tuck);
    const { matrix, distance } = viewFor();
    gl.uniformMatrix4fv(uniforms.uCamera, false, settled?.camera ?? matrix);
    gl.uniform1f(uniforms.uDistance, distance);
    gl.uniform1f(uniforms.uLight, still ? 1 : pose.light);
    gl.uniform3f(uniforms.uColor, ...CARDBOARD);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }

  function drawFolded(gl: WebGL2RenderingContext, { uniforms }: FoldProgram, kind: FoldShape, pose: FoldPose, still: boolean) {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = pose.folds;
    if (kind === "box") {
      const layout = boxLayout(frame);
      placeUniforms(gl, uniforms, kind, pose, still, layout.turned);
      gl.uniform4f(uniforms.uLayout, layout.width, layout.height, layout.depth, layout.end);
      gl.uniform4f(uniforms.uLayout2, layout.edge, layout.tuck, 0, 0);
      gl.uniform2f(uniforms.uTucks, Math.max(0, -Math.sin(g)), Math.max(0, -Math.sin(h)));
    } else {
      const layout = envelopeLayout(frame);
      placeUniforms(gl, uniforms, kind, pose, still, layout.turned);
      gl.uniform4f(uniforms.uLayout, layout.across, layout.long, layout.pocket, layout.flap);
      gl.uniform4f(uniforms.uLayout2, layout.corner, layout.crease, 0, 0);
      gl.uniform4f(uniforms.uHems, ...hemUniform(layout));
      const contact = envelopeContact(frame, d);
      gl.uniform4f(uniforms.uContact, contact.strength, contact.from, contact.top, contact.slant);
      gl.uniform3f(uniforms.uContact2, contact.pocket, contact.width, contact.slope);
    }
    gl.uniform4f(uniforms.uFolds, a, b, c, d);
    gl.uniform4f(uniforms.uFolds2, e, f, g, h);
    gl.uniform3f(uniforms.uBackTone, ...UNDERSIDE);
    gl.uniform1f(uniforms.uInside, 0);
    // Folded paper shows its outside, where the words inside barely come through.
    gl.uniform1f(uniforms.uShowThrough, 0.045);
    shareUniforms(gl, uniforms, pose.light, pose.rounded, still);
  }

  /** Where the drawing can reach at `at`, in drawing-buffer pixels from the frame's top left, on whole pixels of the frame. */
  function reachFor(at: number, { pixelWidth, pixelHeight }: CanvasSize): { left: number; top: number; right: number; bottom: number } {
    const { distance } = viewFor();
    if (!isStageReady(shape, frame, distance)) return { left: 0, top: 0, right: pixelWidth, bottom: pixelHeight };
    const reach = stageAt(shape, at, frame, distance);
    // Whole pixels of the frame, where the browser places the canvas, so a canvas over part of it lines up pixel for pixel.
    return {
      left: Math.max(0, Math.round((Math.floor(reach.left) * pixelWidth) / frame.width)),
      top: Math.max(0, Math.round((Math.floor(reach.top) * pixelHeight) / frame.height)),
      right: Math.min(pixelWidth, Math.round((Math.ceil(reach.right) * pixelWidth) / frame.width)),
      bottom: Math.min(pixelHeight, Math.round((Math.ceil(reach.bottom) * pixelHeight) / frame.height)),
    };
  }

  function resetCanvasBounds() {
    canvas.style.translate = "";
    canvas.style.width = "";
    canvas.style.height = "";
  }

  /** Covers the whole frame with the canvas, or once the shape has settled, only what it can reach from there on. */
  function placeCanvas(at: number, size: CanvasSize) {
    const { distance } = viewFor();
    const settling = at >= SETTLED && isStageReady(shape, frame, distance);
    if (settling && settled?.shape === shape && settled.frame === frame && settled.size === size) return;
    if (!settling && !settled) return;
    if (!settling) {
      settled = null;
      canvas.width = size.pixelWidth;
      canvas.height = size.pixelHeight;
      resetCanvasBounds();
      return;
    }
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (let step = SETTLED; step <= 1 + 1e-9; step += 1 / 96) {
      const reach = reachFor(Math.min(step, 1), size);
      left = Math.min(left, reach.left);
      top = Math.min(top, reach.top);
      right = Math.max(right, reach.right);
      bottom = Math.max(bottom, reach.bottom);
    }
    canvas.width = right - left;
    canvas.height = bottom - top;
    const cssX = size.width / size.pixelWidth;
    const cssY = size.height / size.pixelHeight;
    // Keep the layout origin fixed when the drawing buffer crops around the fold.
    canvas.style.translate = `${left * cssX}px ${top * cssY}px`;
    canvas.style.width = `${(right - left) * cssX}px`;
    canvas.style.height = `${(bottom - top) * cssY}px`;
    // The frame's clip space, scaled and moved so this part of it fills the canvas.
    const { matrix } = viewFor();
    const spanX = (right - left) / size.pixelWidth;
    const spanY = (bottom - top) / size.pixelHeight;
    const offsetX = 1 - (left + right) / size.pixelWidth;
    const offsetY = (top + bottom) / size.pixelHeight - 1;
    const camera = new Float32Array(matrix);
    for (let column = 0; column < 4; column++) {
      const w = matrix[column * 4 + 3]!;
      camera[column * 4] = (matrix[column * 4]! + offsetX * w) / spanX;
      camera[column * 4 + 1] = (matrix[column * 4 + 1]! + offsetY * w) / spanY;
    }
    settled = { left, top, right, bottom, shape, frame, size, camera };
  }

  function makeTarget(gl: WebGL2RenderingContext) {
    const made = { framebuffer: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer(), width: 0, height: 0 };
    sizeTarget(gl, made, 1, 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, made.framebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, made.color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, made.depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return made;
  }

  function sizeTarget(gl: WebGL2RenderingContext, made: NonNullable<typeof target>, width: number, height: number) {
    if (made.width === width && made.height === height) return true;
    const samples = Math.min(SAMPLES, gl.getParameter(gl.MAX_SAMPLES));
    gl.bindRenderbuffer(gl.RENDERBUFFER, made.color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, made.depth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    // Storage that didn't fit keeps its old size without losing the context.
    if (gl.getError() === gl.OUT_OF_MEMORY) return false;
    made.width = width;
    made.height = height;
    return true;
  }

  /** Sizes the buffers the shape is drawn into; when they don't fit, the page scrolls on without WebGL, as after a lost context. */
  function fitTarget(gl: WebGL2RenderingContext, width: number, height: number) {
    if (target && sizeTarget(gl, target, width, height)) return true;
    deleteTarget(gl, target);
    target = null;
    plain = true;
    drawPlain();
    loop.sleep();
    return false;
  }

  function deleteTarget(gl: WebGL2RenderingContext, made: typeof target) {
    if (!made) return;
    gl.deleteFramebuffer(made.framebuffer);
    gl.deleteRenderbuffer(made.color);
    gl.deleteRenderbuffer(made.depth);
  }

  /** The whole drawing fades as one, so where paper lies over paper neither shows through the other. */
  function writeOpacity(amount: number) {
    const next = amount >= 1 ? "" : amount.toFixed(3);
    if (next === canvasOpacity) return;
    canvasOpacity = next;
    canvas.style.opacity = next;
  }

  function draw() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !sphere || !box || !envelope || !core || !coreMesh || !target || !size) return;
    owed = false;
    if (!sheetDone() && !holding()) {
      // A sheet already showing can't wait, nor one the page has scrolled too far to stand in for. Otherwise it waits a
      // few frames, the real page scrolling on meanwhile.
      if (wasLive || m * travel > (1 - PAGE_COVERS) * frame.height) repaint();
      else if (nearFold()) {
        if (stale) drawSheet();
        for (let band = 0; band < BANDS_PER_FRAME && sentBands < SHEET_BANDS; band++) sendBand();
        owed = !sheetDone();
      }
    }
    const still = reduced.matches;
    // Under reduced motion one readable state gives way to the other, with no half-faded words in between.
    const fadeOut = m >= STILL_SWITCH ? 1 : 0;
    const arrive = fadeOut;
    const live = m > 0 && painted && (sheetDone() || holding());
    wasLive = live;
    hidePage(live, fadeOut);
    writeOpacity(still ? arrive : 1);
    if (!live) {
      if (nearFold()) ready(gl, shape);
      writeUnder(still ? arrive : 0);
      if (drawnClear) return;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      drawnClear = true;
      return;
    }
    drawnClear = false;
    const at = still ? 1 : drawnAt();
    const current = poseFor(at);
    writeUnder(still ? arrive : current.pose.under);
    const program = current.kind === "sphere" ? sphere : current.kind === "box" ? box : envelope;
    const mesh = current.kind === "sphere" ? sphereMesh : foldMesh(gl, current.kind);
    if (!mesh) return;
    // Only the part of the frame the drawing reaches is cleared, drawn and resolved; the canvas clears the rest itself.
    placeCanvas(at, size);
    const reach = reachFor(at, size);
    const x = Math.max(0, reach.left - (settled?.left ?? 0));
    const right = Math.min(canvas.width, reach.right - (settled?.left ?? 0));
    const bottom = Math.min(canvas.height, reach.bottom - (settled?.top ?? 0));
    const y = canvas.height - bottom;
    const width = Math.max(0, right - x);
    const height = Math.max(0, bottom - Math.max(0, reach.top - (settled?.top ?? 0)));
    if (!fitTarget(gl, size.pixelWidth, size.pixelHeight)) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, y, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    if (current.kind === "box") drawCore(gl, core, coreMesh, current.pose, still);
    gl.useProgram(program.program);
    gl.bindVertexArray(mesh.vertexArray);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (current.kind === "sphere") drawSphere(gl, sphere, current.pose, still);
    else drawFolded(gl, current.kind === "box" ? box : envelope, current.kind, current.pose, still);
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(x, y, x + width, y + height, x, y, x + width, y + height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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

  function uploadCube(gl: WebGL2RenderingContext): Mesh {
    const vertexArray = gl.createVertexArray();
    gl.bindVertexArray(vertexArray);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, CUBE, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindVertexArray(null);
    return { vertexArray, buffers: [buffer], count: CUBE.length / 6, type: gl.FLOAT, width: 0, height: 0 };
  }

  /** Cuts a folded shape's paper and works out its fit ahead of drawing it, so the frame that first needs them needn't. */
  function ready(gl: WebGL2RenderingContext, kind: Shape) {
    if (kind === "sphere") return;
    foldMesh(gl, kind);
    readyFold(kind, frame, viewFor().distance);
  }

  /**
   * Repaints the sheet, and readies each shape for this frame, the chosen one first: a folded one's mesh and fit, then
   * any shape's reach. One job per idle moment, so choosing a shape and scrolling straight into its fold finds it all done.
   */
  function readySoon() {
    if (readyQueued) return;
    readyQueued = true;
    const step = () => {
      const gl = glCanvas?.ready ? glCanvas.gl : null;
      const kind = [wanted, ...SHAPES.map(option => option.id)].find(option => !isReady(option) || !isStageReady(option, frame, viewFor().distance));
      const unsent = sentBands < SHEET_BANDS;
      const sheet = (stale || unsent) && !holding();
      if (!gl || listeners.signal.aborted || (!sheet && !kind)) {
        readyQueued = false;
        return;
      }
      if (sheet && stale) drawSheet();
      else if (sheet) {
        sendBand();
        if (sheetDone()) loop.wake();
      } else if (kind && isReady(kind)) readyStage(kind, frame, viewFor().distance);
      else if (kind) ready(gl, kind);
      later(step);
    };
    later(step);
  }

  function isReady(kind: Shape): boolean {
    if (kind === "sphere") return true;
    const kept = foldMeshes[kind];
    return !!kept && kept.width === frame.width && kept.height === frame.height;
  }

  /**
   * Draws a few vertices with every program under the real draw's state, so the browser finishes building each one now
   * and not when its shape first shows. Each holds the GPU for a moment, so they take a frame apiece; but soon, as one
   * left until other cards' shaders are compiling waits for all of them.
   */
  function warm(gl: WebGL2RenderingContext, plane: Mesh, cube: Mesh) {
    const into = makeTarget(gl);
    const keyed = upload(gl, new Float32Array(6), new Uint32Array([0, 1, 2]), new Float32Array(6));
    const draws = ([[sphere, plane], [box, keyed], [envelope, keyed], [core, cube]] as const).map(([linked, mesh]) => () => {
      if (!linked) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, into.framebuffer);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.useProgram(linked.program);
      gl.bindVertexArray(mesh.vertexArray);
      if (mesh === cube) gl.drawArrays(gl.TRIANGLES, 0, 3);
      else gl.drawElements(gl.TRIANGLES, 3, mesh.type, 0);
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.flush();
    });
    const tidy = () => {
      deleteMesh(gl, keyed);
      deleteTarget(gl, into);
    };
    draws.forEach((draw, i) => setTimeout(() => {
      // Not once the context was lost: the programs went with it, and the draw would land on the page's own canvas.
      if (!listeners.signal.aborted && coreMesh === cube) draw();
    }, i * FRAME_MS));
    setTimeout(tidy, draws.length * FRAME_MS);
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
      scroller.scrollTop = showLeg.from + (scrollTo(showLeg.leg.to) - showLeg.from) * easeInOut(t);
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
    showLeg = { from: scrolled, start: now, leg };
    return 0;
  }

  /**
   * Unwraps the drawn shape back to the flat page, where it takes the new shape's words, and wraps the new one, so the
   * paper always covers what it covered. Asking again partway turns round from wherever it is. A shape barely begun
   * has less to undo, so it takes less time.
   */
  function stepSwap(milliseconds: number): boolean {
    if (wanted === shape && wrapped >= 1) return false;
    const step = (2 * milliseconds) / (SWAP_MS * (0.3 + 0.7 * m));
    if (wanted !== shape) {
      wrapped = Math.max(0, wrapped - step);
      if (wrapped === 0) {
        shape = wanted;
        spin = 0;
        paint();
      }
    } else wrapped = Math.min(1, wrapped + step);
    return true;
  }

  function stepKeyScroll(now: number): boolean {
    if (!keyGlide) return false;
    const t = Math.min(1, (now - keyGlide.start) / GLIDE_MS);
    scroller.scrollTop = keyGlide.from + (keyGlide.to() - keyGlide.from) * easeOut(t);
    if (t >= 1) keyGlide = null;
    return true;
  }

  const loop = visibleLoop(root, (now, delta) => {
    const wait = show(now);
    const keyScrolling = stepKeyScroll(now);
    const swapping = stepSwap(Math.min(delta, 64));
    const seconds = Math.min(delta, 64) / 1000;
    // Only the finished shape idles round, easing in and out, so wherever the scroll stops short of it the pose holds still.
    const resting = m >= RESTING && !reduced.matches;
    if (reduced.matches || m === 0) {
      idle = spin = 0;
    } else {
      const { formed } = poseFor(drawnAt()).pose;
      idle = clamp01(idle + (resting ? seconds : -seconds) / IDLE_EASE);
      spin = formed > 0 ? stepSpin(spin, formed, seconds, SPIN_SPEED * idle) : 0;
    }
    draw();
    if (resting || idle > 0 || swapping || owed || keyScrolling || wait === 0) return true;
    return wait ?? false;
  });

  function withUniforms<Name extends string>(gl: WebGL2RenderingContext, program: WebGLProgram, names: readonly Name[]): Linked<Name> {
    return { program, uniforms: uniformsOf(gl, program, names) };
  }

  function deletePrograms(gl: WebGL2RenderingContext) {
    for (const linked of [sphere, box, envelope, core]) if (linked) gl.deleteProgram(linked.program);
    sphere = box = envelope = core = null;
  }

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 2,
    antialias: false,
    depth: false,
    programs: {
      sphere: [SHEET_VERTEX, SHEET_FRAGMENT],
      box: [BOX_VERTEX, SHEET_FRAGMENT],
      envelope: [ENVELOPE_VERTEX, SHEET_FRAGMENT],
      core: [CORE_VERTEX, CORE_FRAGMENT],
    },
    build: (gl, programs) => {
      sphere = withUniforms(gl, programs.sphere, SPHERE_UNIFORMS);
      box = withUniforms(gl, programs.box, FOLD_UNIFORMS);
      envelope = withUniforms(gl, programs.envelope, FOLD_UNIFORMS);
      core = withUniforms(gl, programs.core, CORE_UNIFORMS);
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
      coreMesh = uploadCube(gl);
      target = makeTarget(gl);
      warm(gl, sphereMesh, coreMesh);
      foldMeshes = {};
      texture = gl.createTexture();
      textureWidth = textureHeight = 0;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const anisotropic = gl.getExtension("EXT_texture_filter_anisotropic");
      if (anisotropic) gl.texParameterf(gl.TEXTURE_2D, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      painted = false;
      plain = false;
      settled = null;
      canvas.style.visibility = "";
      return true;
    },
    sizeFrom: canvas.parentElement ?? canvas,
    resize: next => {
      size = next;
      settled = null;
      resetCanvasBounds();
      // Now rather than on the wrap's first frame, as the browser's own antialiased canvas would be.
      if (glCanvas?.ready && target) fitTarget(glCanvas.gl, next.pixelWidth, next.pixelHeight);
      measure();
      if (glCanvas?.ready && nearFold()) ready(glCanvas.gl, shape);
      paint();
      drawnClear = false;
      draw();
      loop.wake();
    },
    lost: () => {
      sphere = box = envelope = core = null;
      sphereMesh = coreMesh = null;
      target = null;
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
      const wasStill = reduced.matches && m >= STILL_SWITCH;
      // A shorter page clamps the scroll before the observer hears of it; measuring now keeps the wrap's last good progress.
      if (page.offsetHeight !== measuredPage || scroller.clientHeight !== frame.height) measure();
      else readScroll();
      if (plain) drawPlain();
        // Past the cut the reduced-motion drawing is identical at every scroll offset.
      else if (!wasStill || m < STILL_SWITCH) loop.wake();
    },
    { ...on, passive: true },
  );

  // New words already repaint the sheet, which by then has the size they gave the page.
  const layout = new ResizeObserver(() => {
    measure();
    if (sheetFor() !== paintedFor) paint();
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
  reduced.addEventListener(
    "change",
    () => {
      if (reduced.matches && (wanted !== shape || wrapped < 1)) {
        shape = wanted;
        wrapped = 1;
        spin = 0;
        paint();
      }
      keyGlide = null;
      loop.wake();
    },
    on,
  );

  // Any scrolling of the reader's own takes over from a keyboard scroll.
  for (const type of ["wheel", "touchstart", "pointerdown"] as const) scroller.addEventListener(type, () => (keyGlide = null), { ...on, passive: true });

  return {
    scrollKey: key => {
      const page = frame.height * 0.875;
      // A key pressed again before the last scroll lands adds to where that one was going.
      const base = keyGlide ? keyGlide.to() : scrolled;
      const within = (top: number) => Math.min(Math.max(top, 0), end + travel);
      const to = { PageDown: () => within(base + page), PageUp: () => within(base - page), Home: () => 0, End: () => end + travel }[key];
      if (!to) return false;
      if (plain) {
        scroller.scrollTo({ top: to(), behavior: reduced.matches ? "auto" : "smooth" });
        return true;
      }
      if (reduced.matches) {
        keyGlide = null;
        scroller.scrollTop = to();
      } else {
        keyGlide = { from: scrolled, to, start: performance.now() };
        loop.wake();
      }
      return true;
    },
    setShape: next => {
      if (next === wanted) return;
      wanted = next;
      readySoon();
      // On the flat page, without the sheet, or without motion, the change needs no unwrapping.
      if (m === 0 || plain || reduced.matches) {
        wrapped = 1;
        shape = next;
        spin = 0;
        paint();
      }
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
        deleteMesh(gl, coreMesh);
        for (const mesh of Object.values(foldMeshes)) deleteMesh(gl, mesh);
        deleteTarget(gl, target);
        target = null;
        glCanvas.dispose();
      }
      delete root.dataset.still;
      root.removeAttribute("data-showcasing");
    },
  };
}

/**
 * Measures where the chosen option sits in the switch, for its highlight to cut to, and stacks the options when
 * their row won't fit the frame.
 */
function placeHighlight(shapes: HTMLFieldSetElement, index: number, line: HTMLElement) {
  // One row if the labels fit, else two, the last option under the first two, else one under another.
  shapes.removeAttribute("data-stacked");
  if (shapes.scrollWidth > shapes.clientWidth + 1) {
    shapes.setAttribute("data-stacked", "2");
    const cut = Array.from(shapes.querySelectorAll("label > span")).some(name => name.scrollWidth > name.clientWidth + 1);
    if (cut) shapes.setAttribute("data-stacked", "1");
  }
  // Where large text stacks the picker in a small frame, the hint under the shape gives way to it; the heading stays.
  line.removeAttribute("data-crowded");
  if (line.offsetTop + line.offsetHeight > shapes.offsetTop) line.setAttribute("data-crowded", "");
  const chosen = shapes.querySelectorAll("label")[index];
  if (!chosen) return;
  const edges = {
    "--lit-top": chosen.offsetTop,
    "--lit-right": shapes.clientWidth - chosen.offsetLeft - chosen.offsetWidth,
    "--lit-bottom": shapes.clientHeight - chosen.offsetTop - chosen.offsetHeight,
    "--lit-left": chosen.offsetLeft,
  };
  // The fold starts with the last line clear of the picker, including when its options stack.
  shapes.parentElement?.style.setProperty("--picker-height", `${shapes.offsetHeight}px`);
  for (const [name, value] of Object.entries(edges)) shapes.style.setProperty(name, `${value}px`);
}

/**
 * The page keys scroll the frame from the shape picker too: the picker is where the keyboard lands in WebKit, which
 * never focuses a scrolling box of its own, and the fold is reached only by scrolling.
 */
function scrollFrame(event: KeyboardEvent, controls: WrapControls | null) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (controls?.scrollKey(event.key)) event.preventDefault();
}

function PaperMark({ shape }: { shape: Shape }) {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
      {shape === "sphere" && (
        <g transform="rotate(-20 20 20)">
          <circle cx="20" cy="20" r="17" />
          <ellipse cx="20" cy="20" rx="9" ry="17" />
          <ellipse cx="20" cy="20" rx="17" ry="6" />
          <path d="M20 3v34M6 10.4c6 5 22 5 28 0M6 29.6c6 -5 22 -5 28 0" />
        </g>
      )}
      {shape === "box" && (
        <>
          <path d="M20 2 36 11v18L20 38 4 29V11ZM4 11l16 9 16-9M20 20v18" />
          <path d="m12 6.5 16 9v18M28 6.5l-16 9v18" />
        </>
      )}
      {shape === "envelope" && <path d="M2 8h36v24H2zM2 8l18 15L38 8M2 32l14.4-12M38 32 23.6 20" />}
    </svg>
  );
}

export function WrapScroll() {
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const underRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shapesRef = useRef<HTMLFieldSetElement>(null);
  const lineRef = useRef<HTMLParagraphElement>(null);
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

  useLayoutEffect(() => {
    const root = rootRef.current;
    const shapes = shapesRef.current;
    const line = lineRef.current;
    if (!root || !shapes || !line) return;
    const index = SHAPES.findIndex(option => option.id === shape);
    const place = () => placeHighlight(shapes, index, line);
    place();
    // The frame and the labels' words are watched, not the switch: stacking resizes the switch itself.
    const resized = new ResizeObserver(place);
    resized.observe(root);
    shapes.querySelectorAll("label > span").forEach(name => resized.observe(name));
    const done = new AbortController();
    document.fonts.ready.then(() => {
      if (!done.signal.aborted) place();
    });
    return () => {
      done.abort();
      resized.disconnect();
    };
  }, [shape]);

  // After the render, so the page already carries the new shape's words when the sheet repaints them.
  useEffect(() => {
    controls.current?.setShape(shape);
  }, [shape]);

  return (
    <div ref={rootRef} className={styles.root}>
      <div ref={scrollerRef} className={styles.scroller} role="region" aria-label="Wrap Scroll. Scroll inside this frame.">
        <div ref={pageRef} className={styles.page}>
          <div className={styles.cover}>
            <div className={styles.mark}>
              Wrap Scroll
              <span data-rule="" />
              <PaperMark shape={shape} />
            </div>
            <h2 className={styles.hero}>This page is a sheet.</h2>
            <p className={styles.intro}>{copy.intro}</p>
          </div>
          <span className={styles.rule} data-rule="" />
          <p className={styles.verse}>{copy.verse}</p>
          <p className={styles.verse}>Under it, the next page was waiting all along.</p>
          <p className={styles.verse}>{copy.back}</p>
          <span className={styles.rule} data-rule="" />
          <p className={styles.foot}>Keep scrolling ↓</p>
        </div>
        <div className={styles.travel} aria-hidden="true" />
      </div>
      <div className={styles.overlay}>
        <div ref={underRef} className={styles.under}>
          <h2 className={styles.underTitle}>Underneath.</h2>
          <p ref={lineRef} className={styles.underLine}>Scroll up to bring the page back.</p>
        </div>
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      </div>
      <fieldset ref={shapesRef} className={styles.shapes}>
        <legend className={styles.srOnly}>Shape</legend>
        {SHAPES.map(option => (
          <label key={option.id} className={styles.shape}>
            <input
              className={styles.radio}
              type="radio"
              name={name}
              value={option.id}
              checked={shape === option.id}
              onChange={() => setShape(option.id)}
              onKeyDown={event => scrollFrame(event, controls.current)}
              aria-keyshortcuts="PageDown PageUp Home End"
            />
            <span className={styles.name}>{option.label}</span>
          </label>
        ))}
        <span className={styles.lit} aria-hidden="true">
          {SHAPES.map(option => (
            <span key={option.id}>
              <span className={styles.name}>{option.label}</span>
            </span>
          ))}
        </span>
      </fieldset>
    </div>
  );
}
