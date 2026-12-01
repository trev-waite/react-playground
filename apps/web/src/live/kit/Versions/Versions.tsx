import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { watchTone } from "@/live/kit/Stage/tone";
import styles from "./Versions.module.css";

const shown = new Map<string, number>();

export function stepVersion(index: number, delta: -1 | 1, count: number): number {
  return (index + delta + count) % count;
}

type VersionsProps = {
  name: string;
  versions: readonly ComponentType[];
};

export function Versions({ name, versions }: VersionsProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(() => Math.min(shown.get(name) ?? 0, versions.length - 1));
  const [dark, setDark] = useState(false);
  const Version = versions[index]!;

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    return watchTone(root, setDark);
  }, []);

  const step = (delta: -1 | 1) => {
    const next = stepVersion(index, delta, versions.length);
    shown.set(name, next);
    setIndex(next);
  };

  return (
    <div ref={ref} className={styles.root} data-prototype-versions="">
      <Version />
      <nav className={styles.pager} aria-label="Versions" data-tone={dark ? "dark" : "light"}>
        <button type="button" className={styles.button} aria-label="Previous version" onClick={() => step(-1)}>
          <Chevron path="M10 4L6 8l4 4" />
        </button>
        <span className={styles.count} aria-live="polite">
          <span className={styles.srOnly}>Version </span>
          {index + 1}
          <span aria-hidden="true">/</span>
          <span className={styles.srOnly}> of </span>
          {versions.length}
        </span>
        <button type="button" className={styles.button} aria-label="Next version" onClick={() => step(1)}>
          <Chevron path="M6 4l4 4-4 4" />
        </button>
      </nav>
    </div>
  );
}

function Chevron({ path }: { path: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d={path} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
