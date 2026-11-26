import { visibleLoop } from "@/live/kit/visibleLoop";
import { detentAngle, detentForKey, dragPose, gripAt, nearestDetent, rawAngle, type DragPose } from "./detents";
import { CENTER_RADIUS, dragDelta, dragSpeed, nearCenter, releaseSpeed, tapDetent, withinTapDistance } from "./drag";
import { flingFrom, sampleMotion, springTo, type DialMotion } from "./motion";

const SAME_GRIP_PX = 0.05;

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
  pose: DragPose;
  x: number;
  y: number;
  vertical: boolean;
  tap?: { x: number; y: number; detent: number };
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
  let announcedDetent = initialDetent;
  let displayedDetent = initialDetent;
  let shown = detentAngle(initialDetent);
  let drag: Drag | undefined;
  let motion: DialMotion | undefined;
  let motionStartedAt = 0;
  let elapsed = 0;
  let speed = 0;
  let centerX = 0;
  let centerY = 0;
  let centerDirty = false;

  function announce(next: number) {
    if (next === announcedDetent) return;
    announcedDetent = next;
    const value = next / 2;
    knob.setAttribute("aria-valuenow", String(value));
    knob.setAttribute("aria-valuetext", value.toFixed(1));
  }

  function present(angle: number, next = nearestDetent(angle)) {
    if (angle !== shown) {
      shown = angle;
      const transform = `rotate(${angle}deg)`;
      rim.style.transform = transform;
      index.style.setProperty("--index-angle", `${angle}deg`);
    }
    if (next === displayedDetent) return;
    for (let i = Math.min(displayedDetent, next) + 1; i <= Math.max(displayedDetent, next); i++) {
      ticks[i]?.toggleAttribute("data-filled", i <= next);
    }
    displayedDetent = next;
    readout.textContent = (next / 2).toFixed(1);
  }

  function presentDrag(pose: DragPose) {
    announce(pose.detent);
    present(reduced.matches ? detentAngle(pose.detent) : pose.angle, pose.detent);
  }

  function gripRadius(current: Drag) {
    if (current.vertical) return Infinity;
    const radius = Math.hypot(current.x - centerX, current.y - centerY);
    return Math.max(CENTER_RADIUS, radius);
  }

  const loop = visibleLoop(knob, (now, delta) => {
    if (drag) {
      presentDrag(drag.pose);
    } else if (motion) {
      elapsed += Math.min(delta, Math.max(0, now - motionStartedAt)) / 1000;
      const sample = sampleMotion(motion, elapsed);
      speed = sample.velocity;
      present(sample.angle);
      if (motion.cogged || sample.done) announce(displayedDetent);
      if (sample.done) {
        motion = undefined;
        knob.removeAttribute("data-moving");
      }
    }
    return motion ? true : undefined;
  });

  function animate(next: DialMotion) {
    elapsed = 0;
    motionStartedAt = performance.now();
    speed = next.coastTime ? next.velocity : next.springVelocity;
    motion = next;
    if (reduced.matches || next.target === shown && next.start === next.target) {
      motion = undefined;
      speed = 0;
      present(next.target);
      announce(displayedDetent);
      knob.removeAttribute("data-moving");
      loop.sleep();
      return;
    }
    knob.setAttribute("data-moving", "");
    loop.wake();
  }

  function locateCenter() {
    const rect = knob.getBoundingClientRect();
    centerX = rect.left + rect.width / 2;
    centerY = rect.top + rect.height / 2;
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
    const pose = gripAt(shown);
    drag = { id, device, x, y, time, vertical, pose, tap: { x, y, detent: pose.detent }, speed: 0 };
    announce(pose.detent);
    present(shown, pose.detent);
    if (device === "touch") knob.focus({ preventScroll: true });
    knob.setAttribute("data-dragging", "");
    knob.setAttribute("data-moving", "");
  }

  function move(current: Drag, x: number, y: number, time: number) {
    if (current.tap && !withinTapDistance(current.tap, x, y)) current.tap = undefined;
    const previousCenterX = centerX;
    const previousCenterY = centerY;
    if (centerDirty) locateCenter();
    const shiftX = centerX - previousCenterX;
    const shiftY = centerY - previousCenterY;
    const followsCenter = !current.vertical && (shiftX !== 0 || shiftY !== 0)
      && Math.hypot(x - current.x - shiftX, y - current.y - shiftY) < SAME_GRIP_PX;
    const from = { x: current.x - centerX, y: current.y - centerY };
    const to = { x: x - centerX, y: y - centerY };
    const delta = followsCenter ? 0 : dragDelta(from, to, current.vertical);
    const interval = Math.max(1, time - current.time);
    const previous = current.pose;
    current.x = x;
    current.y = y;
    current.pose = dragPose(previous, delta, gripRadius(current));
    current.speed = dragSpeed(current.speed, current.pose.raw - previous.raw, interval);
    current.time = time;
    loop.wake();
  }

  function stopDrag() {
    const current = drag;
    drag = undefined;
    knob.removeAttribute("data-dragging");
    if (current?.device === "pointer" && knob.hasPointerCapture(current.id)) knob.releasePointerCapture(current.id);
  }

  function release(current: Drag, time: number, end?: { clientX: number; clientY: number }) {
    if (end && current.tap && withinTapDistance(current.tap, end.clientX, end.clientY)) {
      if (centerDirty) locateCenter();
      const point = { x: end.clientX - centerX, y: end.clientY - centerY };
      const next = (current.vertical ? undefined : tapDetent(point)) ?? current.tap.detent;
      stopDrag();
      announce(next);
      animate(springTo(shown, detentAngle(next)));
      return;
    }
    if (end && (end.clientX !== current.x || end.clientY !== current.y)) {
      move(current, end.clientX, end.clientY, time);
    }
    const { pose } = current;
    const velocity = !end || reduced.matches ? 0 : releaseSpeed(current.speed, time - current.time);
    stopDrag();
    presentDrag(pose);
    if (velocity === 0) {
      animate(springTo(shown, detentAngle(pose.detent)));
      return;
    }
    animate(flingFrom(rawAngle(pose.angle), velocity));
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
    release(drag, event.timeStamp, event.type === "pointerup" ? event : undefined);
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
    if (drag?.device !== "touch") return;
    const touch = touchWithId(event.changedTouches, drag.id);
    if (!touch) return;
    release(drag, event.timeStamp, event.type === "touchend" ? touch : undefined);
  }
  knob.addEventListener("touchend", endTouch, options);
  knob.addEventListener("touchcancel", endTouch, options);

  knob.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = detentForKey(event.key, announcedDetent);
    if (next === undefined) return;
    event.preventDefault();
    if (!drag && next === announcedDetent && (!motion || motion.target === detentAngle(next))) return;
    stopDrag();
    const carriedSpeed = motion && !motion.cogged ? speed : 0;
    announce(next);
    animate(springTo(shown, detentAngle(next), carriedSpeed));
  }, options);

  reduced.addEventListener("change", () => {
    if (drag) {
      presentDrag(drag.pose);
      drag.pose = gripAt(shown);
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
