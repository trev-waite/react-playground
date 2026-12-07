import { useEffect, useRef } from "react";
import { createFlick } from "@/live/kit/flick";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { bookFor, KEY_PAGE, PAGES, PAGES_PER_SECOND, type Page } from "./scene";
import { foldAt, polygonCss } from "./pageTurn";
import { coast } from "./riffle";
import styles from "./FlipBook.module.css";

const PX_PER_PAGE = 9;
const SLOP = 6;
const KEY_PAUSE_MS = 1600;
/** How long one page takes to go over. Longer than the gap between pages, so a riffle has several in the air. */
const TURN_MS = 250;
/** Turning pages riffle slower than the bare drawing plays, so each one can be seen going over. */
const PAGES_TURNING_PER_SECOND = 7;
const TURNS = 5;
const LAYERS = ["sky", "far", "body", "lines", "bank", "near", "grains"] as const satisfies readonly (keyof Page)[];

type Drag = { id: number; touch: boolean; startX: number; startY: number; from: number; decided: boolean };

function layersOf(svg: SVGSVGElement) {
  return Object.fromEntries(LAYERS.map(layer => [layer, svg.querySelector<SVGPathElement>(`[data-layer="${layer}"]`)!])) as Record<keyof Page, SVGPathElement>;
}

function paint(paths: Record<keyof Page, SVGPathElement>, drawn: Page) {
  for (const layer of LAYERS) paths[layer].setAttribute("d", drawn[layer]);
}

type Leaf = {
  root: HTMLElement;
  flat: HTMLElement;
  back: HTMLElement;
  cast: HTMLElement;
  sheen: HTMLElement;
  paths: Record<keyof Page, SVGPathElement>;
  backPaths: Record<keyof Page, SVGPathElement>;
};

type Turn = { leaf: Leaf; startedAt: number; forward: boolean; lands: Page };

function leavesIn(root: HTMLElement): Leaf[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-turn]"), turn => ({
    root: turn,
    flat: turn.querySelector<HTMLElement>("[data-flat]")!,
    back: turn.querySelector<HTMLElement>("[data-back]")!,
    cast: turn.querySelector<HTMLElement>("[data-cast]")!,
    sheen: turn.querySelector<HTMLElement>("[data-sheen]")!,
    paths: layersOf(turn.querySelector<SVGSVGElement>("[data-flat] svg")!),
    backPaths: layersOf(turn.querySelector<SVGSVGElement>("[data-back] svg")!),
  }));
}

/** The corner peels gently off the thumb, then the page whips over and away past the spine. */
const whip = (t: number) => t * t * (1.6 - 0.6 * t);

