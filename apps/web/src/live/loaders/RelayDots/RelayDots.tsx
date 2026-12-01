import type { CSSProperties } from "react";
import styles from "./RelayDots.module.css";

export const DOT_COUNT = 4;
export const STEP_MS = 420;

type RelayDotsProps = {
  label?: string;
};

export function relaySlot(index: number, step: number, count = DOT_COUNT): number {
  return (((count - 1 - index - step) % count) + count) % count;
}

export function lapOffset(slot: number, count = DOT_COUNT): number {
  return (count - slot) % count;
}

function laneStyle(index: number): CSSProperties {
  const slot = relaySlot(index, 0);
  return { "--slot": slot, "--delay": `${-lapOffset(slot) * STEP_MS}ms` } as CSSProperties;
}

export function RelayDots({ label = "Loading" }: RelayDotsProps) {
  return (
    <span
      className={styles.dots}
      role="status"
      aria-label={label}
      style={{ "--count": DOT_COUNT, "--step": `${STEP_MS}ms` } as CSSProperties}
    >
      {Array.from({ length: DOT_COUNT }, (_, index) => (
        <span key={index} className={styles.lane} style={laneStyle(index)} aria-hidden="true">
          <span className={styles.dot} />
        </span>
      ))}
    </span>
  );
}
