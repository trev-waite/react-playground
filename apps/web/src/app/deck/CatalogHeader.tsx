import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { SITE_TITLE } from "../../lib/liveRoutes";
import { categories, type Category } from "./catalogFilter";
import styles from "./CatalogHeader.module.css";

/** The grid's title, and the search beside it where the search is not docked. */
export function CatalogHeader({ search }: { search?: ReactNode }) {
  return (
    <header className={styles.header}>
      <h1 className={styles.title} aria-label={SITE_TITLE}>
        <span className={styles.name}>{SITE_TITLE}</span>
        <span className={styles.initials} aria-hidden="true">TS</span>
        <svg className={styles.rays} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="4.4" strokeLinecap="round" aria-hidden="true">
          <path d="m4 12 2-9M14 17l9-10M19 27l10-2" />
        </svg>
      </h1>
      {search}
    </header>
  );
}

type CatalogSearchProps = {
  active: boolean;
  /** In the phone's dock at the bottom, where the filters open upward. */
  docked?: boolean;
  category: Category;
  query: string;
  /** The filter button, so whoever clears the filters can hand it focus. */
  filterRef: RefObject<HTMLButtonElement | null>;
  onCategory: (category: Category) => void;
  onQuery: (query: string) => void;
  /** Enter in the search. */
  onOpenFirst: () => void;
};

export function CatalogSearch({ active, docked = false, category, query, filterRef, onCategory, onQuery, onOpenFirst }: CatalogSearchProps) {
  const field = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const filterId = useId();
  const [open, setOpen] = useState(false);
  const [keyboard, setKeyboard] = useState(false);

  if (!active && open) setOpen(false);

  function dismiss() {
    setOpen(false);
    filterRef.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open || !panel.current) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    // A scroll is the reader moving on. Left open, the panel would take their next tap just to close.
    function scrolled(event: Event) {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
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
        aria-label={`Filter components, ${category}`}
        aria-expanded={open}
        aria-controls={filterId}
        data-filtered={category !== "All" || undefined}
        onClick={() => setOpen(!open)}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
          <g>
            <path d="M3 6h2m4 0h8M3 14h8m4 0h2" />
            <circle cx="7" cy="6" r="2" />
            <circle cx="13" cy="14" r="2" />
          </g>
          <path d="m5 5 10 10M15 5 5 15" />
        </svg>
      </button>
      <div className={styles.panel} ref={panel} inert={!open} id={filterId} role="group" aria-label="Filter components">
        <div className={styles.surface}>
          <div className={styles.options}>
            {categories.map(name => (
              <button
                key={name}
                type="button"
                aria-pressed={category === name}
                onClick={() => {
                  onCategory(name);
                  dismiss();
                }}
              >
                {name}
                {category === name && (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m3 8 3 3 7-7" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
      <label>
        <input
          ref={field}
          type="search"
          placeholder={category === "All" ? "Search" : `Search ${category}`}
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
