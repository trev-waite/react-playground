import { startTransition, useCallback, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { LiveCard } from "../../lib/catalog";
import { frame as frameLoop } from "../motion/frameLoop";
import { px, useReducedMotion } from "../motion/hooks";
import { SPRING } from "../motion/transitions";
import { CardMotions, jumpCard, moveCard, nearPose, type CardMotion } from "./cardMotion";
import { DeckCard } from "./DeckCard";
import { nearCards, nextToWarm, pagesAhead, type DeckPlace, type GridWindow } from "./mountPolicy";
import { useDocumentScroll } from "./useDocumentScroll";
import { commitDistance, EDGE_PULL, PageScroll } from "./pageScroll";
import { placeUnseen } from "./placeUnseen";
import { usePaging } from "./usePaging";
import {
  anchoredScrollTop,
  cameraPose,
  centeredScrollTop,
  GRID_MAX_WIDTH,
  GRID_TOP,
  gridGutter,
  gridAnchor,
  gridLayout,
  gridPose,
  type GridAnchor,
  NO_INSETS,
  offsetRect,
  pageFrame,
  PAGE_RADIUS,
  pagePose,
  pageShown,
  PHONE_PAGE_INSET,
  phonePageFrame,
  toolbarRoom,
  type Insets,
  type Rect,
  type Size,
} from "./deckLayout";
import styles from "./CardDeck.module.css";

export type DeckView = "page" | "grid";

/** The card a flight opens or closes, the values it flies on, and the page it lands on in the viewport, for chrome that changes with it. */
export type DeckFocus = { card: LiveCard; motion: CardMotion; page: Rect } | null;

type CardDeckProps = {
  header: ReactNode;
  /** Chrome fixed over the deck that follows the open card's flight. */
  dock?: (focus: DeckFocus) => ReactNode;
  /** Room the grid leaves below its last row for the dock, as a CSS length. */
  dockRoom?: string;
  empty: ReactNode;
  cards: LiveCard[];
  view: DeckView;
  activeIndex: number;
  /** Take wheel and keyboard paging. Off while another view is showing. */
  listening: boolean;
  /** The page the reader scrolled to. */
  onActiveChange: (index: number) => void;
  /** A grid tile was chosen. */
  onOpen: (index: number) => void;
  onShowCode?: (index: number, trigger: HTMLElement) => void;
  /** A page's code button is about to be pressed (hovered or focused): fetch what it opens. */
  onPrepareCode?: (index: number) => void;
  /** The deck owns the page, so phones may scroll the document itself. */
  documentScroll?: boolean;
};

const SCROLL_SETTLE_MS = 120;
const INSTANT = { duration: 0 } as const;
/** The open card's way back from its overshoot: as long as the morph spring takes, starting and ending at rest. */
const SETTLE = { duration: 0.5, ease: (progress: number) => progress * progress * (3 - 2 * progress) } as const;
/** Fallback for browsers without requestIdleCallback. */
const IDLE_FALLBACK_MS = 200;
/**
 * A scroll this recent still counts as the reader moving. Longer than the
 * pause between quick flicks, so a mount never starts where the next one lands.
 */
const QUIET_AFTER_SCROLL_MS = 600;

/** Cards to fetch at once while warming. One at a time, each would wait a round trip after the last had mounted. */
const WARM_FETCHES = 4;

/**
 * Runs `callback` in an idle moment when nothing is moving. Mounting a
 * preview can take several frames, so it waits out flights, glides, and
 * scrolls rather than stalling them.
 */
function whenQuiet(isMoving: () => boolean, callback: () => void): () => void {
  let cancel = () => {};
  const wait = () => {
    const run = () => (isMoving() ? wait() : callback());
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(run);
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = setTimeout(run, IDLE_FALLBACK_MS);
      cancel = () => clearTimeout(id);
    }
  };
  wait();
  return () => cancel();
}

/** Fetches `card`'s previews once; settles when every one has arrived or failed. */
function loadCard(card: LiveCard): Promise<unknown> {
  return Promise.allSettled(card.members.map(member => member.load()));
}

/** Mounts `card` once its code has arrived and nothing is moving, so the mount never waits on the network mid-motion. */
function warmWhenReady(card: LiveCard, isMoving: () => boolean, mount: () => void): () => void {
  let stopped = false;
  let stopWaiting = () => {};
  void loadCard(card).then(() => {
    if (!stopped) stopWaiting = whenQuiet(isMoving, mount);
  });
  return () => {
    stopped = true;
    stopWaiting();
  };
}

