import { cubicBezier } from "@/live/kit/cubicBezier";
import styles from "./rollingPlace.module.css";

/** How a digit changes: whether it drops in from above or rises from below, and how long it waits to start, in milliseconds. */
export type Roll = { falls: boolean; delay: number };

/** One digit on its line and two still leaving. A third would be too faint to miss, and each costs a layer. */
const GLYPHS = 3;
/** How far through a drop a digit is at its lowest, just past its line, and how far past that is in ems. */
const PASSES_AT = 0.45;
const PASSES_BY = 0.07;

const drop = cubicBezier(0.2, 0.7, 0.4, 1);
const settle = cubicBezier(0.45, 0, 0.4, 1);
const sink = cubicBezier(0.3, 0.4, 0.5, 1);
const fade = cubicBezier(0.2, 0.6, 0.5, 1);
const snap = cubicBezier(0.23, 1, 0.32, 1);

/** A digit `offset` ems from its line; `shown` runs from 0, small and blurred out, to 1. */
const loose = (offset: number, shown: number, smallest: number): Keyframe => ({
  transform: `translateY(${offset.toFixed(4)}em) scale(${(smallest + (1 - smallest) * shown).toFixed(4)})`,
  opacity: shown.toFixed(4),
  filter: shown < 1 ? `blur(${((1 - shown) * 0.1).toFixed(4)}em)` : "none",
});

/** A digit on a drum, `turned` from its line: -1 is out of sight above it and 1 below. It stays sharp and one size. */
const onDrum = (turned: number): Keyframe => ({
  transform: `perspective(4em) translateY(${turned.toFixed(4)}em) rotateX(${(-70 * turned).toFixed(3)}deg)`,
  opacity: (1 - Math.abs(turned) ** 1.5).toFixed(4),
});

/** Works a movement out once each way, so a roll only plays it and one element needs one animation. */
function bake(at: (t: number, way: number) => Keyframe, steps: number) {
  const frames = (way: number) => Array.from({ length: steps + 1 }, (_, step) => at(step / steps, way));
  return { down: frames(1), up: frames(-1) };
}

const MOTIONS = {
  /** Loose and weighty: a digit passes its line while it is still growing, then settles back. */
  drop: {
    arrival: bake((t, way) => {
      const offset = t < PASSES_AT
        ? -0.5 + (0.5 + PASSES_BY) * drop(t / PASSES_AT)
        : PASSES_BY * (1 - settle((t - PASSES_AT) / (1 - PASSES_AT)));
      return loose(offset * way, drop(t), 0.5);
    }, 14),
    arriveMs: 420,
    departure: bake((t, way) => loose(0.4 * sink(t) * way, 1 - fade(t), 0.6), 6),
    leaveMs: 240,
    /** A digit this new is still too faint to read, so the next one takes its place unseen. */
    unseenMs: 35,
  },
  /** Rigid and quick, like a counter's drum: a digit is on its line before the next fast click. */
  flip: {
    arrival: bake((t, way) => onDrum((snap(t) - 1) * way), 10),
    arriveMs: 200,
    departure: bake((t, way) => onDrum(snap(t) * way), 10),
    leaveMs: 200,
    unseenMs: 8,
  },
};

export type Motion = keyof typeof MOTIONS;

/** One digit in a place: its arrival moves `outer`, its departure `inner`. */
function createGlyph(place: HTMLElement, { arrival, arriveMs, departure, leaveMs, unseenMs }: (typeof MOTIONS)[Motion]) {
  const outer = document.createElement("span");
  const inner = document.createElement("span");
  const text = document.createTextNode("");
  inner.append(text);
  outer.append(inner);
  place.append(outer);
  inner.style.opacity = "0";
  let playing: Animation[] = [];
  let wait = 0;
  return {
    /** Changes the digit in place while it is still unseen. False once it is too late. */
    swap(digit: string): boolean {
      const time = playing[0]?.currentTime;
      if (typeof time !== "number" || time > wait + unseenMs) return false;
      text.data = digit;
      return true;
    },
    still() {
      for (const animation of playing) animation.cancel();
      playing = [];
    },
    arrive(digit: string, roll?: Roll) {
      this.still();
      text.data = digit;
      inner.style.opacity = "";
      wait = roll?.delay ?? 0;
      if (roll) playing.push(outer.animate(roll.falls ? arrival.down : arrival.up, { duration: arriveMs, delay: roll.delay, fill: "backwards" }));
    },
    leave(roll?: Roll) {
      inner.style.opacity = "0";
      if (roll) playing.push(inner.animate(roll.falls ? departure.down : departure.up, { duration: leaveMs, delay: roll.delay, fill: "backwards" }));
    },
  };
}

/**
 * Fills `place` with one character that rolls over to the next.
 * A digit's arrival and its departure move separate elements, so one interrupted part way keeps the speed it had.
 * The same few glyphs take turns, since adding and removing one costs the page more than moving it.
 */
export function rollingPlace(place: HTMLElement, motion: Motion = "drop") {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  place.classList.add(styles.place!);
  place.replaceChildren();
  const glyphs = Array.from({ length: GLYPHS }, () => createGlyph(place, MOTIONS[motion]));
  let turn = 0;
  let shown: string | undefined;

  /** Rolls to `digit`, or only clears the place when it is empty. The first one simply stands there. */
  return function show(digit: string, roll: Roll) {
    if (digit === shown) return;
    const moving = shown === undefined || reduced.matches ? undefined : roll;
    const standing = shown ? glyphs[turn] : undefined;
    shown = digit;
    if (digit && moving && standing?.swap(digit)) return;
    // Asked to move less while digits still roll, it stops them too.
    if (!moving) for (const glyph of glyphs) glyph.still();
    standing?.leave(moving);
    if (!digit) return;
    turn = (turn + 1) % GLYPHS;
    glyphs[turn]!.arrive(digit, moving);
  };
}