function startBook(root: HTMLElement, svg: SVGSVGElement, surface: HTMLButtonElement) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const paths = layersOf(svg);
  const leaves = leavesIn(root);
  const flick = createFlick();
  let book: ((page: number) => Page) | null = null;
  let position = reduced.matches ? KEY_PAGE : 0;
  let speed = reduced.matches ? 0 : PAGES_PER_SECOND;
  let shown = -1;
  let drag: Drag | null = null;
  let resumeAt = 0;
  let drawnPage: Page | null = null;
  let size: [number, number] = [1, 1];
  let turns: Turn[] = [];
  let serial = 0;

  function finish(turn: Turn) {
    turn.leaf.root.removeAttribute("data-active");
    turns = turns.filter(other => other !== turn);
    if (!turn.forward) paint(paths, turn.lands);
  }

  function landAll() {
    for (const turn of turns) finish(turn);
  }

  /**
   * Turning forward, the old page lifts at its corner, folds over, and goes across to the left, uncovering
   * the new page; turning back, the new page comes back over from the left and lays itself down.
   */
  function turnPage(from: Page, to: Page, forward: boolean, now: number) {
    if (turns.length >= TURNS) finish(turns[0]!);
    const leaf = leaves.find(candidate => !turns.some(turn => turn.leaf === candidate))!;
    if (turns.length === 0) serial = 0;
    serial++;
    const shown = forward ? from : to;
    paint(leaf.paths, shown);
    paint(leaf.backPaths, shown);
    leaf.root.style.zIndex = String(forward ? TURNS * 100 - serial : TURNS * 100 + serial);
    if (forward) paint(paths, to);
    const turn = { leaf, startedAt: now, forward, lands: to };
    turns.push(turn);
    place(turn, now);
    leaf.root.setAttribute("data-active", "");
  }

  function place(turn: Turn, now: number): boolean {
    const t = Math.min(1, (now - turn.startedAt) / TURN_MS);
    const fold = foldAt(whip(turn.forward ? t : 1 - t), size[0], size[1]);
    const { leaf } = turn;
    if (fold) {
      const strip = `translate(${fold.at[0].toFixed(1)}px, ${fold.at[1].toFixed(1)}px) rotate(${fold.angle.toFixed(2)}deg) translateX(-50%)`;
      leaf.flat.style.clipPath = polygonCss(fold.flat);
      leaf.back.style.clipPath = polygonCss(fold.lifted);
      leaf.back.style.transform = `matrix(${fold.flip.map(value => value.toFixed(4)).join(", ")})`;
      leaf.cast.style.transform = strip;
      leaf.sheen.style.transform = strip;
    } else {
      leaf.flat.style.clipPath = "none";
      leaf.back.style.clipPath = polygonCss([]);
    }
    return t < 1;
  }

  /** Moves every page in the air; true while any is still going over. */
  function turnAll(now: number): boolean {
    for (const turn of turns) if (!place(turn, now)) finish(turn);
    return turns.length > 0;
  }

  function show(force = false) {
    if (!book) return;
    const page = ((Math.floor(position) % PAGES) + PAGES) % PAGES;
    if (page === shown && !force) return;
    const was = shown;
    shown = page;
    const before = drawnPage;
    const drawn = book(page);
    drawnPage = drawn;
    const now = performance.now();
    if (!force && before && was >= 0 && root.hasAttribute("data-pages") && !reduced.matches) {
      turnPage(before, drawn, (page - was + PAGES) % PAGES < PAGES / 2, now);
      return;
    }
    landAll();
    paint(paths, drawn);
  }

  function cruise() {
    if (reduced.matches) return 0;
    return root.hasAttribute("data-pages") ? PAGES_TURNING_PER_SECOND : PAGES_PER_SECOND;
  }

  function tick(now: number, delta: number) {
    const turning = turnAll(now);
    if (drag) return turning || undefined;
    const target = now < resumeAt ? 0 : cruise();
    const next = coast(position, speed, target, Math.min(delta, 64) / 1000);
    position = next.position;
    speed = next.speed;
    show();
    if (turns.length > 0 || Math.abs(speed - target) > 0.05) return true;
    if (now < resumeAt) return resumeAt - now;
    if (speed === 0) return undefined;
    const untilTurn = (Math.floor(position) + 1 - position) / speed;
    return Math.max(1, untilTurn * 1000);
  }

  const loop = visibleLoop(root, tick);

  const resize = new ResizeObserver(entries => {
    const box = entries[entries.length - 1]?.contentRect;
    if (!box || box.width < 1 || box.height < 1) return;
    const width = Math.round(box.width);
    const height = Math.round(box.height);
    for (const drawing of Array.from(root.querySelectorAll("svg"))) drawing.setAttribute("viewBox", `0 0 ${width} ${height}`);
    size = [width, height];
    book = bookFor(width, height);
    show(true);
    loop.wake();
  });
  resize.observe(root);

  function begin(id: number, touch: boolean, x: number, y: number) {
    drag = { id, touch, startX: x, startY: y, from: position, decided: !touch };
    flick.reset({ x, y, at: performance.now() });
    speed = 0;
    loop.sleep();
  }

  function decide(current: Drag, x: number, y: number): boolean {
    if (current.decided) return true;
    const dx = Math.abs(x - current.startX);
    const dy = Math.abs(y - current.startY);
    if (dx < SLOP && dy < SLOP) return false;
    if (dy >= dx) {
      end(false);
      return false;
    }
    current.decided = true;
    current.startX = x;
    current.from = position;
    root.setAttribute("data-riffling", "");
    return true;
  }

  function move(current: Drag, x: number, y: number) {
    flick.add({ x, y, at: performance.now() });
    position = current.from + (x - current.startX) / PX_PER_PAGE;
    show();
    if (turns.length > 0) loop.wake();
  }

  function end(release: boolean) {
    if (!drag) return;
    if (release) speed = flick.velocity(performance.now(), 6000).x / PX_PER_PAGE;
    drag = null;
    root.removeAttribute("data-riffling");
    loop.wake();
  }

  function pointerDown(event: PointerEvent) {
    if (drag || event.pointerType === "touch" || event.button !== 0) return;
    surface.setPointerCapture(event.pointerId);
    begin(event.pointerId, false, event.clientX, event.clientY);
    root.setAttribute("data-riffling", "");
  }

  function pointerMove(event: PointerEvent) {
    if (drag?.touch !== false || drag.id !== event.pointerId) return;
    move(drag, event.clientX, event.clientY);
  }

  function pointerEnd(event: PointerEvent) {
    if (drag?.touch !== false || drag.id !== event.pointerId) return;
    end(event.type === "pointerup");
  }

  function touchOf(list: TouchList, id: number) {
    for (let index = 0; index < list.length; index++) if (list[index]!.identifier === id) return list[index];
    return undefined;
  }

  function touchStart(event: TouchEvent) {
    const touch = event.changedTouches[0];
    if (drag || !touch || event.touches.length !== 1) return;
    begin(touch.identifier, true, touch.clientX, touch.clientY);
  }

  function touchMove(event: TouchEvent) {
    if (!drag?.touch) return;
    const touch = touchOf(event.touches, drag.id);
    if (!touch || !decide(drag, touch.clientX, touch.clientY)) return;
    if (event.cancelable) event.preventDefault();
    move(drag, touch.clientX, touch.clientY);
  }

  function touchEnd(event: TouchEvent) {
    if (!drag?.touch || !touchOf(event.changedTouches, drag.id)) return;
    end(event.type === "touchend" && drag.decided);
  }

  function key(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    position = Math.floor(position) + step;
    speed = 0;
    resumeAt = performance.now() + KEY_PAUSE_MS;
    show();
    loop.wake();
  }

  function motionChanged() {
    speed = cruise();
    if (reduced.matches) position = KEY_PAGE;
    show();
    loop.wake();
  }

  const options = { passive: false };
  surface.addEventListener("pointerdown", pointerDown);
  surface.addEventListener("pointermove", pointerMove);
  surface.addEventListener("pointerup", pointerEnd);
  surface.addEventListener("pointercancel", pointerEnd);
  surface.addEventListener("lostpointercapture", pointerEnd);
  surface.addEventListener("touchstart", touchStart, options);
  surface.addEventListener("touchmove", touchMove, options);
  surface.addEventListener("touchend", touchEnd);
  surface.addEventListener("touchcancel", touchEnd);
  surface.addEventListener("keydown", key);
  reduced.addEventListener("change", motionChanged);

  return () => {
    loop.stop();
    landAll();
    resize.disconnect();
    surface.removeEventListener("pointerdown", pointerDown);
    surface.removeEventListener("pointermove", pointerMove);
    surface.removeEventListener("pointerup", pointerEnd);
    surface.removeEventListener("pointercancel", pointerEnd);
    surface.removeEventListener("lostpointercapture", pointerEnd);
    surface.removeEventListener("touchstart", touchStart);
    surface.removeEventListener("touchmove", touchMove);
    surface.removeEventListener("touchend", touchEnd);
    surface.removeEventListener("touchcancel", touchEnd);
    surface.removeEventListener("keydown", key);
    reduced.removeEventListener("change", motionChanged);
  };
}

