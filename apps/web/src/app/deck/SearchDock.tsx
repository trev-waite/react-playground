import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { borrowCaption, captionBarOf, type CaptionLoan } from "../bar/captionLoan";
import type { MorphEnds, Shape } from "../bar/morph";
import { clearMorph, drawMorph, framedOn, insetSurface, shapeOf, type MorphSurface } from "../bar/surface";
import { px, useAnimatedValues, useMotionRender, useReducedMotion } from "../motion/hooks";
import { useTheme } from "../theme/theme";
import type { DeckFocus } from "./CardDeck";
import type { Rect } from "./deckLayout";
import { ScrollFold } from "./scrollFold";
import styles from "./SearchDock.module.css";

type SearchDockProps = {
  focus: DeckFocus;
  shown: boolean;
  /** The button at the end of the row, which pages keep. */
  beside?: ReactNode;
  children: ReactNode;
};

/** The caption the dock is drawing, and the morph from the dock's own shape to it. */
type Held = { loan: CaptionLoan; ends: MorphEnds };

/** The button's top beside a caption on a page that ends at `foot`, and in the dock, once a flight between the two needs it. */
type Raised = { foot: number; page: number; dock: number | null };

const INSTANT = { duration: 0 } as const;
/** Off at once, as the finger that scrolls is, then easing out. CatalogHeader.module.css times the words and icons to it. */
const FOLD = { duration: 0.3, ease: (progress: number) => 1 - (1 - progress) ** 3 } as const;

/** From a caption bar's bottom edge up to the middle of its buttons, which the view button beside it lines up with. */
const CAPTION_BUTTON_RISE = 30;

/** Where a card's caption bar ends on its page, in the viewport. */
function captionBottom(bar: HTMLElement, page: Rect): number {
  // Measured, not worked out from the insets: with Safari's toolbars collapsed, the layout viewport the dock
  // rests on ends lower than the small viewport the pages are laid out by.
  return page.y + page.height - Number.parseFloat(getComputedStyle(bar).bottom);
}

/**
 * The phone's search, floating at the bottom where a thumb reaches it: the
 * bottom bar in its search form, and its morph into an open card's caption
 * (see ../bar/morph.ts), which the card's flight drives. As a card opens, the
 * bar grows to the caption's size and rises to where the caption rests, while
 * the search fades, the caption comes up, and the colors turn to the card's.
 * Once the card has landed, its own caption bar, drawn the same in the same
 * place, takes over; as it leaves, the dock takes the caption back.
 *
 * Scrolling down the grid folds the search into a circle, as iOS minimizes its
 * own bars, and scrolling up opens it again. The button beside it stays put,
 * and rides up with the bar to sit beside the caption on a page.
 */
