import { useInsertionEffect, useSyncExternalStore } from "react";

/** Matches the knight site's mobile layout boundary. */
const PHONE_QUERY = "(max-width: 768px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isPhone() {
  return window.matchMedia(PHONE_QUERY).matches;
}

/** Whether the screen is phone-sized, where Live lays itself out for touch. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, isPhone);
}

/**
 * On phones the deck scrolls the document instead of its own scroller. Safari
 * only draws its toolbars as glass over the page when the document scrolls;
 * an inner scroller gets solid bars. Marks the root so the page styles follow.
 */
export function useDocumentScroll(enabled: boolean): boolean {
  const active = useIsPhone() && enabled;

  // Before any layout effect: cards measure themselves in theirs, and the mark changes their size.
  useInsertionEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    const restoration = history.scrollRestoration;
    root.dataset.scroll = "document";
    // The deck places the scroll itself; a restored offset would land between pages.
    history.scrollRestoration = "manual";
    return () => {
      delete root.dataset.scroll;
      history.scrollRestoration = restoration;
    };
  }, [active]);

  return active;
}