type FlipBookProps = {
  /** Draws the book as a stack of paper whose pages visibly turn. */
  pages?: boolean;
};

const LABEL = "A hand-drawn flip book: a great worm rises out of the dunes under two moons and dives back into the sand.";

function Drawing({ label }: { label?: string }) {
  return (
    <svg className={styles.drawing} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path data-layer="sky" className={styles.line} />
      <path data-layer="far" className={styles.line} />
      <path data-layer="body" className={styles.fill} />
      <path data-layer="lines" className={styles.line} />
      <path data-layer="bank" className={styles.fill} />
      <path data-layer="near" className={styles.line} />
      <path data-layer="grains" className={styles.grains} />
    </svg>
  );
}

export function FlipBook({ pages = false }: FlipBookProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const svg = pageRef.current?.querySelector("svg");
    const surface = surfaceRef.current;
    if (!root || !svg || !surface) return;
    return startBook(root, svg, surface);
  }, []);

  return (
    <div ref={rootRef} className={styles.root} data-pages={pages || undefined}>
      <div className={styles.book}>
        <div className={styles.edges} aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div ref={pageRef} className={styles.page}>
          <Drawing label={LABEL} />
          {Array.from({ length: TURNS }, (_, index) => (
            <div key={index} className={styles.turn} data-turn="" aria-hidden="true">
              <span className={styles.cast} data-cast="" />
              <div className={styles.flat} data-flat="">
                <Drawing />
              </div>
              <div className={styles.lift}>
                <div className={styles.back} data-back="">
                  <Drawing />
                  <span className={styles.sheen} data-sheen="" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <button ref={surfaceRef} type="button" className={styles.surface} aria-label="Flip book. Drag sideways or use the arrow keys to turn the pages." />
    </div>
  );
}
