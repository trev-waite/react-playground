import { useEffect, useRef } from "react";
import { createFlick } from "@/live/kit/flick";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { heldAt, nextRest, recede, restAfter, restsFor, springSettled, stepGrip, stepSpring, type Motion, type Rests } from "./sheet";
import styles from "./PullSheet.module.css";

type Rest = keyof Rests;

const REST_NAMES: Record<Rest, string> = { peek: "Peek", half: "Half", full: "Full" };
const TOUCH_SLOP = 6;
const MAX_FLING = 4200;
/** A wheel has let go once quiet this long; then the sheet settles with the wheel's speed. */
const WHEEL_LET_GO_MS = 110;
/** A wheel scroll that started in the list stays in the list until it has been quiet this long, momentum and all. */
const LIST_WHEEL_MS = 180;
const STEP_KEYS: Record<string, -1 | 1> = { ArrowUp: 1, ArrowDown: -1, PageUp: 1, PageDown: -1 };

/** In the grid an unseen hand plays the sheet: each move holds it along a path, then lets go toward a rest. */
type ShowMove = { to: Rest; reach: number; ms: number; rest: number };
const SHOW_MOVES: readonly ShowMove[] = [
  { to: "half", reach: 0.5, ms: 520, rest: 1700 },
  { to: "full", reach: 0.3, ms: 300, rest: 1900 },
  { to: "peek", reach: -0.35, ms: 460, rest: 1500 },
];
const FIRST_SHOW_MS = 900;
/** How the page behind steps back at full: down, smaller, and darker, as its corners round (`.corner`). */
const RECEDE = { drop: 16, shrink: 0.07, dim: 0.34 };
/** The held grip: each arm's tip slides out this far, and the arm leans this much to point the way the sheet moves. */
const GRIP = { slide: 8, lean: 8 };
const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;

/** `clientY` is where a pointer or finger last was; a wheel has none, and `last` is its latest travel. */
type Hold = {
  from: number;
  finger: number;
  last: number;
  clientY: number | null;
  id: number | null;
  turnAt: number;
  direction: "up" | "down" | null;
};

