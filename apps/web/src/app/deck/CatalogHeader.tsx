import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { SITE_TITLE } from "../../lib/liveRoutes";
import { categories, toggleCategory, type Category } from "./catalogFilter";
import { frame } from "../motion/frameLoop";
import styles from "./CatalogHeader.module.css";

/** The grid's title with the search beside it, or `mark` in its place on a phone, whose search is docked. */
export function CatalogHeader({ mark, children }: { mark?: ReactNode; children?: ReactNode }) {
  return (
    <header className={styles.header} data-marked={mark ? "" : undefined}>
      {mark ? (
        <>
          <h1 className={styles.srOnly}>{SITE_TITLE}</h1>
          {mark}
        </>
      ) : (
        <h1 className={styles.title} aria-label={SITE_TITLE}>
          <span className={styles.name}>{SITE_TITLE}</span>
          <span className={styles.initials} aria-hidden="true">TS</span>
          <svg className={styles.rays} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="4.4" strokeLinecap="round" aria-hidden="true">
            <path d="m4 12 2-9M14 17l9-10M19 27l10-2" />
          </svg>
        </h1>
      )}
      {children}
    </header>
  );
}

type CatalogSearchProps = {
  active: boolean;
  /** In the phone's dock at the bottom, where the filters open upward. */
  docked?: boolean;
  /** The categories shown; none means all of them. */
  chosen: readonly Category[];
  /** How many of the search's matches each category holds. */
  counts: Record<Category | "All", number>;
  query: string;
  /** The filter button, so whoever clears the filters can hand it focus. */
  filterRef: RefObject<HTMLButtonElement | null>;
  onChoose: (chosen: Category[]) => void;
  onQuery: (query: string) => void;
  /** Enter in the search. */
  onOpenFirst: () => void;
};

const named = new Intl.ListFormat("en", { type: "conjunction" });

