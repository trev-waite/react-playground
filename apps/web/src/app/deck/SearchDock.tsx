import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { borrowCaption, captionBarOf, type CaptionLoan } from "../bar/captionLoan";
import type { MorphEnds, Shape } from "../bar/morph";
import { clearMorph, drawMorph, framedOn, insetSurface, shapeOf, type MorphSurface } from "../bar/surface";
import { useMotionRender } from "../motion/hooks";
import { useTheme } from "../theme/theme";
import type { DeckFocus } from "./CardDeck";
import type { Rect } from "./deckLayout";
import styles from "./SearchDock.module.css";

/** The caption the dock is drawing, and the morph from the dock's own shape to it. */
type Held = { loan: CaptionLoan; ends: MorphEnds };

/**
 * The phone's search, floating at the bottom where a thumb reaches it: the
 * bottom bar in its search form, and its morph into an open card's caption
 * (see ../bar/morph.ts), which the card's flight drives. As a card opens, the
 * bar grows to the caption's size and rises to where the caption rests, while
 * the search fades, the caption comes up, and the colors turn to the card's.
 * Once the card has landed, its own caption bar, drawn the same in the same
 * place, takes over; as it leaves, the dock takes the caption back.
 */
export function SearchDock({ focus, shown, children }: { focus: DeckFocus; shown: boolean; children: ReactNode }) {
  const dockRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const held = useRef<Held | null>(null);
  const theme = useTheme();
  const motion = focus?.motion;
  const page = focus?.page;
  const slug = focus?.card.slug;
  const to = focus?.card.surface[theme].theme ?? theme;

  const release = (surface: MorphSurface, caption: HTMLElement) => {
    held.current?.loan.giveBack();
    held.current = null;
    caption.replaceChildren();
    clearMorph(surface);
  };

  /** Takes the card's caption bar, and works out the morph from where the dock rests to where the bar will. */
  const hold = (surface: HTMLElement, bar: HTMLElement, caption: HTMLElement, page: Rect): Held => {
    const loan = borrowCaption(bar, "dock");
    loan.drawInto(caption);
    const from = shapeOf(surface);
    // Measured, not worked out from the insets: with Safari's toolbars collapsed, the layout viewport the dock
    // rests on ends lower than the small viewport the pages are laid out by.
    const bottom = page.y + page.height - Number.parseFloat(getComputedStyle(bar).bottom);
    const middle = (from.left + from.right) / 2;
    const landed: Shape = {
      top: bottom - loan.size.height,
      right: middle + loan.size.width / 2,
      bottom,
      left: middle - loan.size.width / 2,
      radius: loan.radius,
    };
    return { loan, ends: { from, to: landed, within: from } };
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

    const card = docked && progress > 0 && slug ? document.querySelector(`article[data-deck-card=${JSON.stringify(slug)}]`) : null;
    const bar = card && captionBarOf(card);
    if (held.current && held.current.loan.bar !== bar) release(surface, caption);
    if (bar && page && !held.current) held.current = hold(element, bar, caption, page);
    if (held.current) drawMorph(surface, held.current.ends, progress);
  };

  useMotionRender(useMemo(() => (motion ? [motion.chrome] : []), [motion]), draw);

  // Safari keeps fixed elements on the layout viewport, which runs on behind the keyboard; the visual viewport ends at it.
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const dock = dockRef.current;
    if (!viewport || !dock) return;
    const place = () => {
      const covered = innerHeight - viewport.height - viewport.offsetTop;
      // Pinch zoom shrinks the visual viewport too, and the dock should not chase it.
      const keyboard = Math.abs(viewport.scale - 1) < 0.01 ? Math.max(0, covered) : 0;
      dock.style.setProperty("--keyboard", `${keyboard}px`);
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
    <div ref={dockRef} className={styles.dock} data-from={theme} data-to={to} inert={!shown}>
      <div ref={surfaceRef} className={styles.surface}>
        <div className={styles.clip}>
          <div ref={captionRef} className={styles.caption} aria-hidden="true" />
        </div>
      </div>
      <div className={styles.face}>{children}</div>
    </div>
  );
}