function startSheet(root: HTMLElement, dock: HTMLElement, sheet: HTMLElement, grip: HTMLButtonElement, content: HTMLElement) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const on = { signal: listeners.signal };
  const flick = createFlick();
  const labels = Array.from(sheet.querySelectorAll<HTMLElement>("[data-rest]"));
  const page = root.querySelector<HTMLElement>("[data-page]");
  const dim = root.querySelector<HTMLElement>("[data-dim]");
  const arms = Array.from(grip.querySelectorAll<HTMLElement>("[data-arm]"), arm => ({
    arm,
    tip: arm.querySelector<HTMLElement>("[data-tip]"),
    side: arm.dataset.arm === "left" ? -1 : 1,
  }));
  const corners = Array.from(root.querySelectorAll<HTMLElement>("[data-corner]"));

  let height = dock.clientHeight;
  let rests = restsFor(height);
  let rest: Rest = "peek";
  let motion: Motion = { y: rests.peek, velocity: 0 };
  let grown: Motion = { y: 0, velocity: 0 };
  let leaning: Motion = { y: 0, velocity: 0 };
  let shaping = false;
  let hold: Hold | null = null;
  let settling = false;
  let pressedBy = "";
  let tapCandidate = false;
  let touch: { id: number; x: number; y: number; owned: boolean | null; inContent: boolean; onGrip: boolean } | null = null;
  let wheelTimer: ReturnType<typeof setTimeout> | undefined;
  let listWheelAt = -Infinity;
  let showing = false;
  let showIndex = 0;
  let showAt = Infinity;
  let showHand: { from: number; to: number; start: number; ms: number; move: ShowMove } | null = null;
  const written = { y: Infinity, k: Infinity, near: "", pull: "", turn: 0, slide: 0 };

  function stopWheel() {
    clearTimeout(wheelTimer);
    wheelTimer = undefined;
  }

  function settleTo(next: Rest) {
    stopWheel();
    rest = next;
    hold = null;
    sheet.removeAttribute("data-held");
    grip.setAttribute("aria-valuenow", `${["peek", "half", "full"].indexOf(next) + 1}`);
    grip.setAttribute("aria-valuetext", REST_NAMES[next]);
    if (reduced.matches) {
      motion = { y: rests[next], velocity: 0 };
      settling = false;
    } else {
      settling = true;
    }
    loop.wake();
  }

  function grab(finger: number, id: number | null, clientY: number | null) {
    if (clientY !== null) stopWheel();
    settling = false;
    showHand = null;
    hold = { from: motion.y, finger, last: finger, clientY, id, turnAt: finger, direction: null };
    motion.velocity = 0;
    sheet.setAttribute("data-held", "");
    loop.wake();
  }

  /** `finger` is measured up from the card's bottom, so moving it up raises the sheet by the same amount. */
  function follow(finger: number, at: number, clientY: number | null) {
    if (!hold) return;
    if (Math.abs(finger - hold.finger) > TOUCH_SLOP) tapCandidate = false;
    // Measure reversals from the furthest point so slow movement counts and a pixel of jitter doesn't.
    const travel = finger - hold.turnAt;
    if (Math.abs(travel) >= 2) hold.direction = travel > 0 ? "up" : "down";
    if (hold.direction === "up") hold.turnAt = Math.max(hold.turnAt, finger);
    if (hold.direction === "down") hold.turnAt = Math.min(hold.turnAt, finger);
    hold.last = finger;
    hold.clientY = clientY;
    motion.y = heldAt(hold.from + finger - hold.finger, rests, height);
    flick.add({ x: 0, y: finger, at });
    loop.wake();
  }

  function release(at: number) {
    if (!hold) return;
    const speed = flick.velocity(at, MAX_FLING).y;
    motion.velocity = reduced.matches ? 0 : speed;
    settleTo(restAfter(motion.y, speed, rests));
  }

  function render() {
    const k = recede(motion.y, rests);
    const near = restAfter(motion.y, 0, rests);
    if (Math.abs(written.y - motion.y) > 0.01) {
      sheet.style.transform = `translate3d(0, ${(height - motion.y).toFixed(2)}px, 0)`;
      written.y = motion.y;
    }
    // Only transforms and an opacity, so stepping back never repaints the page.
    if (k !== written.k && (k === 0 || k === 1 || Math.abs(written.k - k) > 0.0005)) {
      written.k = k;
      if (page) page.style.transform = `translate3d(0, ${(k * RECEDE.drop).toFixed(2)}px, 0) scale(${(1 - k * RECEDE.shrink).toFixed(4)})`;
      if (dim) dim.style.opacity = (k * RECEDE.dim).toFixed(4);
      for (const corner of corners) corner.style.transform = `scale(${k.toFixed(4)})`;
    }
    if (near !== written.near) {
      labels.forEach(label => label.toggleAttribute("data-near", label.dataset.rest === near));
      written.near = near;
    }
    // A finger can rest on the grip before it moves far enough to own the drag.
    const pulling = (hold !== null && hold.clientY !== null) || (touch?.onGrip && touch.owned !== false);
    const hint = near === "peek" ? "up" : near === "full" ? "down" : "flat";
    const pull = showHand ? (showHand.to > showHand.from ? "up" : "down") : pulling ? hold?.direction ?? hint : "";
    if (pull !== written.pull) {
      if (pull) grip.dataset.pull = pull;
      else delete grip.dataset.pull;
      written.pull = pull;
    }
  }

  /** Moves the grip's arms one frame on, and says whether they have further to go. */
  function shapeGrip(seconds: number): boolean {
    const shaped = written.pull !== "" && !reduced.matches;
    const size = shaped ? 1 : 0;
    const lean = !shaped || written.pull === "flat" ? 0 : written.pull === "up" ? 1 : -1;
    grown = reduced.matches ? { y: size, velocity: 0 } : stepGrip(grown, size, seconds);
    leaning = reduced.matches ? { y: lean, velocity: 0 } : stepGrip(leaning, lean, seconds);
    const turn = Number((leaning.y * GRIP.lean).toFixed(3));
    const slide = Number((grown.y * GRIP.slide).toFixed(3));
    for (const { arm, tip, side } of arms) {
      if (turn !== written.turn) arm.style.transform = `rotate(${side * turn}deg)`;
      if (tip && slide !== written.slide) tip.style.transform = `translateX(${side * slide}px)`;
    }
    written.turn = turn;
    written.slide = slide;
    return grown.y !== size || leaning.y !== lean;
  }

  function show(now: number): number | null {
    if (!showing || reduced.matches) return null;
    if (showHand) {
      const t = Math.min(1, (now - showHand.start) / showHand.ms);
      // The hand speeds up as it goes and lets go at full speed, so the sheet carries on by itself.
      motion.y = showHand.from + (showHand.to - showHand.from) * t * t;
      if (t < 1) return 0;
      motion.velocity = (2 * (showHand.to - showHand.from)) / (showHand.ms / 1000);
      const { move } = showHand;
      showHand = null;
      settleTo(move.to);
      showAt = now + move.rest;
      return null;
    }
    // While the sheet settles the loop runs anyway; asking for the next frame keeps it awake to time the next move.
    if (settling || hold) return hold ? null : 0;
    if (showAt === Infinity) showAt = now + FIRST_SHOW_MS;
    if (now < showAt) return showAt - now;
    const move = SHOW_MOVES[showIndex % SHOW_MOVES.length]!;
    showIndex++;
    const span = rests.full - rests.peek;
    showHand = { from: motion.y, to: motion.y + span * move.reach, start: now, ms: move.ms, move };
    return 0;
  }

  const loop = visibleLoop(root, (now, delta) => {
    const wait = show(now);
    const seconds = Math.min(delta, 64) / 1000;
    if (settling) {
      motion = stepSpring(motion, rests[rest], seconds);
      if (springSettled(motion, rests[rest])) {
        motion = { y: rests[rest], velocity: 0 };
        settling = false;
      }
    }
    render();
    // A grip at rest starts from this frame: the time since the last one, perhaps a long wait, was not spent moving.
    shaping = shapeGrip(shaping ? seconds : 0);
    if (settling || shaping || wait === 0) return true;
    return wait ?? false;
  });

  /** A finger's height above the dock's bottom, in the dock's own pixels even where the card is drawn scaled. */
  function fingerUp(clientY: number): number {
    const box = dock.getBoundingClientRect();
    return height - ((clientY - box.top) * height) / Math.max(1, box.height);
  }

  sheet.addEventListener(
    "pointerdown",
    event => {
      pressedBy = event.pointerType;
      if (event.pointerType === "touch" || event.button !== 0 || touch || (hold && !wheelTimer)) return;
      tapCandidate = grip.contains(event.target as Node);
      const finger = fingerUp(event.clientY);
      flick.reset({ x: 0, y: finger, at: event.timeStamp });
      grab(finger, event.pointerId, event.clientY);
      sheet.setPointerCapture(event.pointerId);
    },
    on,
  );
  sheet.addEventListener(
    "pointermove",
    event => {
      if (hold?.id === event.pointerId) follow(fingerUp(event.clientY), event.timeStamp, event.clientY);
    },
    on,
  );
  const pointerEnd = (event: PointerEvent) => {
    if (hold?.id !== event.pointerId) return;
    if (event.type !== "pointerup") {
      motion.velocity = 0;
      return settleTo(rest);
    }
    // Capture sends the release to the sheet. A drag back to its starting point is still a drag.
    if (tapCandidate) return cycle();
    release(event.timeStamp);
  };
  sheet.addEventListener("pointerup", pointerEnd, on);
  sheet.addEventListener("pointercancel", pointerEnd, on);
  sheet.addEventListener("lostpointercapture", pointerEnd, on);

  sheet.addEventListener(
    "touchstart",
    event => {
      const point = event.changedTouches[0];
      if (touch || !point || (hold && !wheelTimer)) return;
      touch = { id: point.identifier, x: point.clientX, y: point.clientY, owned: null, inContent: content.contains(event.target as Node), onGrip: grip.contains(event.target as Node) };
      loop.wake();
    },
    { ...on, passive: true },
  );
  sheet.addEventListener(
    "touchmove",
    event => {
      if (!touch) return;
      const point = Array.from(event.changedTouches).find(candidate => candidate.identifier === touch!.id);
      if (!point) return;
      if (touch.owned === null) {
        const dx = point.clientX - touch.x;
        const dy = point.clientY - touch.y;
        if (Math.hypot(dx, dy) < TOUCH_SLOP) return;
        // At full, the list scrolls first; the sheet only comes down once the list is at its top.
        const listScrolls = rest === "full" && !settling && touch.inContent && (content.scrollTop > 0 || dy < 0);
        touch.owned = Math.abs(dy) >= Math.abs(dx) && !listScrolls;
        loop.wake();
        if (touch.owned) {
          const finger = fingerUp(touch.y);
          flick.reset({ x: 0, y: finger, at: event.timeStamp });
          grab(finger, null, touch.y);
        }
      }
      if (!touch.owned) return;
      event.preventDefault();
      follow(fingerUp(point.clientY), event.timeStamp, point.clientY);
    },
    { ...on, passive: false },
  );
  const touchEnd = (event: TouchEvent) => {
    if (!touch || !Array.from(event.changedTouches).some(point => point.identifier === touch!.id)) return;
    const owned = touch.owned;
    touch = null;
    loop.wake();
    if (!owned) return;
    if (event.type === "touchcancel") settleTo(rest);
    else release(event.timeStamp);
  };
  sheet.addEventListener("touchend", touchEnd, on);
  sheet.addEventListener("touchcancel", touchEnd, on);

  sheet.addEventListener(
    "wheel",
    event => {
      if (event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      if (!wheelTimer) {
        const stillListing = event.timeStamp - listWheelAt < LIST_WHEEL_MS;
        const listScrolls = rest === "full" && !hold && !settling && content.contains(event.target as Node) && (content.scrollTop > 0 || event.deltaY > 0);
        if (stillListing || listScrolls) {
          listWheelAt = event.timeStamp;
          // Scrolled back to the list's top, the rest of this scroll is spent there rather than pulling the sheet down.
          if (content.scrollTop <= 0 && event.deltaY < 0) event.preventDefault();
          return;
        }
      }
      event.preventDefault();
      // A pointer or finger already holding the sheet keeps it.
      if (hold && !wheelTimer) return;
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      if (!wheelTimer) {
        flick.reset({ x: 0, y: 0, at: event.timeStamp });
        grab(0, null, null);
      }
      follow((hold?.last ?? 0) + delta, event.timeStamp, null);
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => release(event.timeStamp), WHEEL_LET_GO_MS);
    },
    { ...on, passive: false },
  );

  function cycle() {
    settleTo(rest === "peek" ? "half" : rest === "half" ? "full" : "peek");
  }

  grip.addEventListener(
    "keydown",
    event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const step = STEP_KEYS[event.key];
      const to = step ? nextRest(rest, step) : event.key === "Home" ? "peek" : event.key === "End" ? "full" : null;
      if (!to) return;
      event.preventDefault();
      settleTo(to);
    },
    on,
  );
  grip.addEventListener(
    "click",
    event => {
      // A mouse press on the grip is handled on release; this is a finger's tap, or the keyboard's Enter and Space.
      if (event.detail === 0 || pressedBy === "touch") cycle();
    },
    on,
  );
  sheet.addEventListener(
    "keydown",
    event => {
      if (event.key !== "Escape" || rest === "peek") return;
      event.stopPropagation();
      settleTo("peek");
      grip.focus();
    },
    on,
  );

  content.addEventListener(
    "focusin",
    () => {
      if (rest !== "full" && !hold) settleTo("full");
    },
    on,
  );

  const resize = new ResizeObserver(() => {
    height = dock.clientHeight;
    const was = rests;
    rests = restsFor(height);
    root.style.setProperty("--full", `${rests.full}px`);
    root.style.setProperty("--peek", `${rests.peek}px`);
    root.style.setProperty("--chrome", `${content.offsetTop}px`);
    if (hold) {
      // A held sheet stays where the finger holds it in the new layout, just as the next move would put it.
      const finger = hold.clientY === null ? hold.last : fingerUp(hold.clientY);
      motion.y = heldAt(hold.from + finger - hold.finger, rests, height);
    } else if (showHand) {
      const share = rests.full / Math.max(1, was.full);
      showHand.from *= share;
      showHand.to *= share;
      motion.y *= share;
    } else motion = { y: rests[rest], velocity: 0 };
    written.y = Infinity;
    render();
    loop.wake();
  });
  resize.observe(dock);

  const stopShowing = watchShowcase(root, next => {
    showing = next;
    showAt = Infinity;
    showHand = null;
    if (!next && !hold) settleTo(rest);
    else if (reduced.matches) settleTo("half");
    loop.wake();
  });
  reduced.addEventListener(
    "change",
    () => {
      showHand = null;
      if (reduced.matches && !hold && (showing || settling)) settleTo(showing ? "half" : rest);
      loop.wake();
    },
    on,
  );

  render();

  return () => {
    clearTimeout(wheelTimer);
    listeners.abort();
    resize.disconnect();
    stopShowing();
    loop.stop();
  };
}

