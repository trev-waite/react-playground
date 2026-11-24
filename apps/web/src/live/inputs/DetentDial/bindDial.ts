import { visibleLoop } from "@/live/kit/visibleLoop";
import { clampDragAngle, detentAngle, detentForKey, dragDetent, drawnAngle, indicatedDetent, nearestDetent, rawAngle } from "./detents";
import { dragDelta, dragSpeed, nearCenter, releaseSpeed } from "./drag";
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

  function draggedDetent(current: Drag) {
    const radius = current.vertical ? Infinity : Math.hypot(current.x - centerX, current.y - centerY);
    return dragDetent(current.raw, detent, radius);
  }

  const loop = visibleLoop(knob, (_, delta) => {
    if (drag) {
      const angle = drawnAngle(drag.raw);
      mark(draggedDetent(drag));
      rotate(reduced.matches ? detentAngle(detent) : angle);
    } else if (motion) {
      elapsed += delta / 1000;
      const sample = sampleMotion(motion, elapsed);
      speed = sample.velocity;
      rotate(sample.angle);
      if (motion.cogged) mark(indicatedDetent(sample.angle, detent));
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

  function locateCenter() {
    if (!drag) return;
    const rect = knob.getBoundingClientRect();
    centerX = rect.left + rect.width / 2;
    centerY = rect.top + rect.height / 2;
  }

  function begin(id: number, device: Drag["device"], x: number, y: number, time: number) {
    motion = undefined;
    speed = 0;
    drag = { id, device, x, y, time, vertical: false, raw: rawAngle(shown), speed: 0 };
    locateCenter();
    drag.vertical = nearCenter({ x: x - centerX, y: y - centerY });
    mark(draggedDetent(drag));
    if (device === "touch") knob.focus({ preventScroll: true });
    knob.setAttribute("data-dragging", "");
    knob.setAttribute("data-moving", "");
  }

  function move(current: Drag, x: number, y: number, time: number) {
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
    stopDrag();
    if (reduced.matches) {
      const next = draggedDetent(current);
      animate(springTo(shown, detentAngle(next)));
      return;
    }
    animate(flingFrom(current.raw, cancelled ? 0 : releaseSpeed(current.speed, time - current.time)));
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
        mark(draggedDetent(drag));
        rotate(detentAngle(detent));
      }
      drag.raw = rawAngle(shown);
      drag.speed = 0;
    } else if (reduced.matches && motion) {
      animate(springTo(shown, motion.target));
    }
  }, options);

  const resize = new ResizeObserver(locateCenter);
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
