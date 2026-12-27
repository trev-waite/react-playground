import type { ReactNode } from "react";
import styles from "./Pager.module.css";

/** The index a step away among `count`, round either end. */
export function stepIndex(index: number, delta: -1 | 1, count: number): number {
  return (index + delta + count) % count;
}

type PagerProps = {
  label: string;
  /** What each arrow steps through, such as "version". */
  unit: string;
  dark?: boolean;
  className?: string;
  onStep: (delta: -1 | 1) => void;
  children: ReactNode;
};

/** A pair of arrows either side of what they step through. */
export function Pager({ label, unit, dark = false, className, onStep, children }: PagerProps) {
  return (
    <nav className={className ? `${styles.pager} ${className}` : styles.pager} aria-label={label} data-tone={dark ? "dark" : "light"}>
      <button type="button" className={styles.button} aria-label={`Previous ${unit}`} onClick={() => onStep(-1)}>
        <Chevron path="M10 4L6 8l4 4" />
      </button>
      <span className={styles.shown} aria-live="polite">{children}</span>
      <button type="button" className={styles.button} aria-label={`Next ${unit}`} onClick={() => onStep(1)}>
        <Chevron path="M6 4l4 4-4 4" />
      </button>
    </nav>
  );
}

function Chevron({ path }: { path: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d={path} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
