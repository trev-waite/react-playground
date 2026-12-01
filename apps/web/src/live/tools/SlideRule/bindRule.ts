import { visibleLoop } from "@/live/kit/visibleLoop";
import { sampleGlide, type Glide } from "./glide";
import { clamp, formatReading, indexValue, readRule, SLIDE_MAX, SLIDE_MIN, stepCursor, stepSlide } from "./reading";

export type RuleParts = {
  rule: HTMLElement;
  track: HTMLElement;
  slide: HTMLElement;
  cursor: HTMLElement;
  factor: HTMLElement;
  multiplier: HTMLElement;
  product: HTMLElement;
  equals: HTMLElement;
};

type RuleSetting = { slide: number; cursor: number };

type Part = "slide" | "cursor";

type Motion = { spring: Glide; elapsed: number };

type Gesture = {
  id: number;
  device: "pointer" | "touch";
  part: Part;
  tap: Part | undefined;
  startX: number;
  startY: number;
  from: number;
  left: number;
  width: number;
  decided: boolean;
};

const DRAG_SLOP = 4;
const TOUCH_SLOP = 10;
const OPEN_DELAY_MS = 120;
const CURSOR_LAG_MS = 220;

const SLIDE_TRAVEL = "(100cqw - 2 * var(--rule-margin))";

function touchWithId(touches: TouchList, id: number): Touch | undefined {
  for (let index = 0; index < touches.length; index++) {
    const touch = touches[index];
    if (touch?.identifier === id) return touch;
  }
}

