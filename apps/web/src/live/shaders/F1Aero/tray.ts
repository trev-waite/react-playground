import { createFlick } from "@/live/kit/flick";
import { type PointerEvent as ReactPointerEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { clamp } from "./maths";

/** The canvas fades out short of the dock, so the car keeps this much clear of it. */
const FADE = 56;
const MIN_ROOM = 0.35;
/** A finger this many pixels along has said which way it is going. */
const SLOP = 8;
/** A release carries on as if coasting this many seconds, and settles at the end nearest that. */
const PROJECT_SECONDS = 0.18;
/** The share of its pull the tray still gives past either end. */
const GIVE = 0.16;

/** On a small stage the controls wait below the dock. Its button brings them up, or a finger pulls them either way, as far as it goes. */
export function useTray(onPull: (room: number) => void) {
  const root = useRef<HTMLDivElement>(null);
  const tray = useRef<HTMLElement>(null);
  /** The button that opens the tray, which only a small stage shows. */
  const handle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const held = useRef<{ id: number; x: number; y: number; from: number; at: number; pulling: boolean } | null>(null);
  const flick = useRef(createFlick());
  const small = () => handle.current!.offsetWidth > 0;
  const travel = () => tray.current!.offsetHeight + Number.parseFloat(getComputedStyle(handle.current!).getPropertyValue("--gap"));
  /** The same in the finger's own pixels, since a page may show the stage scaled. */
  const reach = () => (travel() * root.current!.getBoundingClientRect().height) / root.current!.offsetHeight;

  /** The share of the stage's height left to the car with the tray this far open. */
  function roomAt(open: number) {
    return small() ? clamp(1 - (open * (travel() + FADE)) / root.current!.clientHeight, MIN_ROOM, 1) : 1;
  }
  function settle(next: boolean) {
    setOpen(next);
    onPull(roomAt(next ? 1 : 0));
  }
  const fit = useEffectEvent(() => onPull(roomAt(open ? 1 : 0)));
  useEffect(() => {
    const watch = new ResizeObserver(() => fit());
    watch.observe(root.current!);
    return () => watch.disconnect();
  }, []);
  function down(event: ReactPointerEvent) {
    // A slider keeps its finger.
    if (event.button !== 0 || !event.isPrimary || !small() || event.target instanceof HTMLInputElement) return;
    held.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: 0, at: 0, pulling: false };
    flick.current.reset({ x: event.clientX, y: event.clientY, at: event.timeStamp });
  }
  function release(event: ReactPointerEvent) {
    const grip = held.current;
    if (grip?.id !== event.pointerId) return;
    held.current = null;
    if (!grip.pulling) return;
    const speed = event.type === "pointerup" ? flick.current.velocity(event.timeStamp).y : 0;
    const next = grip.at - (speed * PROJECT_SECONDS) / reach() > 0.5;
    delete root.current!.dataset.pulling;
    root.current!.style.removeProperty("--open");
    settle(next);
  }
  function move(event: ReactPointerEvent) {
    const grip = held.current;
    if (grip?.id !== event.pointerId) return;
    // A mouse let go elsewhere, or a stage grown past needing a tray.
    if (!event.buttons || !small()) return release(event);
    const across = Math.abs(event.clientX - grip.x),
      along = Math.abs(event.clientY - grip.y);
    if (!grip.pulling) {
      if (Math.max(across, along) < SLOP) return;
      // Sideways, the finger is scrolling the modes.
      if (across > along) return void (held.current = null);
      grip.pulling = true;
      grip.y = event.clientY;
      // It may still be settling, so take it from where it is.
      grip.from = -new DOMMatrix(getComputedStyle(handle.current!.parentElement!).transform).m42 / travel();
      event.currentTarget.setPointerCapture(event.pointerId);
      root.current!.dataset.pulling = "";
    }
    flick.current.add({ x: event.clientX, y: event.clientY, at: event.timeStamp });
    grip.at = grip.from + (grip.y - event.clientY) / reach();
    const inside = clamp(grip.at);
    root.current!.style.setProperty("--open", String(inside + (grip.at - inside) * GIVE));
    onPull(roomAt(inside));
  }
  return {
    root,
    tray,
    handle,
    open,
    toggle: () => settle(!open),
    grip: { onPointerDown: down, onPointerMove: move, onPointerUp: release, onPointerCancel: release },
  };
}
