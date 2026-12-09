import { springCss } from "../motion/cssMotion";
import { REDUCED_MOTION, SPRING } from "../motion/transitions";

/** How far past their places the pages beside a landing page start out. */
export const ARRIVE_TRAVEL_PX = 24;

type Animatable = Pick<Element, "animate">;

const slide = springCss(SPRING.panel);

/**
 * Brings the pages above and below the page a flight just landed on in from a
 * little further out, fading up, so their edges never pop in under Safari's
 * toolbars. `translate` adds to the transform the deck drives, so the two never
 * fight. Reduced motion only fades. Returns a stop that leaves them in place.
 */
export function arriveBeside(above: Animatable | null, below: Animatable | null, reducedMotion: boolean): () => void {
  const timing: KeyframeAnimationOptions = reducedMotion
    ? { duration: REDUCED_MOTION.duration * 1000, easing: "ease-out" }
    : {
        duration: parseFloat(slide.duration),
        // Safari before 17.2 throws on a `linear()` easing here.
        easing: CSS.supports("animation-timing-function", slide.easing) ? slide.easing : "ease-out",
      };
  const enter = (card: Animatable | null, side: -1 | 1) => {
    if (!card) return [];
    const from: Keyframe = reducedMotion ? { opacity: 0 } : { opacity: 0, translate: `0 ${side * ARRIVE_TRAVEL_PX}px` };
    const to: Keyframe = reducedMotion ? { opacity: 1 } : { opacity: 1, translate: "0 0" };
    return [card.animate([from, to], timing)];
  };
  const animations = [...enter(above, -1), ...enter(below, 1)];
  return () => {
    for (const animation of animations) animation.cancel();
  };
}
