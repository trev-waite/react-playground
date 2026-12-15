import { useEffectEvent, useLayoutEffect, type RefObject } from "react";
import { watchShowcase } from "./showcase";
import { visibleLoop } from "./visibleLoop";

type Draw = (elapsed: number, mix: number) => void;

/** Blend between the visitor's selection (0) and the grid demonstration (1). */
export function useShowcase(ref: RefObject<HTMLElement | null>, draw: Draw) {
  const frame = useEffectEvent(draw);
  useLayoutEffect(() => {
    const root = ref.current;
    if (root) return animateShowcase(root, frame);
  }, [ref]);
}

function animateShowcase(root: HTMLElement, frame: Draw) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let elapsed = 0;
  let progress = 0;
  let showing = false;
  const loop = visibleLoop(root, (_, delta) => {
    const dt = Math.min(delta, 50);
    elapsed += dt;
    progress = Math.max(0, Math.min(1, progress + (showing ? dt : -dt) / 280));
    frame(elapsed, progress * progress * (3 - 2 * progress));
    if (!showing && progress === 0) loop.sleep();
    return true;
  }, {
    initiallyVisible: false,
    onVisibleChange: visible => {
      if (!visible && !showing) restore();
    },
  });

  function restore() {
    loop.sleep();
    if (progress > 0) frame(elapsed, 0);
    progress = 0;
  }

  function sync() {
    if (reduced.matches || (!showing && (!loop.visible || !progress))) restore();
    else loop.wake();
  }

  const unwatch = watchShowcase(root, value => {
    showing = value;
    sync();
  });
  reduced.addEventListener("change", sync);
  root.addEventListener("pointerdown", restore, true);
  root.addEventListener("keydown", restore, true);
  return () => {
    unwatch();
    reduced.removeEventListener("change", sync);
    root.removeEventListener("pointerdown", restore, true);
    root.removeEventListener("keydown", restore, true);
    loop.stop();
  };
}
