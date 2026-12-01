import { visibleLoop } from "@/live/kit/visibleLoop";
import { POINTS, project, reachToward, SLICES, sliceHeight, type Pose } from "./form";

const INK = "#f4f6ff";
const IDLE_SPIN = 0.16;
const REST_PITCH = 0.44;
const SWAY = 0.06;
const FRICTION = 2.2;
const MAX_THROW = 4;
const PULSE_SECONDS = 1.6;
const AMBIENT_WAIT_MS = 18;
const DRAG_SLOP = 5;
const KEY_TURN = 0.35;
const STILL_PULSE_MS = 700;
const WIDEST_REACH = 1.66;
const EDGE = 12;
const RELEASE_STILL_MS = 80;
const GRAB_SLOP = 16;
const THIN_BELOW = 130;
const FULL_ABOVE = 170;

type FormParts = { stage: HTMLElement; canvas: HTMLCanvasElement; surface: HTMLButtonElement };

type Drag = {
  id: number;
  device: "pointer" | "touch";
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  onForm: boolean;
  turning: boolean;
};

export function startForm({ stage, canvas, surface }: FormParts) {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const ctx = context;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const screen = new Float32Array(SLICES * POINTS * 2);
  const fullVisible = new Uint8Array(SLICES * POINTS);
  const thinVisible = new Uint8Array(SLICES * POINTS);
  const pose: Pose = { yaw: 0.6, pitch: REST_PITCH, time: 0, pulse: 2, swell: 0 };
  let tilt = REST_PITCH;
  let width = 0;
  let height = 0;
  let scale = 1;
  let yawSpeed = IDLE_SPIN;
  let tiltSpeed = 0;
  let pulseAge = Infinity;
  let stillPulseUntil = 0;
  let drag: Drag | undefined;
  let suppressClick = false;

  function fullness() {
    return Math.min(1, Math.max(0, (scale - THIN_BELOW) / (FULL_ABOVE - THIN_BELOW)));
  }

  function strokeSlices(visible: Uint8Array, stride: number, weight: number, centerX: number, centerY: number) {
    const facing = Math.sin(pose.pitch);
    for (let slice = SLICES - 1; slice >= 0; slice -= stride) {
      const depth = (sliceHeight(slice) * facing + 1) / 2;
      ctx.globalAlpha = (0.5 + 0.45 * depth) * weight;
      ctx.beginPath();
      const first = slice * POINTS;
      for (let step = 0; step <= POINTS; step++) {
        const point = first + (step % POINTS);
        const previous = first + ((step + POINTS - 1) % POINTS);
        if (!visible[point]) continue;
        const x = centerX + screen[point * 2]! * scale;
        const y = centerY + screen[point * 2 + 1]! * scale;
        if (step > 0 && visible[previous]) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
  }

  function draw(full: number) {
    ctx.clearRect(0, 0, width, height);
    const centerX = width / 2;
    const centerY = height / 2;
    const floor = centerY + scale * 1.12;
    const shadow = ctx.createRadialGradient(centerX, floor, 0, centerX, floor, scale * 0.9);
    shadow.addColorStop(0, "rgba(6, 16, 64, 0.32)");
    shadow.addColorStop(1, "rgba(6, 16, 64, 0)");
    ctx.save();
    ctx.translate(centerX, floor);
    ctx.scale(1, 0.18);
    ctx.translate(-centerX, -floor);
    ctx.fillStyle = shadow;
    ctx.fillRect(centerX - scale, floor - scale, scale * 2, scale * 2);
    ctx.restore();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (full < 1) strokeSlices(thinVisible, 2, 1 - full, centerX, centerY);
    if (full > 0) strokeSlices(fullVisible, 1, full, centerX, centerY);
    ctx.globalAlpha = 1;
  }

  function render() {
    const full = fullness();
    if (full < 1) project(pose, screen, thinVisible, 2);
    if (full > 0) project(pose, screen, fullVisible, 1);
    draw(full);
  }

  const loop = visibleLoop(canvas, (now, delta) => {
    const seconds = Math.min(delta, 50) / 1000;
    if (reduced.matches) {
      pose.time = 0;
      pose.pitch = tilt;
      pose.swell = now < stillPulseUntil ? 1 : 0;
      pose.pulse = 0;
      render();
      return pose.swell > 0 ? Math.max(16, stillPulseUntil - now) : undefined;
    }
    pose.time += seconds;
    if (!drag?.turning) {
      const decay = Math.exp(-FRICTION * seconds);
      pose.yaw += IDLE_SPIN * seconds + ((yawSpeed - IDLE_SPIN) * (1 - decay)) / FRICTION;
      tilt += (tiltSpeed * (1 - decay)) / FRICTION;
      yawSpeed = IDLE_SPIN + (yawSpeed - IDLE_SPIN) * decay;
      tiltSpeed *= decay;
    }
    pose.pitch = tilt + SWAY * Math.sin(pose.time * 0.31);
    pulseAge += seconds;
    const progress = pulseAge / PULSE_SECONDS;
    pose.swell = progress < 1 ? Math.sin(Math.PI * Math.min(1, progress * 1.4)) ** 2 * (1 - progress) + (1 - progress) * 0.2 : 0;
    pose.pulse = 1.15 - 2.3 * progress;
    render();
    const flung = Math.abs(yawSpeed - IDLE_SPIN) > 0.02 || Math.abs(tiltSpeed) > 0.02;
    return drag?.turning || flung || progress < 1 ? true : AMBIENT_WAIT_MS;
  });

  function sendPulse() {
    if (reduced.matches) stillPulseUntil = performance.now() + STILL_PULSE_MS;
    else pulseAge = 0;
    loop.wake();
  }

  function resize(nextWidth: number, nextHeight: number) {
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    scale = Math.max(1, Math.min(width / 2 - EDGE, height / 2 - EDGE) / WIDEST_REACH);
    render();
  }

  const observer = new ResizeObserver(entries => {
    const box = entries[entries.length - 1]?.contentRect;
    if (box) resize(Math.round(box.width), Math.round(box.height));
  });
  observer.observe(stage);

  function radiansPerPixel() {
    const bounds = stage.getBoundingClientRect();
    return Math.PI / Math.max(144, Math.min(bounds.width, bounds.height * 0.77, 430));
  }

  function turnBy(x: number, y: number, time: number, current: Drag) {
    const perPixel = radiansPerPixel();
    const turn = (x - current.lastX) * perPixel;
    const lift = (y - current.lastY) * perPixel;
    const interval = Math.max(12, time - current.lastTime);
    pose.yaw += turn;
    tilt += lift;
    yawSpeed = Math.max(-MAX_THROW, Math.min(MAX_THROW, (turn / interval) * 1000));
    tiltSpeed = Math.max(-MAX_THROW, Math.min(MAX_THROW, (lift / interval) * 1000));
    current.lastX = x;
    current.lastY = y;
    current.lastTime = time;
    loop.wake();
  }

  function onForm(clientX: number, clientY: number) {
    const bounds = stage.getBoundingClientRect();
    const ratio = bounds.width / Math.max(1, width);
    const dx = (clientX - bounds.left) / ratio - width / 2;
    const dy = (clientY - bounds.top) / ratio - height / 2;
    return Math.hypot(dx, dy) <= reachToward(screen, Math.atan2(dy, dx)) * scale + GRAB_SLOP;
  }

  function begin(id: number, device: Drag["device"], x: number, y: number, time: number) {
    suppressClick = false;
    drag = { id, device, startX: x, startY: y, lastX: x, lastY: y, lastTime: time, onForm: device === "pointer" || onForm(x, y), turning: false };
  }

  function decide(current: Drag, x: number, y: number): boolean {
    if (current.turning) return true;
    const dx = Math.abs(x - current.startX);
    const dy = Math.abs(y - current.startY);
    if (dx < DRAG_SLOP && dy < DRAG_SLOP) return false;
    if (!current.onForm && dy >= dx) {
      drag = undefined;
      return false;
    }
    current.turning = true;
    stage.setAttribute("data-turning", "");
    return true;
  }

  function end(current: Drag, time: number, clickFollows: boolean) {
    drag = undefined;
    stage.removeAttribute("data-turning");
    if (current.turning && (time - current.lastTime > RELEASE_STILL_MS || reduced.matches)) {
      yawSpeed = reduced.matches ? 0 : IDLE_SPIN;
      tiltSpeed = 0;
    }
    suppressClick = current.turning && clickFollows;
    loop.wake();
  }

  surface.addEventListener("pointerdown", event => {
    if (drag || event.pointerType === "touch" || event.button !== 0) return;
    surface.setPointerCapture(event.pointerId);
    begin(event.pointerId, "pointer", event.clientX, event.clientY, event.timeStamp);
  }, options);
  surface.addEventListener("pointermove", event => {
    if (drag?.device !== "pointer" || drag.id !== event.pointerId) return;
    if (decide(drag, event.clientX, event.clientY)) turnBy(event.clientX, event.clientY, event.timeStamp, drag);
  }, options);
  const endPointer = (event: PointerEvent) => {
    if (drag?.device === "pointer" && drag.id === event.pointerId) end(drag, event.timeStamp, event.type === "pointerup");
  };
  surface.addEventListener("pointerup", endPointer, options);
  surface.addEventListener("pointercancel", endPointer, options);
  surface.addEventListener("lostpointercapture", endPointer, options);

  surface.addEventListener("touchstart", event => {
    const touch = event.changedTouches[0];
    if (drag || !touch || event.touches.length !== 1) return;
    begin(touch.identifier, "touch", touch.clientX, touch.clientY, event.timeStamp);
  }, { ...options, passive: true });
  surface.addEventListener("touchmove", event => {
    if (drag?.device !== "touch") return;
    const current = drag;
    const touch = Array.from(event.touches).find(item => item.identifier === current.id);
    if (!touch) return;
    if (current.onForm && event.cancelable) event.preventDefault();
    if (!decide(current, touch.clientX, touch.clientY)) return;
    if (event.cancelable) event.preventDefault();
    turnBy(touch.clientX, touch.clientY, event.timeStamp, current);
  }, { ...options, passive: false });
  const endTouch = (event: TouchEvent) => {
    if (drag?.device !== "touch") return;
    const current = drag;
    if (!Array.from(event.changedTouches).some(item => item.identifier === current.id)) return;
    if (current.turning && event.cancelable) event.preventDefault();
    end(current, event.timeStamp, false);
  };
  surface.addEventListener("touchend", endTouch, options);
  surface.addEventListener("touchcancel", endTouch, options);

  surface.addEventListener("click", event => {
    if (event.detail === 0) suppressClick = false;
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    sendPulse();
  }, options);

  surface.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const turns: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const turn = turns[event.key];
    if (!turn) return;
    event.preventDefault();
    if (reduced.matches) {
      pose.yaw += turn[0] * KEY_TURN;
      tilt += turn[1] * KEY_TURN;
    } else {
      yawSpeed += turn[0] * KEY_TURN * FRICTION;
      tiltSpeed += turn[1] * KEY_TURN * FRICTION;
    }
    loop.wake();
  }, options);

  reduced.addEventListener("change", () => loop.wake(), options);
  loop.wake();

  return {
    stop() {
      listeners.abort();
      observer.disconnect();
      loop.stop();
    },
  };
}