/**
 * Holds the page still under a flying camera. A cancelled touchmove, not
 * `touch-action: none`: Safari keeps a touch-action region after the style
 * goes, and the page that lands would not scroll under it.
 */
function holdTouch(event: TouchEvent) {
  event.preventDefault();
}

/**
 * Scrolls `host` from `seen`, the offset last painted (a layout may since have
 * moved `scrollTop`), to `top`, shifting the document's dots back to match.
 */
function jumpScroll(host: HTMLElement, top: number, seen: number) {
  host.scrollTop = top;
  if (host !== document.documentElement) return;
  const shift = Number.parseFloat(host.style.getPropertyValue("--shell-dot-shift")) || 0;
  host.style.setProperty("--shell-dot-shift", `${shift + host.scrollTop - seen}px`);
}

/** `toolbar` is how far a phone page runs on below the small viewport, under the browser's toolbar (see `toolbarRoom`). */
type Viewport = Size & { insets: Insets; headerHeight: number; toolbar: number };
type GridLayout = ReturnType<typeof gridLayout>;

/** Which element scrolled: the document on phones, the deck's own scroller elsewhere. */
type ScrollHost = "document" | "deck";
type ScrollPlace = { host: ScrollHost | null; top: number; anchor: GridAnchor | null };

function sameViewport(a: Viewport, b: Viewport): boolean {
  return (
    a.headerHeight === b.headerHeight &&
    a.width === b.width &&
    a.height === b.height &&
    a.toolbar === b.toolbar &&
    a.insets.top === b.insets.top &&
    a.insets.right === b.insets.right &&
    a.insets.bottom === b.insets.bottom &&
    a.insets.left === b.insets.left
  );
}

/**
 * The page size the deck lays out for, and the safe-area insets from a probe.
 * The deck's own scroller gives the height, unless the document scrolls: then
 * the probe's small viewport height holds pages still while Safari's toolbars collapse.
 */
function useViewport(
  scrollerRef: RefObject<HTMLElement | null>,
  probeRef: RefObject<HTMLElement | null>,
  headerRef: RefObject<HTMLElement | null>,
  scrollsDocument: boolean,
): Viewport {
  const [viewport, setViewport] = useState<Viewport>(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    insets: NO_INSETS,
    headerHeight: GRID_TOP,
    toolbar: 0,
  }));
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const probe = probeRef.current;
    const header = headerRef.current;
    if (!scroller || !probe || !header) return;
    const measure = () => {
      const style = getComputedStyle(probe);
      const small = probe.clientHeight;
      const large = small + (parseFloat(style.marginBottom) || 0);
      const next: Viewport = {
        width: scroller.clientWidth,
        headerHeight: header.offsetHeight,
        height: scrollsDocument ? small : scroller.clientHeight,
        toolbar: scrollsDocument ? toolbarRoom({ small, large }, screen.height, uprightIPhoneSafari()) : 0,
        insets: {
          top: parseFloat(style.paddingTop) || 0,
          right: parseFloat(style.paddingRight) || 0,
          bottom: parseFloat(style.paddingBottom) || 0,
          left: parseFloat(style.paddingLeft) || 0,
        },
      };
      setViewport(current => (sameViewport(current, next) ? current : next));
    };
    // A classic scrollbar makes the scroller narrower than the window; lay out for it before the first paint.
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(probe);
    observer.observe(header);
    return () => observer.disconnect();
  }, [scrollerRef, probeRef, headerRef, scrollsDocument]);
  return viewport;
}

/** Safari on an iPhone held upright. `-webkit-touch-callout` is iOS's alone, and an iPhone's screen is the narrow one. */
function uprightIPhoneSafari(): boolean {
  return CSS.supports("-webkit-touch-callout", "none") && screen.width < 500 && innerHeight > innerWidth;
}

/** How much rounder a page's bottom corners are than its top ones when it runs on to an iPhone's screen foot, to sit 8pt inside its 62pt corners. */
const IPHONE_FOOT_ROUND = 62 - PHONE_PAGE_INSET - PAGE_RADIUS;

/**
 * The page column's height. Pages are a small viewport tall, but once Safari's
 * toolbars collapse the document shows a large viewport, and the last page could
 * no longer scroll up to its place, so a large viewport is kept below its top.
 */
function pagesHeight(count: number, pageStep: number, scrollsDocument: boolean): number | string {
  const column = count * pageStep;
  return scrollsDocument ? `max(${column}px, calc(${column - pageStep}px + 100lvh))` : column;
}

/** A grid scroll to the nearest quarter screen, so scrolling renders the deck only as cards come near. */
function quarterScreen(top: number, height: number): number {
  const step = height / 4;
  return Math.round(top / step) * step;
}

