import { useEffect, useRef } from "react";
import { createFlick } from "@/live/kit/flick";
import { FULLSCREEN_VERTEX, linkProgram, showLive, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { glide, watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { createSlab, insideSlab, resizeSlab, slabHalf, stepSlab, stillSlab, toLocal, toWorld, type Hold, type Point, type Slab } from "./slab";
import { BACKDROP_FRAGMENT, GLASS_FRAGMENT } from "./shader";
import styles from "./GlassTile.module.css";

const UNIFORMS = ["uSize", "uDpr", "uCenter", "uAngle", "uHalf", "uCorner", "uLean", "uBlur", "uSpinBlur", "uSamples", "uGround", "uShade", "uBackdrop"] as const;
const SHUTTER_SECONDS = 1 / 80;
const MAX_FLING = 2600;
const NUDGE_SPEED = 460;
const NUDGE_STEP = 24;
/** In a grid, a hand carries the tile a little way and back by this point, off centre so it turns as it goes. */
const SHOW_GRIP = { x: 0.35, y: -0.45 } as const;
const SHOW_MS = 2200;
const SHOW_PAUSE_MS = 1400;

const GROUND = [0x24 / 255, 0x48 / 255, 0xd8 / 255] as const;
const SHADE = [0x04 / 255, 0x09 / 255, 0x1c / 255] as const;

type Grip = { id: number; hold: Hold };
type Carry = { local: Point; from: Point; to: Point; at: number };

function startGlass(root: HTMLElement, surface: HTMLButtonElement, canvas: HTMLCanvasElement) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let program: WebGLProgram | null = null;
  let vertexArray: WebGLVertexArrayObject | null = null;
  let backdropProgram: WebGLProgram | null = null;
  let backdrop: WebGLTexture | null = null;
  let backdropTarget: WebGLFramebuffer | null = null;
  let uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  let slab: Slab | null = null;
  let size: CanvasSize | null = null;
  let grip: Grip | null = null;
  let showing = false;
  let carry: Carry | null = null;
  let nextShowAt = 0;
  let showSide = 1;
  const flick = createFlick();

  function draw() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !program || !uniforms || !slab || !size) return;
    const motion = !reduced.matches;
    const blurX = motion ? slab.vx * SHUTTER_SECONDS : 0;
    const blurY = motion ? slab.vy * SHUTTER_SECONDS : 0;
    const spinBlur = motion ? slab.spin * SHUTTER_SECONDS : 0;
    const sweep = Math.hypot(blurX, blurY) + Math.abs(spinBlur) * slab.half;
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.useProgram(program);
    gl.bindVertexArray(vertexArray);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, backdrop);
    gl.uniform1i(uniforms.uBackdrop, 0);
    gl.uniform2f(uniforms.uSize, size.width, size.height);
    gl.uniform1f(uniforms.uDpr, size.dpr);
    gl.uniform2f(uniforms.uCenter, slab.x, slab.y);
    gl.uniform1f(uniforms.uAngle, slab.angle);
    gl.uniform1f(uniforms.uHalf, slab.half);
    gl.uniform1f(uniforms.uCorner, slab.corner);
    gl.uniform2f(uniforms.uLean, motion ? slab.leanX : 0, motion ? slab.leanY : 0);
    gl.uniform2f(uniforms.uBlur, blurX, blurY);
    gl.uniform1f(uniforms.uSpinBlur, spinBlur);
    gl.uniform1i(uniforms.uSamples, sweep < 1.5 ? 1 : Math.min(8, Math.ceil(sweep / 3) + 1));
    gl.uniform3f(uniforms.uGround, ...GROUND);
    gl.uniform3f(uniforms.uShade, ...SHADE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function paintBackdrop(next: CanvasSize) {
    const gl = glCanvas?.gl;
    if (!gl || !backdropProgram || !backdrop || !backdropTarget) return;
    gl.bindTexture(gl.TEXTURE_2D, backdrop);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, next.pixelWidth, next.pixelHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, backdropTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, backdrop, 0);
    gl.viewport(0, 0, next.pixelWidth, next.pixelHeight);
    gl.useProgram(backdropProgram);
    gl.uniform2f(gl.getUniformLocation(backdropProgram, "uSize"), next.width, next.height);
    gl.uniform1f(gl.getUniformLocation(backdropProgram, "uDpr"), next.dpr);
    gl.uniform3f(gl.getUniformLocation(backdropProgram, "uGround"), ...GROUND);
    gl.bindVertexArray(vertexArray);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function tick(now: number, elapsed: number) {
    if (!slab || !size) return;
    if (reduced.matches) {
      if (grip) {
        const anchor = toWorld(slab, grip.hold.local);
        slab.x += grip.hold.target.x - anchor.x;
        slab.y += grip.hold.target.y - anchor.y;
        resizeSlab(slab, slab.half, size.width, size.height);
      }
      stillSlab(slab);
      draw();
      return;
    }
    const moving = stepSlab(slab, elapsed / 1000, size.width, size.height, grip?.hold ?? carried(now));
    if (!moving) stillSlab(slab);
    draw();
    if (moving) {
      nextShowAt = now + SHOW_PAUSE_MS;
      return true;
    }
    if (!showing) return;
    if (now < nextShowAt) return nextShowAt - now;
    carryAcross(now);
    return true;
  }

  function carried(now: number): Hold | null {
    if (!carry) return null;
    const t = (now - carry.at) / SHOW_MS;
    if (t >= 1) {
      carry = null;
      return null;
    }
    return { local: carry.local, target: glide(carry.from, carry.to, t) };
  }

  function carryAcross(now: number) {
    if (!slab || !size) return;
    const reach = Math.min(size.width * 0.12, slab.half * 0.8);
    const lift = Math.min(size.height * 0.04, slab.half * 0.2);
    const local = { x: SHOW_GRIP.x * slab.half, y: SHOW_GRIP.y * slab.half };
    const from = toWorld(slab, local);
    const to = { x: from.x + size.width / 2 + reach * showSide - slab.x, y: from.y + size.height / 2 - lift * showSide - slab.y };
    carry = { local, from, to, at: now };
    showSide = -showSide;
  }

  const loop = visibleLoop(surface, tick, {
    onVisibleChange(visible) {
      carry = null;
      if (visible) nextShowAt = performance.now() + SHOW_PAUSE_MS;
    },
  });

  function letGo() {
    if (!grip) return;
    const { id } = grip;
    grip = null;
    delete surface.dataset.dragging;
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }

  const glCanvas = startGlCanvas(canvas, {
    depth: false,
    maxDpr: 2,
    build: gl => {
      program = linkProgram(gl, FULLSCREEN_VERTEX, GLASS_FRAGMENT);
      backdropProgram = linkProgram(gl, FULLSCREEN_VERTEX, BACKDROP_FRAGMENT);
      backdrop = gl.createTexture();
      backdropTarget = gl.createFramebuffer();
      if (!program || !backdropProgram || !backdrop || !backdropTarget) return false;
      gl.bindTexture(gl.TEXTURE_2D, backdrop);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      vertexArray = gl.createVertexArray();
      uniforms = uniformsOf(gl, program, UNIFORMS);
      gl.disable(gl.DEPTH_TEST);
      return true;
    },
    resize: next => {
      size = next;
      const half = slabHalf(next.width, next.height);
      slab ??= createSlab(next.width / 2, next.height / 2, half);
      resizeSlab(slab, half, next.width, next.height);
      carry = null;
      paintBackdrop(next);
      draw();
      showLive(root, surface, true);
      loop.wake();
    },
    lost: () => {
      program = null;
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

  function pointIn(event: PointerEvent): Point {
    const box = canvas.getBoundingClientRect();
    const scale = size ? size.width / Math.max(1, box.width) : 1;
    return { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * scale };
  }

  function down(event: PointerEvent) {
    if (!slab || !glCanvas?.ready || grip || !event.isPrimary || event.button !== 0) return;
    const point = pointIn(event);
    if (!insideSlab(slab, point, 6)) return;
    grip = { id: event.pointerId, hold: { local: toLocal(slab, point), target: point } };
    flick.reset({ ...point, at: event.timeStamp });
    surface.setPointerCapture(event.pointerId);
    surface.dataset.dragging = "";
    loop.wake();
  }

  function move(event: PointerEvent) {
    if (!slab) return;
    const point = pointIn(event);
    if (!grip) {
      if (event.pointerType === "mouse") surface.toggleAttribute("data-over", insideSlab(slab, point, 6));
      return;
    }
    if (grip.id !== event.pointerId) return;
    grip.hold.target = point;
    flick.add({ ...point, at: event.timeStamp });
    loop.wake();
  }

  function end(event: PointerEvent) {
    if (!slab || grip?.id !== event.pointerId) return;
    letGo();
    if (!reduced.matches && event.type === "pointerup") {
      const fling = flick.velocity(event.timeStamp, MAX_FLING);
      slab.vx += (fling.x - slab.vx) * 0.55;
      slab.vy += (fling.y - slab.vy) * 0.55;
    }
    loop.wake();
  }

  function leave() {
    if (!grip) delete surface.dataset.over;
  }

  function holdPage(event: TouchEvent) {
    if (event.touches.length > 1) letGo();
    else if (grip && event.cancelable) event.preventDefault();
  }

  function key(event: KeyboardEvent) {
    if (!slab || !size) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    const [dx, dy] = direction as [number, number];
    if (reduced.matches) {
      slab.x += dx * NUDGE_STEP;
      slab.y += dy * NUDGE_STEP;
      resizeSlab(slab, slab.half, size.width, size.height);
    } else {
      slab.vx += dx * NUDGE_SPEED;
      slab.vy += dy * NUDGE_SPEED;
      slab.spin += (dx - dy) * 0.6;
    }
    loop.wake();
  }

  const stopShowing = watchShowcase(surface, next => {
    showing = next;
    carry = null;
    nextShowAt = performance.now() + SHOW_PAUSE_MS;
    if (program) loop.wake();
  });
  const motionChanged = () => loop.wake();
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
    stopShowing();
    reduced.removeEventListener("change", motionChanged);
    surface.removeEventListener("pointerdown", down);
    surface.removeEventListener("pointermove", move);
    surface.removeEventListener("pointerup", end);
    surface.removeEventListener("pointercancel", end);
    surface.removeEventListener("lostpointercapture", end);
    surface.removeEventListener("pointerleave", leave);
    surface.removeEventListener("touchmove", holdPage);
    surface.removeEventListener("keydown", key);
    const gl = glCanvas.gl;
    gl.deleteProgram(program);
    gl.deleteProgram(backdropProgram);
    gl.deleteTexture(backdrop);
    gl.deleteFramebuffer(backdropTarget);
    gl.deleteVertexArray(vertexArray);
    glCanvas.dispose();
    delete root.dataset.live;
    delete root.dataset.still;
    delete surface.dataset.dragging;
    delete surface.dataset.over;
  };
}

export function GlassTile() {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    if (!root || !surface || !canvas) return;
    return startGlass(root, surface, canvas);
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={surfaceRef}
        type="button"
        className={styles.surface}
        disabled
        aria-label="A thick glass tile lying on a field of glowing dots. Drag it by any part and throw it, or slide it with the arrow keys."
      >
        <span className={styles.dots} aria-hidden="true" />
        <span className={styles.still} aria-hidden="true" />
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      </button>
    </div>
  );
}
