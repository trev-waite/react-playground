import { useEffect, useRef, useState, type MouseEvent } from "react";
import { preconnect } from "react-dom";
import { HOME_URL } from "../../lib/liveRoutes";
import { useAnimatedValues, useMotionRender, useReducedMotion } from "../motion/hooks";
import { SPRING } from "../motion/transitions";
import styles from "./HomeMark.module.css";

type Stroke = readonly [x1: number, y1: number, x2: number, y2: number];

/** The three rays off the S, and the stroke of the arrow each one swings into: its head's top, its shaft, and its head's side. */
const STROKES: readonly { ray: Stroke; arrow: Stroke }[] = [
  { ray: [4, 12, 6, 3], arrow: [9, 7, 25, 7] },
  { ray: [14, 17, 23, 7], arrow: [6, 26, 25, 7] },
  { ray: [19, 27, 29, 25], arrow: [25, 23, 25, 7] },
];

/** Where the strokes sit, in ems from the mark's top left: off the S's shoulder, then off the wider W's. */
const BESIDE_S = { x: 0.758, y: 0.025 };
const BESIDE_W = { x: 1.08, y: 0.06 };

/** How far a letter rolls, and how soft it is at the far end, in ems. */
const ROLL = 0.6;
const BLUR = 0.12;

/** The roll's head start on the page it leads to, enough to read as TW before that page can take over. */
const LEAVE_MS = 240;

const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;

function strokePath(progress: number): string {
  return STROKES.map(({ ray, arrow }) => {
    const [x1, y1, x2, y2] = ray.map((from, index) => mix(from, arrow[index]!, progress));
    return `M${x1} ${y1}L${x2} ${y2}`;
  }).join("");
}

/** Draws a letter `away` from its place: 0 in it, sharp; 1 a roll below and -1 a roll above, blurred out. */
function rollLetter(letter: HTMLElement, away: number) {
  const far = Math.abs(away);
  letter.style.transform = `translateY(${away * ROLL}em)`;
  letter.style.opacity = String(Math.max(0, 1 - far * 1.2));
  letter.style.filter = far > 0.001 ? `blur(${far * BLUR}em)` : "none";
}

/**
 * The studio's initials on a phone, which lead to the main site: Trev's
 * Studio, TS, rolls over to Trevor Waite, TW, as its rays swing into an
 * arrow, and the page follows. Coming back rolls it over again.
 */
export function HomeMark() {
  const studio = useRef<HTMLSpanElement>(null);
  const waite = useRef<HTMLSpanElement>(null);
  const rays = useRef<HTMLSpanElement>(null);
  const path = useRef<SVGPathElement>(null);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [left, setLeft] = useState(false);
  const reducedMotion = useReducedMotion();
  const { turn } = useAnimatedValues({ turn: left ? 1 : 0 }, SPRING.panel);
  const [values] = useState(() => [turn]);

  useMotionRender(values, () => {
    const progress = turn.get();
    if (!studio.current || !waite.current || !rays.current) return;
    rollLetter(studio.current, -progress);
    rollLetter(waite.current, 1 - progress);
    rays.current.style.transform = `translate(${mix(BESIDE_S.x, BESIDE_W.x, progress)}em, ${mix(BESIDE_S.y, BESIDE_W.y, progress)}em)`;
    path.current?.setAttribute("d", strokePath(progress));
  });

  useEffect(() => {
    // Back from the main site, Safari and Chrome show this page as it was left. Its first load ends in a pageshow too.
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) setLeft(false);
    };
    window.addEventListener("pageshow", back);
    return () => {
      window.removeEventListener("pageshow", back);
      clearTimeout(leaving.current);
    };
  }, []);

  function leave(event: MouseEvent) {
    if (left || reducedMotion || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setLeft(true);
    leaving.current = setTimeout(() => window.location.assign(HOME_URL), LEAVE_MS);
  }

  return (
    <a
      className={styles.mark}
      href={HOME_URL}
      aria-label="TS, back to trevorwaite.com"
      onPointerDown={() => preconnect(HOME_URL)}
      onClick={leave}
    >
      <span className={styles.letters} aria-hidden="true">
        T
        <span ref={studio} className={styles.letter}>S</span>
        <span ref={waite} className={styles.letter} data-waiting>W</span>
        <span ref={rays} className={styles.rays}>
          <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round">
            <path ref={path} d={strokePath(0)} />
          </svg>
        </span>
      </span>
    </a>
  );
}