/** The element whose scroll the reader sees: the document on phones, the deck's scroller elsewhere. */
function scrollHost(scrollsDocument: boolean, scroller: HTMLElement | null): HTMLElement | null {
  return scrollsDocument ? document.documentElement : scroller;
}

/** Where `host` is scrolled, and the grid card at the top of it when the grid shows. */
function scrollPlace(host: HTMLElement, grid?: GridLayout): ScrollPlace {
  const top = host.scrollTop;
  return {
    host: host === document.documentElement ? "document" : "deck",
    top,
    anchor: grid ? gridAnchor(grid.rects, top) : null,
  };
}

/**
 * Pages stack in a native scroll-snap column. The grid is a camera pulled
 * back from that page: the open card shrinks into its tile while the others
 * arrive from beyond the viewport, and opening a tile runs the same shot in
 * reverse. Cards are absolutely placed so one element (and its component
 * state) survives every change of layout.
 */
export function CardDeck({
  header,
  dock,
  dockRoom,
  empty,
  cards,
  view,
  activeIndex,
  listening,
  onActiveChange,
  onOpen,
  onShowCode,
  onPrepareCode,
  documentScroll = false,
}: CardDeckProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const scrollsDocument = useDocumentScroll(documentScroll);
  const viewport = useViewport(scrollerRef, probeRef, headerRef, scrollsDocument);
  const reducedMotion = useReducedMotion();
  /** The page column has taken over from the zoom. False in the grid and in flight. */
  const [paged, setPaged] = useState(view === "page");
  // Leaving a view hands it to the camera: the page column only returns once a flight lands.
  const [shownView, setShownView] = useState(view);
  /** Where the grid is scrolled to, to the quarter screen, which tells the cards near the reader. */
  const [gridTop, setGridTop] = useState(0);
  /**
   * The camera is at rest: no flight since the view last changed has yet to
   * land. The page column takes over before the open card stops settling, so
   * `paged` alone would let new previews mount under a moving card.
   */
  const [landed, setLanded] = useState(true);
  if (shownView !== view) {
    setShownView(view);
    setPaged(false);
    setLanded(false);
  }
  const [nearIndex, setNearIndex] = useState(activeIndex);
  /** The page whose neighbors mount: it trails `nearIndex` in a background render, so a new neighbor never blocks a glide. */
  const mountIndex = useDeferredValue(nearIndex);
  /** Previews mounted once near, or ahead of time while idle, and kept, so a flight never pays for first renders. */
  const [warm, setWarm] = useState<ReadonlySet<string>>(() => new Set());
  /** Cards whose previews have arrived, so a mount runs now rather than when the network answers. */
  const loaded = useRef(new Set<string>());
  const fetching = useRef(new Set<string>());
  /** A finger on the screen, where the page column was when it landed, and whether its scroll has mounted a card yet. */
  const touch = useRef({ down: false, from: 0, mounted: false });
  const [motions] = useState(() => new CardMotions());
  const flight = useRef(0);
  /** The card a flight to a page is bringing in, and where its top is headed, to tell how far past it the card has sprung. */
  const landing = useRef<{ slug: string; top: number } | null>(null);
  /** The last scroll the reader saw, and the grid card at the top of it, so a relayout keeps their place. */
  const scrolled = useRef<ScrollPlace>({
    host: null,
    top: 0,
    anchor: null,
  });
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** When the reader last scrolled, so idle work waits for them to stop. */
  const lastScroll = useRef(-Infinity);
  /** The page the reader's own scroll came to rest on, which needs no glide to reach. */
  const scrolledTo = useRef<number | null>(null);
  /** Bumped by every programmatic scroll, so only the last one to rest turns snapping back on. */
  const snapRequest = useRef(0);
  const [pages] = useState(() => new PageScroll());

  const grid = useMemo(
    () => gridLayout(cards.map(card => card.size), viewport, viewport.insets, viewport.headerHeight),
    [cards, viewport],
  );
  const gutter = gridGutter(viewport.width);
  const frame = scrollsDocument ? phonePageFrame(viewport, viewport.insets, viewport.toolbar) : pageFrame(viewport, viewport.insets);
  /** From one page's top to the next's: a small viewport, and on an iPhone the screen below it that the page runs on to. */
  const step = viewport.height + viewport.toolbar;
  const layout = view === "grid" ? "grid" : paged ? "pages" : "flight";
  const transition = reducedMotion ? { toGrid: INSTANT, toPage: INSTANT } : { toGrid: SPRING.morph, toPage: SPRING.morphToPage };
  const pageRect = (index: number) => offsetRect(frame, index * step);

  const motionFor = (card: LiveCard, index: number): CardMotion =>
    motions.for(card.slug, pagePose(pageRect(index)));

  const latest = useRef({ cards, grid, frame, step, viewport, activeIndex, transition, scrollsDocument });
  useLayoutEffect(() => {
    latest.current = { cards, grid, frame, step, viewport, activeIndex, transition, scrollsDocument };
  });
  const gridWindow: GridWindow = { rects: grid.rects, top: gridTop, height: viewport.height };
  const place: DeckPlace = !landed
    ? { layout: "flight" }
    : layout === "pages"
      ? { layout, index: mountIndex }
      : layout === "grid"
        ? { layout, grid: gridWindow }
        : { layout: "flight" };
  const near = nearCards(place, cards.length);
  const nearSlugs = [...near].map(index => cards[index]!.slug);
  // Filtering unmounts excluded previews. Warm them again gradually when the filter clears.
  const [warmFor, setWarmFor] = useState(cards);
  if (warmFor !== cards) {
    const visible = new Set(cards.map(card => card.slug));
    setWarmFor(cards);
    setWarm(new Set([...warm, ...nearSlugs].filter(slug => visible.has(slug))));
  } else if (nearSlugs.some(slug => !warm.has(slug))) {
    setWarm(new Set([...warm, ...nearSlugs]));
  }
  const warmNext = nextToWarm(place, cards.length, index => warm.has(cards[index]!.slug), WARM_FETCHES);
  const warmNextSlug = warmNext.length === 0 ? null : cards[warmNext[0]!]!.slug;
  const warmFetches = warmNext.map(index => cards[index]!.slug).join(" ");
  const [nearFor, setNearFor] = useState({ activeIndex, layout });
  if (nearFor.activeIndex !== activeIndex || nearFor.layout !== layout) {
    setNearFor({ activeIndex, layout });
    if (layout === "pages") setNearIndex(activeIndex);
  }

  /**
   * Turns scroll-snap back on a frame after a programmatic scroll has painted.
   * Safari returns a snapping document to the page a finger last left it on,
   * unless the new offset reached its compositor before snapping resumed.
   */
  const resumeSnap = useCallback(() => {
    const request = ++snapRequest.current;
    frameLoop.render(() =>
      frameLoop.render(() => {
        if (snapRequest.current === request) scrollerRef.current?.removeAttribute("data-gliding");
      }),
    );
  }, []);

  useLayoutEffect(
    () =>
      pages.attach({
        write: top => {
          const host = scrollHost(latest.current.scrollsDocument, scrollerRef.current);
          if (host) host.scrollTop = top;
        },
        onSettle: () => resumeSnap(),
      }),
    [pages, resumeSnap],
  );

  /** Marks the cards in flight: they ride the compositor, and a finger cannot scroll the page under them. */
  const setFlying = useCallback((flying: boolean) => {
    setLanded(!flying);
    const scroller = scrollerRef.current;
    if (!scroller || scroller.hasAttribute("data-flying") === flying) return;
    scroller.toggleAttribute("data-flying", flying);
    if (flying) window.addEventListener("touchmove", holdTouch, { passive: false });
    else window.removeEventListener("touchmove", holdTouch);
  }, []);

  const stopGlide = useCallback(() => {
    pages.stop();
    snapRequest.current++;
    scrollerRef.current?.removeAttribute("data-gliding");
  }, [pages]);

  /** Puts the page column at `top` at once, with snapping off until Safari has seen it there. */
  const jumpPages = useCallback(
    (host: HTMLElement, top: number) => {
      stopGlide();
      scrollerRef.current?.setAttribute("data-gliding", "");
      jumpScroll(host, top, scrolled.current.top);
      resumeSnap();
    },
    [stopGlide, resumeSnap],
  );

  /** Moves the page column in `host` toward `target` from wherever it is, turning snapping off until it rests. */
  const scrollPages = useCallback(
    (host: HTMLElement | null, target: number, how: "follow" | "glide") => {
      const scroller = scrollerRef.current;
      if (!scroller || !host) return;
      pages.sync(host.scrollTop);
      snapRequest.current++;
      scroller.dataset.gliding = "";
      if (how === "follow") pages.follow(target);
      else pages.glide(target);
    },
    [pages],
  );

  const previous = useRef<{ view: DeckView; paged: boolean; grid: typeof grid; cards: LiveCard[] } | null>(null);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const host = scrollHost(latest.current.scrollsDocument, scrollerRef.current);
    if (!host) return;
    const hostChanged = scrolled.current.host !== null && scrolled.current.host !== (scrollsDocument ? "document" : "deck");
    const { cards, grid, frame, step, viewport, activeIndex, transition } = latest.current;
    const prior = previous.current;
    previous.current = { view, paged, grid, cards };
    const motionOf = (card: LiveCard, index: number) =>
      motions.for(card.slug, pagePose(offsetRect(frame, index * step)));
    const each = (place: (motion: CardMotion, index: number) => void) =>
      cards.forEach((card, index) => place(motionOf(card, index), index));
    const focus = grid.rects[activeIndex];

    const pageAt = (index: number) => pagePose(offsetRect(frame, index * step));

    const showPages = () => {
      jumpPages(host, activeIndex * step);
      scrolled.current = scrollPlace(host);
      each((motion, index) => jumpCard(motion, pageAt(index)));
    };

    /**
     * Takes the page column over from a camera that is still settling. The open
     * card is at rest at the top of its overshoot, so it eases the last few
     * pixels from there, still composited as a flight, while the pages above and
     * below are placed at once, unseen under Safari's toolbars (see `pageShown`).
     */
    const landPages = () => {
      placeUnseen(scroller);
      const flown = landing.current;
      // The reader paged on while the camera flew: the card it brought in is not the one to show, so nothing eases.
      if (!flown || flown.slug !== cards[activeIndex]?.slug) {
        showPages();
        setFlying(false);
        return;
      }
      const open = motionOf(cards[activeIndex]!, activeIndex);
      // A card that arrived without overshooting is already in place, to the pixel: nothing is left to ease.
      if (nearPose(open, pagePose({ ...pageAt(activeIndex).rect, y: flown.top }))) {
        showPages();
        setFlying(false);
        return;
      }
      const overshoot = open.top.get() - flown.top;
      jumpPages(host, activeIndex * step);
      scrolled.current = scrollPlace(host);
      each((motion, index) => {
        if (motion !== open) jumpCard(motion, pageAt(index));
      });
      const page = pageAt(activeIndex);
      open.top.jump(page.rect.y + overshoot);
      const id = flight.current;
      void moveCard(open, page, SETTLE).then(() => {
        if (flight.current === id) setFlying(false);
      });
    };

    /** Runs one camera move; `land` follows unless another move superseded it. */
    const fly = (id: number, move: (card: LiveCard, index: number) => Promise<void>, land: () => void) => {
      setFlying(true);
      void Promise.all(cards.map(move)).then(() => {
        if (flight.current === id) land();
      });
    };

    /** Flies the camera in to the active page, and hands over to the page column as the card arrives. */
    const flyToPage = (id: number) => {
      const open = cards[activeIndex];
      if (!focus || !open) return;
      const camera = offsetRect(frame, host.scrollTop);
      const opening = motionOf(open, activeIndex);
      const destination = pagePose(camera);
      landing.current = { slug: open.slug, top: camera.y };
      // The page column takes over as the open card arrives: at the top of its overshoot (chrome springs past 1 and
      // falls back), or, with no bounce, once its chrome has landed on 1, which puts its preview's page layout in,
      // and the rest of it is drawn within half a pixel of its page. The cards flying out of view are placed
      // directly then, rather than waited for.
      let last = opening.chrome.get();
      let watching = true;
      const check = () => {
        const next = opening.chrome.get();
        const arrived = (next >= 1 && next < last) || (next >= 1 && nearPose(opening, destination));
        last = next;
        if (watching && (arrived || flight.current !== id)) stopWatching();
        if (arrived && flight.current === id) setPaged(true);
      };
      // Every value of the open card, not just its chrome: the far-travelling ones are the last within half a pixel.
      const unsubscribes = Object.values(opening).map(value => value.on(check));
      const stopWatching = () => {
        watching = false;
        for (const unsubscribe of unsubscribes) unsubscribe();
      };
      fly(
        id,
        (card, index) =>
          moveCard(
            motionOf(card, index),
            index === activeIndex ? pagePose(camera) : cameraPose(grid.rects[index]!, focus, camera),
            transition.toPage,
          ),
        () => {
          stopWatching();
          setPaged(true);
        },
      );
    };

    if (prior && prior.view !== view && focus) {
      // The camera owns the scroll from here; a page glide or settle would fight it.
      stopGlide();
      clearTimeout(settleTimer.current);
      const id = ++flight.current;
      if (view === "grid") {
        scroller.querySelector<HTMLElement>("article[data-current] > a")?.focus({ preventScroll: true });
        if (prior.paged) {
          // Hand over from the page column to the grid's scroll without a visible jump.
          const visibleTop = motionOf(cards[activeIndex]!, activeIndex).top.get() - scrolled.current.top;
          const top = centeredScrollTop(focus, viewport, grid.height);
          jumpScroll(host, top, scrolled.current.top);
          scrolled.current = scrollPlace(host, grid);
          const camera = offsetRect(frame, top);
          each((motion, index) =>
            jumpCard(
              motion,
              index === activeIndex
                ? pagePose({ ...frame, y: visibleTop + top })
                : cameraPose(grid.rects[index]!, focus, camera),
            ),
          );
        }
        setGridTop(quarterScreen(host.scrollTop, viewport.height));
        fly(
          id,
          (card, index) => moveCard(motionOf(card, index), gridPose(grid.rects[index]!), transition.toGrid),
          () => setFlying(false),
        );
      } else {
        if (prior.cards !== cards) {
          // The reader went to a card their search had hidden, which brings every card back: start from its tile.
          each((motion, index) => jumpCard(motion, gridPose(grid.rects[index]!)));
          jumpScroll(host, centeredScrollTop(focus, viewport, grid.height), scrolled.current.top);
          scrolled.current = scrollPlace(host, grid);
        }
        flyToPage(id);
      }
      return;
    }

    if (view === "page" && paged && prior && !prior.paged) {
      landPages();
      // The tile that opened this page is gone; keep keyboard focus in the deck.
      if (document.activeElement === document.body) scroller.focus({ preventScroll: true });
      return;
    }

    if (prior && prior.grid === grid && !hostChanged) return;
    // First paint, a resize, or a catalog change: settle where the current view rests.
    // A glide in progress is aiming at the old layout's offsets, so it stops here.
    stopGlide();
    flight.current++;
    setFlying(false);
    if (view === "grid") {
      each((motion, index) => jumpCard(motion, gridPose(grid.rects[index]!)));
      // A resize, or crossing the phone breakpoint (which swaps the scrolling element), keeps the top card in place.
      // Other cards, as a search brings, leave the scroll alone: the top card may have moved or gone.
      if (prior?.cards === cards) {
        const anchor = scrolled.current.anchor;
        const top = anchor && scrolled.current.top > 0 ? anchoredScrollTop(grid.rects, anchor) : 0;
        if (top !== null) host.scrollTop = top;
      }
      scrolled.current = scrollPlace(host, grid);
      setGridTop(quarterScreen(host.scrollTop, viewport.height));
    } else if (paged) {
      showPages();
    } else if (focus) {
      // Resized mid-flight to a page: finish the move at the new size.
      flyToPage(flight.current);
    }
  }, [view, paged, grid, scrollsDocument, motions, stopGlide, jumpPages, setFlying]);

  /** How much each page near the column's scroll shows, as last written, so a scroll writes only what changed. */
  const shown = useRef(new Map<HTMLElement, number>());
  /** Each page's article, found once rather than at every scroll. */
  const articles = useRef(new Map<string, HTMLElement>());

  /** Shows the pages in view and hides those resting beside them under Safari's toolbars. */
  const fadePages = useCallback(() => {
    const scroller = scrollerRef.current;
    const host = scrollHost(scrollsDocument, scroller);
    if (!scroller || !host) return;
    const top = host.scrollTop;
    const first = Math.max(0, Math.floor(top / step) - 1);
    for (let index = first; index <= Math.min(cards.length - 1, first + 3); index++) {
      const { slug } = cards[index]!;
      let article = articles.current.get(slug);
      if (!article?.isConnected) {
        article = scroller.querySelector<HTMLElement>(`article[data-deck-card="${CSS.escape(slug)}"]`) ?? undefined;
        if (article) articles.current.set(slug, article);
      }
      const amount = pageShown(index, top, step);
      if (!article || shown.current.get(article) === amount) continue;
      shown.current.set(article, amount);
      article.style.opacity = amount === 1 ? "" : String(amount);
      article.style.pointerEvents = amount === 0 ? "none" : "";
    }
  }, [cards, step, scrollsDocument]);

  // After the effect above has put the column in place. Leaving the pages, every card shows again for the camera.
  useLayoutEffect(() => {
    if (layout !== "pages") return;
    const written = shown.current;
    const found = articles.current;
    fadePages();
    return () => {
      for (const article of written.keys()) {
        article.style.opacity = "";
        article.style.pointerEvents = "";
      }
      written.clear();
      found.clear();
    };
  }, [layout, fadePages]);

  // Glide to pages chosen by wheel, keys, the pager, or a link. Scroll-snap
  // stays off in flight so it cannot fight the spring.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const host = scrollHost(latest.current.scrollsDocument, scrollerRef.current);
    if (!scroller || !host || layout !== "pages") return;
    // Snapping holds a page the reader scrolled to. By the time the URL has followed, their next
    // flick may be under way, and a glide here would drag the page back against it.
    const reader = scrolledTo.current === activeIndex;
    scrolledTo.current = null;
    if (reader) return;
    const target = activeIndex * step;
    if (!pages.moving && Math.abs(host.scrollTop - target) < 1) return;
    if (reducedMotion || Math.abs(host.scrollTop - target) > step * 1.5) {
      jumpPages(host, target);
      return;
    }
    scrollPages(host, target, "glide");
  }, [activeIndex, layout, step, reducedMotion, scrollsDocument, pages, scrollPages, jumpPages]);

  useEffect(() => {
    motions.keep(new Set(cards.map(card => card.slug)));
  }, [cards, motions]);

  useEffect(
    () => () => {
      clearTimeout(settleTimer.current);
      pages.stop();
      motions.stopAll();
      window.removeEventListener("touchmove", holdTouch);
    },
    [pages, motions],
  );

  // Safari will not scroll under a finger that lands while a script runs, so a mount between flicks
  // holds up the next one. Touch scrolling mounts the pages ahead itself, while the finger moves them.
  const isMoving = useCallback(
    () =>
      Boolean(scrollerRef.current?.hasAttribute("data-flying")) ||
      pages.moving ||
      touch.current.down ||
      performance.now() - lastScroll.current < QUIET_AFTER_SCROLL_MS,
    [pages],
  );

  useEffect(() => {
    if (layout !== "pages") return;
    const onTouchStart = () => {
      touch.current = {
        down: true,
        from: scrollHost(latest.current.scrollsDocument, scrollerRef.current)?.scrollTop ?? 0,
        mounted: false,
      };
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length === 0) touch.current.down = false;
    };
    // Passive: a listener that could cancel the touch would make Safari wait for it before scrolling.
    const options = { passive: true, capture: true };
    window.addEventListener("touchstart", onTouchStart, options);
    window.addEventListener("touchend", onTouchEnd, options);
    window.addEventListener("touchcancel", onTouchEnd, options);
    return () => {
      touch.current.down = false;
      window.removeEventListener("touchstart", onTouchStart, options);
      window.removeEventListener("touchend", onTouchEnd, options);
      window.removeEventListener("touchcancel", onTouchEnd, options);
    };
  }, [layout]);

  /**
   * Mounts the next page a finger is heading for while it scrolls. Safari has
   * already let this scroll go, so the mount cannot hold it up; left to the
   * glide after the finger lifts, it would still be running when the next
   * flick lands. One card a touch keeps the work short enough to end first.
   */
  function mountUnderTouch(top: number) {
    if (touch.current.mounted) return;
    const ahead = pagesAhead(top, touch.current.from, step, cards.length).map(index => cards[index]!);
    for (const card of ahead) {
      if (loaded.current.has(card.slug) || fetching.current.has(card.slug)) continue;
      fetching.current.add(card.slug);
      void loadCard(card).then(() => loaded.current.add(card.slug));
    }
    const next = ahead.find(card => !warm.has(card.slug));
    if (!next || !loaded.current.has(next.slug)) return;
    touch.current.mounted = true;
    setWarm(current => new Set(current).add(next.slug));
  }

  useEffect(() => {
    const slugs = new Set(warmFetches.split(" "));
    for (const card of latest.current.cards) if (slugs.has(card.slug)) void loadCard(card);
  }, [warmFetches]);

  useEffect(() => {
    const card = latest.current.cards.find(each => each.slug === warmNextSlug);
    if (!card) return;
    return warmWhenReady(card, isMoving, () => startTransition(() => setWarm(current => new Set(current).add(card.slug))));
  }, [warmNextSlug, isMoving]);

  const restingTop = () => latest.current.activeIndex * step;
  const pageHost = () => scrollHost(latest.current.scrollsDocument, scrollerRef.current);
  usePaging(scrollerRef, listening && layout === "pages", {
    commitAt: commitDistance(viewport.height),
    pull: travel => {
      if (reducedMotion) return;
      const index = latest.current.activeIndex;
      const pastEnd = (travel < 0 && index === 0) || (travel > 0 && index === cards.length - 1);
      scrollPages(pageHost(), restingTop() + travel * (pastEnd ? EDGE_PULL : 1), "follow");
    },
    step: direction => {
      const next = Math.min(cards.length - 1, Math.max(0, latest.current.activeIndex + direction));
      if (next !== latest.current.activeIndex) onActiveChange(next);
      else if (pages.moving) scrollPages(pageHost(), restingTop(), "glide");
    },
    release: () => {
      const host = pageHost();
      if (pages.moving || host?.scrollTop !== restingTop()) scrollPages(host, restingTop(), "glide");
    },
  });

  function onScroll() {
    lastScroll.current = performance.now();
    const host = pageHost();
    if (!host) return;
    scrolled.current = scrollPlace(host, layout === "grid" ? latest.current.grid : undefined);
    if (layout === "grid") setGridTop(quarterScreen(host.scrollTop, viewport.height));
    if (layout !== "pages") return;
    fadePages();
    if (touch.current.down) mountUnderTouch(host.scrollTop);
    const index = Math.round(host.scrollTop / step);
    setNearIndex(index);
    clearTimeout(settleTimer.current);
    // Only a scroll the reader made picks the page; a glide already knows where it is going.
    const settle = (top: number) => {
      settleTimer.current = setTimeout(() => {
        // Laid out again since, as a turned phone swaps the scrolling element, the deck put its pages back itself:
        // this scroll was the old layout's, and read against the new one it would pick another card.
        if (pageHost() !== host || latest.current.step !== step) return;
        const now = host.scrollTop;
        // A long frame can hold this timer past the last scroll event while momentum still
        // carries the page; picking a page then would glide back against the reader's flick.
        if (Math.abs(now - top) > 1) {
          settle(now);
          return;
        }
        const resting = Math.round(now / step);
        if (!pages.moving && resting !== latest.current.activeIndex) {
          scrolledTo.current = resting;
          onActiveChange(resting);
        }
      }, SCROLL_SETTLE_MS);
    };
    settle(host.scrollTop);
  }

  const onDocumentScroll = useEffectEvent(onScroll);

  useEffect(() => {
    if (!scrollsDocument) return;
    window.addEventListener("scroll", onDocumentScroll, { passive: true });
    return () => window.removeEventListener("scroll", onDocumentScroll);
  }, [scrollsDocument]);

  return (
    <div className={styles.deck} style={{ "--page-toolbar": px(viewport.toolbar) } as CSSProperties}>
      <div ref={probeRef} className={styles.probe} aria-hidden="true" />
      <div
        ref={scrollerRef}
        className={styles.scroller}
        data-layout={layout}
        tabIndex={-1}
        onScroll={onScroll}
      >
        <div
          className={styles.content}
          style={{
            height: layout === "pages"
              ? pagesHeight(cards.length, step, scrollsDocument)
              : grid.height ? (dockRoom ? `calc(${grid.height}px + ${dockRoom})` : grid.height) : "auto",
          }}
        >
          <div
            className={styles.header}
            ref={headerRef}
            inert={view !== "grid"}
            style={{
              left: Math.max(gutter, viewport.insets.left),
              right: Math.max(gutter, viewport.insets.right),
              top: viewport.insets.top,
              maxWidth: GRID_MAX_WIDTH,
            }}
          >
            {header}
          </div>
          {!cards.length && <div style={{ paddingTop: viewport.headerHeight + viewport.insets.top }}>{empty}</div>}
          {layout === "pages"
            ? cards.map(card => (
                // A snap area taller than the screen lets a scroll rest anywhere inside it, so each is a small
                // viewport tall, the room under the toolbar a margin after it.
                <div key={card.slug} className={styles.snap} style={{ height: viewport.height, marginBottom: viewport.toolbar }} />
              ))
            : null}
          {cards.map((card, index) => (
            <DeckCard
              key={card.slug}
              card={card}
              motion={motionFor(card, index)}
              tile={grid.rects[index]!}
              page={frame}
              footRound={viewport.toolbar > 0 ? IPHONE_FOOT_ROUND : 0}
              mounted={warm.has(card.slug) || near.has(index)}
              interactive={layout === "pages"}
              current={index === activeIndex}
              // Pages never overlap. Moving the raise as the reader pages made Safari repaint two whole cards.
              raised={layout !== "pages" && index === activeIndex}
              onOpen={layout === "grid" ? () => onOpen(index) : undefined}
              onShowCode={onShowCode ? trigger => onShowCode(index, trigger) : undefined}
              onPrepareCode={onPrepareCode ? () => onPrepareCode(index) : undefined}
            />
          ))}
        </div>
      </div>
      {dock?.(cards[activeIndex] ? { card: cards[activeIndex], motion: motionFor(cards[activeIndex], activeIndex), page: frame } : null)}
    </div>
  );
}
