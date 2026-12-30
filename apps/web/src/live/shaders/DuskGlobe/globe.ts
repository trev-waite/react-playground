import { showLive } from "@/live/kit/glCanvas";
import { createPace } from "@/live/kit/pace";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import type { Look } from "./look";
import { createOrbit, type Point, type Stroke } from "./orbit";
import { ballIn } from "./view";

const TAP_SLOP = 6;
/** How far above and below the ball a drag beside it still turns it, in its radiuses. Past that a finger scrolls the page. */
const MARGIN = 0.25;
/** Strokes made on opening and in a grid. A round of them ends at the height it began. */
const OPENING: Stroke = { from: [-0.7, 0.25], to: [0.55, 0.5], bow: 0.2, seconds: 1.3 };
const SHOWN: readonly Stroke[] = [
  OPENING,
  { from: [0.75, 0.5], to: [-0.6, 0.2], bow: -0.2, seconds: 1.3 },
  { from: [-0.4, 0.4], to: [0.65, 0.45], bow: 0.25, seconds: 1.3 },
];
/** In a grid, the seconds between one stroke and the next: long enough to see the sky settle. */
const SHOW_EVERY = 9;
const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
/** Points up the middle of the ball. However it is tipped, there is sky under one of them. */
const RISING: readonly Point[] = [[0, 0.35], [0, 0.55], [0, 0.75], [0, 0.95]];
/** With nothing to see but the sway and the swell, the milliseconds to wait before the next picture: 20 a second on most screens. */
const IDLE_MS = 40;

/** Milliseconds of drawing before late frames count against a look. Until then the page may still be loading around it. */
const SETTLE_MS = 1500;

export type LookName = "liquid" | "cloud";
type GlobeParts = {
  root: HTMLElement;
  surface: HTMLButtonElement;
  /** Where the looks are drawn. */
  frame: HTMLElement;
  /** Told each time another look shows. */
  shows: (name: LookName) => void;
};
export type Globe = ReturnType<typeof startGlobe>;

const onBall = ([x, y]: Point) => Math.hypot(x, y) <= 1;
const nearBall = ([, y]: Point) => Math.abs(y) <= 1 + MARGIN;

