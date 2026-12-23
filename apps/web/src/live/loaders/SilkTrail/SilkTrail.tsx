import { useId, useLayoutEffect, useRef } from "react";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { LAP_MS, poseAt, REACH, trail, UNIT, weave, type Pose } from "./trail";
import styles from "./SilkTrail.module.css";

const MAX_STEP_MS = 64;
const HALF = REACH * UNIT;
const BOX = `${-HALF} ${-HALF} ${2 * HALF} ${2 * HALF}`;
const REST_MS = LAP_MS * 0.1;
const rest = poseAt(REST_MS);

function turned({ turn }: Pose) {
  return `rotate(${(turn - 90).toFixed(2)})`;
}

function run(root: HTMLElement, count: number) {
  const mark = root.querySelector("g")!;
  const [sheet, lines] = Array.from(mark.querySelectorAll("path"));
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let time = REST_MS;

  function paint(pose: Pose) {
    const shape = trail(pose.phase, count);
    mark.setAttribute("transform", turned(pose));
    sheet!.setAttribute("d", shape.sheet);
    lines!.setAttribute("d", shape.lines);
  }

  const loop = visibleLoop(root, (_, delta) => {
    if (reduced.matches) return false;
    time = (time + Math.min(delta, MAX_STEP_MS)) % LAP_MS;
    paint(poseAt(time));
    return true;
  });
  const sync = () => loop.wake();
  reduced.addEventListener("change", sync);
  return () => {
    reduced.removeEventListener("change", sync);
    loop.stop();
  };
}

type SilkTrailProps = {
  /** Width and height in pixels. Smaller marks are drawn with fewer, bolder filaments. */
  size?: number;
  label?: string;
};

export function SilkTrail({ size = 24, label = "Loading" }: SilkTrailProps) {
  const root = useRef<HTMLSpanElement>(null);
  const fade = useId();
  const { count, width, tip } = weave(size);
  const { lines, sheet } = trail(rest.phase, count);

  useLayoutEffect(() => {
    if (root.current) return run(root.current, count);
  }, [count]);

  return (
    <span ref={root} className={styles.root} style={{ width: size, height: size }} role="status" aria-label={label}>
      <svg className={styles.mark} viewBox={BOX} fill="none" aria-hidden="true">
        <radialGradient id={fade} gradientUnits="userSpaceOnUse" cx={-25 * UNIT} cy={11 * UNIT} r={46 * UNIT}>
          <stop offset="0.12" stopColor="currentColor" stopOpacity={tip} />
          <stop offset="0.55" stopColor="currentColor" stopOpacity={0.65 + tip / 2} />
          <stop offset="1" stopColor="currentColor" />
        </radialGradient>
        <g transform={turned(rest)} stroke={`url(#${fade})`} strokeLinecap="round" strokeLinejoin="round">
          <path d={sheet} fill={`url(#${fade})`} fillOpacity="0.2" stroke="none" />
          <path d={lines} strokeWidth={(width * 2 * HALF) / size} />
        </g>
      </svg>
    </span>
  );
}
