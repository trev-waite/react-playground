import { createContext, use, useEffect, useRef, useState } from "react";
import { cubicBezier } from "../motion/generators";
import { useMotionRender, useMotionValue } from "../motion/hooks";
import { animate, type MotionValue } from "../motion/motionValue";
import { FOLD } from "../motion/transitions";

/** A line with a knob on it: where the line runs from and to, and the knob's center and radius. */
type Slider = readonly [x1: number, y1: number, x2: number, y2: number, x: number, y: number, radius: number];

/** The two sliders, and what each becomes: the upper one's knob opens into the lens, taking in its line, and the lower one's closes, leaving its line the handle. */
const SLIDERS: readonly { filter: Slider; search: Slider }[] = [
  { filter: [3, 6, 17, 6, 7, 6, 2], search: [3.5, 9, 14.5, 9, 9, 9, 5.5] },
  { filter: [3, 14, 17, 14, 13, 14, 2], search: [13.2, 13.2, 17, 17, 15.9, 15.9, 0] },
];

const foldEase = cubicBezier(...FOLD.curve);

/** Whether the dock around the search is folded into a circle, where the filters' icon stands for the search. */
export const DockFolded = createContext(false);

const point = (x: number, y: number) => `${x.toFixed(3)} ${y.toFixed(3)}`;

function iconPath(progress: number): string {
  return SLIDERS.map(({ filter, search }) => {
    const [x1, y1, x2, y2, x, y, radius] = filter.map((from, index) => from + (search[index]! - from) * progress) as unknown as Slider;
    // The line stops at the knob's edge on either side.
    const length = Math.hypot(x2 - x1, y2 - y1);
    const [dx, dy] = [((x2 - x1) / length) * radius, ((y2 - y1) / length) * radius];
    const half = `A${radius} ${radius} 0 0 1`;
    return `M${point(x1, y1)}L${point(x - dx, y - dy)}${half} ${point(x + dx, y + dy)}L${point(x2, y2)}M${point(x + dx, y + dy)}${half} ${point(x - dx, y - dy)}`;
  }).join("");
}

/** Sends the icon to its folded or open form from wherever it is now: turned round partway, in only as long as the way back, as the bar's own transition does. */
export function turnIcon(fold: MotionValue, folded: boolean, reducedMotion: boolean) {
  // Stopped first: a turn still waiting for its first frame has gone nowhere yet, but would go on.
  fold.stop();
  const target = folded ? 1 : 0;
  animate(fold, target, { duration: reducedMotion ? 0 : FOLD.duration * Math.abs(target - fold.get()), ease: foldEase });
}

/** The filters' two sliders, whose own lines move into a magnifier as the dock folds, and back. */
export function FilterIcon() {
  const folded = use(DockFolded);
  const path = useRef<SVGPathElement>(null);
  const fold = useMotionValue(folded ? 1 : 0);
  const [values] = useState(() => [fold]);
  const [drawn] = useState(() => iconPath(fold.get()));

  useEffect(() => turnIcon(fold, folded, matchMedia("(prefers-reduced-motion: reduce)").matches), [folded, fold]);

  useEffect(() => () => fold.stop(), [fold]);

  useMotionRender(values, () => path.current?.setAttribute("d", iconPath(fold.get())));

  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
      <path ref={path} d={drawn} />
    </svg>
  );
}
