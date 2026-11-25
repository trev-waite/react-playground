import { visibleLoop } from "@/live/kit/visibleLoop";
import { DETENT_STEP, clampDragAngle, detentAngle, detentForKey, dragPose, nearestDetent, rawAngle, rawGripAngle } from "./detents";
import { CENTER_RADIUS, dragDelta, dragSpeed, nearCenter, releaseSpeed } from "./drag";
import { flingFrom, sampleMotion, springTo, type DialMotion } from "./motion";

type DialParts = {
  knob: HTMLElement;
  rim: HTMLElement;
  index: HTMLElement;
  readout: HTMLElement;
  ticks: HTMLElement[];
};

type Drag = {
  id: number;
  device: "pointer" | "touch";
  raw: number;
  x: number;
  y: number;
  vertical: boolean;
  speed: number;
  time: number;
};

function touchWithId(touches: TouchList, id: number): Touch | undefined {
  for (let index = 0; index < touches.length; index++) {
    const touch = touches[index];
    if (touch?.identifier === id) return touch;
  }
}

export function bindDial({ knob, rim, index, readout, ticks }: DialParts, initialDetent: number): () => void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const touchOptions = { ...options, passive: false };
  let detent = initialDetent;
  let shown = detentAngle(detent);
  let drag: Drag | undefined;
  let motion: DialMotion | undefined;
  let elapsed = 0;
  let speed = 0;
  let centerX = 0;
  let centerY = 0;
  let centerDirty = false;

  function mark(next: number) {
    if (next === detent) return;
    for (let i = Math.min(detent, next) + 1; i <= Math.max(detent, next); i++) {
      ticks[i]?.toggleAttribute("data-filled", i <= next);
    }
    detent = next;
    const value = detent / 2;
    knob.setAttribute("aria-valuenow", String(value));
    const text = value.toFixed(1);
    knob.setAttribute("aria-valuetext", text);
    readout.textContent = text;
  }

  function rotate(angle: number) {
    if (angle === shown) return;
    shown = angle;
    const transform = `rotate(${angle}deg)`;
    rim.style.transform = transform;
    index.style.transform = transform;
  }

  function gripRadius(current: Drag) {
    if (current.vertical) return Infinity;
    const radius = Math.hypot(current.x - centerX, current.y - centerY);
    return Math.max(CENTER_RADIUS, radius);
  }

  const loop = visibleLoop(knob, (_, delta) => {
    if (drag) {
      const { detent: next, angle } = dragPose(drag.raw, detent, gripRadius(drag));
      mark(next);
      rotate(reduced.matches ? detentAngle(detent) : angle);
    } else if (motion) {
      elapsed += delta / 1000;
      const sample = sampleMotion(motion, elapsed);
      speed = sample.velocity;
      rotate(sample.angle);
      if (motion.cogged) mark(nearestDetent(sample.angle));
      if (sample.done) {
        mark(nearestDetent(motion.target));
        motion = undefined;
        knob.removeAttribute("data-moving");
      }
    }
    return motion ? true : undefined;
  });

  function animate(next: DialMotion) {
    elapsed = 0;
    speed = next.coastTime ? next.velocity : next.springVelocity;
    motion = next;
    if (reduced.matches || next.target === shown && next.start === next.target) {
      motion = undefined;
      speed = 0;
      mark(nearestDetent(next.target));
      rotate(next.target);
      knob.removeAttribute("data-moving");
      loop.sleep();
      return;
    }
    knob.setAttribute("data-moving", "");
    loop.wake();
  }

  function locateCenter(current?: Drag) {
    const rect = knob.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (current) {
      current.x += x - centerX;
      current.y += y - centerY;
    }
    centerX = x;
    centerY = y;
    centerDirty = false;
  }

  function invalidateCenter() {
    if (drag) centerDirty = true;
  }

  function begin(id: number, device: Drag["device"], x: number, y: number, time: number) {
    motion = undefined;
    speed = 0;
    locateCenter();
    const vertical = nearCenter({ x: x - centerX, y: y - centerY });
    drag = { id, device, x, y, time, vertical, raw: 0, speed: 0 };
    if (Math.abs(shown - detentAngle(detent)) > DETENT_STEP / 2) mark(nearestDetent(shown));
    drag.raw = rawGripAngle(shown, detent, gripRadius(drag));
    if (device === "touch") knob.focus({ preventScroll: true });
    knob.setAttribute("data-dragging", "");
    knob.setAttribute("data-moving", "");
  }

  function move(current: Drag, x: number, y: number, time: number) {
    if (centerDirty) locateCenter(current);
    const from = { x: current.x - centerX, y: current.y - centerY };
    const to = { x: x - centerX, y: y - centerY };
    const delta = dragDelta(from, to, current.vertical);
    const interval = Math.max(1, time - current.time);
    const nextRaw = clampDragAngle(current.raw + delta);
    current.speed = dragSpeed(current.speed, nextRaw - current.raw, interval);
    current.raw = nextRaw;
    current.x = x;
    current.y = y;
    current.time = time;
    loop.wake();
  }

  function stopDrag() {
    const current = drag;
    drag = undefined;
    knob.removeAttribute("data-dragging");
    if (current?.device === "pointer" && knob.hasPointerCapture(current.id)) knob.releasePointerCapture(current.id);
  }

  function release(current: Drag, time: number, cancelled = false) {
    const next = reduced.matches ? dragPose(current.raw, detent, gripRadius(current)).detent : detent;
    const velocity = cancelled || reduced.matches ? 0 : releaseSpeed(current.speed, time - current.time);
    stopDrag();
    if (velocity === 0) {
      animate(springTo(shown, detentAngle(next)));
      return;
    }
    animate(flingFrom(rawAngle(shown), velocity));
  }

  knob.addEventListener("pointerdown", event => {
    if (drag || event.pointerType === "touch" || event.button !== 0) return;
    knob.setPointerCapture(event.pointerId);
    begin(event.pointerId, "pointer", event.clientX, event.clientY, event.timeStamp);
  }, options);
  knob.addEventListener("pointermove", event => {
    if (drag?.device !== "pointer" || drag.id !== event.pointerId) return;
    move(drag, event.clientX, event.clientY, event.timeStamp);
  }, options);
  function endPointer(event: PointerEvent) {
    if (drag?.device !== "pointer" || drag.id !== event.pointerId) return;
    release(drag, event.timeStamp, event.type !== "pointerup");
  }
  knob.addEventListener("pointerup", endPointer, options);
  knob.addEventListener("pointercancel", endPointer, options);
  knob.addEventListener("lostpointercapture", endPointer, options);

  knob.addEventListener("touchstart", event => {
    const touch = event.changedTouches[0];
    if (drag || !touch || event.touches.length !== 1) return;
    event.preventDefault();
    begin(touch.identifier, "touch", touch.clientX, touch.clientY, event.timeStamp);
  }, touchOptions);
  knob.addEventListener("touchmove", event => {
    if (drag?.device !== "touch") return;
    event.preventDefault();
    const touch = touchWithId(event.touches, drag.id);
    if (touch) move(drag, touch.clientX, touch.clientY, event.timeStamp);
  }, touchOptions);
  function endTouch(event: TouchEvent) {
    if (drag?.device !== "touch" || !touchWithId(event.changedTouches, drag.id)) return;
    release(drag, event.timeStamp, event.type === "touchcancel");
  }
  knob.addEventListener("touchend", endTouch, options);
  knob.addEventListener("touchcancel", endTouch, options);

  knob.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = detentForKey(event.key, detent);
    if (next === undefined) return;
    event.preventDefault();
    if (!drag && next === detent && (!motion || motion.target === detentAngle(next))) return;
    stopDrag();
    const carriedSpeed = motion && !motion.cogged ? speed : 0;
    mark(next);
    animate(springTo(shown, detentAngle(next), carriedSpeed));
  }, options);

  reduced.addEventListener("change", () => {
    if (drag) {
      if (reduced.matches) {
        mark(dragPose(drag.raw, detent, gripRadius(drag)).detent);
        rotate(detentAngle(detent));
      }
      drag.raw = rawGripAngle(shown, detent, gripRadius(drag));
      drag.speed = 0;
    } else if (reduced.matches && motion) {
      animate(springTo(shown, motion.target));
    }
  }, options);

  window.addEventListener("resize", invalidateCenter, options);
  window.addEventListener("scroll", invalidateCenter, { ...options, capture: true, passive: true });
  const resize = new ResizeObserver(invalidateCenter);
  resize.observe(knob);
  loop.wake();
  return () => {
    listeners.abort();
    resize.disconnect();
    stopDrag();
    loop.stop();
    knob.removeAttribute("data-moving");
  };
}
