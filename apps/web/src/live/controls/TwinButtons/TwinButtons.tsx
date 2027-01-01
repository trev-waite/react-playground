import { useState } from "react";
import styles from "./TwinButtons.module.css";

type View = "grid" | "page";

type TwinButtonsProps = {
  label: string;
  defaultView?: View;
  /** The arrow was pressed. From a page it also goes back to the grid. */
  onBack?: () => void;
  onViewChange?: (view: View) => void;
};

/** Back, and a switch between every item and one, in two circles joined by a neck that dips in like water. */
export function TwinButtons({ label, defaultView = "grid", onBack, onViewChange }: TwinButtonsProps) {
  const [view, setView] = useState(defaultView);
  const [backs, setBacks] = useState(0);

  function show(next: View) {
    if (next === view) return;
    setView(next);
    onViewChange?.(next);
  }

  return (
    <div className={styles.pair} role="group" aria-label={label}>
      <svg className={styles.shape} viewBox="0 0 104 52" aria-hidden="true">
        <path d="M 40.91 4.7 C 46.72 8.77 57.28 8.77 63.09 4.7 A 26 26 0 1 1 63.09 47.3 C 57.28 43.23 46.72 43.23 40.91 47.3 A 26 26 0 1 1 40.91 4.7 Z" />
      </svg>
      <button
        type="button"
        className={styles.button}
        aria-label="Back"
        onClick={() => {
          setBacks(backs + 1);
          show("grid");
          onBack?.();
        }}
      >
        <svg key={backs} className={styles.arrow} data-pressed={backs > 0 || undefined} width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M15.5 10H4.5M9 5.5L4.5 10L9 14.5" />
        </svg>
      </button>
      <button
        type="button"
        className={styles.button}
        aria-label="Show all"
        aria-pressed={view === "grid"}
        onClick={() => show(view === "grid" ? "page" : "grid")}
      >
        <svg className={styles.tiles} data-view={view} width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <rect x="3" y="3" width="6.5" height="6.5" rx="2" />
          <rect x="10.5" y="3" width="6.5" height="6.5" rx="2" />
          <rect x="3" y="10.5" width="6.5" height="6.5" rx="2" />
          <rect x="10.5" y="10.5" width="6.5" height="6.5" rx="2" />
        </svg>
      </button>
    </div>
  );
}
