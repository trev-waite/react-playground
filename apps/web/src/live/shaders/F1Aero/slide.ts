import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { clamp } from "./maths";

/** A finger this many pixels along has said which way it is going. */
const SLOP = 4;

/**
 * A finger anywhere on a slider's row slides it by as far as it goes, and a tap on its line brings the ring there. Left to
 * itself, a phone's range input either jumps to the finger, also one swiping past, or answers only on its small thumb.
 * Where the input takes the pointer, with a mouse, this stays out of its way.
 */
export function useSlide(onSlide: (value: number) => void, onStart?: () => void) {
  const input = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(false);
  const finger = useRef<{ id: number; x: number; y: number; from: number; sliding: boolean } | null>(null);

  /** Where the ring's centre runs, in the finger's own pixels, since a page may show the stage scaled. */
  function run() {
    const rail = input.current!.parentElement!;
    const box = rail.getBoundingClientRect();
    const knob = (Number.parseFloat(getComputedStyle(rail).getPropertyValue("--knob")) * box.width) / rail.offsetWidth;
    return { start: box.left + knob / 2, width: box.width - knob, top: box.top };
  }
  /** The input rounds to its own steps and keeps to its ends. */
  function put(share: number) {
    const range = input.current!;
    const [min, max, was] = [Number(range.min), Number(range.max), range.value];
    range.value = String(min + clamp(share) * (max - min));
    if (range.value !== was) onSlide(range.valueAsNumber);
  }
  function down(event: ReactPointerEvent) {
    const range = input.current!;
    if (event.button !== 0 || !event.isPrimary || range.disabled || event.target === range) return;
    finger.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: 0, sliding: false };
    setTouched(true);
  }
  function end(event: ReactPointerEvent) {
    const held = finger.current;
    if (held?.id !== event.pointerId) return;
    finger.current = null;
    setTouched(false);
    if (held.sliding) return;
    const { start, width, top } = run();
    if (event.type === "pointerup" && event.clientY >= top) put((event.clientX - start) / width);
  }
  function move(event: ReactPointerEvent) {
    const held = finger.current;
    if (held?.id !== event.pointerId) return;
    if (!event.buttons) return end(event);
    if (!held.sliding) {
      const across = Math.abs(event.clientX - held.x),
        along = Math.abs(event.clientY - held.y);
      if (Math.max(across, along) < SLOP) return;
      if (along > across) {
        // It is pulling the controls down, or paging.
        finger.current = null;
        return setTouched(false);
      }
      const range = input.current!;
      held.sliding = true;
      held.x = event.clientX;
      held.from = (range.valueAsNumber - Number(range.min)) / (Number(range.max) - Number(range.min));
      event.currentTarget.setPointerCapture(event.pointerId);
      onStart?.();
    }
    // Once it slides, the controls it sits on stay put.
    event.stopPropagation();
    put(held.from + (event.clientX - held.x) / run().width);
  }
  return { input, touched, slide: { onPointerDown: down, onPointerMove: move, onPointerUp: end, onPointerCancel: end } };
}
