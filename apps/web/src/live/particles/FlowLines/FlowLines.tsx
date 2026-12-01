import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { startFlow } from "./scene";
import styles from "./FlowLines.module.css";

export function FlowLines() {
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const scene = useRef<ReturnType<typeof startFlow>>(undefined);

  useLayoutEffect(() => {
    const stage = ref.current;
    const canvas = stage?.querySelector("canvas");
    const surface = stage?.querySelector("button");
    if (!stage || !canvas || !surface) return;
    const running = startFlow({ stage, canvas, surface });
    scene.current = running;
    if (opened.current) running?.open();
    return () => {
      running?.stop();
      scene.current = undefined;
    };
  }, []);

  return (
    <Stage
      onOpen={() => {
        opened.current = true;
        scene.current?.open();
      }}
    >
      <div ref={ref} className={styles.field}>
        <canvas className={styles.canvas} aria-hidden="true" />
        <button className={styles.surface} type="button" aria-label="Flowing lines. Press to send a ripple through them; press and hold to stop them still." />
      </div>
    </Stage>
  );
}
