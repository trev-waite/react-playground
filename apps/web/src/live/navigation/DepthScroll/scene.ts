import { visibleLoop } from "@/live/kit/visibleLoop";
import { AT_REST, glideAt, IN_REACH, layerOffset, LEAN, pageIndex, poseAt, scrubOffset, settleTarget, STAGGER, startGlide, stepSpring, WHEEL_WINDOW_MS, wheelLetGo, wrapOffset, type Glide, type Pose, type Spring, type WheelSample } from "./depth";

/** Wheel travel the dead zone soaks up before the pages follow: one mouse notch leans, a second moves on. */
const WHEEL_DEAD_ZONE = 120;
const WHEEL_PAGE_TRAVEL = 420;
const TOUCH_DEAD_ZONE = 64;
/** Past the dead zone a finger drags a page over this share of the frame's height. */
const TOUCH_PAGE_SHARE = 0.6;
/** How tightly the pages follow a scroll: a wheel's notches are smoothed, a finger is followed almost exactly. */
const WHEEL_STIFFNESS = 900;
const TOUCH_STIFFNESS = 2600;
/** Inside the dead zone the wheel has let go once quiet this long, so a mouse's notches can add up to a turn. */
const WHEEL_LET_GO_MS = 200;
/** Past it, a shorter pause lets go, so a slow scroll flows straight into settling instead of stopping first. */
const WHEEL_FOLLOW_LET_GO_MS = 90;
/** A scroll counts as reversed only after this much travel back, so a stray last sample cannot undo a page. */
const REVERSE_TRAVEL = 24;
const TURN_MS = 1050;
const SETTLE_MIN_MS = 340;
const REDUCED_TURN_MS = 280;
/** A turn leaves at once at up to this many pages a second, then eases into place. */
const LAUNCH_SPEED = 1.5;
/** Let go nearly still, the pages still set off at this many pages a second for each page left to go. */
const CARRY_FLOOR = 0.8;
/** At most this many pages may be queued ahead of the one on screen. */
const MAX_AHEAD = 1.6;
/** How long a page rests before the card turns it by itself, while it only shows. */
const SHOW_REST_MS = 2600;
/** The card's own scroll: how long it leans through the dead zone before it turns. */
const SHOW_LEAN_MS = 620;
const FIRST_SHOW_MS = 1200;
const SETTLED = 0.0005;
const TOUCH_SLOP = 6;

const PAGE_KEYS: Record<string, -1 | 1> = { ArrowDown: 1, PageDown: 1, " ": 1, ArrowRight: 1, ArrowUp: -1, PageUp: -1, ArrowLeft: -1 };

type Parts = {
  /** The frame that scrolls the pages. */
  zone: HTMLElement;
  /** Each page; one marked `data-stagger` staggers its lines on the change to the page after it. */
  pages: HTMLElement[];
  segments: HTMLElement[];
  /** The page slider, for keys and assistive tech. */
  rail: HTMLElement | null;
};

type Layer = { element: HTMLElement; written: string };

/** A scroll in progress: the pages follow it until it lets go. */
type Drag = { from: number; travel: number; deadZone: number; pageTravel: number; stiffness: number; back: number; lo: number; hi: number };

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function sameAsRest(pose: Pose): boolean {
  return pose.y === 0 && pose.scale === 1 && pose.opacity === 1 && pose.blur === 0;
}

