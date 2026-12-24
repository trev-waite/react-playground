import { watchTone } from "@/live/kit/Stage/tone";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { addRipple, driftAt, flowAt, mulberry32, POLE_STRIDE, polesOf, pull, scatter, twist, type Ripple, type Source, type Vector } from "./field";

const MAX_LINES = 6000;
const MIN_SPACING = 7;
const LINE_LENGTH = 6;
const STIFFNESS = 240;
const DAMPING = 15;
const SHAKE_SECONDS = 1.6;
const JITTER = 80;
const LEVELS = [0.16, 0.36, 0.62, 0.92] as const;
const AMBIENT_WAIT_MS = 18;
const SETTLE_SECONDS = 1.2;
const STILL_PULSE_MS = 700;
const HOLD_MS = 240;
const HOLD_SLOP = 8;
const RIPPLE_SECONDS = 2.4;
const RESTING_CURL = 0.9;
const HAND_STRENGTH = 2.2;
const COMB_SLOP = 6;

type ActiveRipple = Ripple & { age: number };

type FlowParts = { stage: HTMLElement; canvas: HTMLCanvasElement; surface: HTMLButtonElement };

export function startFlow({ stage, canvas, surface }: FlowParts) {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const ctx = context;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const random = mulberry32(11);
  const probe: Vector = { x: 0, y: 0 };
  const push: Vector = { x: 0, y: 0 };
  const resting: Source[] = [0, 1].map(() => ({ x: 0, y: 0, angle: 0, length: 0, strength: 1, curl: RESTING_CURL }));
  const hand: Source = { x: 0, y: 0, angle: 0, length: 0, strength: 0, curl: 0 };
  const sources = [...resting, hand];
  const ripples: ActiveRipple[] = [];
  const pointer = { x: 0, y: 0, headingX: 1, headingY: 0, present: false };
  let width = 0;
  let height = 0;
  let span = 1;
  let reference = 1;
  let points = new Float32Array(0);
  const poles = new Float64Array(sources.length * 2 * POLE_STRIDE);
  let poleCount = 0;
  let unitX = new Float32Array(0);
  let unitY = new Float32Array(0);
  let spin = new Float32Array(0);
  let strength = new Float32Array(0);
  let shiftX = new Float32Array(0);
  let shiftY = new Float32Array(0);
  let level = new Uint8Array(0);
  let clock = 0;
  let shake = 0;
  let settleUntil = 0;
  let stirred = false;
  let held = false;
  let releasedHold = false;
  let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | undefined;
  let pulse: { x: number; y: number; until: number } | undefined;
  let opened = false;
  let ink = "#1b1c1f";
  let touch: { id: number; startX: number; startY: number; combing: boolean } | undefined;

  function placeSources() {
    resting.forEach((source, index) => {
      const drift = driftAt(clock, index);
      source.x = drift.x * width;
      source.y = drift.y * height;
      source.angle = drift.angle;
    });
  }

  function aim(index: number, out: Vector): number {
    const x = points[index * 2]!;
    const y = points[index * 2 + 1]!;
    flowAt(poles, poleCount, x, y, out);
    let lift = 0;
    push.x = 0;
    push.y = 0;
    for (const ripple of ripples) lift = Math.max(lift, addRipple(ripple, x, y, out, push));
    shiftX[index] = push.x;
    shiftY[index] = push.y;
    return lift;
  }

  function step(seconds: number, settle: boolean) {
    poleCount = polesOf(sources, poles);
    shake = Math.max(0, shake - seconds / SHAKE_SECONDS);
    const jitter = shake * JITTER;
    for (let index = 0; index < spin.length; index++) {
      const lift = aim(index, probe);
      const magnitude = Math.sqrt(probe.x * probe.x + probe.y * probe.y);
      const felt = pull(magnitude, reference);
      strength[index] = felt + lift;
      level[index] = Math.min(LEVELS.length - 1, Math.floor((felt + lift) * LEVELS.length));
      if (settle) {
        if (magnitude > 0) {
          unitX[index] = probe.x / magnitude;
          unitY[index] = probe.y / magnitude;
        }
        continue;
      }
      let ux = unitX[index]!;
      let uy = unitY[index]!;
      const torque = STIFFNESS * felt * twist(ux, uy, probe.x, probe.y);
      let speed = spin[index]!;
      speed += (torque - DAMPING * speed + (jitter > 0 ? (random() - 0.5) * jitter : 0)) * seconds;
      spin[index] = speed;
      const turn = speed * seconds;
      const nextX = ux - uy * turn;
      const nextY = uy + ux * turn;
      const norm = 1 / Math.sqrt(nextX * nextX + nextY * nextY);
      ux = nextX * norm;
      uy = nextY * norm;
      unitX[index] = ux;
      unitY[index] = uy;
    }
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    ctx.lineCap = "butt";
    for (let pass = 0; pass < LEVELS.length; pass++) {
      ctx.globalAlpha = LEVELS[pass]!;
      ctx.beginPath();
      for (let index = 0; index < spin.length; index++) {
        if (level[index] !== pass) continue;
        const half = (LINE_LENGTH * (0.7 + 0.7 * strength[index]!)) / 2;
        const dx = unitX[index]! * half;
        const dy = unitY[index]! * half;
        const x = points[index * 2]! + shiftX[index]!;
        const y = points[index * 2 + 1]! + shiftY[index]!;
        ctx.moveTo(x - dx, y - dy);
        ctx.lineTo(x + dx, y + dy);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function easeHand(seconds: number): boolean {
    const goal = pointer.present ? HAND_STRENGTH : 0;
    const next = goal + (hand.strength - goal) * Math.exp(-seconds * (pointer.present ? 7 : 2.5));
    hand.strength = Math.abs(next - goal) < 0.01 ? goal : next;
    hand.x = pointer.x;
    hand.y = pointer.y;
    hand.angle = Math.atan2(pointer.headingY, pointer.headingX);
    return hand.strength !== goal;
  }

  function ageRipples(seconds: number) {
    for (let index = ripples.length - 1; index >= 0; index--) {
      const ripple = ripples[index]!;
      ripple.age += seconds;
      const progress = ripple.age / RIPPLE_SECONDS;
      if (progress >= 1) {
        ripples.splice(index, 1);
        continue;
      }
      ripple.radius = span * 0.75 * (1 - (1 - progress) ** 1.6);
      ripple.fade = (1 - progress) ** 1.5;
      ripple.strength = reference * 8 * ripple.fade;
    }
  }

  const loop = visibleLoop(canvas, (now, delta) => {
    const seconds = Math.min(delta, 50) / 1000;
    if (!opened || held) return undefined;
    if (reduced.matches) {
      easeHand(1);
      const showPulse = pulse !== undefined && now < pulse.until;
      ripples.length = 0;
      if (pulse && showPulse) ripples.push({ x: pulse.x, y: pulse.y, radius: span * 0.22, width: span * 0.045, strength: reference * 8, fade: 1, age: 0 });
      else pulse = undefined;
      step(0, true);
      draw();
      ripples.length = 0;
      return pulse ? Math.max(16, pulse.until - now) : undefined;
    }
    clock += seconds;
    placeSources();
    const handMoving = easeHand(seconds);
    ageRipples(seconds);
    step(seconds, false);
    draw();
    if (handMoving || stirred || ripples.length > 0 || shake > 0) settleUntil = clock + SETTLE_SECONDS;
    stirred = false;
    return clock < settleUntil ? true : AMBIENT_WAIT_MS;
  });

  function rippleAt(x: number, y: number) {
    if (reduced.matches) {
      pulse = { x, y, until: performance.now() + STILL_PULSE_MS };
      loop.wake();
      return;
    }
    if (ripples.length > 3) ripples.shift();
    ripples.push({ x, y, radius: 0, width: span * 0.045, strength: 0, fade: 1, age: 0 });
    loop.wake();
  }

  function resize(nextWidth: number, nextHeight: number) {
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    const ratio = Math.min(1.5, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    span = Math.max(1, Math.min(width, height * 1.6));
    const length = Math.max(40, span * 0.13);
    for (const source of sources) source.length = length;
    hand.length = length * 0.8;
    reference = 0.35 / (length * length);
    const spacing = Math.max(MIN_SPACING, Math.sqrt((width * height) / MAX_LINES));
    points = scatter(width, height, spacing, random);
    const count = points.length / 2;
    unitX = new Float32Array(count);
    unitY = new Float32Array(count);
    spin = new Float32Array(count);
    strength = new Float32Array(count);
    shiftX = new Float32Array(count);
    shiftY = new Float32Array(count);
    level = new Uint8Array(count);
    placeSources();
    if (opened || reduced.matches) {
      step(0, true);
    } else {
      for (let index = 0; index < count; index++) {
        const turn = random() * Math.PI;
        unitX[index] = Math.cos(turn);
        unitY[index] = Math.sin(turn);
      }
      step(0, false);
    }
    draw();
  }

  const observer = new ResizeObserver(entries => {
    const box = entries[entries.length - 1]?.contentRect;
    if (box) resize(Math.round(box.width), Math.round(box.height));
  });
  observer.observe(stage);

  const stopTone = watchTone(stage, dark => {
    ink = dark ? "#e3e5e8" : "#1b1c1f";
    if (width) draw();
  });

  function local(clientX: number, clientY: number) {
    const bounds = stage.getBoundingClientRect();
    const scale = bounds.width / Math.max(1, width);
    return { x: (clientX - bounds.left) / scale, y: (clientY - bounds.top) / scale };
  }

  function comb(clientX: number, clientY: number) {
    const point = local(clientX, clientY);
    if (pointer.present) {
      const dx = point.x - pointer.x;
      const dy = point.y - pointer.y;
      const moved = Math.hypot(dx, dy);
      if (moved > 0.5) {
        const blend = Math.min(1, moved / 24);
        pointer.headingX += (dx / moved - pointer.headingX) * blend;
        pointer.headingY += (dy / moved - pointer.headingY) * blend;
      }
    }
    pointer.x = point.x;
    pointer.y = point.y;
    pointer.present = true;
    stirred = true;
    loop.wake();
  }

  function leave() {
    if (!pointer.present) return;
    pointer.present = false;
    loop.wake();
  }

  function pressAt(x: number, y: number) {
    cancelPress();
    releasedHold = false;
    press = { x, y, timer: setTimeout(freeze, HOLD_MS) };
  }

  function pressMoved(x: number, y: number) {
    if (!press || Number.isNaN(press.x) || Math.hypot(x - press.x, y - press.y) <= HOLD_SLOP) return;
    cancelPress();
    releasedHold = true;
  }

  function cancelPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press = undefined;
  }

  function freeze() {
    press = undefined;
    held = true;
    stage.setAttribute("data-held", "");
  }

  function release(clickFollows: boolean): boolean {
    cancelPress();
    if (!held) return false;
    held = false;
    releasedHold = clickFollows;
    stage.removeAttribute("data-held");
    loop.wake();
    return true;
  }

  surface.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch" || event.button !== 0) return;
    surface.setPointerCapture(event.pointerId);
    pressAt(event.clientX, event.clientY);
  }, options);
  surface.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") {
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= COMB_SLOP) cancelPress();
      return;
    }
    pressMoved(event.clientX, event.clientY);
    if (!held) comb(event.clientX, event.clientY);
  }, options);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    surface.addEventListener(type, event => {
      if (event.pointerType === "touch") return;
      release(event.type === "pointerup");
      if (event.type === "pointercancel") releasedHold = false;
      const bounds = surface.getBoundingClientRect();
      const outside = event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
      if (outside) leave();
    }, options);
  }
  surface.addEventListener("pointerleave", event => {
    if (event.pointerType !== "touch" && event.buttons === 0) leave();
  }, options);
  surface.addEventListener("keydown", event => {
    if (event.key === "Enter") releasedHold = false;
    if (event.key === " " && !event.repeat) pressAt(Number.NaN, Number.NaN);
  }, options);
  surface.addEventListener("keyup", event => {
    if (event.key === " ") release(true);
  }, options);
  surface.addEventListener("blur", () => release(false), options);
  surface.addEventListener("click", event => {
    if (releasedHold) {
      releasedHold = false;
      return;
    }
    if (event.detail === 0) {
      rippleAt(width / 2, height / 2);
      return;
    }
    const point = local(event.clientX, event.clientY);
    rippleAt(point.x, point.y);
  }, options);

  surface.addEventListener("touchstart", event => {
    const first = event.changedTouches[0];
    if (touch || !first || event.touches.length !== 1) return;
    touch = { id: first.identifier, startX: first.clientX, startY: first.clientY, combing: false };
    pressAt(first.clientX, first.clientY);
  }, { ...options, passive: true });
  surface.addEventListener("touchmove", event => {
    if (!touch) return;
    const current = Array.from(event.touches).find(item => item.identifier === touch?.id);
    if (!current) return;
    if (held) {
      event.preventDefault();
      return;
    }
    pressMoved(current.clientX, current.clientY);
    if (!touch.combing) {
      const dx = Math.abs(current.clientX - touch.startX);
      const dy = Math.abs(current.clientY - touch.startY);
      if (dx < COMB_SLOP && dy < COMB_SLOP) return;
      cancelPress();
      if (dy >= dx) {
        touch = undefined;
        return;
      }
      touch.combing = true;
      stage.setAttribute("data-combing", "");
    }
    event.preventDefault();
    comb(current.clientX, current.clientY);
  }, { ...options, passive: false });
  const endTouch = (event: TouchEvent) => {
    if (event.touches.length === 0 && release(false) && event.cancelable) event.preventDefault();
    if (!touch || !Array.from(event.changedTouches).some(item => item.identifier === touch?.id)) return;
    if (touch.combing && event.cancelable) event.preventDefault();
    if (touch.combing) leave();
    touch = undefined;
    stage.removeAttribute("data-combing");
  };
  surface.addEventListener("touchend", endTouch, options);
  surface.addEventListener("touchcancel", endTouch, options);

  reduced.addEventListener("change", () => loop.wake(), options);

  return {
    open() {
      if (opened) return;
      opened = true;
      if (reduced.matches) {
        loop.wake();
        return;
      }
      shake = 1;
      loop.wake();
    },
    stop() {
      cancelPress();
      listeners.abort();
      observer.disconnect();
      stopTone();
      loop.stop();
    },
  };
}