export function PullSheet() {
  const rootRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const gripRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const dock = dockRef.current;
    const sheet = sheetRef.current;
    const grip = gripRef.current;
    const content = contentRef.current;
    if (!root || !dock || !sheet || !grip || !content) return;
    return startSheet(root, dock, sheet, grip, content);
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <div className={styles.page} data-page="">
        <p className={styles.headline}>Pull the sheet up from the bottom.</p>
        <p className={styles.body}>It rests at a peek, halfway, or full height. Past halfway, the page behind it steps back.</p>
        <span className={styles.dim} data-dim="" aria-hidden="true" />
        {CORNERS.map(corner => (
          <span key={corner} className={styles.corner} data-corner={corner} aria-hidden="true" />
        ))}
      </div>
      <div ref={dockRef} className={styles.dock}>
        <section ref={sheetRef} className={styles.sheet} aria-label="Pull Sheet">
          <button
            ref={gripRef}
            type="button"
            className={styles.grip}
            role="slider"
            aria-label="Sheet height"
            aria-orientation="vertical"
            aria-valuemin={1}
            aria-valuemax={3}
            aria-valuenow={1}
            aria-valuetext="Peek"
          >
            <span className={styles.bar} aria-hidden="true">
              <span className={styles.arm} data-arm="left">
                <span className={styles.tip} data-tip="" />
              </span>
              <span className={styles.arm} data-arm="right">
                <span className={styles.tip} data-tip="" />
              </span>
            </span>
          </button>
          <header className={styles.header}>
            <h2 className={styles.title}>Three rests</h2>
            <p className={styles.subtitle}>Drag, flick, or tap the grip.</p>
          </header>
          <div className={styles.edge} aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
          <div ref={contentRef} className={styles.content}>
            <ul className={styles.list}>
              <li className={styles.row}>
                <span className={styles.label} data-rest="peek">
                  Peek
                </span>
                <span className={styles.detail}>Grip and title.</span>
              </li>
              <li className={styles.row}>
                <span className={styles.label} data-rest="half">
                  Half
                </span>
                <span className={styles.detail}>Both layers in view.</span>
              </li>
              <li className={styles.row}>
                <span className={styles.label} data-rest="full">
                  Full
                </span>
                <span className={styles.detail}>The page steps back.</span>
              </li>
            </ul>
            <h3 className={styles.section}>Moves</h3>
            <ul className={styles.list}>
              <li className={styles.row}>
                <span className={styles.label}>Drag</span>
                <span className={styles.detail}>The sheet stays under your finger, both ways.</span>
              </li>
              <li className={styles.row}>
                <span className={styles.label}>Flick</span>
                <span className={styles.detail}>Your speed carries it to the next rest.</span>
              </li>
              <li className={styles.row}>
                <span className={styles.label}>Overpull</span>
                <span className={styles.detail}>Past the top it gives a little, then springs back.</span>
              </li>
              <li className={styles.row}>
                <span className={styles.label}>Scroll</span>
                <span className={styles.detail}>At full, scroll to the top, then pull down.</span>
              </li>
              <li className={styles.row}>
                <span className={styles.label}>Escape</span>
                <span className={styles.detail}>Drops it back to the peek.</span>
              </li>
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
