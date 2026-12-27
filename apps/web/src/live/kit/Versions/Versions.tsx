import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { watchTone } from "@/live/kit/Stage/tone";
import { Pager, stepIndex } from "@/live/kit/Pager/Pager";
import styles from "./Versions.module.css";

const shown = new Map<string, number>();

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
    const next = stepIndex(index, delta, versions.length);
    shown.set(name, next);
    setIndex(next);
  };

  return (
    <div ref={ref} className={styles.root} data-prototype-versions="">
      <Version />
      <Pager label="Versions" unit="version" dark={dark} className={styles.pager} onStep={step}>
        <span className={styles.srOnly}>Version </span>
        {index + 1}
        <span aria-hidden="true">/</span>
        <span className={styles.srOnly}> of </span>
        {versions.length}
      </Pager>
    </div>
  );
}