export function startDepth({ zone, pages, segments, rail }: Parts) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const on = { signal: listeners.signal };
  const count = pages.length;
  const layers: Layer[][] = pages.map(page => Array.from(page.querySelectorAll<HTMLElement>("[data-layer]")).map(element => ({ element, written: "" })));
  const staggers = pages.map(page => (page.hasAttribute("data-stagger") ? STAGGER : 0));
  const fills = segments.map(segment => segment.querySelector<HTMLElement>("[data-fill]"));
  const railWritten = segments.map(() => "");

  let at: Spring = { value: 0, velocity: 0 };
  let flight: Glide | null = null;
  let drag: Drag | null = null;
  /** The page the pages are settling on. */
  let target = 0;
  /** The page the current motion set off from, and whether it has passed the dead zone. */
  let origin = 0;
  let bought = false;
  let direction: -1 | 1 = 1;
  let height = zone.clientHeight;
  let opened = false;
  let showAt = Infinity;
  let showLeanFrom: number | null = null;
  let letGoTimer: ReturnType<typeof setTimeout> | undefined;
  let finger: { id: number; y: number; x: number; owned: boolean | null } | null = null;
  let wheelSamples: WheelSample[] = [];
  /** Momentum still arriving after the wheel let go, which carries the pages on rather than grabbing them again. */
  let coast: { sign: number; size: number; t: number } | null = null;
  let current = -1;

  const showing = () => zone.closest("[inert]") !== null;

  function settle(to: number) {
    target = to;
    const distance = to - at.value;
    const reach = Math.min(1, Math.abs(distance));
    const ms = reduced.matches ? REDUCED_TURN_MS : Math.max(SETTLE_MIN_MS, TURN_MS * Math.sqrt(reach));
    const sign = Math.sign(distance);
    flight = startGlide(at.value, sign * Math.max(sign * at.velocity, LAUNCH_SPEED * reach), to, ms, performance.now());
    loop.wake();
  }

  function turnBy(step: -1 | 1) {
    if (drag || Math.abs(target + step - at.value) > MAX_AHEAD) return;
    origin = Math.round(at.value);
    bought = true;
    direction = step;
    settle(target + step);
  }

  /** A scroll takes hold of the pages where they are, mid-turn or not, and keeps their speed. */
  function grab(deadZone: number, pageTravel: number, stiffness: number) {
    if (Math.abs(at.velocity) > 0.05) direction = at.velocity > 0 ? 1 : -1;
    flight = null;
    origin = Math.round(at.value);
    // Caught mid-turn, the pages are already past the dead zone of the page they left, so they follow at once.
    bought = Math.abs(at.value - origin) > LEAN;
    // One scroll reaches one page: the next or previous from a page, or either end of the turn it caught.
    const lo = bought ? Math.floor(at.value) : origin - 1;
    const hi = bought ? Math.ceil(at.value) : origin + 1;
    drag = { from: at.value, travel: 0, deadZone: bought ? 0 : deadZone, pageTravel, stiffness, back: 0, lo, hi };
  }

  function scrub(delta: number) {
    if (!drag || delta === 0) return;
    drag.travel += delta;
    // Travel past the last page it may reach is dropped, so turning back responds at once. Both ends are past the dead zone, where travel is linear.
    const goal = dragGoal(drag);
    const over = goal - Math.min(drag.hi, Math.max(drag.lo, goal));
    drag.travel -= over * drag.pageTravel;
    if (Math.abs(drag.travel) >= drag.deadZone) bought = true;
    const way = delta > 0 ? 1 : -1;
    // Travel back adds up and travel forward pays it down, so jitter neither flips the way nor hides a real reversal.
    drag.back = Math.max(0, drag.back + (way === direction ? -1 : 1) * Math.abs(delta));
    if (drag.back >= REVERSE_TRAVEL) {
      direction = way;
      drag.back = 0;
    }
    loop.wake();
  }

  /** Where the scroll so far has asked the pages to be; they spring after it. */
  function dragGoal(held: Drag): number {
    return held.from + scrubOffset(held.travel, held.deadZone, held.pageTravel);
  }

  function letGo() {
    clearTimeout(letGoTimer);
    zone.removeAttribute("data-scrolling");
    if (!drag) return;
    // From the goal, not where the spring has reached, so a fast swipe lands the same at any frame rate.
    const goal = dragGoal(drag);
    drag = null;
    const to = settleTarget(goal, direction);
    if (reduced.matches) return settle(to);
    target = to;
    const left = Math.abs(to - at.value);
    if (left < SETTLED) {
      flight = null;
      at = { value: to, velocity: 0 };
      return loop.wake();
    }
    // The pages carry on at the scroll's own speed and ease into the page, taking as long as that speed would to coast there.
    const sign = Math.sign(to - at.value);
    const speed = Math.max(sign * at.velocity, CARRY_FLOOR * Math.min(1, left));
    const ms = Math.min(Math.max(SETTLE_MIN_MS, TURN_MS * Math.sqrt(Math.min(1, left))), Math.max(SETTLE_MIN_MS, (2000 * left) / speed));
    flight = startGlide(at.value, sign * speed, to, ms, performance.now());
    loop.wake();
  }

  function markCurrent(index: number) {
    if (index === current) return;
    current = index;
    pages.forEach((page, place) => {
      if (place === index) page.removeAttribute("aria-hidden");
      else page.setAttribute("aria-hidden", "true");
    });
    rail?.setAttribute("aria-valuenow", `${index + 1}`);
    rail?.setAttribute("aria-valuetext", `Page ${index + 1} of ${count}`);
  }

  function write(layer: Layer, pose: Pose) {
    const key = sameAsRest(pose) ? "rest" : pose.opacity < 0 ? "gone" : `${pose.y.toFixed(4)} ${pose.scale.toFixed(4)} ${pose.opacity.toFixed(3)} ${pose.blur.toFixed(2)}`;
    if (key === layer.written) return;
    layer.written = key;
    const style = layer.element.style;
    if (key === "gone") {
      style.visibility = "hidden";
      return;
    }
    style.visibility = "";
    style.opacity = key === "rest" ? "" : `${pose.opacity}`;
    style.transform = key === "rest" ? "" : `translate(0, ${pose.y * height}px) scale(${pose.scale})`;
    style.filter = pose.blur < 0.05 ? "" : `blur(${pose.blur}px)`;
  }

  function render() {
    const shown = at.value;
    const still = reduced.matches;
    for (let page = 0; page < count; page++) {
      const offset = wrapOffset(page - shown, count);
      // A page that has passed is nearer the reader than the one arriving, so it draws in front.
      const depth = offset < 0 ? "2" : "1";
      if (pages[page]!.style.zIndex !== depth) pages[page]!.style.zIndex = depth;
      // A page leaving belongs to the change after it, one arriving to the change before it.
      const stagger = staggers[offset < 0 ? page : (page - 1 + count) % count]!;
      const pageLayers = layers[page]!;
      pageLayers.forEach((layer, index) => {
        // Out of reach a page is not drawn at all; within reach it stays painted, even unseen, so it is ready when it comes forward.
        if (Math.abs(offset) >= IN_REACH) return write(layer, { ...AT_REST, opacity: -1 });
        // A reduced-motion crossfade moves each page as one, so the two pages' opacities still add up to one.
        write(layer, offset === 0 ? AT_REST : poseAt(layerOffset(offset, index, pageLayers.length, still ? 0 : stagger), still));
      });
    }
    // The rail's orange fill: inside the dead zone it grows with the lean toward the next page; past it, it
    // marks the page letting go lands on, and fades as the pages arrive there.
    const heading = bought ? (drag ? settleTarget(dragGoal(drag), direction) : target) : origin + Math.sign(shown - origin);
    const reach = bought ? 1 : Math.min(1, Math.abs(shown - origin) / LEAN);
    const strength = bought && !drag ? Math.min(1, Math.abs(target - shown) / (1 - LEAN)) : 1;
    const headingIndex = pageIndex(heading, count);
    segments.forEach((segment, index) => {
      const near = (1 - Math.min(1, Math.abs(wrapOffset(index - shown, count)))).toFixed(3);
      const lit = (index === headingIndex ? reach : 0).toFixed(3);
      const pivot = heading < shown ? "50% 100%" : "50% 0";
      const key = `${near} ${lit} ${strength.toFixed(3)} ${pivot}`;
      if (key === railWritten[index]) return;
      railWritten[index] = key;
      segment.style.setProperty("--lit", near);
      const fill = fills[index];
      if (!fill) return;
      fill.style.transform = `scaleY(${lit})`;
      fill.style.opacity = strength.toFixed(3);
      fill.style.transformOrigin = pivot;
    });
    markCurrent(pageIndex(shown, count));
  }

  /** While the card only shows on the deck, it scrolls itself: a lean through the dead zone, then a turn. */
  function show(now: number): number | null {
    if (!opened || reduced.matches || !showing()) {
      if (showLeanFrom !== null) letGo();
      showLeanFrom = null;
      showAt = Infinity;
      return null;
    }
    if (showAt === Infinity) showAt = now + SHOW_REST_MS;
    if (showLeanFrom === null && !drag && now >= showAt && Math.abs(target - at.value) < 0.01) {
      showLeanFrom = now;
      grab(WHEEL_DEAD_ZONE, WHEEL_PAGE_TRAVEL, WHEEL_STIFFNESS);
    }
    if (showLeanFrom !== null && drag) {
      const progress = Math.min(1, (now - showLeanFrom) / SHOW_LEAN_MS);
      drag.travel = easeInOut(progress) * WHEEL_DEAD_ZONE * 0.99;
      if (progress >= 1) {
        showLeanFrom = null;
        showAt = Infinity;
        drag = null;
        turnBy(1);
      }
      return 0;
    }
    return showAt - now;
  }

  const loop = visibleLoop(zone, (now, delta) => {
    const wait = show(now);
    const seconds = Math.min(delta, 64) / 1000;
    let moving = false;
    if (drag) {
      const goal = dragGoal(drag);
      at = stepSpring(at, goal, drag.stiffness, seconds);
      moving = Math.abs(at.value - goal) > SETTLED || Math.abs(at.velocity) > SETTLED;
      if (!moving) at = { value: goal, velocity: 0 };
    } else if (flight) {
      at = glideAt(flight, now);
      moving = true;
      if (now - flight.start >= flight.ms) {
        flight = null;
        at = { value: target, velocity: 0 };
      }
    }
    render();
    if (moving || wait === 0) return true;
    return wait ?? false;
  });

  zone.addEventListener(
    "wheel",
    event => {
      if (event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      // The frame owns its scroll, so the page around it stays put.
      event.preventDefault();
      // A finger already holds the pages; the wheel must not let them go from under it.
      if (finger?.owned) return;
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * height : event.deltaY;
      const now = performance.now();
      if (coast) {
        // The tail shrinks; a push back, a harder push, or a pause starts a new scroll.
        const tail = Math.sign(delta) === coast.sign && Math.abs(delta) <= coast.size + 1 && now - coast.t < WHEEL_FOLLOW_LET_GO_MS;
        coast = tail ? { sign: coast.sign, size: Math.min(coast.size, Math.abs(delta)), t: now } : null;
        if (tail) return;
      }
      if (!drag) {
        grab(WHEEL_DEAD_ZONE, WHEEL_PAGE_TRAVEL, WHEEL_STIFFNESS);
        wheelSamples = [];
      }
      zone.setAttribute("data-scrolling", "");
      scrub(delta);
      wheelSamples.push({ t: now, delta });
      wheelSamples = wheelSamples.filter(sample => now - sample.t <= WHEEL_WINDOW_MS * 1.5);
      clearTimeout(letGoTimer);
      // Past the dead zone, once the hand lets go the pages carry its speed on into the page, instead of following the momentum's slow tail.
      if (bought && wheelLetGo(wheelSamples, now)) {
        coast = { sign: Math.sign(delta), size: Math.abs(delta), t: now };
        letGo();
        return;
      }
      letGoTimer = setTimeout(letGo, bought ? WHEEL_FOLLOW_LET_GO_MS : WHEEL_LET_GO_MS);
    },
    { ...on, passive: false },
  );

  zone.addEventListener(
    "touchstart",
    event => {
      const point = event.changedTouches[0];
      if (finger || !point) return;
      finger = { id: point.identifier, x: point.clientX, y: point.clientY, owned: null };
    },
    { ...on, passive: true },
  );

  zone.addEventListener(
    "touchmove",
    event => {
      if (!finger) return;
      const point = Array.from(event.changedTouches).find(touchPoint => touchPoint.identifier === finger!.id);
      if (!point) return;
      const dx = point.clientX - finger.x;
      const dy = point.clientY - finger.y;
      if (finger.owned === null) {
        if (Math.hypot(dx, dy) < TOUCH_SLOP) return;
        finger.owned = Math.abs(dy) >= Math.abs(dx);
        if (finger.owned) {
          clearTimeout(letGoTimer);
          grab(TOUCH_DEAD_ZONE, Math.max(180, height * TOUCH_PAGE_SHARE), TOUCH_STIFFNESS);
          zone.setAttribute("data-scrolling", "");
        }
      }
      if (!finger.owned) return;
      // A vertical swipe in the frame moves its pages instead of scrolling the site.
      event.preventDefault();
      finger.y = point.clientY;
      finger.x = point.clientX;
      scrub(-dy);
    },
    { ...on, passive: false },
  );

  const lift = (event: TouchEvent) => {
    if (!finger || !Array.from(event.changedTouches).some(point => point.identifier === finger!.id)) return;
    const owned = finger.owned;
    finger = null;
    if (owned) letGo();
  };
  zone.addEventListener("touchend", lift, on);
  zone.addEventListener("touchcancel", lift, on);

  zone.addEventListener(
    "keydown",
    event => {
      const step = PAGE_KEYS[event.key];
      if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      turnBy(event.shiftKey && event.key === " " ? -1 : step);
    },
    on,
  );

  const resize = new ResizeObserver(() => {
    height = zone.clientHeight;
    // Depth runs toward a point on the text's own left edge, so left-aligned lines stay aligned as they near and recede.
    const centerY = height / 2;
    for (const pageLayers of layers) {
      for (const { element } of pageLayers) element.style.transformOrigin = `0 ${centerY - element.offsetTop}px`;
    }
    for (const pageLayers of layers) for (const layer of pageLayers) layer.written = "";
    render();
  });
  resize.observe(zone);

  // The deck makes a card inert while it only shows, and live again once opened.
  const inertWatch = new MutationObserver(() => {
    showAt = Infinity;
    loop.wake();
  });
  inertWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["inert"], subtree: true });
  reduced.addEventListener("change", () => loop.wake(), on);

  render();

  return {
    open() {
      if (opened) return;
      opened = true;
      showAt = performance.now() + FIRST_SHOW_MS;
      loop.wake();
    },
    stop() {
      clearTimeout(letGoTimer);
      listeners.abort();
      resize.disconnect();
      inertWatch.disconnect();
      loop.stop();
    },
  };
}
