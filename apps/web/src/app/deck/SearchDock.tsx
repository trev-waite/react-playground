import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from "react";
import { frame } from "../motion/frameLoop";
import { useTheme } from "../theme/theme";
import type { DeckFocus } from "./CardDeck";
import { footerOpacity } from "./deckLayout";
import styles from "./SearchDock.module.css";

/** Points in the flight: the search is gone by LEFT, and by LANDED the bar has its caption's size and sits on it. */
const LEFT = 0.4;
const LANDED = 0.85;
/** From here the bar joins the caption. */
const ATTACH_FROM = 0.6;
/**
 * Between a light bar and a dark one any blend is grey, so a bar changing
 * theme fades out by OUT and back in as the other from IN_FROM, once it rides
 * on the card.
 */
const OUT = 0.5;
const IN_FROM = 0.65;
/** The caption bar's least inset in its card on a phone, as DeckCard.module.css sets it. */
const CAPTION_INSET = 16;

function ease(t: number) {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * The phone's search, floating at the bottom where a thumb reaches it. As a
 * card opens, the search fades, the bar takes on the card's caption colors and
 * moves onto the caption bar the card is bringing, then hands over to it as
 * the caption's text fades in. Closing runs the same frames back.
 */
export function SearchDock({ focus, shown, children }: { focus: DeckFocus; shown: boolean; children: ReactNode }) {
  const dockRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const motion = focus?.motion;
  const slug = focus?.card.slug;
  const to = focus?.card.surface[theme].theme ?? theme;

  const draw = useEffectEvent(() => {
    const dock = dockRef.current;
    const surface = surfaceRef.current;
    if (!dock || !surface) return;
    const chrome = motion?.chrome.get() ?? 0;
    const fade = footerOpacity(chrome);
    const attach = ease((chrome - ATTACH_FROM) / (LANDED - ATTACH_FROM));
    const grow = ease(chrome / LANDED);
    const crossing = to !== theme;
    const show = !crossing ? 1 : chrome < OUT ? 1 - ease(chrome / OUT) : ease((chrome - IN_FROM) / (LANDED - IN_FROM));
    dock.style.setProperty("--dock-leave", `${ease(chrome / LEFT)}`);
    dock.style.setProperty("--dock-join", `${attach}`);
    dock.style.setProperty("--dock-side", !crossing || chrome >= OUT ? "1" : "0");
    dock.style.setProperty("--dock-show", `${show}`);
    dock.style.setProperty("--dock-fade", `${fade}`);
    // Gone once the caption has taken over, so a page never pays for the dock's blur.
    dock.style.visibility = fade >= 1 ? "hidden" : "";

    const footer = chrome > 0 && fade < 1 && slug ? document.querySelector(`article[data-deck-card=${JSON.stringify(slug)}] > footer`) : null;
    if (!footer) {
      surface.style.inset = "";
      return;
    }
    // This runs after every card has written this frame's styles, so these are the rects about to be painted.
    const from = dock.getBoundingClientRect();
    const bar = footer.getBoundingClientRect();
    const card = footer.parentElement?.getBoundingClientRect() ?? bar;
    // First the bar grows to the caption's size where it rests, which is where the caption lands.
    const width = from.width + (bar.width - from.width) * grow;
    const height = from.height + (bar.height - from.height) * grow;
    const grown = { top: from.bottom - height, right: from.right - (from.width - width) / 2, bottom: from.bottom, left: from.left + (from.width - width) / 2 };
    // Then it joins the caption for the landing. Mid-flight the caption is its page width on a smaller card, so it keeps to the card.
    const bottom = Math.min(bar.bottom, card.bottom - CAPTION_INSET);
    const caption = { top: bottom - bar.height, right: Math.min(bar.right, card.right - CAPTION_INSET), bottom, left: Math.max(bar.left, card.left + CAPTION_INSET) };
    const at = (side: keyof typeof grown) => grown[side] + (caption[side] - grown[side]) * attach;
    surface.style.inset = `${at("top") - from.top}px ${from.right - at("right")}px ${from.bottom - at("bottom")}px ${at("left") - from.left}px`;
  });

  useLayoutEffect(() => {
    const run = () => draw();
    // With no card to follow, as when a search finds none, the dock rests as on the grid.
    if (!motion) return run();
    const schedule = () => frame.postRender(run);
    const unsubscribes = Object.values(motion).map(value => value.on(schedule));
    schedule();
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
      frame.cancel(run);
    };
  }, [motion]);

  return (
    <div
      ref={dockRef}
      className={styles.dock}
      data-from={theme}
      data-to={to}
      inert={!shown}
    >
      <div ref={surfaceRef} className={styles.surface} aria-hidden="true" />
      <div className={styles.face}>{children}</div>
    </div>
  );
}