export function CatalogSearch({ active, docked = false, chosen, counts, query, filterRef, onChoose, onQuery, onOpenFirst }: CatalogSearchProps) {
  const field = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const filterId = useId();
  const [open, setOpen] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  /** Frames left in which a scroll is the grid settling after a choice, not the reader. */
  const choosing = useRef(0);
  // The badge keeps its last number while it shrinks away.
  const [badge, setBadge] = useState(chosen.length);
  if (chosen.length > 0 && chosen.length !== badge) setBadge(chosen.length);

  if (!active && open) setOpen(false);

  function dismiss() {
    setOpen(false);
    filterRef.current?.focus({ preventScroll: true });
  }

  // Closing under a focused option would leave focus on nothing, once the panel is inert.
  const leave = useEffectEvent(() => {
    if (panel.current?.contains(document.activeElement)) filterRef.current?.focus({ preventScroll: true });
    setOpen(false);
  });

  useEffect(() => {
    if (!open || !panel.current) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    // Scrolling the page or the grid is the reader moving on. Left open, the panel would take their next tap
    // just to close. Not so a component scrolling its own content, nor the scroll a grid made shorter by a choice
    // pulls up with it.
    function scrolled(event: Event) {
      const target = event.target;
      if (choosing.current || (target instanceof Element && (target.closest("[data-deck-card]") || panel.current?.contains(target)))) return;
      leave();
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("focusin", outside);
    window.addEventListener("scroll", scrolled, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("focusin", outside);
      window.removeEventListener("scroll", scrolled, { capture: true });
    };
  }, [open]);

  const onWindowKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === "Tab") setKeyboard(true);
    if (open && event.key === "Escape") {
      event.preventDefault();
      dismiss();
      return;
    }
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable], dialog")) return;
    event.preventDefault();
    setKeyboard(true);
    field.current?.scrollIntoView({ block: "center" });
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  });

  useEffect(() => {
    if (!active) return;
    window.addEventListener("keydown", onWindowKeyDown, true);
    return () => window.removeEventListener("keydown", onWindowKeyDown, true);
  }, [active]);

  function choose(next: Category[]) {
    onChoose(next);
    // The grid lays out again in the next frame; its scroll events have all fired by the one after.
    if (choosing.current === 0) frame.update(settle);
    choosing.current = 2;
  }

  function settle() {
    choosing.current -= 1;
    if (choosing.current > 0) frame.update(settle);
  }

  function clear() {
    onQuery("");
    field.current?.focus();
  }

  return (
    <div
      className={styles.search}
      ref={root}
      role="search"
      data-open={open || undefined}
      data-keyboard={keyboard || undefined}
      data-docked={docked || undefined}
      data-catalog-search={active ? "active" : undefined}
      onPointerDownCapture={() => setKeyboard(false)}
    >
      {/* Tiles fill the grid, so the click that closes the panel must not reach the one under it. */}
      {open && <div className={styles.backdrop} role="presentation" onMouseDown={event => event.preventDefault()} onClick={dismiss} />}
      <button
        className={styles.trigger}
        ref={filterRef}
        type="button"
        aria-label={`Filter components, ${chosen.length > 0 ? named.format(chosen) : "All"}`}
        aria-expanded={open}
        aria-controls={filterId}
        data-filtered={chosen.length > 0 || undefined}
        data-searched={query ? "" : undefined}
        onClick={event => {
          // Safari and screen readers press a button without focusing it, and focus is what opens a folded dock.
          event.currentTarget.focus({ preventScroll: true });
          setOpen(!open);
        }}
      >
        <span className={styles.sliders}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
            <path d="M3 6h2m4 0h8M3 14h8m4 0h2" />
            <circle cx="7" cy="6" r="2" />
            <circle cx="13" cy="14" r="2" />
          </svg>
        </span>
        <span className={styles.close}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
            <path d="m5 5 10 10M15 5 5 15" />
          </svg>
        </span>
        <span className={styles.badge} aria-hidden="true">{badge}</span>
        {docked ? (
          <span className={styles.magnifier}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
              <circle cx="9" cy="9" r="5.5" />
              <path d="m13.2 13.2 3.8 3.8" />
            </svg>
          </span>
        ) : null}
      </button>
      <div className={styles.panel} ref={panel} inert={!open} id={filterId} role="group" aria-label="Filter components">
        <div className={styles.frame}>
          <div className={styles.surface}>
            {/* Toggles, so several categories can show at once; All lets them all go. */}
            <div className={styles.options}>
              <Option name="All" count={counts.All} chosen={chosen.length === 0} onToggle={() => chosen.length > 0 && choose([])} />
              <div className={styles.rule} />
              {categories.map(name => (
                <Option key={name} name={name} count={counts[name]} chosen={chosen.includes(name)} onToggle={() => choose(toggleCategory(chosen, name))} />
              ))}
            </div>
          </div>
        </div>
      </div>
      <label>
        <input
          ref={field}
          type="search"
          placeholder={chosen.length === 1 ? `Search ${chosen[0]}` : chosen.length > 1 ? `Search ${chosen.length} categories` : "Search"}
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          onFocus={() => setOpen(false)}
          aria-label="Search components"
          aria-keyshortcuts="/"
          value={query}
          onChange={event => onQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              if (query) clear();
              else event.currentTarget.blur();
            }
            if (event.key === "Enter") {
              // Left alone, the key scrolls the field back into view under the camera as it flies to the page.
              event.preventDefault();
              if (query.trim()) onOpenFirst();
            }
          }}
        />
        <kbd aria-hidden="true">
          <svg width="1em" height="1em" viewBox="0 0 12 12">
            <path d="M4.5 10.5 7.5 1.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </kbd>
      </label>
      {query && (
        <button
          className={styles.clear}
          type="button"
          aria-label="Clear search"
          onMouseDown={event => event.preventDefault()}
          onClick={clear}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="m4 4 8 8m-8 0 8-8" />
          </svg>
        </button>
      )}
    </div>
  );
}

/** One category in the filters: a check, its name, and how many of the search's matches it holds. */
function Option({ name, count, chosen, onToggle }: { name: string; count: number; chosen: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={chosen} data-empty={count === 0 || undefined} onClick={onToggle}>
      <span className={styles.check} aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6.5 10.5 2.5 2.5 4.5-5.5" pathLength="1" />
        </svg>
      </span>
      <span className={styles.option}>{name}</span>
      <span className={styles.count} aria-hidden="true">{count}</span>
    </button>
  );
}
