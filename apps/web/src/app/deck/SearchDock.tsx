import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useMotionRender } from "../motion/hooks";
import { useTheme } from "../theme/theme";
import type { DeckFocus } from "./CardDeck";
import styles from "./SearchDock.module.css";

/** Points in the flight from grid (0) to page (1): the search is gone by LEFT, the caption shows from SHOW_FROM to SHOWN, and the colors turn from TINT_FROM to TINTED. */
const LEFT = 0.35;
const SHOW_FROM = 0.35;
const SHOWN = 0.9;
const TINT_FROM = 0.3;
const TINTED = 0.8;

/** What a caption bar takes from its card: its colors, and the page size it lays itself out by. */
const CARD_VARIABLES = ["--card-ink", "--card-on-ink", "--card-ink-muted", "--card-bar", "--card-bar-border", "--page-width", "--page-height"];

function ease(t: number) {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

/** The caption the dock holds: whose it is, and the sizes the bar grows between. */
type Held = { card: HTMLElement; from: { width: number; height: number }; to: { width: number; height: number } };

/**
 * The phone's search, floating at the bottom where a thumb reaches it, and
 * the open card's caption bar too: one bar. As a card opens the bar grows with
 * it to the caption's size and rises to where the caption rests, the search fades, the
 * caption comes up in its place, and the colors turn to the card's. Once the
 * card has landed, its own caption bar, drawn the same in the same place,
 * takes over; as it leaves, the dock takes the caption back.
 */
export function SearchDock({ focus, shown, children }: { focus: DeckFocus; shown: boolean; children: ReactNode }) {
  const dockRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const held = useRef<Held | null>(null);
  const theme = useTheme();
  const motion = focus?.motion;
  const slug = focus?.card.slug;
  const to = focus?.card.surface[theme].theme ?? theme;

  const release = () => {
    held.current?.card.removeAttribute("data-caption-docked");
    held.current = null;
    captionRef.current?.replaceChildren();
  };

  /** Draws the card's caption bar into the dock: the same markup and styles at the same size, so it lays out the same. */
  const hold = (dock: HTMLElement, card: HTMLElement, footer: HTMLElement, caption: HTMLElement) => {
    const copy = footer.cloneNode(true) as HTMLElement;
    copy.removeAttribute("style");
    for (const element of Array.from(copy.querySelectorAll("[id]"))) element.removeAttribute("id");
    const computed = getComputedStyle(card);
    for (const name of CARD_VARIABLES) caption.style.setProperty(name, computed.getPropertyValue(name));
    // Its laid-out size, unrounded and before the flight's scale, so the bar lands on it to the subpixel.
    const box = getComputedStyle(footer);
    const size = { width: Number.parseFloat(box.width), height: Number.parseFloat(box.height) };
    caption.style.width = `${size.width}px`;
    caption.style.height = `${size.height}px`;
    caption.replaceChildren(copy);
    // Hidden while the dock draws it, so there is only ever one.
    card.setAttribute("data-caption-docked", "");
    held.current = { card, from: { width: dock.offsetWidth, height: dock.offsetHeight }, to: size };
  };

  const draw = () => {
    const dock = dockRef.current;
    const surface = surfaceRef.current;
    const caption = captionRef.current;
    if (!dock || !surface || !caption) return;
    const chrome = motion?.chrome.get() ?? 0;
    // A card at rest on its page shows its own caption bar; at any other time the dock has it.
    const docked = chrome < 1 || motion?.chrome.animation !== undefined;
    dock.style.visibility = docked ? "" : "hidden";

    const card = docked && chrome > 0 && slug ? document.querySelector<HTMLElement>(`article[data-deck-card=${JSON.stringify(slug)}]`) : null;
    if (held.current && held.current.card !== card) release();
    const footer = card?.querySelector<HTMLElement>(":scope > footer");
    if (card && footer && !held.current) hold(dock, card, footer, caption);

    const tint = ease((chrome - TINT_FROM) / (TINTED - TINT_FROM));
    dock.style.setProperty("--dock-leave", `${ease(chrome / LEFT)}`);
    dock.style.setProperty("--dock-show", `${ease((chrome - SHOW_FROM) / (SHOWN - SHOW_FROM))}`);
    dock.style.setProperty("--dock-tint", `${tint}`);
    // Between a light bar and a dark one the glass thins as it turns, rather than going grey.
    dock.style.setProperty("--dock-thin", `${to === theme ? 0 : 0.5 * Math.sin(Math.PI * tint)}`);

    const sizes = held.current;
    if (!sizes) {
      surface.style.inset = "";
      return;
    }
    // In step with the card's flight, about the dock's bottom center, rising from where the dock rests to where the caption does.
    const width = sizes.from.width + (sizes.to.width - sizes.from.width) * chrome;
    const height = sizes.from.height + (sizes.to.height - sizes.from.height) * chrome;
    const side = (sizes.from.width - width) / 2;
    const rise = `${chrome} * var(--dock-rise)`;
    surface.style.inset = `calc(${sizes.from.height - height}px - ${rise}) ${side}px calc(${rise}) ${side}px`;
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
      held.current?.card.removeAttribute("data-caption-docked");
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
