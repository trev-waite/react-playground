import { useEffect, useRef } from "react";
import { createFlick } from "@/live/kit/flick";
import { FULLSCREEN_VERTEX, linkProgram, showLive, startGlCanvas, uniformsOf, type CanvasSize } from "@/live/kit/glCanvas";
import { glide, watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import {
  blendOf,
  createPair,
  nudgeOrb,
  orbAtPoint,
  orbRadius,
  placePair,
  radiusOf,
  releaseOrb,
  settlePair,
  showcasePoses,
  snapPair,
  stepPair,
  type Hold,
  type Pair,
  type Point,
} from "./pair";
import { ORBS_FRAGMENT } from "./shader";
import styles from "./Orbs.module.css";

const UNIFORMS = ["uSize", "uDpr", "uOrbA", "uOrbB", "uAlong", "uRadius", "uBlend", "uBlurA", "uBlurB", "uSamples", "uGround", "uFocus"] as const;
const SHUTTER_SECONDS = 1 / 75;
const MAX_FLING = 3000;
const NUDGE_SPEED = 480;
const NUDGE_STEP = 24;
const GROUND = [0, 0, 0] as const;
/** In a grid, a hand draws the orbs together for this long, and apart again after a pause. */
const SHOW_JOIN_MS = 1800;
const SHOW_PART_MS = 1600;
const SHOW_PAUSE_MS = 1200;

type Grab = { id: number; index: 0 | 1; offset: Point; target: Point };
type Carry = { from: [Point, Point]; to: [Point, Point]; at: number; ms: number };

function startOrbs(root: HTMLElement, surface: HTMLButtonElement, canvas: HTMLCanvasElement, status: HTMLElement) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let program: WebGLProgram | null = null;
  let vertexArray: WebGLVertexArrayObject | null = null;
  let uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  let pair: Pair | null = null;
  let size: CanvasSize | null = null;
  let grab: Grab | null = null;
  let active: 0 | 1 = 0;
  let showing = false;
  let carry: Carry | null = null;
  let nextShowAt = 0;
  let together = false;
  const flick = createFlick();

  function draw() {
    const gl = glCanvas?.gl;
    if (!gl || !glCanvas?.ready || !program || !uniforms || !pair || !size) return;
    const [a, b] = pair.orbs;
    const shutter = reduced.matches ? 0 : SHUTTER_SECONDS;
    const radius = radiusOf(pair);
    const blurLength = Math.max(Math.hypot(a.vx, a.vy), Math.hypot(b.vx, b.vy)) * shutter;
    const reach = radius * 2.4 + blurLength;
    const left = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach) * size.dpr));
    const right = Math.min(size.pixelWidth, Math.ceil((Math.max(a.x, b.x) + reach) * size.dpr));
    const top = Math.max(0, Math.floor((Math.min(a.y, b.y) - reach) * size.dpr));
    const bottom = Math.min(size.pixelHeight, Math.ceil((Math.max(a.y, b.y) + reach) * size.dpr));
    gl.viewport(0, 0, size.pixelWidth, size.pixelHeight);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(GROUND[0], GROUND[1], GROUND[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (right <= left || bottom <= top) return;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(left, size.pixelHeight - bottom, right - left, bottom - top);
    gl.useProgram(program);
    gl.bindVertexArray(vertexArray);
    gl.uniform2f(uniforms.uSize, size.width, size.height);
    gl.uniform1f(uniforms.uDpr, size.dpr);
    gl.uniform4f(uniforms.uOrbA, a.x, a.y, Math.cos(a.axis), Math.sin(a.axis));
    gl.uniform4f(uniforms.uOrbB, b.x, b.y, Math.cos(b.axis), Math.sin(b.axis));
    gl.uniform2f(uniforms.uAlong, 1 + a.stretch, 1 + b.stretch);
    gl.uniform1f(uniforms.uRadius, radius);
    gl.uniform1f(uniforms.uBlend, blendOf(pair));
    gl.uniform2f(uniforms.uBlurA, a.vx * shutter, a.vy * shutter);
    gl.uniform2f(uniforms.uBlurB, b.vx * shutter, b.vy * shutter);
    gl.uniform1i(uniforms.uSamples, blurLength < 1.5 ? 1 : Math.min(8, Math.ceil(blurLength / 3) + 1));
    gl.uniform3f(uniforms.uGround, ...GROUND);
    gl.uniform2f(uniforms.uFocus, active, surface.matches(":focus-visible") ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function tick(now: number, elapsed: number) {
    if (!pair || !size) return;
    if (reduced.matches) {
      if (grab) {
        const orb = pair.orbs[grab.index];
        orb.x = grab.target.x;
        orb.y = grab.target.y;
      }
      settlePair(pair);
      snapPair(pair);
      placePair(pair, size.width, size.height);
      draw();
      return;
    }
    const moving = stepPair(pair, elapsed / 1000, size.width, size.height, grab ? { index: grab.index, target: grab.target } : carried(now));
    if (!moving) settlePair(pair);
    draw();
    if (moving) {
      nextShowAt = now + SHOW_PAUSE_MS;
      return true;
    }
    if (!showing) return;
    if (now < nextShowAt) return nextShowAt - now;
    carryOn(now);
    return true;
  }

  function carried(now: number): Hold[] | null {
    if (!carry) return null;
    const t = (now - carry.at) / carry.ms;
    if (t >= 1) {
      carry = null;
      return null;
    }
    const { from, to } = carry;
    return [
      { index: 0, target: glide(from[0], to[0], t) },
      { index: 1, target: glide(from[1], to[1], t) },
    ];
  }

  function carryOn(now: number) {
    if (!pair || !size) return;
    together = !together;
    const poses = showcasePoses(pair, size.width, size.height);
    const [a, b] = pair.orbs;
    carry = { from: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], to: together ? poses.together : poses.apart, at: now, ms: together ? SHOW_JOIN_MS : SHOW_PART_MS };
  }

  const loop = visibleLoop(surface, tick, {
    onVisibleChange(visible) {
      carry = null;
      if (visible) nextShowAt = performance.now() + SHOW_PAUSE_MS;
    },
  });

  function letGo() {
    if (!grab) return;
    const { id } = grab;
    grab = null;
    delete surface.dataset.dragging;
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }

  const glCanvas = startGlCanvas(canvas, {
    maxDpr: 3,
    build: gl => {
      program = linkProgram(gl, FULLSCREEN_VERTEX, ORBS_FRAGMENT);
      if (!program) return false;
      vertexArray = gl.createVertexArray();
      uniforms = uniformsOf(gl, program, UNIFORMS);
      gl.disable(gl.DEPTH_TEST);
      return true;
    },
    resize: next => {
      size = next;
      const radius = orbRadius(next.width, next.height);
      if (!pair) pair = createPair(next.width, next.height, radius);
      pair.radius = radius;
      placePair(pair, next.width, next.height);
      carry = null;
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
    if (!pair || !glCanvas?.ready || grab || !event.isPrimary || event.button !== 0) return;
    const point = pointIn(event);
    const index = orbAtPoint(pair, point);
    if (index === -1) return;
    const orb = pair.orbs[index];
    active = index;
    grab = { id: event.pointerId, index, offset: { x: point.x - orb.x, y: point.y - orb.y }, target: { x: orb.x, y: orb.y } };
    flick.reset({ ...point, at: event.timeStamp });
    surface.setPointerCapture(event.pointerId);
    surface.dataset.dragging = "";
    loop.wake();
  }

  function move(event: PointerEvent) {
    if (!pair) return;
    const point = pointIn(event);
    if (!grab) {
      if (event.pointerType === "mouse") surface.toggleAttribute("data-over", orbAtPoint(pair, point) >= 0);
      return;
    }
    if (grab.id !== event.pointerId) return;
    grab.target = { x: point.x - grab.offset.x, y: point.y - grab.offset.y };
    flick.add({ ...point, at: event.timeStamp });
    loop.wake();
  }

  function end(event: PointerEvent) {
    if (!pair || grab?.id !== event.pointerId) return;
    const { index } = grab;
    letGo();
    if (!reduced.matches) releaseOrb(pair.orbs[index], event.type === "pointerup" ? flick.velocity(event.timeStamp, MAX_FLING) : { x: 0, y: 0 });
    loop.wake();
  }

  function leave() {
    if (!grab) delete surface.dataset.over;
  }

  function holdPage(event: TouchEvent) {
    if (event.touches.length > 1) letGo();
    else if (grab && event.cancelable) event.preventDefault();
  }

  function key(event: KeyboardEvent) {
    if (!pair || !size) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      active = active === 0 ? 1 : 0;
      const [chosen, other] = active === 0 ? pair.orbs : [pair.orbs[1], pair.orbs[0]];
      status.textContent = `${chosen.x <= other.x ? "Left" : "Right"} orb selected`;
      draw();
      return;
    }
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    const [dx, dy] = direction as [number, number];
    const orb = pair.orbs[active];
    if (reduced.matches) {
      orb.x += dx * NUDGE_STEP;
      orb.y += dy * NUDGE_STEP;
      placePair(pair, size.width, size.height);
    } else {
      nudgeOrb(orb, dx * NUDGE_SPEED, dy * NUDGE_SPEED);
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
  const focusChanged = () => draw();
  reduced.addEventListener("change", motionChanged);
  surface.addEventListener("focus", focusChanged);
  surface.addEventListener("blur", focusChanged);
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
    surface.removeEventListener("focus", focusChanged);
    surface.removeEventListener("blur", focusChanged);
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
    gl.deleteVertexArray(vertexArray);
    glCanvas.dispose();
    delete root.dataset.live;
    delete root.dataset.still;
    delete surface.dataset.dragging;
    delete surface.dataset.over;
  };
}

export function Orbs() {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    const status = statusRef.current;
    if (!root || !surface || !canvas || !status) return;
    return startOrbs(root, surface, canvas, status);
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={surfaceRef}
        type="button"
        className={styles.surface}
        disabled
        aria-label="Two orbs. Drag one into the other and they flow together; pull one away and they part. Arrow keys roll an orb, and Space switches which one."
      >
        <span className={styles.still} aria-hidden="true" />
        <span className={styles.still} aria-hidden="true" />
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      </button>
      <span ref={statusRef} className={styles.status} aria-live="polite" />
    </div>
  );
}