export function bindRule(parts: RuleParts, target: RuleSetting) {
  const { rule, track, slide, cursor } = parts;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const touchOptions = { ...options, passive: false };
  const value: Record<Part, number> = { slide: 0, cursor: 0 };
  const shown: Record<Part, number> = { slide: Number.NaN, cursor: Number.NaN };
  const motion: Partial<Record<Part, Motion>> = {};
  const waits: ReturnType<typeof setTimeout>[] = [];
  let gesture: Gesture | undefined;
  let readout = "";

  function present() {
    if (value.slide !== shown.slide) {
      shown.slide = value.slide;
      slide.style.translate = `calc(${value.slide} * ${SLIDE_TRAVEL}) 0`;
      slide.setAttribute("aria-valuenow", value.slide.toFixed(4));
    }
    if (value.cursor !== shown.cursor) {
      shown.cursor = value.cursor;
      cursor.style.translate = `calc(var(--rule-margin) + ${value.cursor} * ${SLIDE_TRAVEL} - 50%) 0`;
      cursor.setAttribute("aria-valuenow", value.cursor.toFixed(4));
    }
    const { factor, multiplier, product, exact } = readRule(value.slide, value.cursor);
    const next = `${factor}|${multiplier}|${product}|${exact}|${value.cursor.toFixed(3)}`;
    if (next === readout) return;
    readout = next;
    parts.factor.textContent = formatReading(factor);
    parts.multiplier.textContent = multiplier === undefined ? "–" : formatReading(multiplier);
    parts.product.textContent = product === undefined ? "–" : formatReading(product);
    parts.equals.textContent = exact ? "=" : "≈";
    parts.equals.setAttribute("aria-label", exact ? "equals" : "is about");
    slide.setAttribute("aria-valuetext", `${value.slide < 0 ? "Right" : "Left"} index at ${formatReading(indexValue(value.slide))}`);
    const onC = multiplier === undefined ? "off the slide" : `${formatReading(multiplier)} on C`;
    cursor.setAttribute("aria-valuetext", `Reads ${formatReading(10 ** value.cursor)} on D, ${onC}`);
  }

  function settle() {
    if (gesture || motion.slide || motion.cursor) rule.setAttribute("data-moving", "");
    else rule.removeAttribute("data-moving");
  }

  const loop = visibleLoop(rule, (_now, delta) => {
    for (const part of ["slide", "cursor"] as const) {
      const current = motion[part];
      if (!current) continue;
      current.elapsed += Math.min(delta, 64) / 1000;
      const sample = sampleGlide(current.spring, current.elapsed);
      value[part] = sample.value;
      if (sample.done) motion[part] = undefined;
    }
    present();
    settle();
    return motion.slide || motion.cursor ? true : undefined;
  });

  function velocityOf(part: Part): number {
    const current = motion[part];
    if (!current) return 0;
    return sampleGlide(current.spring, current.elapsed).velocity;
  }

  function glideTo(part: Part, to: number) {
    if (reduced.matches) {
      motion[part] = undefined;
      value[part] = to;
      present();
      settle();
      return;
    }
    motion[part] = { spring: { from: value[part], to, velocity: velocityOf(part) }, elapsed: 0 };
    settle();
    loop.wake();
  }

  function place(part: Part, to: number) {
    motion[part] = undefined;
    value[part] = to;
    loop.wake();
  }

  function cursorAt(clientX: number, left: number, width: number): number {
    return clamp((clientX - left) / width, 0, 1);
  }

  function cancelOpening() {
    waits.forEach(clearTimeout);
    waits.length = 0;
  }

  function begin(id: number, device: Gesture["device"], element: EventTarget | null, x: number, y: number): Gesture {
    if (device === "pointer") cancelOpening();
    const bounds = track.getBoundingClientRect();
    const onCursor = element instanceof Node && cursor.contains(element);
    const onSlide = !onCursor && element instanceof Node && slide.contains(element);
    const part: Part = onSlide ? "slide" : "cursor";
    const tap: Part = "cursor";
    if (device === "pointer" && (onSlide || onCursor)) motion[part] = undefined;
    const next: Gesture = { id, device, part, tap, startX: x, startY: y, from: value[part], left: bounds.left, width: Math.max(1, bounds.width), decided: false };
    if (!onCursor && !onSlide && device === "pointer") {
      glideTo("cursor", cursorAt(x, bounds.left, bounds.width));
      next.tap = undefined;
      next.decided = true;
      next.from = Number.NaN;
    }
    gesture = next;
    return next;
  }

  function decide(current: Gesture, x: number, y: number): boolean {
    if (current.decided) return true;
    const dx = Math.abs(x - current.startX);
    const dy = Math.abs(y - current.startY);
    const slop = current.device === "touch" ? TOUCH_SLOP : DRAG_SLOP;
    if (dx < slop && dy < slop) return false;
    if (current.device === "touch" && dy >= dx) {
      gesture = undefined;
      return false;
    }
    if (current.device === "touch") {
      cancelOpening();
      motion[current.part] = undefined;
      current.from = value[current.part];
      current.startX = x;
    }
    current.decided = true;
    current.tap = undefined;
    rule.setAttribute("data-dragging", current.part);
    settle();
    return true;
  }

  function move(current: Gesture, x: number) {
    if (Number.isNaN(current.from)) {
      place("cursor", cursorAt(x, current.left, current.width));
      return;
    }
    const next = current.from + (x - current.startX) / current.width;
    place(current.part, current.part === "slide" ? clamp(next, SLIDE_MIN, SLIDE_MAX) : clamp(next, 0, 1));
  }

  function end(current: Gesture, x: number | undefined) {
    gesture = undefined;
    rule.removeAttribute("data-dragging");
    if (current.tap && x !== undefined) {
      cancelOpening();
      glideTo("cursor", cursorAt(x, current.left, current.width));
    }
    if (current.device === "pointer" && rule.hasPointerCapture(current.id)) rule.releasePointerCapture(current.id);
    settle();
  }

  rule.addEventListener("pointerdown", event => {
    if (gesture || event.pointerType === "touch" || event.button !== 0) return;
    event.preventDefault();
    rule.setPointerCapture(event.pointerId);
    const started = begin(event.pointerId, "pointer", event.target, event.clientX, event.clientY);
    (started.part === "slide" ? slide : cursor).focus({ preventScroll: true });
    if (started.decided) {
      rule.setAttribute("data-dragging", started.part);
      settle();
    }
  }, options);
  rule.addEventListener("pointermove", event => {
    if (gesture?.device !== "pointer" || gesture.id !== event.pointerId) return;
    if (decide(gesture, event.clientX, event.clientY)) move(gesture, event.clientX);
  }, options);
  function endPointer(event: PointerEvent) {
    if (gesture?.device !== "pointer" || gesture.id !== event.pointerId) return;
    end(gesture, event.type === "pointerup" ? event.clientX : undefined);
  }
  rule.addEventListener("pointerup", endPointer, options);
  rule.addEventListener("pointercancel", endPointer, options);
  rule.addEventListener("lostpointercapture", endPointer, options);

  rule.addEventListener("touchstart", event => {
    const touch = event.changedTouches[0];
    if (gesture || !touch || event.touches.length !== 1) return;
    begin(touch.identifier, "touch", event.target, touch.clientX, touch.clientY);
  }, touchOptions);
  rule.addEventListener("touchmove", event => {
    if (gesture?.device !== "touch") return;
    const touch = touchWithId(event.touches, gesture.id);
    if (!touch) return;
    if (!decide(gesture, touch.clientX, touch.clientY)) return;
    event.preventDefault();
    move(gesture, touch.clientX);
  }, touchOptions);
  function endTouch(event: TouchEvent) {
    if (gesture?.device !== "touch") return;
    const touch = touchWithId(event.changedTouches, gesture.id);
    if (!touch) return;
    if (event.type === "touchend" && gesture.tap) event.preventDefault();
    end(gesture, event.type === "touchend" ? touch.clientX : undefined);
  }
  rule.addEventListener("touchend", endTouch, touchOptions);
  rule.addEventListener("touchcancel", endTouch, options);

  function onKey(part: Part, event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const coarse = event.shiftKey || event.key === "PageUp" || event.key === "PageDown";
    const step = part === "slide" ? stepSlide : stepCursor;
    const from = motion[part]?.spring.to ?? value[part];
    let to: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowUp" || event.key === "PageUp") to = step(from, 1, coarse);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown" || event.key === "PageDown") to = step(from, -1, coarse);
    else if (event.key === "Home") to = part === "slide" ? SLIDE_MIN : 0;
    else if (event.key === "End") to = part === "slide" ? SLIDE_MAX : 1;
    if (to === undefined) return;
    event.preventDefault();
    cancelOpening();
    glideTo(part, to);
  }
  slide.addEventListener("keydown", event => onKey("slide", event), options);
  cursor.addEventListener("keydown", event => onKey("cursor", event), options);

  present();

  return {
    open() {
      if (reduced.matches) {
        glideTo("slide", target.slide);
        glideTo("cursor", target.cursor);
        return;
      }
      waits.push(setTimeout(() => glideTo("slide", target.slide), OPEN_DELAY_MS));
      waits.push(setTimeout(() => glideTo("cursor", target.cursor), OPEN_DELAY_MS + CURSOR_LAG_MS));
    },
    stop() {
      cancelOpening();
      listeners.abort();
      loop.stop();
    },
  };
}