/** The ball under a hand: how it turns, what is done to what fills it, and when each moment is drawn. */
export function startGlobe({ root, surface, frame, shows }: GlobeParts) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const orbit = createOrbit(reduced.matches ? null : OPENING);
  const looks: Record<LookName, Look | null> = { liquid: null, cloud: null };
  let wanted: LookName = "liquid";
  /** The one that shows: the one wanted, or the other until it comes. */
  let look: Look | null = null;
  let pace = createPace();
  let settling = SETTLE_MS;
  let clock = 0;
  /** Milliseconds not yet drawn. */
  let owed = 0;
  /** Whether the loop slept before this frame, which then says nothing of how fast frames come. */
  let rested = false;
  let hand: { at: Point; moved: boolean } | null = null;
  let anew = false;
  let tapped: Point | null = null;
  /** Begun on the ball, a drag stirs; begun beside it, it turns the ball. A mouse stirs without a drag, so its drag on the ball does both. */
  let press: { id: number; x: number; y: number; at: Point; moved: boolean; stirs: boolean; turns: boolean } | null = null;
  let opened = false;
  let showing = false;
  let untilShow = 1;
  let shown = 0;

  function draw(seconds = 0, stroked: Point | null = null) {
    look?.draw({
      view: orbit.view,
      time: clock,
      seconds,
      detail: pace.detail,
      focused: surface.matches(":focus-visible"),
      hand: hand?.at ?? stroked,
      moved: !hand || hand.moved,
      anew,
      tapped,
    });
    if (seconds === 0) return;
    if (hand) hand.moved = false;
    anew = false;
    tapped = null;
  }

  function resting(): boolean {
    return look !== null && look.calm && !hand?.moved && !tapped && orbit.idle;
  }

  const sweepNext = () => orbit.sweep(SHOWN[shown++ % SHOWN.length]!);

  const loop = visibleLoop(surface, (_, delta) => {
    if (!look || !opened) return;
    if (settling > 0) settling -= delta;
    else if (delta > 0 && !rested) pace.frame(delta);
    rested = false;
    owed += delta;
    if (!pace.due() || (resting() && owed < IDLE_MS)) return true;
    const seconds = Math.min(1 / 20, Math.max(1 / 240, owed / 1000));
    owed = 0;
    if (!reduced.matches) {
      clock += seconds;
      if (showing) untilShow -= seconds;
      if (showing && untilShow <= 0) {
        sweepNext();
        untilShow = SHOW_EVERY;
      }
    }
    draw(seconds, orbit.advance(seconds, reduced.matches));
    if (reduced.matches) return orbit.stroking || !look.calm;
    // Until detail is back in full, every frame is watched for whether there is time for more.
    rested = resting() && pace.detail === 1;
    return rested ? IDLE_MS : true;
  });

  /** Shows the look that is wanted, if it is here. It comes in with a stroke that shows what it is. */
  function choose() {
    const name = looks[wanted] ? wanted : wanted === "cloud" ? "liquid" : "cloud";
    const next = looks[name];
    if (next === look) return;
    const swapped = look !== null && next !== null;
    look = next;
    if (look) {
      pace = createPace();
      settling = SETTLE_MS;
      if (swapped && opened && !press && !reduced.matches) sweepNext();
      draw();
      root.dataset.look = name;
      shows(name);
    } else {
      delete root.dataset.look;
      letGo();
    }
    showLive(root, surface, look !== null);
    loop.wake();
  }

  /** Where the pointer is on the ball, as a stroke counts it. Its cursor shows whether a drag there turns the ball. */
  function pointed(event: PointerEvent): Point | null {
    const box = frame.getBoundingClientRect();
    if (box.width === 0) return null;
    // The card may be drawn smaller as it flies.
    const scale = frame.clientWidth / box.width;
    const ball = ballIn(frame.clientWidth, frame.clientHeight, orbit.view);
    const at: Point = [((event.clientX - box.left) * scale - ball.x) / ball.radius, (ball.y - (event.clientY - box.top) * scale) / ball.radius];
    surface.toggleAttribute("data-over", nearBall(at));
    return at;
  }

  function lead(event: PointerEvent) {
    const at = pointed(event);
    if (at && press) {
      if (press.turns) orbit.turn(press.at, at);
      press.at = at;
    }
    if (!hand) anew = true;
    hand = at && (press ? press.stirs : onBall(at)) ? { at, moved: true } : null;
    if (hand) orbit.cut();
    loop.wake();
  }

  function tap(at: Point) {
    tapped = at;
    loop.wake();
  }

  function letGo() {
    if (press?.turns) orbit.release(!press.moved);
    press = null;
    hand = null;
    loop.wake();
  }

  surface.addEventListener("pointerdown", event => {
    const at = pointed(event);
    if (press || !event.isPrimary || event.button !== 0 || !at || !nearBall(at)) return;
    const stirs = onBall(at);
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, at, moved: false, stirs, turns: !stirs || event.pointerType === "mouse" };
    if (press.turns) orbit.hold();
    surface.setPointerCapture(event.pointerId);
    hand = null;
    lead(event);
  }, options);
  surface.addEventListener("pointermove", event => {
    if (!event.isPrimary) return;
    if (press) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP) press.moved = true;
    } else if (event.pointerType !== "mouse") {
      return;
    } else if (reduced.matches) {
      pointed(event);
      return;
    }
    lead(event);
  }, options);
  surface.addEventListener("pointerup", event => {
    if (event.pointerId !== press?.id) return;
    if (!press.moved && press.stirs) tap(press.at);
    letGo();
  }, options);
  for (const ended of ["pointercancel", "lostpointercapture"]) surface.addEventListener(ended, letGo, options);
  surface.addEventListener("pointerleave", () => {
    if (!press) letGo();
  }, options);
  // A finger that lands on the ball or beside it keeps hold whichever way it goes; one well above or below scrolls the page.
  surface.addEventListener("touchmove", event => {
    if (event.touches.length > 1) letGo();
    else if (press && event.cancelable) event.preventDefault();
  }, { ...options, passive: false });
  surface.addEventListener("click", event => {
    const sky = event.detail === 0 && RISING.find(at => orbit.under(at).on === "sky");
    if (sky) tap(sky);
  }, options);
  surface.addEventListener("keydown", event => {
    const arrow = ARROWS[event.key];
    if (!arrow || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && (orbit.stroking || reduced.matches)) return;
    const [x, y] = arrow;
    hand = null;
    anew = true;
    orbit.sweep({ from: [-x * 0.4, 0.45 - y * 0.2], to: [x * 0.4, 0.45 + y * 0.2], bow: 0.12, seconds: reduced.matches ? 0 : 0.7 });
    loop.wake();
  }, options);
  for (const change of ["focus", "blur"]) surface.addEventListener(change, () => draw(), options);
  reduced.addEventListener("change", () => loop.wake(), options);

  const unwatch = watchShowcase(surface, next => {
    showing = next;
    untilShow = SHOW_EVERY * 0.4;
    loop.wake();
  });

  return {
    /** Draws the last moment again. */
    redraw: () => draw(),

    /** Gives the ball a look, or takes one away. */
    fill(name: LookName, filling: Look | null) {
      looks[name] = filling;
      choose();
    },

    /** Asks for a look, which shows once it has been given. */
    want(name: LookName) {
      wanted = name;
      choose();
    },

    open() {
      opened = true;
      if (!reduced.matches) orbit.sweep(OPENING);
      loop.wake();
    },

    stop() {
      listeners.abort();
      unwatch();
      loop.stop();
      for (const left of ["live", "still", "look"]) delete root.dataset[left];
    },
  };
}
