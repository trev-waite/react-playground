import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { borrowCaption, captionBarOf, captionViewOf, type CaptionLoan } from "../bar/captionLoan";
import { morphFrame, shiftShape, type Edges, type MorphEnds } from "../bar/morph";
import { clearFrame, clearMorph, drawFrame, drawMorph, framedOn, insetSurface, shapeOf, type MorphSurface } from "../bar/surface";
import { px, useMotionRender } from "../motion/hooks";
import { useTheme } from "../theme/theme";
import type { DeckFocus } from "./CardDeck";
import type { Rect } from "./deckLayout";
import { DockFolded } from "./FilterIcon";
import { ScrollFold } from "./scrollFold";
import styles from "./SearchDock.module.css";

type SearchDockProps = {
  focus: DeckFocus;
  shown: boolean;
  /** The button at the end of the row, which a page's caption bar takes in. */
  beside?: ReactNode;
  children: ReactNode;
};

/** The caption the dock is drawing, and the morph from the dock's own shape to it. */
type Held = { loan: CaptionLoan; ends: MorphEnds };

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
 * own bars, and scrolling up opens it again. The stylesheet runs the fold, off
 * the page's own thread, by sliding the bar's far end. The button beside it
 * stays put. As a card opens, the bar grows out under it, and it moves to its
 * place on the caption.
 */
export function SearchDock({ focus, shown, beside, children }: SearchDockProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const besideRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const held = useRef<Held | null>(null);
  const theme = useTheme();
  const motion = focus?.motion;
  const page = focus?.page;
  const slug = focus?.card.slug;
  const to = focus?.card.surface[theme].theme ?? theme;
  const [scrollFold] = useState(() => new ScrollFold());
  const [folded, setFolded] = useState(false);

  const release = (dock: HTMLElement, surface: MorphSurface, caption: HTMLElement) => {
    held.current?.loan.giveBack();
    held.current = null;
    dock.removeAttribute("data-morphs");
    for (const element of [dock, besideRef.current]) {
      for (const property of ["--caption-in", "--caption-reach", "--to-bar"]) element?.style.removeProperty(property);
    }
    caption.replaceChildren();
    clearMorph(surface);
    if (besideRef.current) clearFrame(framedOn(besideRef.current));
  };

  /** Takes the card's caption bar, and works out the morph from where the dock rests to where the bar will. */
  const hold = (dock: HTMLElement, end: HTMLElement, bar: HTMLElement, caption: HTMLElement, page: Rect): Held => {
    const loan = borrowCaption(bar, "dock");
    loan.drawInto(caption);
    const bottom = captionBottom(bar, page);
    const within = shapeOf(dock);
    // The bar as it shows now, folded or on the way.
    const from: Edges = { ...within, right: shapeOf(end).right };
    const middle = page.x + page.width / 2;
    const landed: Edges = {
      top: bottom - loan.size.height,
      right: middle + loan.size.width / 2,
      bottom,
      left: middle - loan.size.width / 2,
    };
    dock.setAttribute("data-morphs", "");
    dock.style.setProperty("--caption-shift", px(landed.left - from.left));
    const view = captionViewOf(caption);
    if (view && besideRef.current) {
      const box = shapeOf(caption);
      const place = shapeOf(view);
      const rest = shapeOf(besideRef.current);
      besideRef.current.style.setProperty("--travel-x", px(landed.left + (place.left + place.right) / 2 - box.left - (rest.left + rest.right) / 2));
      besideRef.current.style.setProperty("--travel-y", px(landed.top + (place.top + place.bottom) / 2 - box.top - (rest.top + rest.bottom) / 2));
    }
    return { loan, ends: { from, to: landed, within } };
  };

  /** Shows the button while the dock has the caption. At rest on a page the caption bar's own is there, just where this one came to. */
  const showBeside = (button: HTMLElement, docked: boolean, bar: HTMLElement | null) => {
    if (!docked && bar && button.contains(document.activeElement)) captionViewOf(bar)?.querySelector("button")?.focus({ preventScroll: true });
    // The bar takes focus only once its page has landed. Hidden before then, this button would lose it.
    button.style.visibility = docked || button.contains(document.activeElement) ? "" : "hidden";
  };

  /**
   * The morph's ends now. A code sheet still shrinking when the card left is drawn here to its end: the bar reaches
   * past its own path by what the sheet has left, as opaque as the sheet, and its words and button come up as they did there.
   */
  const endsNow = ({ loan: { unfinished, paint }, ends }: Held, dock: HTMLElement): MorphEnds => {
    if (!unfinished) return ends;
    const left = unfinished.progress.get();
    for (const element of [dock, besideRef.current]) {
      element?.style.setProperty("--caption-in", String(1 - morphFrame(left).out));
      element?.style.setProperty("--to-bar", paint.fill);
      element?.style.setProperty("--caption-reach", px(unfinished.reach.left * left));
    }
    const { top, right, bottom, left: near } = unfinished.reach;
    const by = { top: top * left, right: right * left, bottom: bottom * left, left: near * left };
    return { from: shiftShape(ends.from, by), to: shiftShape(ends.to, by), within: ends.within };
  };

  const draw = () => {
    const dock = dockRef.current;
    const element = surfaceRef.current;
    const end = endRef.current;
    const caption = captionRef.current;
    if (!dock || !element || !end || !caption) return;
    const surface = insetSurface(element, framedOn(dock));
    const progress = motion?.chrome.get() ?? 0;
    // A card at rest on its page shows its own caption bar; at any other time the dock has it.
    const docked = progress < 1 || motion?.chrome.animation !== undefined;
    dock.style.visibility = docked ? "" : "hidden";

    const card = progress > 0 && slug ? document.querySelector(`article[data-deck-card=${JSON.stringify(slug)}]`) : null;
    const own = card && captionBarOf(card);
    const bar = docked ? own : null;
    if (held.current && held.current.loan.bar !== bar) release(dock, surface, caption);
    if (bar && page && !held.current) held.current = hold(dock, end, bar, caption, page);
    if (held.current) drawMorph(surface, endsNow(held.current, dock), progress);
    const button = besideRef.current;
    if (!button) return;
    if (held.current) drawFrame(framedOn(button), progress);
    showBeside(button, docked, own);
  };

  useMotionRender(useMemo(() => (motion ? [motion.chrome] : []), [motion]), draw);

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
        <div className={styles.near}>
          <div className={styles.end} />
        </div>
        <div className={styles.far}>
          <div ref={endRef} className={styles.end} />
        </div>
        <div className={styles.face}>
          <DockFolded value={folded}>{children}</DockFolded>
        </div>
      </div>
      {beside ? (
        <div ref={besideRef} className={styles.beside} data-from={theme} data-to={to}>
          {beside}
        </div>
      ) : null}
    </div>
  );
}