export function SearchDock({ focus, shown, beside, children }: SearchDockProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const besideRef = useRef<HTMLDivElement>(null);
  const raised = useRef<Raised | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const faceRef = useRef<HTMLDivElement>(null);
  const held = useRef<Held | null>(null);
  const theme = useTheme();
  const motion = focus?.motion;
  const page = focus?.page;
  const slug = focus?.card.slug;
  const to = focus?.card.surface[theme].theme ?? theme;
  const [scrollFold] = useState(() => new ScrollFold());
  const [folded, setFolded] = useState(false);
  const reducedMotion = useReducedMotion();
  const { fold } = useAnimatedValues({ fold: folded ? 1 : 0 }, reducedMotion ? INSTANT : FOLD);

  const release = (surface: MorphSurface, caption: HTMLElement) => {
    held.current?.loan.giveBack();
    held.current = null;
    caption.replaceChildren();
    clearMorph(surface);
  };

  /** Takes the card's caption bar, and works out the morph from where the dock rests to where the bar will. */
  const hold = (dock: HTMLElement, surface: HTMLElement, bar: HTMLElement, caption: HTMLElement, page: Rect): Held => {
    const loan = borrowCaption(bar, "dock");
    loan.drawInto(caption);
    const from = shapeOf(surface);
    const bottom = captionBottom(bar, page);
    // The dock, not the bar as it is: folded, the bar is only the dock's near end.
    const within = dock.getBoundingClientRect();
    const middle = (within.left + within.right) / 2;
    const landed: Shape = {
      top: bottom - loan.size.height,
      right: middle + loan.size.width / 2,
      bottom,
      left: middle - loan.size.width / 2,
      radius: loan.radius,
    };
    return { loan, ends: { from, to: landed, within } };
  };

  /** Puts the button beside the bar where the bar is, `progress` of the way from the dock to the open card's caption. */
  const raise = (progress: number, bar: HTMLElement | null) => {
    const button = besideRef.current;
    if (!button) return;
    const rest = () => {
      for (const property of ["top", "bottom", "translate"]) button.style.removeProperty(property);
    };
    if (progress <= 0 || !page || !bar) {
      raised.current = null;
      rest();
      return;
    }
    // Measured once, not at every frame of the flight. Every card's caption ends at the same height.
    const foot = page.y + page.height;
    if (raised.current?.foot !== foot) {
      raised.current = { foot, page: captionBottom(bar, page) - CAPTION_BUTTON_RISE - button.offsetHeight / 2, dock: null };
    }
    const place = raised.current;
    // At rest on a page the dock may move, as Safari's toolbars come and go, so it is found again for the flight back.
    if (progress >= 1) place.dock = null;
    else if (place.dock === null) {
      rest();
      place.dock = button.getBoundingClientRect().top;
    }
    const below = place.dock === null ? 0 : (place.dock - place.page) * (1 - progress);
    button.style.top = px(place.page);
    button.style.bottom = "auto";
    button.style.translate = `0 ${px(below)}`;
  };

  const draw = () => {
    const dock = dockRef.current;
    const element = surfaceRef.current;
    const caption = captionRef.current;
    if (!dock || !element || !caption) return;
    const surface = insetSurface(element, framedOn(dock));
    const progress = motion?.chrome.get() ?? 0;
    // A card at rest on its page shows its own caption bar; at any other time the dock has it.
    const docked = progress < 1 || motion?.chrome.animation !== undefined;
    dock.style.visibility = docked ? "" : "hidden";

    for (const part of [element, faceRef.current]) part?.style.setProperty("--dock-fold", String(fold.get()));

    const card = progress > 0 && slug ? document.querySelector(`article[data-deck-card=${JSON.stringify(slug)}]`) : null;
    const own = card && captionBarOf(card);
    raise(progress, own);
    const bar = docked ? own : null;
    if (held.current && held.current.loan.bar !== bar) release(surface, caption);
    if (bar && page && !held.current) held.current = hold(dock, element, bar, caption, page);
    if (held.current) drawMorph(surface, held.current.ends, progress);
  };

  useMotionRender(useMemo(() => (motion ? [motion.chrome, fold] : [fold]), [motion, fold]), draw);

  useEffect(() => {
    const dock = dockRef.current;
    if (!shown || !dock) return;
    scrollFold.lookAway();
    const open = () => {
      scrollFold.open();
      setFolded(false);
    };
    const onScroll = (event: Event) => {
      const root = document.documentElement;
      const scroller = event.target === document ? root : event.target;
      if (!(scroller instanceof HTMLElement) || (scroller !== root && scroller.dataset.layout !== "grid")) return;
      // The reader is typing; the results scroll behind the open field.
      if (document.activeElement instanceof HTMLInputElement && dockRef.current?.contains(document.activeElement)) return;
      const height = scroller === root ? innerHeight : scroller.clientHeight;
      setFolded(scrollFold.scrolled(scroller.scrollTop, scroller.scrollHeight - height));
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    // A press counts as well as focus: a screen reader's may move no focus, or find it already on the button.
    dock.addEventListener("focusin", open);
    dock.addEventListener("click", open);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      dock.removeEventListener("focusin", open);
      dock.removeEventListener("click", open);
    };
  }, [shown, scrollFold]);

  // Safari keeps fixed elements on the layout viewport, which runs on behind the keyboard; the visual viewport ends at it.
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const row = rowRef.current;
    if (!viewport || !row) return;
    const place = () => {
      const covered = innerHeight - viewport.height - viewport.offsetTop;
      // Pinch zoom shrinks the visual viewport too, and the dock should not chase it.
      const keyboard = Math.abs(viewport.scale - 1) < 0.01 ? Math.max(0, covered) : 0;
      row.style.setProperty("--keyboard", `${keyboard}px`);
    };
    place();
    viewport.addEventListener("resize", place);
    viewport.addEventListener("scroll", place);
    return () => {
      viewport.removeEventListener("resize", place);
      viewport.removeEventListener("scroll", place);
    };
  }, []);

  useLayoutEffect(
    () => () => {
      held.current?.loan.giveBack();
    },
    [],
  );

  return (
    <div ref={rowRef} className={styles.row} data-paired={beside ? "" : undefined}>
      <div
        ref={dockRef}
        className={styles.dock}
        data-from={theme}
        data-to={to}
        data-folded={folded || undefined}
        inert={!shown}
      >
        <div ref={surfaceRef} className={styles.surface}>
          <div className={styles.clip}>
            <div ref={captionRef} className={styles.caption} aria-hidden="true" />
          </div>
        </div>
        <div ref={faceRef} className={styles.face}>{children}</div>
      </div>
      {beside ? (
        <div ref={besideRef} className={styles.beside} data-from={theme} data-to={shown ? undefined : to}>
          {beside}
        </div>
      ) : null}
    </div>
  );
}
