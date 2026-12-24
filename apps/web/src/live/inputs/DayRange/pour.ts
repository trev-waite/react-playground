import { follow, settled, type Spring } from "@/live/kit/spring";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { WEEK, firstDayOf, type Range } from "./dates";
import { outline } from "./outline";

/** Under a finger both ends keep up with it. Left to itself, the end in front runs ahead and the other is drawn after. */
const HELD_PULL = 34;
const FRONT_PULL = 19;
const BACK_PULL = 14;
const SCROLL_PULL = 16;
/** The gap between the shape and the edges of its weeks, in pixels. */
const INSET = 2;

type Parts = { calendar: HTMLElement; ink: HTMLElement; tapes: HTMLElement[] };
type Goal = { range: Range; week: number; held: boolean };

/** Draws the chosen days as one shape and scrolls the weeks under it. `origin` is the week the tapes are laid out from. */
export function startPour({ calendar, ink, tapes }: Parts, origin: number, start: Goal) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const base = firstDayOf(origin);
  let goal = start;
  let day = 0;
  let forward = true;
  const from: Spring = { at: start.range.start - base, speed: 0 };
  const to: Spring = { at: start.range.end + 1 - base, speed: 0 };
  const top: Spring = { at: start.week - origin, speed: 0 };

  function paint() {
    const y = -top.at * day;
    for (const tape of tapes) tape.style.transform = `translateY(${y}px)`;
    ink.style.clipPath = `path("${outline(from.at, to.at, day, y, INSET)}")`;
  }

  /** True while anything still moves. */
  function advance(seconds: number): boolean {
    const start = goal.range.start - base;
    const end = goal.range.end + 1 - base;
    const week = goal.week - origin;
    const pull = (front: boolean) => (goal.held ? HELD_PULL : front ? FRONT_PULL : BACK_PULL);
    follow(from, start, pull(!forward), seconds);
    follow(to, end, pull(forward), seconds);
    follow(top, week, SCROLL_PULL, seconds);
    const within = 0.05 / Math.max(1, day);
    return ![settled(from, start, within), settled(to, end, within), settled(top, week, within)].every(Boolean);
  }

  const loop = visibleLoop(calendar, (_, delta) => {
    const moving = advance(reduced.matches ? 10 : Math.min(delta, 50) / 1000);
    paint();
    return moving;
  });

  const resize = new ResizeObserver(([entry]) => {
    day = entry!.contentRect.width / WEEK;
    paint();
  });
  resize.observe(calendar);

  return {
    show(next: Goal) {
      const { range } = next;
      if (range.start !== goal.range.start || range.end !== goal.range.end) {
        forward = range.start + range.end + 1 - 2 * base > from.at + to.at;
      }
      goal = next;
      loop.wake();
    },
    stop() {
      resize.disconnect();
      loop.stop();
    },
  };
}
