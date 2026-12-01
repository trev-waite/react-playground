import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { startForm } from "./scene";
import styles from "./ContourForm.module.css";

export function ContourForm() {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const stage = ref.current;
    const canvas = stage?.querySelector("canvas");
    const surface = stage?.querySelector("button");
    if (!stage || !canvas || !surface) return;
    return startForm({ stage, canvas, surface })?.stop;
  }, []);

  return (
    <Stage className={styles.stage}>
      <div ref={ref} className={styles.field}>
        <canvas className={styles.canvas} aria-hidden="true" />
        <button
          className={styles.surface}
          type="button"
          aria-label="A slowly turning sculpture drawn in contour lines. Press to send a pulse through it; the arrow keys turn it and tip it over."
        />
      </div>
    </Stage>
  );
}
